/** Read-only verification of the published V2 sales on BNB Smart Chain testnet. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Interface, ZeroAddress, getAddress, keccak256 } from 'ethers';

const json = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const record = json('evidence/sales-v2.json');
const sale = json('build/ConfidentialLaunchV2.json');
const cash = json('build/LaunchCashV2.json');
const saleABI = new Interface(sale.abi);
const cashABI = new Interface(cash.abi);
assert.equal(record.chainId, 97);
assert.equal(record.saleVersion, 2);
assert.equal(keccak256(sale.deployedBytecode), record.saleRuntimeKeccak256, 'Sale build mismatch');
assert.equal(keccak256(cash.deployedBytecode), record.cashRuntimeKeccak256, 'Credit build mismatch');

const nodes = ['https://bsc-testnet.bnbchain.org', 'https://bsc-testnet-rpc.publicnode.com'];
let sequence = 0;
async function request(url, method, params) {
  const id = ++sequence;
  const response = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    signal: AbortSignal.timeout(20000), redirect: 'error'
  });
  if (!response.ok) throw Error('HTTP ' + response.status);
  const data = await response.json();
  if (data.id !== id || data.result == null || data.error) throw Error('Missing RPC result for ' + method);
  return data.result;
}

const ready = new Set();
async function rpc(method, params) {
  for (const url of nodes) {
    try {
      if (!ready.has(url)) {
        const chain = await request(url, 'eth_chainId', []);
        if (Number(chain) !== record.chainId) throw Error('Unexpected chain ID');
        ready.add(url);
      }
      return await request(url, method, params);
    } catch (error) {
      console.warn(url, method, error.message);
    }
  }
  throw Error('No testnet node could return ' + method + '. Retry later.');
}

async function view(to, abi, name) {
  const result = await rpc('eth_call', [{ to, data: abi.encodeFunctionData(name) }, 'latest']);
  return abi.decodeFunctionResult(name, result)[0];
}

function event(receipt, address, abi, name) {
  const topic = abi.getEvent(name).topicHash;
  const logs = receipt.logs.filter(l => getAddress(l.address) === address && l.topics[0] === topic);
  assert.equal(logs.length, 1, 'Expected one ' + name + ' log in ' + receipt.transactionHash);
  return abi.decodeEventLog(name, logs[0].data, logs[0].topics);
}

const totals = { MEET: 2, BACK: 1, FAIR: 2 };
assert.deepEqual(record.sales.map(s => s.symbol).sort(), Object.keys(totals).sort());
const hashes = new Set();
const wallets = new Set();
for (const s of record.sales) {
  const count = BigInt(totals[s.symbol]);
  const funded = new Set(), bids = new Set(), claims = new Set();
  for (const [address, expected] of [[s.sale, record.saleRuntimeKeccak256], [s.cash, record.cashRuntimeKeccak256]]) {
    assert.equal(keccak256(await rpc('eth_getCode', [address, 'latest'])), expected, 'Runtime mismatch at ' + address);
  }
  assert.equal(await view(s.sale, saleABI, 'symbol'), s.symbol);
  assert.equal(await view(s.sale, saleABI, 'version'), 2n);
  assert.equal(await view(s.sale, saleABI, 'cash'), s.cash);
  assert.equal(await view(s.cash, cashABI, 'sale'), s.sale);
  assert.equal(await view(s.sale, saleABI, 'finalized'), true);
  assert.equal(await view(s.sale, saleABI, 'count'), count);
  assert.equal(await view(s.sale, saleABI, 'claimedCount'), count);

  const expected = ['Opened', ...Array(Number(count)).fill(['Funded', 'BidAccepted']).flat(),
    'Closed', ...Array(Number(count)).fill('Claimed')];
  assert.deepEqual(s.transactions.map(t => t.action), expected);
  for (const {action, block, tx} of s.transactions) {
    assert(!hashes.has(tx), 'Duplicate transaction');
    hashes.add(tx);
    const r = await rpc('eth_getTransactionReceipt', [tx]);
    assert.equal(r.transactionHash, tx);
    assert.equal(Number(r.blockNumber), block);
    assert.equal(r.status, '0x1', 'Failed transaction ' + tx);
    const sender = getAddress(r.from);
    wallets.add(sender);
    if (action === 'Opened') {
      assert.equal(getAddress(r.contractAddress), s.sale);
      const args = event(r, s.sale, saleABI, action);
      assert.equal(args.creator, sender);
      assert.equal(args.cash, s.cash);
    } else if (action === 'Funded') {
      // Funded is a label for fund(). LaunchCash emits a mint, not a Funded event.
      assert.equal(getAddress(r.to), s.cash);
      const mint = event(r, s.cash, cashABI, 'ConfidentialTransfer');
      assert.equal(mint.from, ZeroAddress);
      assert.equal(mint.to, sender);
      const call = await rpc('eth_getTransactionByHash', [tx]);
      assert.equal(call.hash, tx);
      assert.equal(call.input, cashABI.encodeFunctionData('fund'));
      funded.add(sender);
    } else {
      assert.equal(getAddress(r.to), s.sale);
      const args = event(r, s.sale, saleABI, action);
      if (action === 'Closed') assert.equal(args.participants, count);
      if (action === 'BidAccepted') {
        assert.equal(args.bidder, sender);
        bids.add(args.bidder);
      }
      if (action === 'Claimed') claims.add(args.bidder);
    }
  }
  assert.equal(BigInt(bids.size), count);
  assert.deepEqual(funded, bids);
  assert.deepEqual(claims, bids);
  console.log(s.symbol, s.transactions.length, 'successful transactions,', claims.size, 'claims');
}
assert.equal(hashes.size, 21);
assert.equal(wallets.size, 2);
console.log('Verified six contract runtimes, 21 receipts and two senders on chain 97.');
console.log('Bid sizes, payments, allocations and refunds remain encrypted.');
