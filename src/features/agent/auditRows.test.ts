import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { buildAuditRows } from "./auditRows";

const AGENT = "0x5555555555555555555555555555555555555555" as Address;
const RECIP = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;

describe("buildAuditRows", () => {
  it("labels agent and human payments, and formats token amounts", () => {
    const rows = buildAuditRows(
      {
        granted: [],
        revoked: [],
        paid: [
          { transactionHash: tx(1), logIndex: 0, blockNumber: 10n, args: { recipient: RECIP, agent: ZERO, amount: 1_500_000n, paymentRef: "INV-1" } },
          { transactionHash: tx(2), logIndex: 0, blockNumber: 11n, args: { recipient: RECIP, agent: AGENT, amount: 2_000_000n, paymentRef: "INV-2" } },
        ],
      },
      6,
      "tUSD8",
    );
    expect(rows.map((r) => r.kind)).toEqual(["Paid by agent", "Paid by you"]);
    expect(rows[0].detail).toContain("2 tUSD8");
    expect(rows[0].detail).toContain("via 0x5555…5555");
    expect(rows[1].detail).toContain("1.5 tUSD8");
    expect(rows[1].detail).not.toContain("via");
  });

  it("describes grants and revocations", () => {
    const rows = buildAuditRows(
      {
        granted: [{ transactionHash: tx(3), logIndex: 1, blockNumber: 5n, args: { agent: AGENT, perTxCap: 1_000_000n, dailyCap: 3_000_000n, registeredOnly: true } }],
        revoked: [{ transactionHash: tx(4), logIndex: 0, blockNumber: 6n, args: { agent: AGENT } }],
        paid: [],
      },
      6,
      "tUSD8",
    );
    expect(rows[0]).toMatchObject({ kind: "Revoked", block: 6n });
    expect(rows[1].detail).toBe("0x5555…5555 · ≤1 per payment · ≤3 per 24h · registered only");
  });

  it("sorts newest first, and by log index within a block", () => {
    const rows = buildAuditRows(
      {
        granted: [{ transactionHash: tx(5), logIndex: 2, blockNumber: 20n, args: { agent: AGENT, perTxCap: 1n, dailyCap: 1n } }],
        revoked: [{ transactionHash: tx(6), logIndex: 7, blockNumber: 20n, args: { agent: AGENT } }],
        paid: [{ transactionHash: tx(7), logIndex: 0, blockNumber: 3n, args: { recipient: RECIP, amount: 1n } }],
      },
      6,
      "tUSD8",
    );
    expect(rows.map((r) => r.kind)).toEqual(["Revoked", "Granted", "Paid by you"]);
  });

  it("never throws on missing fields", () => {
    const rows = buildAuditRows(
      { granted: [], revoked: [], paid: [{ transactionHash: tx(8), logIndex: 0, blockNumber: 1n, args: {} }] },
      6,
      "tUSD8",
    );
    expect(rows[0].detail).toContain("unknown");
  });
});
