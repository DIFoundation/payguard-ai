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

### Optional: PayGuardInbox

The inbox is a separate contract that points at the settlement contract you already deployed. Deploying it does not change
`PayGuardSettlement`, so existing proof transactions stay valid.

```bash
cd contracts
export PRIVATE_KEY=0x...        # throwaway testnet key with tQDAY
export SETTLEMENT=0x76B28d8A0e95dBF90eDE0cB4C709e6dE30b761C0
forge script script/DeployPayGuardInbox.s.sol --rpc-url https://rpc-test.qday.info --broadcast
```

The script prints the inbox address and the deploy block. Set `NEXT_PUBLIC_PAYGUARD_INBOX` (and optionally
`NEXT_PUBLIC_PAYGUARD_INBOX_DEPLOY_BLOCK`), then redeploy the frontend. Until the variable is set the app hides every inbox feature.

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
| `NEXT_PUBLIC_PAYGUARD_INBOX` | optional; enables inbox publishing and the inbox lists |
| `NEXT_PUBLIC_PAYGUARD_INBOX_DEPLOY_BLOCK` | optional; defaults to the settlement block |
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
