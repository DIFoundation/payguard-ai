# System Architecture

PayGuard AI is **frontend-first**: no database, no auth system, no custom backend. The only server-side code is
a thin Next.js route that proxies the Gemini API. Everything that must be trustworthy happens on-chain.

```mermaid
flowchart LR
  subgraph Browser["Browser"]
    UI["Pages"]
    SIG["src/lib/signatures<br/>EIP-712 build, recover, codec"]
    RISK["src/lib/risk-engine<br/>deterministic rules"]
    FLOW["src/lib/blockchain/settlePayment.ts<br/>src/lib/agent/*"]
    STORE["localStorage<br/>non-sensitive drafts and history"]
  end
  subgraph Chain["QDay Aevum Testnet (44005)"]
    SET["PayGuardSettlement"]
    REG["PayGuardRegistry"]
    TOK["tUSD8"]
  end
  UI --> SIG --> RISK --> FLOW
  FLOW --> SET
  SET --> REG
  SET --> TOK
  UI --> STORE
  UI -->|"POST /api/assistant"| API["Next.js route"] --> GEM["Gemini (server-side key)"]
```

## Trust boundaries

| Layer | Trusted for | Not trusted for |
|---|---|---|
| **PayGuardSettlement (chain)** | Final enforcement: signature, chain, payer, expiry, nonce, policy, caps | Nothing else needs trust |
| **Risk engine (browser)** | Explaining findings before the user acts | Enforcement (the contract is the authority) |
| **AI assistant** | Drafting and explaining | Deciding risk, signing, sending |
| **localStorage** | Convenience only | Evidence of anything. Registration, balances and receipts are re-read from chain. |

## Payment request lifecycle

1. **Create.** The recipient signs a `PaymentRequest` (`recipient, payer, chainId, token, amount, reference,
   purpose, expiresAt, nonce`). The EIP-712 domain is `PayGuard / 1 / chainId / verifyingContract`, so a
   signature is valid for exactly one chain and one settlement deployment.
2. **Encode.** `{ v: 2, ...fields, verifyingContract, signature, signer }` as portable JSON. Decoding is strict:
   malformed amounts, nonces or addresses are rejected before they can reach a contract call.
3. **Verify (payer side).** Recover the signer and compare it to the recipient. Check chain, token, expiry and
   payer. Read registry status and `eth_getCode`. Compare the draft with the request. A request signed for a
   different settlement contract fails verification.
4. **Risk.** All facts feed `evaluateRisk()`, which returns findings and a recommendation. Critical mismatches
   cannot be overridden by positive signals.
5. **Pre-flight.** `PayGuardSettlement.checkRequest` is a free read that returns the exact reason the contract
   would reject. The app also confirms the contract's digest equals its own.
6. **Pay.** Approve the **exact** amount (only if the current allowance is lower), then `settle`.
7. **Confirm.** Wait for the receipt, then verify the `PaymentSettled` event matches the signed request. A
   transaction hash alone never marks a payment complete.

Without a signed request the app still allows a plain `transfer`. The review screen labels it **unprotected**,
and the `Transfer` event is verified against the receipt.

## Agent payment lifecycle

See `docs/AGENT_MODE.md`. In short: the owner calls `setPolicy` (and sets an allowance equal to the daily
budget). The agent calls `settleAsAgent`; the contract applies the policy and then runs the same signature
checks as a human payment. The app mirrors the policy checks client-side only to explain a block before gas is
spent.

## Key modules

| Path | Responsibility |
|---|---|
| `contracts/src/PayGuardSettlement.sol` | On-chain verification, settlement, agent policies, receipts |
| `contracts/src/PayGuardRegistry.sol` | Opt-in recipient registry |
| `src/lib/signatures/paymentRequest.ts` | EIP-712 types, digest, recover, strict codec |
| `src/lib/blockchain/settlePayment.ts` | Human settlement flow (pre-flight, approve, settle, verify event) |
| `src/lib/blockchain/settleDeps.ts` | Builds the chain and wallet dependencies for human and agent flows |
| `src/lib/agent/policy.ts` | Client-side mirror of the contract's policy checks, form validation |
| `src/lib/agent/agentSettle.ts` | Agent flow (policy, pre-flight, allowance, `settleAsAgent`, event verification) |
| `src/lib/risk-engine/engine.ts` | Deterministic ruleset (versioned) |
| `src/features/agent/*` | Agent page: permission card, runner, attack demo, audit trail |
| `src/app/api/assistant/route.ts` | Gemini proxy (key stays server-side) |
