import type { Address, Hex } from "viem";
import { requestState, type RequestState } from "@/features/payments/requestStatus";
import {
  WINDOW_SECONDS,
  previewAgentPayment,
  type AgentPolicy,
  type AgentPreview,
  type AgentUsage,
} from "@/lib/agent/policy";
import type { SignedPaymentRequest } from "@/types";

/** A decoded `PayGuardInbox.RequestPublished` event. */
export interface PublishedLog {
  transactionHash: Hex;
  logIndex: number;
  blockNumber: bigint;
  args: {
    requestHash?: Hex;
    recipient?: Address;
    payer?: Address;
    token?: Address;
    amount?: bigint;
    expiresAt?: bigint;
    nonce?: Hex;
    paymentRef?: string;
    purpose?: string;
    signature?: Hex;
  };
}

export type SenderTier = "saved" | "registered" | "unverified";

export interface InboxItem {
  requestHash: Hex;
  request: SignedPaymentRequest;
  state: RequestState;
  /** Display grouping. "saved" wins over "registered" when both are true. */
  tier: SenderTier;
  /** Real PayGuardRegistry status. Kept separate because a saved contact can also be registered. */
  registered: boolean;
  block: bigint;
  txHash: Hex;
}

/**
 * Rebuild the full signed request from a published event. The event carries every signed field except
 * `chainId`, which the inbox requires to equal the chain it runs on. Returns null if anything is missing.
 */
export function requestFromLog(
  log: PublishedLog,
  ctx: { chainId: number; verifyingContract: Address },
): SignedPaymentRequest | null {
  const a = log.args;
  if (
    !a.recipient || !a.payer || !a.token || a.amount === undefined || a.expiresAt === undefined ||
    !a.nonce || a.paymentRef === undefined || a.purpose === undefined || !a.signature
  ) {
    return null;
  }
  return {
    recipient: a.recipient,
    payer: a.payer,
    chainId: ctx.chainId,
    token: a.token,
    amount: a.amount.toString(),
    reference: a.paymentRef,
    purpose: a.purpose,
    expiresAt: a.expiresAt.toString(),
    nonce: a.nonce,
    verifyingContract: ctx.verifyingContract,
    signature: a.signature,
    signer: a.recipient,
  };
}

/** A request may be published more than once. Keep the newest event per request hash. */
export function dedupeByHash(logs: PublishedLog[]): PublishedLog[] {
  const newest = new Map<string, PublishedLog>();
  for (const l of logs) {
    const h = l.args.requestHash?.toLowerCase();
    if (!h) continue;
    const cur = newest.get(h);
    if (!cur || l.blockNumber > cur.blockNumber || (l.blockNumber === cur.blockNumber && l.logIndex > cur.logIndex)) {
      newest.set(h, l);
    }
  }
  return [...newest.values()];
}

/**
 * How much to trust the sender, from local and on-chain evidence. Anyone can publish a request to any
 * wallet, so unknown senders are separated out (like a spam folder) rather than trusted by default.
 */
export function senderTier(input: { saved: boolean; registered: boolean }): SenderTier {
  if (input.saved) return "saved";
  if (input.registered) return "registered";
  return "unverified";
}

export function deriveState(
  facts: { paid: boolean; consumed: boolean },
  request: SignedPaymentRequest,
  nowSec: bigint,
): RequestState {
  return requestState({ ...facts, expiresAt: BigInt(request.expiresAt), nowSec });
}

/** Open requests first, soonest-to-expire first. Closed ones after, newest first. */
export function sortItems(items: InboxItem[]): InboxItem[] {
  return [...items].sort((a, b) => {
    const ao = a.state === "open";
    const bo = b.state === "open";
    if (ao !== bo) return ao ? -1 : 1;
    if (ao) {
      const d = BigInt(a.request.expiresAt) - BigInt(b.request.expiresAt);
      return d === 0n ? 0 : d < 0n ? -1 : 1;
    }
    return a.block === b.block ? 0 : a.block > b.block ? -1 : 1;
  });
}

export interface VisibilityOptions {
  /** Include requests that are paid, cancelled or expired. */
  showClosed: boolean;
}

/** Split into senders you can reasonably trust and the unverified rest. */
export function groupByTrust(
  items: InboxItem[],
  opts: VisibilityOptions,
): { trusted: InboxItem[]; unverified: InboxItem[] } {
  const visible = sortItems(items).filter((i) => opts.showClosed || i.state === "open");
  return {
    trusted: visible.filter((i) => i.tier !== "unverified"),
    unverified: visible.filter((i) => i.tier === "unverified"),
  };
}

/** Mirror of the contract's 24h window: a fresh window starts at the first spend after the previous one has run for 24h. */
export function applySpend(usage: AgentUsage, amount: bigint, nowSec: bigint): AgentUsage {
  if (nowSec >= usage.windowStart + WINDOW_SECONDS) return { windowStart: nowSec, spent: amount };
  return { windowStart: usage.windowStart, spent: usage.spent + amount };
}

export interface PlannedPayment {
  item: InboxItem;
  preview: AgentPreview;
}

/**
 * Decide, request by request, what an agent may pay under the owner's policy. Spending accumulates, so
 * the first requests (soonest to expire) use up the daily budget and later ones are blocked. Only OPEN
 * requests are considered. The contract still makes the real decision when each payment is sent.
 */
export function planAgentBatch(
  items: InboxItem[],
  policy: AgentPolicy,
  usage: AgentUsage,
  nowSec: bigint,
): PlannedPayment[] {
  let running = usage;
  const plan: PlannedPayment[] = [];
  for (const item of sortItems(items).filter((i) => i.state === "open")) {
    const preview = previewAgentPayment({
      policy,
      usage: running,
      amount: BigInt(item.request.amount),
      token: item.request.token,
      recipientRegistered: item.registered,
      nowSec,
    });
    if (preview.ok) running = applySpend(running, BigInt(item.request.amount), nowSec);
    plan.push({ item, preview });
  }
  return plan;
}
