# Technical Research Notes

## QDay Aevum Testnet (verified 2026-11-25)

- Chain ID: `44005` (`0xABE5`) — confirmed via `eth_chainId` against `https://rpc-test.qday.info`.
- tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` — `symbol()` returns `tUSD8`,
  `decimals()` = 6. Standard ERC-20 `transfer`/`balanceOf` interface.
- Explorer: `https://explorer-test.qday.info`.

## EIP-712 payment requests

- Domain: `{ name: "PayGuard", version: "1", chainId, verifyingContract }`. The `verifyingContract` is the
  `PayGuardSettlement` address, so a signature is valid for exactly one chain **and** one deployment. (An early
  prototype omitted `verifyingContract`; that was changed when on-chain settlement was added, and the contract
  now builds the domain with OpenZeppelin `EIP712`.) The request payload also carries `chainId`.
- `PaymentRequest` fields are all value types (`address`, `uint256`, `string`, `bytes32`),
  hashed per EIP-712; `eth_signTypedData_v4` in wallets, `recoverTypedDataAddress` in viem.
- `nonce` is a random bytes32 per request → replay resistance; `expiresAt` bounds validity.
- Strings (`reference`, `purpose`) are part of the signed payload — free-form but tamper-evident.

## Why a registry contract

On-chain registration gives payers a cheap, trust-minimized "opted-in recipient" signal that the
recipient controls the wallet (they paid gas to register). It deliberately stores no PII.

## Settlement: from a plain transfer to a settlement contract

The first design used a plain ERC-20 `transfer`: simplest path, no approvals, no custom contract risk. It was
replaced because **a UI-only check can be bypassed**: a modified frontend could send funds anywhere, and nothing
on-chain tied the payment to what the recipient signed.

`PayGuardSettlement` re-verifies the recipient's EIP-712 signature inside the transaction and then calls
`transferFrom(payer, recipient, amount)`. Trade-offs we accepted:

- The payer approves the **exact** amount first (a second wallet prompt), never an unlimited allowance.
- One more contract in the trust base (unaudited, no custody, no admin, no upgrade path).
- In return: any altered field reverts on-chain, replays are blocked by single-use nonces, and agent permissions
  (caps, expiry, revocation) can be enforced by the same contract.

A plain `transfer` still exists as a clearly-labelled **unprotected** fallback when no signed request is provided.

## Why an inbox that emits events instead of storing requests

`PayGuardInbox` delivers signed requests through an event. A request is about 600 bytes, so storage would cost
roughly 20 to 30 times more gas, and nothing on-chain needs to read it back. Paid and cancelled status already lives
in `PayGuardSettlement`. Readers filter the log by the indexed `payer`. Only the signer can publish, which makes
spam cost gas. Publishing is public and permanent, so it is opt-in; the payment link remains the private option.

## AI integration choice

- Gemini via a single Next.js route handler; `responseMimeType: application/json` + Zod validation
  on both request and response.
- Model: `AI_MODEL` env, optional. When empty, current Gemini models are tried in order. `gemini-2.0-flash` has been retired by Google, so the default must not depend on a single model name.
- The endpoint has no signing/payment capability — it only returns draft fields.

## Optional integrations (investigated, deferred)

- **ERC-8004 / ERC-4337 / x402:** not integrated. No verified Aevum deployments/configs were
  confirmed during the build window; per project rules they remain stretch goals and were not
  fabricated.

## Notable implementation details

- wagmi v3 + `@reown/appkit-adapter-wagmi` v2; `wagmiConfig = wagmiAdapter.wagmiConfig` +
  `QueryClientProvider` (wagmi v3 requires react-query).
- Next.js 16 Cache Components: `Date.now()`/`crypto.getRandomValues()` are disallowed during
  prerender — client-only values are sourced via mount-time effects.
- Amounts are always `uint256` base-unit strings / `bigint`; display uses `formatUnits`.
- viem caches `getBlockNumber()` for about 4 seconds. Anything that reloads logs right after a transaction must ask
  for a fresh block (`cacheTime: 0`), otherwise it misses the event it just caused. A test guards this.
- `eth_getLogs` range limits are RPC-specific. Log readers halve the block range automatically when a query is
  rejected, and the smoke test measures what the Aevum RPC accepts.
- `next build` type-checks test files too, so test code must be type-correct (including the jest-dom matcher types).
