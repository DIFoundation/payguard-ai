import type { Address } from "viem";
import { addPaymentRecord } from "@/lib/storage/local";
import type { SignedPaymentRequest } from "@/types";

/** Keep a local note (purpose, reference) so History can label an on-chain settlement payment. */
export function rememberSettlement(
  request: SignedPaymentRequest,
  owner: Address,
  txHash: string,
  requestHash: string,
): void {
  addPaymentRecord({
    id: crypto.randomUUID(),
    kind: "confirmed",
    recipient: request.recipient,
    payer: owner,
    amount: request.amount,
    token: request.token,
    purpose: request.purpose,
    reference: request.reference,
    requestNonce: request.nonce,
    requestHash,
    txHash,
    settledVia: "settlement",
    createdAt: Date.now(),
    confirmedAt: Date.now(),
  });
}
