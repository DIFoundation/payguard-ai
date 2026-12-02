# Smart Contract Specification

Solidity `0.8.28`, EVM target `paris`, OpenZeppelin Contracts `v5.1.0`. Built and tested with Foundry.
Neither contract holds funds, has an owner or admin role, or is upgradeable.

Deployed addresses: see `docs/DEPLOYED.md`.

---

## PayGuardSettlement

`contracts/src/PayGuardSettlement.sol`

Settles an ERC-20 payment **only** against a payment request the *recipient* signed with EIP-712. Changing any
signed field invalidates the signature, so the transfer reverts on-chain.

### EIP-712

- Domain: `name = "PayGuard"`, `version = "1"`, `chainId`, `verifyingContract = this`.
- Type: `PaymentRequest(address recipient,address payer,uint256 chainId,address token,uint256 amount,string reference,string purpose,uint256 expiresAt,bytes32 nonce)`.
- `payer == address(0)` means any payer. `reference` and `purpose` are hashed per EIP-712 (`keccak256(bytes(str))`).
- `reference` is a reserved word in Solidity, so the struct member is `paymentRef`. The signed type string still says `reference`.
- Signatures are checked with OpenZeppelin `SignatureChecker`, so both EOA (ECDSA) and smart-contract (ERC-1271) recipients work.

### Functions

| Function | Who | Behavior |
|---|---|---|
| `settle(request, signature)` | payer | Verifies the request with `msg.sender` as payer, then `transferFrom(payer, recipient, amount)` |
| `settleAsAgent(owner, request, signature)` | agent | Applies the owner's policy, then the same verification with `owner` as payer |
| `setPolicy(agent, token, perTxCap, dailyCap, expiry, registeredOnly)` | owner | Grants or replaces an agent permission. Bounds: non-zero agent (not self) and token, `0 < perTxCap <= dailyCap`, `now < expiry <= now + 30 days` |
| `revokeAgent(agent)` | owner | Deletes the policy and usage. Takes effect in the same block |
| `cancelRequest(nonce)` | recipient | Burns the caller's own nonce so an unpaid request can never be paid |
| `checkRequest(request, signature, payer)` | anyone (view) | Same checks as `settle`, returns a `Status` instead of reverting |
| `hashRequest(request)` | anyone (view) | The EIP-712 digest |
| `isPaid(requestHash)` | anyone (view) | Whether a receipt exists |

### Checks, in order

`settleAsAgent`: active policy → not expired → token allowed → `amount <= perTxCap` → registered recipient
(if required) → request checks → rolling 24h cap.

Request checks (shared): non-zero recipient and token, non-zero amount, recipient is not the payer → chain matches
`block.chainid` → not expired → payer matches (if bound) → nonce unused → valid recipient signature.

### Safety properties

- **Replay protection:** nonces are consumed per recipient, before the token call (checks-effects-interactions) and under `ReentrancyGuard`.
- **Exact accounting:** the recipient's balance change must equal `amount`, otherwise `TransferAmountMismatch` (blocks fee-on-transfer tokens).
- **Least privilege:** an agent can only pay requests the recipient already signed, only one token, only within caps, only until expiry. An agent can never approve tokens.
- **Allowance is a ceiling:** the owner's ERC-20 allowance bounds total exposure. The policy is the real control.
- **Rolling window:** the 24h cap is a fixed window starting at the first spend. Adjacent windows could allow up to 2x the cap around a boundary.

### Events and errors

Events: `PaymentSettled(requestHash, recipient, payer, agent, token, amount, paymentRef)`,
`RequestCancelled`, `PolicySet`, `PolicyRevoked`.

Errors: `RequestExpired`, `WrongChain`, `WrongPayer`, `InvalidRequest`, `NonceAlreadyUsed`,
`InvalidSignature`, `TransferAmountMismatch`, `NoActivePolicy`, `PolicyExpired`, `TokenNotAllowed`,
`ExceedsPerTxCap`, `ExceedsDailyCap`, `RecipientNotRegistered`, `InvalidPolicy`.

---

## PayGuardInbox (optional)

`contracts/src/PayGuardInbox.sol`. A public delivery channel for recipient-signed requests. It holds no funds, has
no owner or admin, and **stores nothing**: it checks a request and emits an event.

| Function | Who | Behavior |
|---|---|---|
| `publish(request, signature)` | the request's recipient | Reverts unless `msg.sender == recipient` (`NotRecipient`), the reference is at most 64 bytes and the purpose at most 140 bytes (`TextTooLong`), and `PayGuardSettlement.checkRequest` says the request could be paid right now (`RequestRejected(status)`: expired, wrong chain, cancelled, already paid or bad signature). Then emits `RequestPublished` |

`RequestPublished(requestHash indexed, recipient indexed, payer indexed, token, amount, expiresAt, nonce, paymentRef, purpose, signature)`
carries every signed field (`chainId` is implied: the settlement contract requires it to equal the current chain).
`payer == address(0)` means the request is open to anyone.

**Why events and not storage.** A request is about 600 bytes. Storing it would cost roughly 20 to 30 times more gas
than emitting it, and nothing on-chain needs to read it back. Paid and cancelled status already lives in
`PayGuardSettlement`, so nothing is duplicated. Readers filter the log by the indexed `payer`.

**Properties**
- Only the recipient can publish, so a spammer pays gas for every item and cannot forge someone else's request.
- Publishing does not change settlement state: the request stays payable, cancellable, and unconsumed.
- Publishing is **public and permanent**. Amount, purpose and payer are visible to everyone. Recipients who want
  privacy share the link or QR code instead. `cancelRequest` still stops a published request from being paid.
- The same request may be published more than once. Readers de-duplicate by request hash.
- It is a separate contract: deploying it does not touch `PayGuardSettlement` or its proof transactions.

## PayGuardRegistry

`contracts/src/PayGuardRegistry.sol`. A minimal opt-in registry of wallets that registered as PayGuard recipients.
Registration is **not** legal identity verification.

| Function | Access | Behavior |
|---|---|---|
| `registerRecipient(bytes32 profileHash)` | any wallet | Reverts `ZeroProfileHash` / `AlreadyRegistered`. Emits `RecipientRegistered` |
| `revokeRegistration()` | the registered wallet | Reverts `NotRegistered`. Emits `RecipientRegistrationRevoked` |
| `isRegistered(address)` | view | The `active` flag |
| `getRecipient(address)` | view | `(wallet, profileHash, registeredAt, active)` |

`profileHash` commits to off-chain metadata. No personal data is stored on-chain. Re-registration after revocation
is allowed.

---

## Deployment

```bash
cd contracts
forge install OpenZeppelin/openzeppelin-contracts@v5.1.0
forge build && forge test
PRIVATE_KEY=0x... forge script script/DeployPayGuard.s.sol \
  --rpc-url https://rpc-test.qday.info --broadcast
```

The script deploys the registry and then the settlement contract (constructor takes the registry address).
