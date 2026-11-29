# Live transactions

**Not generated yet.** This file is overwritten by the smoke test with real transaction hashes and explorer links.

```bash
cp scripts/smoke.env.example .env.smoke   # fill in PAYER_KEY (a throwaway TESTNET key)
pnpm smoke
```

It needs only about 2 tUSD8 and a little gas in the payer wallet; the tokens are returned at the end. The test runs 18 steps against the deployed contracts and asserts each expected rejection by its exact
error name: a human settlement, a replay, tampered amount and recipient, an expired request, an agent paying
inside its policy, an agent blocked above its cap, a compromised agent redirecting funds, and an agent blocked
after revocation. Rejected transactions are broadcast so the reverts are visible on the explorer.
