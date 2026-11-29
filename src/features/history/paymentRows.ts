import type { Address, Hex } from "viem";

export interface SettledLog {
  transactionHash: Hex;
  logIndex: number;
  blockNumber: bigint;
  args: {
    requestHash?: Hex;
    recipient?: Address;
    payer?: Address;
    agent?: Address;
    token?: Address;
    amount?: bigint;
    paymentRef?: string;
  };
}

export interface OnChainPayment {
  key: string;
  txHash: Hex;
  block: bigint;
  logIndex: number;
  direction: "sent" | "received";
  /** Paid by an agent on the owner's behalf. */
  byAgent: boolean;
  agent?: Address;
  counterparty: Address;
  amount: bigint;
  token?: Address;
  reference: string;
}

const ZERO = "0x0000000000000000000000000000000000000000";
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * Merge PaymentSettled events where `me` paid and where `me` was paid into one newest-first list.
 * Pure, so it can be tested without a chain.
 */
export function buildOnChainPayments(
  sent: SettledLog[],
  received: SettledLog[],
  me: Address,
): OnChainPayment[] {
  const seen = new Set<string>();
  const rows: OnChainPayment[] = [];

  const add = (l: SettledLog, direction: "sent" | "received") => {
    const key = `${l.transactionHash}-${l.logIndex}`;
    if (seen.has(key)) return;
    seen.add(key);
    const byAgent = !!l.args.agent && l.args.agent.toLowerCase() !== ZERO;
    const counterparty = direction === "sent" ? l.args.recipient : l.args.payer;
    rows.push({
      key,
      txHash: l.transactionHash,
      block: l.blockNumber,
      logIndex: l.logIndex,
      direction,
      byAgent,
      agent: byAgent ? l.args.agent : undefined,
      counterparty: (counterparty ?? ZERO) as Address,
      amount: l.args.amount ?? 0n,
      token: l.args.token,
      reference: l.args.paymentRef ?? "",
    });
  };

  sent.filter((l) => same(l.args.payer, me)).forEach((l) => add(l, "sent"));
  received.filter((l) => same(l.args.recipient, me)).forEach((l) => add(l, "received"));

  return rows.sort((a, b) =>
    a.block === b.block ? b.logIndex - a.logIndex : a.block > b.block ? -1 : 1,
  );
}
