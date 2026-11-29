# Deployment

## Contracts (QDay Aevum Testnet)

```bash
cd contracts
forge install OpenZeppelin/openzeppelin-contracts@v5.1.0   # tested version; newer releases need a newer solc
forge build && forge test

export PRIVATE_KEY=0x...        # throwaway testnet key with tQDAY
forge script script/DeployPayGuard.s.sol --rpc-url https://rpc-test.qday.info --broadcast
```

The script deploys `PayGuardRegistry`, then `PayGuardSettlement(registry)`, and prints both addresses. Record
them in `docs/DEPLOYED.md`. Verification commands are there too.

Refresh the frontend ABI after any contract change:

```bash
cd contracts && forge build && cd .. && node scripts/export-abi.mjs
```

A redeploy changes the settlement address, which is bound into every signature. Requests signed for an old
deployment are rejected by design.

## Frontend (Vercel)

```bash
pnpm install
pnpm build
vercel deploy        # or connect the GitHub repo in the Vercel dashboard
```

| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_APP_URL` | production URL |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | **required** for wallet connect |
| `NEXT_PUBLIC_PAYGUARD_SETTLEMENT` | **required** for protected payments and agent mode |
| `NEXT_PUBLIC_PAYGUARD_REGISTRY` | recommended |
| `NEXT_PUBLIC_PAYGUARD_DEPLOY_BLOCK` | audit trail start block (default `4245204`) |
| `NEXT_PUBLIC_QDAY_*`, `NEXT_PUBLIC_TUSD8_ADDRESS` | defaults provided |
| `GEMINI_API_KEY` | server-only; enables `/api/assistant` |
| `AI_MODEL` | optional; leave empty to try current Gemini models in order. A retired name (e.g. `gemini-2.0-flash`) is skipped automatically |

`NEXT_PUBLIC_*` values are baked in at build time, so redeploy after changing them.

## Live proof

```bash
cp scripts/smoke.env.example .env.smoke    # fill in throwaway testnet keys
pnpm smoke                                 # writes docs/LIVE_TRANSACTIONS.md
```

Commit the generated file so judges can click through to the explorer.

## Pre-demo checklist

- [ ] `pnpm typecheck && pnpm lint && pnpm test` pass; `forge test` passes.
- [ ] `pnpm build` passes.
- [ ] Wallet connects and switches to chain 44005; tUSD8 and tQDAY balances render.
- [ ] A signed request verifies and pays; an edited one is refused.
- [ ] Agent mode: grant, pay, escalate, attack, revoke.
- [ ] `docs/LIVE_TRANSACTIONS.md` is generated and its links open.
- [ ] `GEMINI_API_KEY` set if demoing the assistant.
