# Security and privacy boundaries

This repository is for review of a BSC testnet application. Use test assets only. No private key, mnemonic, password, server environment file, or wallet backup is required for the local build, tests or public verifier. Never paste these into an issue.

- The verifier uses only public RPC reads. It compares deployed code and events to the local build and the published evidence. A public node can see request metadata. For an independent check, compare multiple providers and the explorer.
- The web app can request transactions on testnet when a user connects a wallet and takes an action. Check the network and target before approving. Keep mainnet wallets separate. Local example accounts are test fixtures.
- Public sale discovery comes from the website index. The frontend performs separate contract identity checks for wallet operations. The localhost preview is for development only.
- Browser encryption and private reads rely on the Zama SDK and its testnet services. Addresses, timing and transaction activity remain visible. A compromised device or wallet can expose information that the contract keeps encrypted.
- A claim caller cannot choose an alternative recipient. Users still depend on network availability and the contract's permission rules. Anyone can trigger missing claims. Missing claims delay aggregate payout.
- The local FHE test host uses plaintext. Its test results and a matching runtime hash do not establish that the system is free of defects.

If you spot a problem, contact [the project](https://x.com/bnbprivacy) privately before posting sensitive details. Share the version, public contract address and a concise description. Do not send funds or confidential material.
