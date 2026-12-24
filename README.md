# privacy.meme · Confidential Launches

**BNB Privacy Hackathon · Zama — Confidential Onchain Finance · BNB Smart Chain testnet (97)**

Two wallets each asked for all 100 available lots. Each received 50. How did the contract compute that split without a public reveal round?

[Inspect the FAIR sale](https://privacy.meme/confidential/?tab=verify&sale=0xa19e6E089841C2EDE96A235A0D96A710eD535c05) · [Open the app](https://privacy.meme/confidential/) · [Watch the V2 project update on X](https://x.com/bnbprivacy/status/2133495735748366471) · [View the testnet deployment](https://testnet.bscscan.com/address/0xa19e6E089841C2EDE96A235A0D96A710eD535c05)

### Try it without a wallet

1. Open **Inspect the FAIR sale** above. Confirm the page says **FAIR · V2**, two bids and two claims.
2. Compare the sale address and creation transaction with the explorer. Expand each encrypted input to see the handle and proof length. The requested quantity stays encrypted.
3. Follow the finalization and claim links. Anyone can verify that the transactions succeeded. Only the bidder has user permission to decrypt their individual receipt.

The app supports English and Simplified Chinese. All examples below use test assets with no redemption value. No purchase or test funds are necessary to verify the evidence.

### What we built

A public order book can change later bidders’ behavior. A reveal round publishes individual orders after the deadline. Instead, the browser encrypts each quantity with Zama and submits it with an input proof. V2 uses a fixed deposit of 45 test credits per address, so the public deposit size does not disclose demand.

The contract computes the threshold, proportional allocation, payment and refund on encrypted values. Each sale offers 100 lots at 0.45 test credits per lot. Each lot represents 100,000 six-decimal test tokens. One address may submit one order and a sale accepts at most 64 addresses.

| Total valid demand | Settlement |
| --- | --- |
| Below 50 lots | Full deposit returned |
| 50 through 100 lots | Each valid order filled in full |
| Above 100 lots | Each order receives its proportional share, rounded down to 0.01 lot |

For a successful sale, filled hundredths of a lot equal `floor(requested × 10000 / max(totalDemand, 100))`. The contract uses 14 fixed steps to compute the quotient over encrypted values. Zero and out-of-range orders contribute no demand. Rounding can leave some inventory unallocated.

Anyone may finalize after the deadline or call `claimFor(bidder)`. The contract sends the tokens and refund to the bidder. A relayer cannot redirect them. After the last claim, the creator receives the total proceeds. A missing claim can delay that payment.

### Three settled V2 test cases

These inputs were deliberately disclosed for the demo. The local tests reproduce all five expected receipts. The public blockchain records activity, not the plaintext values in this table.

| Sale and explorer | Requested lots | Result per order | Transactions |
| --- | --- | --- | ---: |
| [MEET](https://testnet.bscscan.com/address/0xE5C60FF6B94eF8cfee34F0126C51cc10BcFe73cF) | 17 + 33 | Both filled. Refunds of 37.35 and 30.15 credits. | 8 |
| [BACK](https://testnet.bscscan.com/address/0x7a3c85c84e5b024DA593F1a87Aaf750274958643) | 49 | No allocation. The wallet received all 45 credits back. | 5 |
| [FAIR](https://testnet.bscscan.com/address/0xa19e6E089841C2EDE96A235A0D96A710eD535c05) | 100 + 100 | Each got 50 lots, or 5 million test tokens, and 22.50 credits back. | 8 |

[Public evidence](evidence/sales-v2.json) covers three deployments, five credit grants, five bids, three finalizations and five claims. [FAIR creation transaction](https://testnet.bscscan.com/tx/0x176a4a548adf7e29be3d53a408d068d004a02b126775d693a3a8270da945949b).

### Run locally

Use Node.js 22.15+ or 24, npm and a recent browser. No environment file, private key or API token is needed. From the repository root run

```sh
npm ci --ignore-scripts
npm run build
npm run verify
npm start
```

[Open the local FAIR verification page](http://127.0.0.1:4175/?tab=verify&sale=0xa19e6E089841C2EDE96A235A0D96A710eD535c05). Stop the preview with Ctrl+C. The loopback server serves only the generated site and proxies read-only public sale index requests to privacy.meme. Wallet actions in this build use browser providers. The separate wallet app and hosted QR connection are outside this repository.

The build runs solc 0.8.30 locally with Cancun, via IR and 100 optimizer runs. It checks hashes for optional fonts and artwork downloaded from the public site. To skip those downloads after installation, run `npm run compile` and `node scripts/build.mjs --offline`. The live index, RPC checks and Zama services still need internet access.

- **Check the public record** with `npm run verify` after compilation. The verifier checks the network, sale and credit bytecode, linked contracts, events, successful receipts, senders and claim counts against the six deployed contracts. It never signs or sends transactions. RPC availability can affect the run.
- **Run all local tests** with `npm test`. This rebuilds the project and runs the browser receipt tests and the local Hardhat FHE test host. The host uses cleartext fixtures to test behavior and permissions. It cannot establish production confidentiality.
- **Inspect the code** in [V2 settlement](contracts/ConfidentialLaunchV2.sol), [V2 test credits](contracts/ConfidentialLaunch.sol), [V3 settlement](contracts/ConfidentialLaunchV3.sol), [browser encryption](web/src/zama.js), [wallet checks](web/src/protocol.js), [the interface](web/src/view.js) and [the independent verifier](scripts/verify.mjs).

### Which version am I seeing?

**V2** is the deployed hackathon case study. Its cash contract is the LaunchCash definition in the original Solidity file. Each V2 sale has its own test credits. The versioned sale contract is [ConfidentialLaunchV2.sol](contracts/ConfidentialLaunchV2.sol). Compare it with the [public compiler input](https://privacy.meme/confidential/v2-standard-input.json).

**V3** is the app’s current creation flow. It uses a shared confidential test token, cUSDCMock, and a time-limited operator authorization. Its funding steps differ from V2. The public verifier above covers V2 only. The testnet contracts are separate from the mainnet launchpad, liquidity pools and real funds.

### Privacy and limits

The public record includes addresses, timing, transaction fees, counts, terms, ciphertext handles, proof data and claim status. The contract can compute on the encrypted quantities. The bidder can authorize decryption of their own result. The creator can learn the aggregate proceeds. Small groups, partial fills and prior knowledge can reveal information indirectly. The app does not promise anonymity.

Before considering real assets we would commission an independent audit, measure worst-case gas and FHE costs, test larger cohorts for inference risk, and review failed-service recovery, collateral and payout liveness. See [security and test boundaries](SECURITY.md). This is an unaudited testnet demonstration.

Original project code retains its existing rights. See [NOTICE](NOTICE) for third-party notices. The build also assembles dependency licenses in `dist/licenses.txt`.
