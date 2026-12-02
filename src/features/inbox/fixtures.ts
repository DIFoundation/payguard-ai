import type { Address, Hex } from "viem";
import type { InboxItem } from "./inboxItems";
import type { SignedPaymentRequest } from "@/types";

/** Plain (unsigned) fixtures for UI tests: the components only display these fields. */
export function fixtureRequest(over: Partial<SignedPaymentRequest> = {}): SignedPaymentRequest {
  return {
    recipient: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    payer: "0x0000000000000000000000000000000000000000",
    chainId: 44005,
    token: "0x456569838f1d43009A91ebA4263147Afd7233483",
    amount: "10000000",
    reference: "INV-1",
    purpose: "Logo design",
    expiresAt: "4102444800", // year 2100
    nonce: `0x${"ab".repeat(32)}`,
    verifyingContract: "0x76B28d8A0e95dBF90eDE0cB4C709e6dE30b761C0",
    signature: "0x1234",
    signer: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    ...over,
  };
}

let n = 0;
export function fixtureItem(
  over: Omit<Partial<InboxItem>, "request"> & { request?: Partial<SignedPaymentRequest> } = {},
): InboxItem {
  n += 1;
  const { request, ...rest } = over;
  return {
    requestHash: `0x${n.toString(16).padStart(64, "0")}` as Hex,
    request: fixtureRequest({ nonce: `0x${n.toString(16).padStart(64, "0")}`, ...request }),
    state: "open",
    tier: "registered",
    registered: true,
    block: BigInt(n),
    txHash: `0x${(n + 5000).toString(16).padStart(64, "0")}` as Hex,
    ...rest,
  };
}

export const OWNER = "0x1111111111111111111111111111111111111111" as Address;
