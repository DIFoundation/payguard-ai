import { describe, expect, it } from "vitest";
import { fitsInbox, formatExpiry, utf8Bytes } from "./format";

describe("formatExpiry", () => {
  const now = 1_000_000n;
  it.each([
    [now - 1n, "expired"],
    [now, "in 0s"],
    [now + 45n, "in 45s"],
    [now + 60n, "in 1m"],
    [now + 59n * 60n, "in 59m"],
    [now + 3_600n + 5n * 60n, "in 1h 5m"],
    [now + 47n * 3_600n, "in 47h 0m"],
    [now + 5n * 86_400n, "in 5d"],
  ])("%s -> %s", (at, label) => {
    expect(formatExpiry(at as bigint, now)).toBe(label);
  });
});

describe("inbox text limits (bytes, like the contract)", () => {
  it("counts UTF-8 bytes, not characters", () => {
    expect(utf8Bytes("abc")).toBe(3);
    expect(utf8Bytes("🎨")).toBe(4);
    expect(utf8Bytes("é")).toBe(2);
  });
  it("accepts exactly the limit and rejects one byte over", () => {
    expect(fitsInbox("r".repeat(64), "p".repeat(140))).toBe(true);
    expect(fitsInbox("r".repeat(65), "")).toBe(false);
    expect(fitsInbox("", "p".repeat(141))).toBe(false);
  });
  it("36 emoji are 36 characters but 144 bytes, so they do not fit", () => {
    expect(fitsInbox("", "🎨".repeat(36))).toBe(false);
    expect(fitsInbox("", "🎨".repeat(35))).toBe(true);
  });
});
