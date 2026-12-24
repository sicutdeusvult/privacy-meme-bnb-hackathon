// Local Zama cleartext host only. All identities, quantities, receipts and
// gas readings below are test fixtures and must never be used on a public chain.
const assert = require('node:assert/strict');
const { ethers, fhevm } = require('hardhat');
const { FhevmType } = require('@fhevm/hardhat-plugin');
const launchArtifact = require('../build/ConfidentialLaunchV2.json');
const cashArtifact = require('../build/LaunchCashV2.json');

const DEPOSIT = 45_000_000n;
const CENTILOT_PRICE = 4_500n;
const CENTILOT_UNITS = 1_000_000_000n;
const sum = numbers => numbers.reduce((a, b) => a + b, 0n);

// Independent integer reference. Each lot sells 100,000 six-decimal tokens.
// A receipt is [whole lots requested, hundredths filled, paid, refund, tokens].
function reference(orders) {
  const valid = orders.map(n => n <= 100n ? n : 0n);
  const total = sum(valid);
  return valid.map(n => {
    const filled = total < 50n ? 0n : total <= 100n ? n * 100n : n * 10_000n / total;
    const paid = filled * CENTILOT_PRICE;
    return [n, filled, paid, DEPOSIT - paid, filled * CENTILOT_UNITS];
  });
}

async function mine(request) {
  const tx = await request;
  assert.equal(tx.value, 0n);
  const mined = await tx.wait();
  assert.equal(mined.status, 1);
  return mined;
}

async function reverts(request, contract, name) {
  await assert.rejects(mine(request), err => {
    const data = err.data ?? err.error?.data;
    assert.equal(contract.interface.parseError(data).name, name);
    return true;
  });
}

function events(receipt, contract, name) {
  return receipt.logs.filter(l => l.address === contract.target)
    .map(l => contract.interface.parseLog(l))
    .filter(e => e?.name === name).map(e => e.args);
}

const decrypt = (contract, user, handle) =>
  fhevm.userDecryptEuint(FhevmType.euint64, handle, contract.target, user);

async function balance(contract, user) {
  const id = await contract.confidentialBalanceOf(user.address);
  return id === ethers.ZeroHash ? 0n : decrypt(contract, user, id);
}

async function setup() {
  const [creator, ...others] = await ethers.getSigners();
  const observer = others.pop();
  const factory = new ethers.ContractFactory(launchArtifact.abi, launchArtifact.bytecode, creator);
  const sale = await factory.deploy('Private Orbit', 'ORBIT', 900);
  const deployment = await mine(sale.deploymentTransaction());
  const cash = new ethers.Contract(await sale.cash(), cashArtifact.abi, creator);
  assert.equal(ethers.keccak256(await ethers.provider.getCode(sale.target)), launchArtifact.codeHash);
  assert.equal(ethers.keccak256(await ethers.provider.getCode(cash.target)), cashArtifact.codeHash);
  assert.equal(cash.target, ethers.getCreateAddress({ from: sale.target, nonce: 1 }));
  assert.equal(await cash.sale(), sale.target);
  assert.equal(await sale.creator(), creator.address);
  assert.equal(await sale.version(), 2n);
  assert.equal(await sale.OFFER_LOTS(), 100n);
  assert.equal(await sale.MIN_DEMAND(), 50n);
  assert.equal(await sale.CAPACITY(), 64n);
  assert.equal(await sale.MAX_LOTS(), 100n);
  assert.equal(await cash.DEPOSIT(), DEPOSIT);
  assert.equal(await sale.LOT_COST(), 100n * CENTILOT_PRICE);
  assert.equal(await sale.LOT_UNITS(), 100n * CENTILOT_UNITS);
  assert.equal(await sale.decimals(), 6n);
  assert.equal(await cash.decimals(), 6n);
  await fhevm.assertCoprocessorInitialized(sale, 'ConfidentialLaunchV2');
  await fhevm.assertCoprocessorInitialized(cash, 'LaunchCash');
  const [opened] = events(deployment, sale, 'Opened');
  assert.deepEqual([...opened], [creator.address, cash.target, await sale.deadline()]);
  return { creator, sale, cash, users: others, observer, gas: { deploy: deployment.gasUsed } };
}

async function input(contract, user, lots) {
  const enc = await fhevm.createEncryptedInput(contract.target, user.address).add64(lots).encrypt();
  return [enc.handles[0], enc.inputProof];
}

async function bid({ sale, cash, gas }, who, lots) {
  gas.fund = (await mine(cash.connect(who).fund())).gasUsed;
  const proof = await input(sale, who, lots);
  const tx = await sale.connect(who).bid(...proof);
  assert.equal(tx.data, sale.interface.encodeFunctionData('bid', proof));
  const mined = await mine(tx);
  gas.bid = mined.gasUsed;
  assert.equal(events(mined, sale, 'BidAccepted')[0][0], who.address);
  const [transfer] = events(mined, cash, 'ConfidentialTransfer');
  assert.deepEqual([...transfer].slice(0, 2), [who.address, sale.target]);
  assert.equal(await sale.hasBid(who.address), true);
  return mined;
}

async function close({ sale, cash, creator, observer, gas }) {
  await ethers.provider.send('evm_setNextBlockTimestamp', [Number(await sale.deadline())]);
  const receipt = await mine(sale.connect(observer).finalize());
  gas.finalize = receipt.gasUsed;
  assert.equal(await sale.finalized(), true);
  assert.equal(await sale.claimedCount(), 0n);
  assert.equal(events(receipt, sale, 'Closed')[0][0], await sale.count());
  assert.equal(events(receipt, cash, 'ConfidentialTransfer').length, 0);
  assert.equal(await balance(cash, creator), 0n);
  return receipt;
}

async function claim(ctx, user, relay = false) {
  const { observer, sale, cash, creator, gas } = ctx;
  const before = await sale.claimedCount();
  const creatorBalance = await cash.confidentialBalanceOf(creator.address);
  const caller = relay ? observer : user;
  const tx = relay ? sale.connect(caller).claimFor(user.address) : sale.connect(caller).claim();
  const receipt = await mine(tx);
  const last = before + 1n === await sale.count();
  gas[last ? 'lastClaim' : 'claim'] = receipt.gasUsed;
  const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(receipt);
  // The plugin estimates complexity from executor events. Check both the
  // number of operations and the critical path of dependent ciphertexts.
  assert(globalHCU > 0 && globalHCU <= 20_000_000, 'Claim total HCU = ' + globalHCU);
  assert(maxHCUDepth > 0 && maxHCUDepth <= 5_000_000, 'Claim depth HCU = ' + maxHCUDepth);
  assert(receipt.gasUsed < 12_000_000n, 'Claim exceeds browser gas budget');
  if (last) ctx.lastClaimCost = { globalHCU, maxHCUDepth };
  assert.equal(await sale.claimedCount(), before + 1n);
  assert.equal(await sale.claimed(user.address), true);
  assert.equal(events(receipt, sale, 'Claimed')[0][0], user.address);
  const credits = events(receipt, cash, 'ConfidentialTransfer');
  const tokens = events(receipt, sale, 'ConfidentialTransfer');
  // Zero receipts use the same transfer paths as positive allocations.
  assert.equal(tokens.length, 1);
  assert.deepEqual([...tokens[0]].slice(0, 2), [sale.target, user.address]);
  assert.equal(credits.length, last ? 2 : 1);
  assert(credits.every(t => t[0] === sale.target));
  assert.deepEqual(credits.map(t => t[1]).sort(),
    (last ? [user.address, creator.address] : [user.address]).sort());
  if (!last && user.address !== creator.address) {
    // The creator may also be a bidder and already hold their own encrypted refund.
    assert.equal(await cash.confidentialBalanceOf(creator.address), creatorBalance);
  }
  return receipt;
}

async function check(ctx, user, expected, creatorRevenue = 0n) {
  const { sale, cash } = ctx;
  const handles = await sale.resultOf(user.address);
  const values = [];
  for (const handle of handles) values.push(await decrypt(sale, user, handle));
  assert.deepEqual(values, expected);
  assert.equal(values[2] + values[3], DEPOSIT);
  assert.equal(await balance(cash, user), expected[3] + creatorRevenue);
  assert.equal(await balance(sale, user), expected[4]);
  return handles;
}

async function run(orders, claimOrder, report = false) {
  const ctx = await setup();
  const { users, sale, cash, creator, observer, gas } = ctx;
  const expected = reference(orders);
  for (const [i, lots] of orders.entries()) await bid(ctx, users[i], lots);
  assert.equal(await sale.count(), BigInt(orders.length));
  await close(ctx);
  for (const i of claimOrder) {
    await claim(ctx, users[i], i % 2 === 0);
    await check(ctx, users[i], expected[i]);
  }
  assert.equal(await sale.claimedCount(), await sale.count());
  assert.equal(await balance(cash, observer), 0n);
  assert.equal(await balance(sale, observer), 0n);
  const proceeds = await balance(cash, creator);
  assert.equal(proceeds, sum(expected.map(r => r[2])));
  assert.equal(proceeds + sum(expected.map(r => r[3])), DEPOSIT * BigInt(orders.length));
  const total = sum(expected.map(r => r[1]));
  assert(total <= 10_000n);
  if (sum(orders) > 100n && orders.every(n => n <= 100n))
    assert(10_000n - total < BigInt(orders.length));
  if (report) {
    console.log('      Verified local mock receipts (test cUSD):');
    for (const [requested, filled, paid, refund, tokens] of expected) {
      console.log('      %s lots -> %s filled, %s paid, %s refunded, %s tokens',
        String(requested), ethers.formatUnits(filled, 2), ethers.formatUnits(paid, 6),
        ethers.formatUnits(refund, 6), ethers.formatUnits(tokens, 6));
    }
    console.log('      Aggregate proceeds %s. Local gas %s', ethers.formatUnits(proceeds, 6),
      Object.entries(gas).map(([label, amount]) => label + '=' + amount).join(', '));
    console.log('      Last claim HCU total %d, depth %d',
      ctx.lastClaimCost.globalHCU, ctx.lastClaimCost.maxHCUDepth);
  }
  return expected.map(r => r[1]);
}

describe('Confidential V2 • local Zama cleartext host', function () {
  before(async () => {
    assert.equal((await ethers.provider.getNetwork()).chainId, 31337n);
    assert.equal(fhevm.isCleartext, true);
  });

  it('scenario 1 • fills 17 + 33 at exactly the threshold', async () => {
    assert.deepEqual(await run([17n, 33n], [1, 0], true), [1700n, 3300n]);
  });

  it('scenario 2 • returns the full deposit when 49 lots miss the threshold', async () => {
    assert.deepEqual(await run([49n], [0], true), [0n]);
  });

  it('scenario 3 • fills two 100-lot orders at 50% and refunds the unfilled half', async () => {
    assert.deepEqual(await run([100n, 100n], [0, 1], true), [5000n, 5000n]);
  });

  it('allocates exactly the offer when subscription reaches 100 lots', async () => {
    assert.deepEqual(await run([100n], [0]), [10000n]);
  });

  it('rounds each 60 + 70 + 50 fill down independently of claim order', async () => {
    const orders = [60n, 70n, 50n];
    const filled = [3333n, 3888n, 2777n];
    assert.deepEqual(await run(orders, [0, 1, 2]), filled);
    assert.deepEqual(await run(orders, [2, 0, 1]), filled);
  });

  it('normalizes encrypted zero, oversize and uint64 maximum without inflating demand', async () => {
    assert.deepEqual(await run([0n, 101n, 2n ** 64n - 1n, 49n], [2, 1, 0, 3]), [0n, 0n, 0n, 0n]);
    assert.deepEqual(await run([50n, 101n], [1, 0]), [5000n, 0n]);
  });

  it('uses the same event types and encrypted work for failed and oversubscribed rounds', async () => {
    async function trace(orders) {
      const ctx = await setup();
      const [alice, bob] = ctx.users;
      const receipts = [await bid(ctx, alice, orders[0]), await bid(ctx, bob, orders[1]),
        await close(ctx), await claim(ctx, alice), await claim(ctx, bob)];
      return receipts.map(receipt => ({
        topics: receipt.logs.map(l => l.topics[0]),
        hcu: fhevm.computeTransactionHCU(receipt).globalHCU
      }));
    }
    assert.deepEqual(await trace([10n, 30n]), await trace([75n, 75n]));
  });

  it('denies private receipt and balance access to the creator, other bidders and claim relayer', async () => {
    const ctx = await setup();
    const { sale, cash, creator, users: [alice, bob], observer } = ctx;
    await bid(ctx, alice, 100n);
    await bid(ctx, bob, 1n);
    const pending = await sale.resultOf(alice.address);
    assert.equal(await decrypt(sale, alice, pending[0]), 100n);
    assert.deepEqual([...pending].slice(1), Array(4).fill(ethers.ZeroHash));
    await assert.rejects(decrypt(sale, creator, pending[0]), { name: 'AclUserDecryptionError' });
    await close(ctx);
    await claim(ctx, alice, true);
    const handles = await check(ctx, alice, reference([100n, 1n])[0]);
    const protectedHandles = handles.map(h => [sale, h]);
    protectedHandles.push([cash, await cash.confidentialBalanceOf(alice.address)]);
    protectedHandles.push([sale, await sale.confidentialBalanceOf(alice.address)]);
    // Neither residual inventory nor escrow can be opened to infer the first
    // claimant's tokens or the amount refunded before the next claim.
    for (const asset of [cash, sale]) {
      const remainder = await asset.confidentialBalanceOf(sale.target);
      for (const participant of [creator, alice, bob]) {
        await assert.rejects(decrypt(asset, participant, remainder), { name: 'AclUserDecryptionError' });
      }
    }
    for (const [contract, h] of protectedHandles) {
      for (const outsider of [bob, creator, observer]) {
        await assert.rejects(decrypt(contract, outsider, h), { name: 'AclUserDecryptionError' });
      }
      await assert.rejects(fhevm.publicDecryptEuint(FhevmType.euint64, h), { name: 'AclPublicDecryptionError' });
    }
    await claim(ctx, bob, true);
    const aggregate = await cash.confidentialBalanceOf(creator.address);
    await assert.rejects(decrypt(cash, observer, aggregate), { name: 'AclUserDecryptionError' });
    assert.equal(await balance(cash, creator), 9999n * CENTILOT_PRICE);
  });

  it('allows the creator to bid while keeping their own refund separate from total proceeds', async () => {
    const [a, b] = reference([60n, 70n]);
    for (const creatorFirst of [true, false]) {
      const ctx = await setup();
      const { users: [alice], creator } = ctx;
      await bid(ctx, creator, 60n);
      await bid(ctx, alice, 70n);
      await close(ctx);
      if (creatorFirst) {
        await claim(ctx, creator, true);
        await check(ctx, creator, a);
        await claim(ctx, alice);
      } else {
        await claim(ctx, alice);
        await claim(ctx, creator, true);
      }
      await check(ctx, creator, a, a[2] + b[2]);
      await check(ctx, alice, b);
    }
  });

  it('enforces bid/claim phases and rejects duplicate settlement, repeat claims and phantom beneficiaries', async () => {
    const ctx = await setup();
    const { sale, cash, users: [alice, bob], observer } = ctx;
    await bid(ctx, alice, 100n);
    await reverts(sale.finalize(), sale, 'WrongPhase');
    await reverts(sale.connect(alice).claim(), sale, 'WrongPhase');
    await reverts(sale.claimFor(alice.address), sale, 'WrongPhase');
    await mine(cash.connect(bob).fund());
    await close(ctx);
    await reverts(sale.finalize(), sale, 'WrongPhase');
    await reverts(sale.connect(bob).bid(...await input(sale, bob, 1n)), sale, 'WrongPhase');
    await reverts(sale.claimFor(observer.address), sale, 'WrongPhase');
    await reverts(sale.claimFor(ethers.ZeroAddress), sale, 'WrongPhase');
    await claim(ctx, alice, true);
    await reverts(sale.connect(alice).claim(), sale, 'AlreadyUsed');
    await reverts(sale.claimFor(alice.address), sale, 'AlreadyUsed');
    assert.equal(await sale.claimedCount(), 1n);
    assert.equal(await balance(cash, ctx.creator), DEPOSIT);
  });

  it('rejects missing escrow, duplicate funding, malformed proofs and cross-wallet or cross-sale reuse', async () => {
    const { sale, cash, users: [alice, bob] } = await setup();
    const proof = await input(sale, alice, 17n);
    const other = await setup();
    await reverts(sale.connect(alice).bid(...proof), cash, 'MissingDeposit');
    await mine(cash.connect(alice).fund());
    await reverts(cash.connect(alice).fund(), cash, 'AlreadyUsed');
    await reverts(cash.connect(bob).escrow(alice.address), cash, 'NotAllowed');
    const transfer = await input(cash, alice, DEPOSIT);
    await reverts(cash.connect(alice)['confidentialTransfer(address,bytes32,bytes)'](bob.address, ...transfer),
      cash, 'NotAllowed');
    await reverts(sale.connect(alice).bid(ethers.ZeroHash, '0x'), sale, 'InvalidInput');
    await assert.rejects(mine(sale.connect(alice).bid(proof[0], '0x1234')));
    await assert.rejects(mine(sale.connect(alice).bid(...await input(sale, bob, 10n))));
    await assert.rejects(mine(sale.connect(alice).bid(...await input(other.sale, alice, 10n))));
    assert.equal(await sale.count(), 0n);
    assert.equal(await cash.spent(alice.address), false);
    assert.equal(await balance(cash, alice), DEPOSIT);
    await mine(sale.connect(alice).bid(...proof));
    assert.equal(await balance(cash, alice), 0n);
    await reverts(sale.connect(alice).bid(...proof), sale, 'AlreadyUsed');
  });

  it('rejects invalid sale terms and enforces the 2-minute to 24-hour duration', async () => {
    const [creator] = await ethers.getSigners();
    const factory = new ethers.ContractFactory(launchArtifact.abi, launchArtifact.bytecode, creator);
    for (const terms of [
      ['', 'T', 120], ['X'.repeat(33), 'T', 120], ['X', '', 120], ['X', 'T'.repeat(11), 120],
      ['X', 'lower', 120], ['X', 'T$', 120], ['X', 'T', 119], ['X', 'T', 86401]
    ]) {
      await reverts(factory.deploy(...terms).then(contract => contract.deploymentTransaction()), factory, 'BadTerms');
    }
    for (const duration of [120, 86400]) {
      const sale = await factory.deploy('X'.repeat(32), 'TOKEN12345', duration);
      const receipt = await mine(sale.deploymentTransaction());
      const block = await ethers.provider.getBlock(receipt.blockNumber);
      assert.equal(await sale.deadline(), BigInt(block.timestamp + duration));
    }
  });

  it('uses encrypted orders and returns no plaintext bids, demand or receipts in the sale API', async () => {
    const iface = new ethers.Interface(launchArtifact.abi);
    const bidCall = iface.getFunction('bid');
    assert.deepEqual(bidCall.inputs.map(p => p.type), ['bytes32', 'bytes']);
    assert.equal(bidCall.payable, false);
    for (const name of ['reveal', 'demand', 'success', 'revenue']) assert.equal(iface.hasFunction(name), false);
    assert.deepEqual(iface.getFunction('resultOf').outputs.map(p => p.type), Array(5).fill('bytes32'));
    for (const name of ['BidAccepted', 'Claimed']) {
      assert.deepEqual(iface.getEvent(name).inputs.map(p => p.type), ['address']);
    }
    assert.deepEqual(iface.getEvent('Closed').inputs.map(p => p.type), ['uint256']);
  });

  it('can close an empty sale and cannot claim or draw further credit', async () => {
    const ctx = await setup();
    await close(ctx);
    await reverts(ctx.cash.fund(), ctx.cash, 'WrongPhase');
    await reverts(ctx.sale.claimFor(ctx.creator.address), ctx.sale, 'WrongPhase');
    assert.equal(await ctx.sale.count(), 0n);
    assert.equal(await ctx.sale.claimedCount(), 0n);
  });

  it('only lets the creator set one nonzero public logo identifier', async () => {
    const { sale, observer } = await setup();
    const asset = ethers.id('private-orbit-test-artwork');
    assert.equal(await sale.logo(), ethers.ZeroHash);
    await reverts(sale.connect(observer).setLogo(asset), sale, 'NotAllowed');
    await reverts(sale.setLogo(ethers.ZeroHash), sale, 'InvalidInput');
    const receipt = await mine(sale.setLogo(asset));
    assert.equal(events(receipt, sale, 'LogoSet')[0][0], asset);
    assert.equal(await sale.logo(), asset);
    await reverts(sale.setLogo(ethers.id('replacement')), sale, 'AlreadyUsed');
    assert.equal(await sale.logo(), asset);
  });

  it('covers maximum possible demand and enforces the wallet limit', async () => {
    const ctx = await setup();
    const { sale, cash, users, observer } = ctx;
    assert.equal(users.length, 64);
    for (const user of users) await bid(ctx, user, 100n);
    await mine(cash.connect(observer).fund());
    await reverts(sale.connect(observer).bid(...await input(sale, observer, 1n)), sale, 'WrongPhase');
    assert.equal(await sale.count(), 64n);
    await close(ctx);
    await claim(ctx, users[0], true);
    const row = reference(Array(64).fill(100n))[0];
    assert.equal(row[1], 156n);
    await check(ctx, users[0], row);
  });
});
