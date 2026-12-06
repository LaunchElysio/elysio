[![Elysio — post-quantum launch approvals](public/brand/github-banner.svg)](https://www.elysio.io/)

Elysio is a multichain token launchpad with **post-quantum approval for launch plans**. Creators can prepare one token profile, choose where to launch it, and review the settings for each destination. Anyone can browse launches and open a token page to see its chart and recent trades.

[Open Launch Studio](https://www.elysio.io/) · [Browse launches](https://www.elysio.io/launches) · [Read the documentation](https://www.elysio.io/docs)

## Where can I launch?

| Network | Launchpads in Elysio Studio |
| --- | --- |
| Elysium | Elysio and Montra |
| Robinhood Chain | Pons |
| Base | Bankr |
| BNB Smart Chain | Flap |

For example, you can prepare a token for Elysio on Elysium and Bankr on Base in the same plan. You choose the launch settings for each route. Each deployment then has its own confirmation, transaction and token address.

## What does the post-quantum signature protect?

It records **which version of the plan the creator approved**. Studio uses ML-DSA-65, a digital signature algorithm standardized in NIST FIPS 204. The signed approval identifies the project, its revision, the wallet and the site. It also includes a SHA-384 digest of the token profile, artwork, destination networks and launchpad settings. [Read the NIST standard](https://csrc.nist.gov/pubs/fips/204/final).

Suppose you approve a token launch and then change its buy fee. The old proof still describes the original plan. Studio requires a fresh approval for the revised plan. The post-quantum signature covers this approval step. Wallets and launchpads use their own authorization to execute on-chain transactions.

### Check an approval yourself

In Studio, choose **Download approval proof** for an approved revision. To check that file locally, clone this repository, install Node.js 22.13 or later, and run the following from the repository root. Replace `proof.json` with the path to your downloaded file.

```sh
npm ci
node --experimental-strip-types scripts/verify-launch-plan.mjs proof.json
```

Look for `"planSignatureVerified": true` in the output. The verifier also checks the key registration signature for a regular wallet. For a smart contract wallet, it identifies the network where the ERC-1271 registration check must be made. Verification uses the exported proof and public key. Keep your encrypted signing key file and passphrase private. [View the verifier](scripts/verify-launch-plan.mjs).

## Explore a token

Open the launch board, filter by launchpad, and select a token. Where data is available, its page shows price history, market cap, fees, and buys and sells with links to the underlying transactions. You can browse without signing in. To trade on a supported route, connect your wallet, review a quote and confirm the swap. [Browse the launch board](https://www.elysio.io/launches).

On Elysio’s native bonding curve, the creator sets the buy and sell fees at launch. Of the fees collected, 80% accrues to the buyback treasury and 20% to the token creator. A treasury payout transfers HYPE. A completed buyback and burn of $ELYSIO can be verified through their separate on-chain transactions.

## Build with Elysio

Indexers can discover native Elysio markets from the public launchpad manifest. It lists the network, factory status, contract interfaces and events used to follow launches and swaps. [Open the integration manifest](https://www.elysio.io/api/elysio/launchpad).
