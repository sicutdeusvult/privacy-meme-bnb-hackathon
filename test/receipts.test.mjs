import test from 'node:test';
import assert from 'node:assert/strict';
import { keccak256, getCreateAddress } from 'ethers';
import { checkResult, safeName, TESTNET } from '../web/src/protocol.js';
import sales from '../evidence/sales-v2.json' with { type: 'json' };
import contract from '../build/ConfidentialLaunchV2.json' with { type: 'json' };
import credit from '../build/LaunchCashV2.json' with { type: 'json' };

// These are disclosed examples, not decrypted transaction data.
for (const [label, order, filled, cost, refund, units] of [
  ['MEET A', 17n, 1700n, 7650000n, 37350000n, 1700000000000n],
  ['MEET B', 33n, 3300n, 14850000n, 30150000n, 3300000000000n],
  ['BACK', 49n, 0n, 0n, 45000000n, 0n],
  ['FAIR A', 100n, 5000n, 22500000n, 22500000n, 5000000000000n],
  ['FAIR B', 100n, 5000n, 22500000n, 22500000n, 5000000000000n],
]) {
  test(label + ' matches the browser receipt rules', () => {
    const expected = [order, filled, cost, refund, units];
    assert.doesNotThrow(() => checkResult(expected,2));
    assert.throws(() => checkResult([order, filled, cost, refund + 1n, units],2));
  });
}
test('V2 source builds match both public runtime hashes', () => {
  assert.equal(keccak256(contract.deployedBytecode), sales.saleRuntimeKeccak256);
  assert.equal(keccak256(credit.deployedBytecode), sales.cashRuntimeKeccak256);
});
test('all sale/credit pairs are linked and 21 distinct transactions are recorded', () => {
  assert.equal(TESTNET, 97);
  const txs = new Set();
  for (const { sale, cash, transactions } of sales.sales) {
    assert.equal(getCreateAddress({from: sale, nonce: 1}), cash);
    for (const { tx } of transactions) {
      assert.match(tx, /^0x[0-9a-f]{64}$/);
      assert(!txs.has(tx));
      txs.add(tx);
    }
  }
  assert.equal(txs.size,21);
});
test('browser names respect the 32-byte contract limit', () => {
  assert.equal(safeName('FAIR'),'FAIR');
  assert.throws(() => safeName('A'.repeat(33)));
});
