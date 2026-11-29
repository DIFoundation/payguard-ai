import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { buildOnChainPayments, type SettledLog } from "./paymentRows";

const ME = "0x1111111111111111111111111111111111111111" as Address;
const OTHER = "0x2222222222222222222222222222222222222222" as Address;
const AGENT = "0x5555555555555555555555555555555555555555" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

const log = (n: number, block: bigint, args: SettledLog["args"], logIndex = 0): SettledLog => ({
  transactionHash: tx(n),
  logIndex,
  blockNumber: block,
  args,
});

describe("buildOnChainPayments", () => {
  it("separates sent and received and names the counterparty", () => {
    const rows = buildOnChainPayments(
      [log(1, 10n, { payer: ME, recipient: OTHER, agent: ZERO, amount: 1_000_000n, paymentRef: "A" })],
      [log(2, 11n, { payer: OTHER, recipient: ME, agent: ZERO, amount: 2_000_000n, paymentRef: "B" })],
      ME,
    );
    expect(rows.map((r) => r.direction)).toEqual(["received", "sent"]);
    expect(rows[0].counterparty).toBe(OTHER);
    expect(rows[1].counterparty).toBe(OTHER);
    expect(rows[0].amount).toBe(2_000_000n);
  });

  it("marks agent payments and keeps the agent address", () => {
    const [r] = buildOnChainPayments([log(1, 1n, { payer: ME, recipient: OTHER, agent: AGENT, amount: 1n })], [], ME);
    expect(r.byAgent).toBe(true);
    expect(r.agent).toBe(AGENT);
  });

  it("does not mark a zero agent address as an agent payment", () => {
    const [r] = buildOnChainPayments([log(1, 1n, { payer: ME, recipient: OTHER, agent: ZERO, amount: 1n })], [], ME);
    expect(r.byAgent).toBe(false);
  });

  it("ignores events that do not involve the wallet", () => {
    const rows = buildOnChainPayments(
      [log(1, 1n, { payer: OTHER, recipient: AGENT, amount: 1n })],
      [log(2, 1n, { payer: AGENT, recipient: OTHER, amount: 1n })],
      ME,
    );
    expect(rows).toEqual([]);
  });

  it("does not list the same event twice", () => {
    const l = log(1, 5n, { payer: ME, recipient: OTHER, amount: 1n });
    expect(buildOnChainPayments([l, l], [], ME)).toHaveLength(1);
  });

  it("sorts newest first, then by log index", () => {
    const rows = buildOnChainPayments(
      [
        log(1, 5n, { payer: ME, recipient: OTHER, amount: 1n }, 1),
        log(2, 5n, { payer: ME, recipient: OTHER, amount: 1n }, 9),
        log(3, 9n, { payer: ME, recipient: OTHER, amount: 1n }, 0),
      ],
      [],
      ME,
    );
    expect(rows.map((r) => r.block)).toEqual([9n, 5n, 5n]);
    expect(rows.map((r) => r.logIndex)).toEqual([0, 9, 1]);
  });

  it("tolerates missing fields", () => {
    const [r] = buildOnChainPayments([log(1, 1n, { payer: ME })], [], ME);
    expect(r.amount).toBe(0n);
    expect(r.reference).toBe("");
  });
});
