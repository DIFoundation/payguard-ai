# Testing

## Commands

```bash
pnpm test                        # Vitest (263 tests)
pnpm typecheck                   # tsc --noEmit   (run `pnpm exec next typegen` once first)
pnpm lint                        # ESLint
pnpm build                       # production build
cd contracts && forge test       # Foundry (66 tests)
pnpm smoke                       # live end-to-end test against deployed contracts
```

## Smart contracts (Foundry, 66 tests)

`contracts/test/PayGuardSettlement.t.sol` (41 tests) and `PayGuardRegistry.t.sol` (7 tests).

- **Human settlement:** happy path (balances, receipt, event), payer-bound requests, wrong payer, expiry (including the exact boundary), wrong chain, replay, wrong-key and garbage signatures, zero amount, self-payment, zero recipient, no allowance, insufficient balance.
- **Hostile tokens:** fee-on-transfer token reverts; a token that re-enters `settle` is blocked and the recipient is paid exactly once.
- **ERC-1271:** a smart-wallet recipient works, and a wrong signer is rejected.
- **Recipient cancel:** blocks payment, and only affects the caller's own nonces.
- **Pre-flight:** `checkRequest` returns the right status for ok, tampered and expired.
- **Tamper fuzz (512 runs):** mutating **any** of the nine signed fields after signing makes `settle` revert and moves no funds.
- **Agent policy:** happy path, no policy, cannot spend another owner's funds, expired policy, per-payment cap (and the human can still approve the same request), daily cap accumulation and 24h reset, token allowlist, registered-only (including after the recipient revokes), instant revoke, cannot redirect funds, payer-bound to someone else, allowance as ceiling.
- **Policy validation:** every invalid combination reverts `InvalidPolicy`.
- **Invariants:** the settlement contract never holds tokens, and the recipient receives exactly what was settled, across random sequences including replays.
- **Cross-language vector:** the contract's EIP-712 digest for a fixed request equals the digest computed by viem.

- **PayGuardInbox (18):** publishing an addressed and a public request emits every field a payer needs; only the recipient can publish; invalid requests are rejected with the reason (tampered or foreign signature, expired, wrong chain, already paid, cancelled, zero amount, self payer); the 64-byte and 140-byte text limits are exact and count bytes (36 emoji are too long); an ERC-1271 recipient can publish; publishing does not change settlement state and the request can still be paid; a tamper fuzz over eight signed fields; and a gas ceiling.

## Frontend (Vitest, 263 tests)

- **EIP-712 (13):** sign and recover; every protected field breaks recovery; different contract breaks recovery; strict decoding of malformed input; the Solidity digest vector.
- **Risk engine (13):** each rule and its severity, including unoverridable critical findings and "missing information is not negative evidence".
- **Human settlement flow (14):** exact-amount approval, approval skipped when sufficient, every pre-flight rejection mapped to a plain-language message, digest-drift guard, failed approval, reverted settle, missing or mismatched `PaymentSettled` event.
- **Agent policy mirror and form validation (24):** every block reason and its order, window rollover, 30-day expiry bound.
- **Payment links (47):**
  - *Compact codec (18):* a request packs into ~200 bytes (a ~290-character link). 300 random requests round-trip exactly; every truncation of a valid code is rejected; a decoded request still verifies against its real signature; a corrupted character either fails to decode or yields a different request; only the canonical encoding is accepted (padding bits and non-minimal numbers are rejected, so no two strings mean the same request); odd URL schemes, invalid UTF-8, a zero chain id and out-of-range amounts are rejected; links, fragments, bare codes and the old JSON are all accepted.
  - *Request status (7):* open, paid, cancelled and expired, including the exact expiry second and "paid stays paid".
  - *`/pay` page (5)* and *Share panel (17)* (React Testing Library): the link shown can be pasted back into the app and recovers the exact request; the QR code renders; copy, WhatsApp and email work; status labels; Cancel appears only for the recipient while the request is open and calls `cancelRequest` with the right nonce.
  - Verified once against a real contract on a local chain: a decoded link settles on-chain and the status flips open to paid; a cancelled request is refused; and **every single-bit flip across all 195 bytes of a link** was either undecodable or reverted by the contract.
- **Inbox (63):**
  - *Pure logic (16 + 11):* rebuilding the exact signed request from an event so its signature still verifies, de-duplication by request hash, sender tiers (saved, registered, unverified), ordering and grouping, and the agent's batch plan (daily budget spent soonest-expiry first, per-payment cap, registered-only using the real registry status, revoked and expired policies, spending already done today).
  - *Components (React Testing Library):* the inbox panel (trusted rows, unverified senders collapsed behind a warning, closed requests hidden, the public board loads only when opened, empty and error states, nothing renders when the inbox is not configured); the Publish option (shown only to the recipient of an open request, a clear privacy warning, a free simulation first so a rejection costs no gas, the Solidity field names, text-limit handling); and the agent inbox card (pays only eligible invoices in order, one failure does not stop the others, "Pay as owner" only where the owner can override).
  - *Errors:* inbox rejections are explained with the real reason, using real viem error objects.
  - *Guard:* every log reader asks for a fresh block number.
  - **Verified against real contracts on a local chain**, with the real `useInbox` hook: addressed requests reach only their payer, public requests never leak into addressed lists and vice versa, paid and cancelled statuses are right, unicode text and signatures survive the round trip through an event, a request rebuilt from an event settles on-chain, a refresh scans only new blocks, and real reverts produce plain-language messages. This run also caught a bug (a cached block number made a refresh right after publishing miss the new event), now fixed everywhere.
- **AI assistant (58):** the Gemini wrapper against a mocked API (model fallback when a model is retired, rejected key, rate limit, timeout, malformed or fenced JSON, thought parts skipped), the API route (missing key, invalid input, schema validation, the key never appears in a response, the verification summary is forwarded as data), the draft guard (an address the AI invented is dropped, a changed amount is flagged, a non-tUSD8 token is flagged, a message with two addresses is flagged), the verification-summary builder, and query-parameter sanitising for the "open as payment draft" handoff (including rejecting, not truncating, an over-long address).
- **History (7):** merging sent and received `PaymentSettled` events, agent labeling, ordering and de-duplication. Verified once against real events from a local chain, from both the payer's and the recipient's side.
- **Audit trail (14):** row building and labeling (human vs agent payments, grants, revocations, ordering, missing fields), an in-memory agent session that never touches browser storage, and a log fetcher that halves the block range when an RPC rejects it. Verified once against real events from a local chain with the RPC capped at 7 blocks per query.
- **Agent flow (10):** pays inside policy, blocked above cap with escalation, blocked after revoke, registered-only, low allowance, pre-flight rejection, wrong agent in the event, reverted tx, and the tamper simulations.

## Live smoke test (`pnpm smoke`)

`scripts/smoke-test.mjs` runs 18 steps against deployed contracts, using its own self-contained ABI (so it also
confirms the deployed contract matches the app's ABI). It asserts every expected rejection by exact error name and
writes `docs/LIVE_TRANSACTIONS.md`. It has been verified end to end against a local Foundry node; run it on Aevum to
produce the public proof. It needs one wallet (`PAYER_KEY`) holding about 2 tUSD8 and a little gas. It generates and funds its own recipient and agent wallets, and the recipient returns the tokens at the end, so the run costs nothing net. Use a throwaway testnet key; see `scripts/smoke.env.example`.

## Manual checks before a demo

1. A signed request verifies; an edited one is refused (UI and contract).
2. Human payment confirms with a matching on-chain event.
3. Agent pays inside policy; blocked above cap and approvable by the owner; blocked after revoke.
4. The audit trail lists grants, revocations and payments.
5. Wallet works at mobile width.

Playwright browser tests are not implemented (wallet interactions need a browser wallet provider). The
deterministic and on-chain layers are covered by the suites above.
