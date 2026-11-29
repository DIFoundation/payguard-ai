import { describe, expect, it, vi } from "vitest";
import { fetchLogsInRanges } from "./logs";

/** A fake chain with one event per block that rejects ranges wider than `cap`. */
const chain = (cap: bigint) =>
  vi.fn(async (from: bigint, to: bigint) => {
    if (to - from + 1n > cap) throw new Error("block range too large");
    const rows: bigint[] = [];
    for (let b = from; b <= to; b++) rows.push(b);
    return rows;
  });

describe("fetchLogsInRanges", () => {
  it("uses a single request when the RPC accepts the whole range", async () => {
    const f = chain(1_000_000n);
    const r = await fetchLogsInRanges(f, 100n, 5_000n);
    expect(f).toHaveBeenCalledTimes(1);
    expect(r).toHaveLength(4_901);
  });

  it("halves the range until the RPC accepts it, with no gaps and no duplicates", async () => {
    const f = chain(5_000n);
    const r = await fetchLogsInRanges(f, 1n, 40_000n);
    expect(r).toHaveLength(40_000);
    expect(r[0]).toBe(1n);
    expect(r[r.length - 1]).toBe(40_000n);
    expect(new Set(r).size).toBe(40_000);
    expect(r.every((v, i) => i === 0 || v === r[i - 1] + 1n)).toBe(true);
  });

  it("gives up with the original error when even the minimum span is rejected", async () => {
    const f = chain(500n);
    await expect(fetchLogsInRanges(f, 1n, 10_000n, { minSpan: 1_000n })).rejects.toThrow(
      "block range too large",
    );
  });

  it("stops instead of hammering the RPC when too many requests would be needed", async () => {
    const f = chain(1_000n);
    await expect(
      fetchLogsInRanges(f, 1n, 10_000_000n, { minSpan: 1_000n, maxRequests: 50 }),
    ).rejects.toThrow("too small");
  });

  it("returns nothing for an inverted range", async () => {
    expect(await fetchLogsInRanges(chain(10n), 10n, 5n)).toEqual([]);
  });
});
