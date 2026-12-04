# Security

## Threat model

PayGuard protects against **payment-detail tampering**, **recipient deception**, **replay**, and
**over-powered or hijacked AI agents** for stablecoin payments. It does not prove legal identity or off-chain
legitimacy.

| Threat | Control |
|---|---|
| Invoice or request edited after the recipient signed it | EIP-712 signature over every field, re-verified **on-chain** by `settle` |
| Request replayed, or paid twice | Single-use nonce per recipient. Recipients can `cancelRequest` |
| Request reused on another chain or another deployment | Domain binds `chainId` and `verifyingContract`; `chainId` is also in the message |
| Request paid by the wrong party | Optional `payer` binding, enforced on-chain |
| Prompt-injected or compromised agent redirects funds | Agent can only submit requests the recipient signed. Redirecting invalidates the signature |
| Agent overspends or runs forever | Per-payment cap, 24-hour cap (fixed window from the first spend), expiry (max 30 days), instant `revokeAgent`, exact-amount allowance ceiling |
| Agent pays an unknown recipient | Optional registered-recipients-only policy |
| Fee-on-transfer or odd tokens | Recipient balance delta must equal the amount, otherwise revert |
| Reentrancy | `ReentrancyGuard`, nonce consumed before the token call |
| Declaring success from a transaction hash | Success requires a successful receipt **and** a matching on-chain event |
| Dangerous standing allowances | Only the exact amount is approved, and only if the current allowance is lower |
| Frontend and contract disagreeing on the signed message | Tests pin both to the same EIP-712 digest. The app also compares the contract's digest before sending |
| Spam or phishing through the inbox (anyone can publish a request addressed to you) | Only the signer can publish, so every item costs the spammer gas. The app verifies every request again before paying. Senders are tiered (saved contact, registered, unverified) and **unverified senders are collapsed** with a warning. The public board shows registered recipients only unless you opt in |
| Publishing leaks payment details | Publishing is opt-in per request, labelled **public and permanent**, and the link or QR code remains the private default |
| Oversized or malicious text in a published request | The inbox caps the reference at 64 bytes and the purpose at 140 bytes; the UI renders text as plain text |
| A forged request in the inbox | The inbox calls `checkRequest`, so only validly signed, unexpired, unconsumed requests are published. The app verifies again |
| Secrets leaking to the browser | `GEMINI_API_KEY` is server-only. The assistant has no signing or payment capability |

## What the contracts do not do

- They hold no funds, and have no owner, admin, pause, or upgrade path.
- They never move tokens without the payer's allowance **and** the recipient's signature.
- An agent can never call `approve` for anyone.

## Honest limitations

- **Unaudited.** The contracts have unit, fuzz and invariant tests and a live smoke test, but no
  independent audit. Do not use with real funds.
- A valid signature proves wallet control and agreement at signing time, not who is behind the wallet.
- Registry registration is opt-in evidence only. Unregistered does not mean malicious.
- The 24h cap is a fixed window, so adjacent windows could total up to 2x the cap around the boundary.
- The demo agent's key lives in browser memory for presentation only. A production agent runs as its own service.
- An agent can be wrong about *what* to pay. The controls bound the damage (caps, expiry, signed requests only)
  but do not judge whether an invoice is a good idea.
- The UI recovers a plain ECDSA signer; the contract also supports ERC-1271 recipients.
- Allowance can still be consumed by a human `settle` call. It is a ceiling for exposure, not a rule for the agent.
- Signatures are ECDSA. No post-quantum security is claimed.
- Sender tiers are heuristics, not identity. "Registered" means the wallet opted into the registry, and "saved" means you saved it. Neither proves who is behind the wallet.
- Anyone can publish a public request pretending to be a business. The public board is opt-in, prefers registered recipients, and every payment still shows the full recipient address before you pay.
- A request published on-chain cannot be un-published. Cancelling it only stops it from being paid.

## Reporting

This is a hackathon project. Open an issue on the repository for any concern.
