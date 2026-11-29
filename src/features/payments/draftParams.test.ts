import { describe, expect, it } from "vitest";
import { parseDraftParams } from "./draftParams";

const ADDR = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

describe("parseDraftParams", () => {
  it("accepts a clean draft", () => {
    expect(
      parseDraftParams({ recipient: ADDR, amount: "25.5", purpose: "Design invoice", reference: "INV-1" }),
    ).toEqual({ recipient: ADDR, amount: "25.5", purpose: "Design invoice", reference: "INV-1" });
  });

  it("returns empty values for missing params", () => {
    expect(parseDraftParams({})).toEqual({ recipient: "", amount: "", purpose: "", reference: "" });
  });

  it("drops an invalid or truncated address", () => {
    expect(parseDraftParams({ recipient: "0x1234" }).recipient).toBe("");
    expect(parseDraftParams({ recipient: `${ADDR}00` }).recipient).toBe("");
    expect(parseDraftParams({ recipient: "javascript:alert(1)" }).recipient).toBe("");
  });

  it.each(["0", "-5", "1e6", "1.1234567", "abc", "12 34", "0.0"])("drops the invalid amount %s", (a) => {
    expect(parseDraftParams({ recipient: ADDR, amount: a }).amount).toBe("");
  });

  it("strips control characters and caps long text", () => {
    const r = parseDraftParams({ purpose: `a\u0000b\u0007c${"x".repeat(500)}`, reference: "r".repeat(500) });
    expect(r.purpose).not.toMatch(/[\u0000-\u001f]/);
    expect(r.purpose.length).toBeLessThanOrEqual(120);
    expect(r.reference.length).toBe(60);
  });

  it("uses the first value when a param is repeated", () => {
    expect(parseDraftParams({ amount: ["5", "999"] }).amount).toBe("5");
  });
});
