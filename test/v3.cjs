// Local, cleartext FHE host only. The production artifact always targets the
// same cUSDCMock address. Install an actual ERC-7984 wrapper there in Hardhat.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const solc = require('solc');
const { ethers, fhevm } = require('hardhat');
const { FhevmType } = require('@fhevm/hardhat-plugin');
const artifact = require('../build/ConfidentialLaunchV3.json');
const WRAPPER = '0xbD875FBC6048461f703691793049Da082CeF9e78';
const UNIT = 1_000_000n;
const DEPOSIT = 45n * UNIT;
const TOKEN_PER_LOT = 100_000n * UNIT;
const transfer = 'confidentialTransfer(address,bytes32,bytes)';

async function setupWrapper(creator) {
  const content = `// SPDX-License-Identifier: MIT
    pragma solidity 0.8.30;
    import {ERC20, IERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
    import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
    import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
    import {FHE} from "@fhevm/solidity/lib/FHE.sol";
    import {ZamaBscConfig, ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
    contract TestAsset is ERC20 {
      constructor() ERC20("USDCMock", "USDCMock") {}
      function decimals() public pure override returns (uint8) { return 6; }
      function mint(address to, uint256 amount) external { _mint(to, amount); }
    }
    contract TestWrapper is ERC7984ERC20Wrapper, ZamaBscConfig {
      constructor(IERC20 asset) ERC7984("Test", "cUSDCMock", "") ERC7984ERC20Wrapper(asset) {}
      function initLocal() external {
          require(block.chainid == 31337);
          FHE.setCoprocessor(ZamaConfig.getBscCoprocessorConfig());
      }
    }`;
  const settings = { optimizer: { enabled: true, runs: 100 }, viaIR: true, evmVersion: 'cancun',
    outputSelection: { 'Local.sol': { '*': ['abi', 'evm.bytecode.object'] } } };
  const input = { language: 'Solidity', sources: { 'Local.sol': { content } }, settings };
  const out = JSON.parse(solc.compile(JSON.stringify(input), {
    import: name => ({ contents: fs.readFileSync(path.resolve(__dirname, '../node_modules', name), 'utf8') })
  }));
  for (const e of out.errors ?? []) if (e.severity === 'error') throw Error(e.formattedMessage);
  async function deploy(name, ...args) {
    const { abi, evm } = out.contracts['Local.sol'][name];
    const c = await new ethers.ContractFactory(abi, '0x' + evm.bytecode.object, creator).deploy(...args);
    return c.waitForDeployment();
  }
  const asset = await deploy('TestAsset');
  const implementation = await deploy('TestWrapper', asset.target);
  await ethers.provider.send('hardhat_setCode', [WRAPPER, await ethers.provider.getCode(implementation.target)]);
  const cash = implementation.attach(WRAPPER);
  await mine(cash.initLocal());
  await fhevm.assertCoprocessorInitialized(cash, 'TestWrapper');
  assert.equal(await cash.underlying(), asset.target);
  assert.equal(await cash.decimals(), 6n);
  assert.equal(await cash.rate(), 1n);
  return { asset, cash };
}

async function mine(request) {
  const tx = await request;
  assert.equal(tx.value, 0n);
  const receipt = await tx.wait();
  assert.equal(receipt.status, 1);
  return receipt;
}

function events(receipt, asset, name) {
  return receipt.logs.filter(l => l.address === asset.target)
    .map(l => asset.interface.parseLog(l)).filter(e => e?.name === name).map(e => e.args);
}

const decrypt = (asset, who, handle) => fhevm.userDecryptEuint(FhevmType.euint64, handle, asset.target, who);
async function balance(asset, who) {
  const handle = await asset.confidentialBalanceOf(who.address);
  return handle === ethers.ZeroHash ? 0n : decrypt(asset, who, handle);
}

async function encrypt(contract, who, amount) {
  const enc = await fhevm.createEncryptedInput(contract.target, who.address).add64(amount).encrypt();
  return [enc.handles[0], enc.inputProof];
}

async function checkReceipt(sale, who, requested, fill, escrow = DEPOSIT) {
  const handles = [...await sale.resultOf(who.address)];
  const values = [];
  for (const h of handles) values.push(await decrypt(sale, who, h));
  const paid = fill * 4_500n;
  assert.deepEqual(values, [requested, fill, paid, escrow - paid, fill * TOKEN_PER_LOT / 100n]);
  return handles;
}

describe('Confidential V3 · Wallet V2 integration (cleartext host)', function () {
  let asset, cash, creator, alice, bob, carol, observer, sale;
  let snapshot;

  async function launch() {
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, creator);
    const deployed = await factory.deploy('Private Orbit', 'ORBIT', 900);
    const receipt = await mine(deployed.deploymentTransaction());
    await fhevm.assertCoprocessorInitialized(deployed, 'ConfidentialLaunchV3');
    assert.equal(ethers.keccak256(await ethers.provider.getCode(deployed.target)), artifact.codeHash);
    assert.equal(await deployed.version(), 3n);
    assert.equal(await deployed.cash(), WRAPPER);
    assert.equal(await deployed.DEPOSIT(), DEPOSIT);
    assert.equal(await deployed.decimals(), 6n);
    const [opened] = events(receipt, deployed, 'Opened');
    assert.deepEqual([...opened], [creator.address, WRAPPER, await deployed.deadline()]);
    return deployed;
  }

  before(async () => {
    assert.equal((await ethers.provider.getNetwork()).chainId, 31337n);
    assert.equal(fhevm.isCleartext, true);
    [creator, alice, bob, carol, observer] = await ethers.getSigners();
    ({ asset, cash } = await setupWrapper(creator));
  });

  beforeEach(async () => {
    snapshot = await ethers.provider.send('evm_snapshot', []);
    sale = await launch();
  });

  afterEach(async () => {
    assert.equal(await ethers.provider.send('evm_revert', [snapshot]), true);
  });

  async function shield(who, amount) {
    await mine(asset.mint(who.address, amount));
    await mine(asset.connect(who).approve(WRAPPER, amount));
    await mine(cash.connect(who).wrap(who.address, amount));
    assert.equal(await asset.allowance(who.address, WRAPPER), 0n);
  }

  async function authorize(who, until, target = sale) {
    await mine(cash.connect(who).setOperator(target.target, until ?? await target.deadline()));
  }

  async function bid(who, lots, amount = DEPOSIT) {
    if (amount > 0n) await shield(who, amount);
    await authorize(who);
    const log = await mine(sale.connect(who).bid(...await encrypt(sale, who, lots)));
    assert.equal(events(log, sale, 'BidAccepted')[0][0], who.address);
    const transfers = events(log, cash, 'ConfidentialTransfer');
    assert.equal(transfers.length, 1);
    const [from, to, handle] = transfers[0];
    assert.deepEqual([from, to], [who.address, sale.target]);
    assert.equal(await sale.escrowOf(who.address), handle);
    const escrow = amount < DEPOSIT ? 0n : DEPOSIT;
    assert.equal(await decrypt(sale, who, handle), escrow);
    assert.equal(await decrypt(cash, who, handle), escrow);
    assert.equal(await balance(cash, who), amount - escrow);
    return log;
  }

  async function close() {
    await ethers.provider.send('evm_setNextBlockTimestamp', [Number(await sale.deadline())]);
    const receipt = await mine(sale.connect(observer).finalize());
    assert.equal(events(receipt, cash, 'ConfidentialTransfer').length, 0);
    assert.equal(await sale.finalized(), true);
  }

  async function claim(who, relay = true) {
    const receipt = await mine(relay ? sale.connect(observer).claimFor(who.address) : sale.connect(who).claim());
    const last = await sale.claimedCount() === await sale.count();
    assert.equal(events(receipt, sale, 'Claimed')[0][0], who.address);
    const transfers = events(receipt, cash, 'ConfidentialTransfer');
    assert.equal(transfers.length, last ? 2 : 1);
    assert.deepEqual([...transfers[0]].slice(0, 2), [sale.target, who.address]);
    if (last) assert.deepEqual([...transfers[1]].slice(0, 2), [sale.target, creator.address]);
    const tokens = events(receipt, sale, 'ConfidentialTransfer');
    assert.equal(tokens.length, 1);
    assert.deepEqual([...tokens[0]].slice(0, 2), [sale.target, who.address]);
    const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(receipt);
    assert(globalHCU > 0 && globalHCU <= 20_000_000);
    assert(maxHCUDepth > 0 && maxHCUDepth <= 5_000_000);
    assert(receipt.gasUsed < 12_000_000n);
    return receipt;
  }

  it('shields 100 each, fills 100 + 100 proportionally, credits wallet refunds, privately sends and redeems', async () => {
    await bid(alice, 100n, 100n * UNIT);
    await bid(bob, 100n, 100n * UNIT);
    await close();
    await claim(alice);
    await checkReceipt(sale, alice, 100n, 5_000n);
    assert.equal(await balance(cash, creator), 0n);
    assert.equal(await balance(cash, alice), 77_500_000n);
    assert.equal(await balance(sale, alice), 5_000_000n * UNIT);
    const last = await claim(bob, false);
    await checkReceipt(sale, bob, 100n, 5_000n);
    assert.equal(await balance(cash, bob), 77_500_000n);
    assert.equal(await balance(cash, creator), 45n * UNIT);
    assert.equal(await balance(cash, observer), 0n);
    assert.equal(await asset.balanceOf(WRAPPER), 200n * UNIT);
    for (const [requested, moved] of [[123_456_789n, 123_456_789n], [5_000_000n * UNIT, 0n]]) {
      const sent = await mine(sale.connect(alice)[transfer](bob.address, ...await encrypt(sale, alice, requested)));
      const [[from, to, h]] = events(sent, sale, 'ConfidentialTransfer');
      assert.deepEqual([from, to], [alice.address, bob.address]);
      for (const who of [alice, bob]) assert.equal(await decrypt(sale, who, h), moved);
      await assert.rejects(decrypt(sale, creator, h), { name: 'AclUserDecryptionError' });
    }
    assert.equal(await balance(sale, alice), 5_000_000n * UNIT - 123_456_789n);
    assert.equal(await balance(sale, bob), 5_000_000n * UNIT + 123_456_789n);
    const amount = 22_500_000n;
    const unshield = await mine(cash.connect(alice)['unwrap(address,address,bytes32,bytes)'](
      alice.address, alice.address, ...await encrypt(cash, alice, amount)));
    const [[, id, handle]] = events(unshield, cash, 'UnwrapRequested');
    const { clearValues, decryptionProof } = await fhevm.publicDecrypt([handle]);
    assert.equal(clearValues[handle], amount);
    await mine(cash.connect(alice).finalizeUnwrap(id, amount, decryptionProof));
    assert.equal(await asset.balanceOf(alice.address), amount);
    assert.equal(await balance(cash, alice), 55n * UNIT);
    const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(last);
    console.log('      Local last claim gas', Number(last.gasUsed), { globalHCU, maxHCUDepth });
  });

  it('counts only funded demand, including one base unit short, empty wallets and invalid inputs', async () => {
    await bid(alice, 49n);
    await bid(bob, 100n, DEPOSIT - 1n);
    await bid(carol, 50n, 0n);
    await bid(creator, 2n ** 64n - 1n);
    assert.equal(await sale.count(), 4n);
    await close();
    for (const [who, requested, escrow, retained] of [
      [alice, 49n, DEPOSIT, 0n], [bob, 0n, 0n, DEPOSIT - 1n], [carol, 0n, 0n, 0n], [creator, 0n, DEPOSIT, 0n]
    ]) {
      await claim(who);
      await checkReceipt(sale, who, requested, 0n, escrow);
      assert.equal(await balance(cash, who), escrow + retained);
      assert.equal(await balance(sale, who), 0n);
    }
  });

  it('prevents a zero-transfer entry from receiving another wallet’s escrow or diluting its fill', async () => {
    await bid(alice, 100n);
    await bid(bob, 100n, 1n);
    await close();
    await claim(bob);
    await checkReceipt(sale, bob, 0n, 0n, 0n);
    assert.equal(await balance(cash, bob), 1n);
    assert.equal(await balance(sale, bob), 0n);
    await claim(alice);
    await checkReceipt(sale, alice, 100n, 10_000n);
    assert.equal(await balance(cash, creator), DEPOSIT);
    assert.equal(await balance(sale, alice), 100n * TOKEN_PER_LOT);
  });

  it('fills at the exact threshold and makes the refund usable in a different sale', async () => {
    await bid(alice, 50n, 67_500_000n);
    await close();
    await claim(alice);
    await checkReceipt(sale, alice, 50n, 5_000n);
    assert.equal(await balance(cash, alice), DEPOSIT);
    assert.equal(await balance(cash, creator), DEPOSIT / 2n);
    const previous = sale;
    sale = await launch();
    assert.equal(await cash.isOperator(alice.address, previous.target), false);
    assert.equal(await cash.isOperator(alice.address, sale.target), false);
    await authorize(alice);
    await mine(sale.connect(alice).bid(...await encrypt(sale, alice, 30n)));
    assert.equal(await balance(cash, alice), 0n);
    await close();
    await claim(alice);
    await checkReceipt(sale, alice, 30n, 0n);
    assert.equal(await balance(cash, alice), DEPOSIT);
    assert.equal(await balance(previous, alice), 50n * TOKEN_PER_LOT);
  });

  it('separates per-bid private amounts from creator aggregate proceeds and refund, even for a creator bid', async () => {
    await bid(creator, 60n);
    await bid(alice, 70n);
    await bid(bob, 50n);
    await close();
    await claim(bob);
    await claim(alice);
    assert.equal(await balance(cash, creator), 0n);
    await claim(creator);
    await checkReceipt(sale, creator, 60n, 3333n);
    await checkReceipt(sale, alice, 70n, 3888n);
    await checkReceipt(sale, bob, 50n, 2777n);
    assert.equal(await balance(cash, creator), DEPOSIT + (3888n + 2777n) * 4_500n);
    assert.equal(await balance(cash, alice) + await balance(cash, bob) + await balance(cash, creator), 3n * DEPOSIT);
  });

  it('requires a current operator grant and valid wallet-bound proof, permits one fixed pull and no relayed bids', async () => {
    const other = await launch();
    await shield(alice, DEPOSIT * 2n);
    const input = await encrypt(sale, alice, 17n);
    const attempt = () => mine(sale.connect(alice).bid(...input));
    await assert.rejects(attempt(), /ERC7984UnauthorizedSpender|unrecognized custom error/);
    await authorize(alice, (await ethers.provider.getBlock('latest')).timestamp + 2);
    await ethers.provider.send('evm_increaseTime', [10]);
    await assert.rejects(attempt());
    await authorize(alice);
    await authorize(alice, 0);
    await assert.rejects(attempt());
    await authorize(alice);
    await assert.rejects(mine(sale.connect(bob).bid(...input)));
    await authorize(bob);
    await assert.rejects(mine(sale.connect(bob).bid(...input)));
    await assert.rejects(mine(sale.connect(alice).bid(...await encrypt(other, alice, 17n))));
    await assert.rejects(mine(sale.connect(alice).bid(ethers.ZeroHash, '0x')));
    await assert.rejects(mine(sale.connect(alice).bid(input[0], '0xff')));
    assert.equal(await sale.count(), 0n);
    assert.equal(await balance(cash, alice), DEPOSIT * 2n);
    assert.equal(await sale.escrowOf(alice.address), ethers.ZeroHash);
    await attempt();
    await assert.rejects(attempt());
    assert.equal(await balance(cash, alice), DEPOSIT);
    await authorize(alice, 0);
    await assert.rejects(mine(sale.finalize()));
    await assert.rejects(mine(sale.claimFor(alice.address)));
    await close();
    await assert.rejects(mine(sale.finalize()));
    await assert.rejects(mine(sale.claimFor(bob.address)));
    await assert.rejects(mine(sale.connect(bob).bid(...await encrypt(sale, bob, 1n))));
    await claim(alice);
    await assert.rejects(mine(sale.connect(alice).claim()));
    await assert.rejects(mine(sale.claimFor(alice.address)));
    assert.equal(await balance(cash, alice), DEPOSIT * 2n);
  });

  it('restricts escrow, settlement and wallet handles to their parties, including on third-party settlement', async () => {
    await bid(alice, 20n);
    await bid(bob, 31n);
    await close();
    const receipt = await claim(alice);
    const privateHandles = await checkReceipt(sale, alice, 20n, 2_000n);
    privateHandles.push(await sale.escrowOf(alice.address), await sale.confidentialBalanceOf(alice.address));
    for (const h of privateHandles) {
      for (const outsider of [creator, bob, observer]) {
        await assert.rejects(decrypt(sale, outsider, h), { name: 'AclUserDecryptionError' });
      }
      await assert.rejects(fhevm.publicDecryptEuint(FhevmType.euint64, h), { name: 'AclPublicDecryptionError' });
    }
    await assert.rejects(mine(sale.connect(alice).requestDiscloseEncryptedAmount(privateHandles[0])));
    for (const token of [sale, cash]) {
      const transferHandle = events(receipt, token, 'ConfidentialTransfer')[0][2];
      const remaining = await token.confidentialBalanceOf(sale.target);
      for (const who of [creator, bob, observer]) {
        await assert.rejects(decrypt(token, who, transferHandle), { name: 'AclUserDecryptionError' });
        await assert.rejects(decrypt(token, who, remaining), { name: 'AclUserDecryptionError' });
      }
    }
    await claim(bob);
    assert.equal(await balance(sale, observer), 0n);
    assert.equal(await balance(cash, observer), 0n);
    assert.equal(await balance(cash, creator), 51n * 450_000n);
  });

  it('rejects invalid sale terms and can close an empty sale without a payout', async () => {
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, creator);
    for (const terms of [['X', 'ABC', 119], ['X', 'ABC', 86401], ['X', 'bad', 900], ['', 'T', 120]]) {
      await assert.rejects(factory.deploy(...terms));
    }
    await close();
    assert.equal(await sale.claimedCount(), 0n);
    assert.equal(await cash.confidentialBalanceOf(creator.address), ethers.ZeroHash);
  });
});
