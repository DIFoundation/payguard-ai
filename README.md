# PayGuard AI

**Verify Before You Pay.** A payment firewall for stablecoin payments: for people, and for the AI agents
that pay on their behalf. Built on QDay Aevum for the Aevum Builder Challenge.

> A recipient signs the exact payment they expect. The blockchain refuses to settle anything else.
> An AI agent can pay invoices for you, but only requests the recipient signed, only up to limits you set
> on-chain, and only until you revoke it. A prompt-injected agent still cannot redirect your money.

## The problem

Stablecoin payments are irreversible and pseudonymous. One wrong address, one edited invoice, or one
hijacked AI agent moves money permanently. Banks answer this with *Confirmation of Payee*. On-chain, most
tools either warn in a UI (which can be bypassed) or hand an agent a key or a large allowance and hope.

## What PayGuard does differently

| | |
|---|---|
| **Verified Payment Requests** | The recipient signs an EIP-712 request binding recipient, payer, chain, token, amount, reference, purpose, expiry and a single-use nonce. |
| **On-chain enforcement** | `PayGuardSettlement` re-verifies that signature inside the transaction. Change any field and the payment reverts. This is not a UI warning. |
| **Agent mode** | An owner grants an agent a scoped permission: one token, a per-payment cap, a rolling 24h cap, an expiry (max 30 days), optional registered-recipients-only, and instant revocation. Above the cap the agent must ask the human. |
| **Deterministic risk engine** | A versioned, non-LLM ruleset explains every finding with its evidence and recommended action. AI never decides risk. |
| **Payment links and QR codes** | The signed request is packed into a ~290-character link. It lives in the URL fragment (never sent to a server). No copy-pasting JSON. |
| **Inbox delivery (optional)** | A recipient can publish a signed request on-chain. It appears in the payer's New Payment page (if it names a payer), or on an opt-in public board. Unknown senders are collapsed like a spam folder. An agent can then clear the invoices that fit its policy. |
| **Audit trail** | Every grant, revocation and payment is an on-chain event, read straight from the chain. No database. |

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (Next.js, no backend, no database)"]
    UI["Pages: Request / New Payment / Verify / Agent"]
    SIG["EIP-712 signing + verification"]
    RISK["Deterministic risk engine"]
    FLOW["Settlement + agent flows"]
  end
  subgraph Chain["QDay Aevum Testnet (chain 44005)"]
    SET["PayGuardSettlement"]
    REG["PayGuardRegistry"]
    TOK["tUSD8 (ERC-20)"]
  end
  AI["/api/assistant (server)"] --> GEM["Gemini API"]
  UI --> SIG --> RISK --> FLOW
  FLOW -->|"approve exact amount, settle, settleAsAgent"| SET
  SET -->|"isRegistered"| REG
  INB["PayGuardInbox (optional)"] -->|"checkRequest"| SET
  FLOW -.->|"publish request"| INB
  SET -->|"transferFrom payer to recipient"| TOK
  UI -.->|"draft only, no signing power"| AI
```

### Human payment

```mermaid
sequenceDiagram
  participant R as Recipient
  participant P as Payer
  participant S as PayGuardSettlement
  participant T as tUSD8
  R->>R: Sign PaymentRequest (EIP-712)
  R->>P: Share payment link or QR code
  P->>P: Verify signature, fields, registry, risk report
  P->>S: checkRequest (free read, explains any rejection)
  P->>T: approve(exact amount)
  P->>S: settle(request, signature)
  S->>S: Verify signature, chain, payer, expiry, nonce
  S->>T: transferFrom(payer, recipient, amount)
  S-->>P: PaymentSettled event, verified against the request
```

### Agent payment

```mermaid
flowchart TD
  A["Agent submits a recipient-signed request"] --> B{"Active policy and not expired?"}
  B -- no --> X["Revert: NoActivePolicy / PolicyExpired"]
  B -- yes --> C{"Token allowed?"}
  C -- no --> X2["Revert: TokenNotAllowed"]
  C -- yes --> D{"Amount within per-payment cap?"}
  D -- no --> H["Revert: ExceedsPerTxCap. Human must approve via settle"]
  D -- yes --> E{"Registered recipient (if required)?"}
  E -- no --> X3["Revert: RecipientNotRegistered"]
  E -- yes --> F{"Recipient signature valid for these exact fields?"}
  F -- no --> X4["Revert: InvalidSignature"]
  F -- yes --> G{"Within the rolling 24h cap?"}
  G -- no --> X5["Revert: ExceedsDailyCap"]
  G -- yes --> OK["transferFrom(owner, recipient). Emit PaymentSettled with the agent address"]
```

## Deployed on QDay Aevum Testnet (chain 44005)

| Contract | Address |
|---|---|
| PayGuardSettlement | `0x76B28d8A0e95dBF90eDE0cB4C709e6dE30b761C0` |
| PayGuardRegistry | `0x94766448920032f9Cb892e277731F77164512B66` |
| PayGuardInbox (optional) | *not deployed yet*: see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). The app hides inbox features until `NEXT_PUBLIC_PAYGUARD_INBOX` is set. |
| tUSD8 (existing token) | `0x456569838f1d43009A91ebA4263147Afd7233483` |

Explorer: https://explorer-test.qday.info. Deploy transactions and source-verification steps are in
[`docs/DEPLOYED.md`](docs/DEPLOYED.md). Live proof transactions are in
[`docs/LIVE_TRANSACTIONS.md`](docs/LIVE_TRANSACTIONS.md) (generated by `pnpm smoke`).

## Quick start

```bash
git clone --recurse-submodules <repo-url> && cd payguard-ai
cp .env.example .env.local        # fill in the values below
pnpm install
pnpm dev                          # http://localhost:3000
```

Connect a wallet on QDay Aevum Testnet. You need tQDAY for gas and tUSD8 to pay.

### Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | browser | Wallet connection (free at dashboard.reown.com) |
| `NEXT_PUBLIC_PAYGUARD_SETTLEMENT` | browser | Deployed `PayGuardSettlement` address. Required for protected payments and agent mode. |
| `NEXT_PUBLIC_PAYGUARD_REGISTRY` | browser | Deployed `PayGuardRegistry` address |
| `NEXT_PUBLIC_PAYGUARD_DEPLOY_BLOCK` | browser | First block the audit trail scans (default `4245204`) |
| `NEXT_PUBLIC_PAYGUARD_INBOX` | browser | Optional. Deployed `PayGuardInbox` address. Enables publishing and the inbox. |
| `NEXT_PUBLIC_PAYGUARD_INBOX_DEPLOY_BLOCK` | browser | Optional. Block the inbox was deployed in (defaults to the settlement block). |
| `NEXT_PUBLIC_QDAY_CHAIN_ID` / `_RPC_URL` / `_EXPLORER_URL` | browser | Network settings (defaults provided) |
| `NEXT_PUBLIC_TUSD8_ADDRESS` | browser | Token address (default provided) |
| `GEMINI_API_KEY` | **server only** | Enables `/api/assistant`. Never exposed to the browser. |
| `AI_MODEL` | **server only** | Optional. Leave empty and the assistant tries current Gemini models in order, so a retired model cannot break it. |
| `PRIVATE_KEY` | contracts only | Throwaway testnet key used by the deploy script |

## Try it

1. **Recipient:** *Create Request* → sign a 50 tUSD8 request → share the **payment link** or show the **QR code**
   (or use WhatsApp / email / the phone share sheet). The page shows live status: *Waiting → Paid*, and lets you cancel.
2. **Payer:** open the link (or scan the QR). The `/pay` page shows who you are paying and the amount, runs the
   verification and risk report, and then you authorize. PayGuard approves the exact amount, calls `settle`, and
   confirms the on-chain event before reporting success. You can also paste a link, a code, or the raw JSON into
   *New Payment*, and the form fills itself in.
3. **Tamper:** change one character of the link. It either fails to decode or the contract rejects it
   (every single-bit change of a link was tested against the contract).
4. **Inbox (optional):** on the Request page, *Publish to inbox* delivers the request on-chain. The payer sees it under
   *Payment requests* in New Payment (or on the *Public* tab if it names no payer). In *Agent*, the **Agent inbox** lists
   invoices addressed to you and lets the agent pay every one that fits its policy.
5. **Agent:** open *Agent* → generate the demo agent → grant 100 per payment / 300 per 24h → paste a signed
   request → *Agent: pay this request*. Try 150 (the agent is blocked and you approve), run the
   *Compromised-agent demo*, then revoke and try again. Full script: [`docs/AGENT_MODE.md`](docs/AGENT_MODE.md).

## Tests

| Suite | Command | Result |
|---|---|---|
| Contracts (unit, fuzz, invariants) | `cd contracts && forge test` | 66 passing |
| Frontend (risk engine, EIP-712, settlement and agent flows) | `pnpm test` | 263 passing |
| Types and lint | `pnpm typecheck && pnpm lint` | clean |
| Live end-to-end smoke test | `pnpm smoke` | 18 steps (verified on a local chain; run it on Aevum to produce `docs/LIVE_TRANSACTIONS.md`) |

Two tests pin the TypeScript and Solidity implementations to the same EIP-712 digest, so the two sides can
never silently drift apart. See [`docs/TESTING.md`](docs/TESTING.md).

## Integration with QDay

- Runs on Aevum Testnet (chain 44005) and settles real tUSD8 transfers.
- Two deployed contracts (plus an optional third, the inbox), EVM target `paris` for compatibility.
- Not integrated: ERC-8004, ERC-4337 and x402. We could not confirm deployed Aevum endpoints for these and did
  not invent any. `PayGuardSettlement`'s scoped, expiring, revocable policy is the equivalent of a session key
  without needing a smart-account stack.
- QDay is a post-quantum network, but PayGuard's signatures are standard ECDSA/EIP-712. We make **no**
  quantum-safety claim. See the roadmap.

## Security and limitations

- Testnet software. **Not audited.** Do not use with real funds.
- A valid signature proves wallet control and agreement to the details. It does not prove legal identity or
  legitimacy. Registry registration is opt-in evidence only.
- The 24h cap is a fixed window that starts at the first spend, so two adjacent windows could allow up to 2x
  the cap around a boundary.
- The demo agent key lives in browser memory for presentation only. A real agent is a separate service.
- The UI's signature check recovers a plain ECDSA signer. The contract also accepts ERC-1271 smart-wallet recipients.
- The AI assistant prepares drafts and explains findings. It cannot sign or send, and it cannot override the risk engine.

Details: [`docs/SECURITY.md`](docs/SECURITY.md).

## Business model and roadmap

*These are plans, not shipped features.*

- **Who it is for:** freelancers and merchants who invoice in stablecoins, finance teams verifying vendor
  wallets, and platforms that give AI agents payment authority.
- **Revenue paths:** verified-merchant profiles and invoicing tools for recipients; a policy and audit API and
  hosted agent runner for agent platforms; an optional protocol fee in a future settlement version.
- **Next:** ERC-8004 agent identity and reputation once Aevum deployments are confirmed; smart-account session
  keys; an event indexer for richer history; post-quantum signature schemes when the network exposes them;
  independent audit before any mainnet use.

## Repository layout

```
src/app/          routes: dashboard, new-payment, verify, request, agent, assistant, history, register, settings, public pages
src/features/     payments, agent, inbox, history, recipients, verification, risk, assistant, wallet
src/lib/          blockchain (ABIs, settlement flow), agent (policy, agent flow), signatures, risk-engine, storage
contracts/        PayGuardRegistry + PayGuardSettlement, Foundry tests, deploy script
scripts/          smoke-test.mjs (live end-to-end proof), export-abi.mjs
docs/             architecture, contract spec, security, testing, deployment, agent mode, submission
```

## Documentation

[Architecture](docs/SYSTEM_ARCHITECTURE.md) · [Contract spec](docs/SMART_CONTRACT_SPEC.md) ·
[Agent mode](docs/AGENT_MODE.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) ·
[Deployment](docs/DEPLOYMENT.md) · [Deployed addresses](docs/DEPLOYED.md) ·
[Submission summary](docs/HACKATHON_SUBMISSION.md)
