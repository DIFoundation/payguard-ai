# Hackathon Submission: PayGuard AI

**Event:** QDay Aevum Builder Challenge #1
**Category:** Confirmation of Payee, extended to AI-agent payments
**Tagline:** Verify Before You Pay.

## The problem

Stablecoin payments are irreversible and pseudonymous. A wrong address, an edited invoice, or a hijacked AI
agent moves money permanently. Existing tools warn in a UI, which can be bypassed, or give an agent a key or
large allowance and hope.

## What we built

1. **Verified Payment Requests.** The recipient signs an EIP-712 request binding recipient, payer, chain, token,
   amount, reference, purpose, expiry and nonce.
2. **On-chain enforcement.** `PayGuardSettlement` re-verifies that signature in the transaction and settles only
   the exact request. Any altered field reverts. Single-use nonces stop replays, and recipients can cancel.
3. **Agent mode.** An owner grants an agent a scoped, expiring, revocable on-chain policy: one token,
   per-payment cap, 24-hour cap (a fixed window that starts at the first spend), optional registered-recipients-only. Above the cap the agent must ask the
   human. A prompt-injected agent still cannot redirect funds, because it can only submit requests the recipient
   signed.
4. **Deterministic risk engine** with explainable findings. AI drafts and explains; it never decides risk.
5. **On-chain audit trail:** grants, revocations and payments read from events, with no database.

## How it maps to the judging criteria

| Criterion | Where to look |
|---|---|
| UX and presentation | Responsive dark UI; plain-language errors for every contract revert; step-by-step payment status |
| Demo: clear, reliable, verifiable on-chain | `docs/LIVE_TRANSACTIONS.md` (from `pnpm smoke`); every step links to the explorer; failures are asserted by exact error name |
| Documentation | README with architecture diagrams, env vars, addresses, reproduction steps; `docs/` |
| Innovation | Recipient-signed requests enforced on-chain, plus agent policies. A payment firewall for AI agents |
| Technical quality and integration | EIP-712 + ERC-1271, nonces, reentrancy guard, exact-amount approvals, 66 Foundry tests (fuzz and invariants), 263 Vitest tests, cross-language digest tests |
| Real-world utility | Merchants and freelancers invoicing in stablecoins; finance teams; platforms giving agents payment authority |
| Safety, trust and controls | Least privilege, caps, expiry, instant revoke, human approval above limits, audit trail, no custody, no admin keys |

## Demo script (about 5 minutes)

1. Recipient signs a 50 tUSD8 request and shows the **QR code**. The payer scans it, sees the verification and risk report, and pays. The recipient's screen flips from *Waiting* to *Paid*. Show the explorer link.
2. Change one character of the link. It is rejected (it fails to decode, or the contract reverts it).
3. Open *Agent*. Grant the agent 100 per payment and 300 per 24h. The agent pays a 50 request.
4. A 150 request: the agent is blocked and the owner approves.
5. Run the *Compromised-agent demo* and show the rejected transaction on the explorer.
6. Revoke the agent. It can no longer pay. Show the audit trail.

## Real vs. not done

- **Real:** both contracts deployed on Aevum; full human and agent payment flows; risk engine; AI assistant proxy; audit trail; test suites.
- **Not integrated:** ERC-8004, ERC-4337, x402. We could not confirm deployed Aevum endpoints and did not invent any.
- **Not claimed:** quantum resistance (signatures are standard ECDSA), an independent audit, or identity verification.
- **Gaps:** no Playwright browser tests; the 24h cap is a fixed window; the demo agent key lives in browser memory for presentation.

## Business model and roadmap

Plans, not shipped features. Verified-merchant profiles and invoicing tools for recipients; a policy and audit API
plus hosted agent runner for agent platforms; an optional protocol fee in a future settlement version. Next:
ERC-8004 agent identity and reputation, smart-account session keys, an event indexer, post-quantum signature
schemes when available, and an independent audit before any mainnet use.

## Links

- Contracts and addresses: `docs/DEPLOYED.md`, `docs/SMART_CONTRACT_SPEC.md`
- Agent mode design and demo: `docs/AGENT_MODE.md`
- Live proof: `docs/LIVE_TRANSACTIONS.md`
