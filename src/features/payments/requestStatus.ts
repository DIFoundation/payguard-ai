export type RequestState = "open" | "paid" | "cancelled" | "expired";

/**
 * Where a payment request stands, derived only from on-chain facts that PayGuardSettlement already keeps:
 *  - `paid`:     a receipt exists for the request digest
 *  - `consumed`: the (recipient, nonce) pair is used up. A paid request consumes its nonce, so a consumed
 *                request that is NOT paid was cancelled by the recipient.
 *  - expiry:     the contract rejects a request once block time passes `expiresAt`.
 * Paid wins over everything: a payment that landed before expiry stays paid forever.
 */
export function requestState(input: {
  paid: boolean;
  consumed: boolean;
  expiresAt: bigint;
  nowSec: bigint;
}): RequestState {
  if (input.paid) return "paid";
  if (input.consumed) return "cancelled";
  if (input.nowSec > input.expiresAt) return "expired";
  return "open";
}

export const STATE_LABEL: Record<RequestState, string> = {
  open: "Waiting for payment",
  paid: "Paid",
  cancelled: "Cancelled",
  expired: "Expired",
};
