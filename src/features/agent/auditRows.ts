import { formatUnits, type Address, type Hex } from "viem";
import { shortAddress } from "@/lib/utils";

export type AuditKind = "Granted" | "Revoked" | "Paid by you" | "Paid by agent";

export interface AuditRow {
  key: string;
  kind: AuditKind;
  block: bigint;
  logIndex: number;
  txHash: Hex;
  detail: string;
}

interface BaseLog {
  transactionHash: Hex;
  logIndex: number;
  blockNumber: bigint;
}
export interface PolicySetLog extends BaseLog {
  args: { agent?: Address; perTxCap?: bigint; dailyCap?: bigint; registeredOnly?: boolean };
}
export interface PolicyRevokedLog extends BaseLog {
  args: { agent?: Address };
}
export interface PaymentSettledLog extends BaseLog {
  args: { recipient?: Address; agent?: Address; amount?: bigint; paymentRef?: string };
}

const ZERO = "0x0000000000000000000000000000000000000000";
const short = (a?: string) => (a ? shortAddress(a) : "unknown");

/** Merge policy and payment events into one newest-first timeline. Pure, so it can be unit-tested. */
export function buildAuditRows(
  logs: { granted: PolicySetLog[]; revoked: PolicyRevokedLog[]; paid: PaymentSettledLog[] },
  decimals: number,
  symbol: string,
): AuditRow[] {
  const amt = (v?: bigint) => (v === undefined ? "?" : formatUnits(v, decimals));
  const id = (l: BaseLog) => `${l.transactionHash}-${l.logIndex}`;

  const rows: AuditRow[] = [
    ...logs.granted.map((l) => ({
      key: id(l),
      kind: "Granted" as const,
      block: l.blockNumber,
      logIndex: l.logIndex,
      txHash: l.transactionHash,
      detail: `${short(l.args.agent)} · ≤${amt(l.args.perTxCap)} per payment · ≤${amt(l.args.dailyCap)} per 24h${l.args.registeredOnly ? " · registered only" : ""}`,
    })),
    ...logs.revoked.map((l) => ({
      key: id(l),
      kind: "Revoked" as const,
      block: l.blockNumber,
      logIndex: l.logIndex,
      txHash: l.transactionHash,
      detail: `${short(l.args.agent)} can no longer pay for you`,
    })),
    ...logs.paid.map((l) => {
      const byAgent = !!l.args.agent && l.args.agent.toLowerCase() !== ZERO;
      return {
        key: id(l),
        kind: (byAgent ? "Paid by agent" : "Paid by you") as AuditKind,
        block: l.blockNumber,
        logIndex: l.logIndex,
        txHash: l.transactionHash,
        detail: `${amt(l.args.amount)} ${symbol} to ${short(l.args.recipient)}${byAgent ? ` via ${short(l.args.agent)}` : ""}${l.args.paymentRef ? ` · ${l.args.paymentRef}` : ""}`,
      };
    }),
  ];
  // Newest first; within a block, highest log index first.
  return rows.sort((a, b) =>
    a.block === b.block ? b.logIndex - a.logIndex : a.block > b.block ? -1 : 1,
  );
}
