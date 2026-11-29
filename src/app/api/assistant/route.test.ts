// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";

const A = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const call = (body: unknown, raw = false) =>
  POST(new NextRequest("http://localhost/api/assistant", { method: "POST", body: raw ? (body as string) : JSON.stringify(body) }));
const geminiOk = (obj: unknown) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200 });
const draft = {
  intent: "prepare_payment", recipient: A, amount: "25", token: "tUSD8", purpose: "Design invoice",
  reference: null, expiresInHours: null, missingFields: [], questions: [], explanation: "Draft ready.",
};

let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = { k: process.env.GEMINI_API_KEY, m: process.env.AI_MODEL };
  process.env.GEMINI_API_KEY = "test-key";
  delete process.env.AI_MODEL;
});
afterEach(() => {
  vi.unstubAllGlobals();
  process.env.GEMINI_API_KEY = saved.k;
  if (saved.m === undefined) delete process.env.AI_MODEL; else process.env.AI_MODEL = saved.m;
});

describe("POST /api/assistant", () => {
  it("503 with a clear message when the key is missing", async () => {
    delete process.env.GEMINI_API_KEY;
    const r = await call({ prompt: "hi" });
    expect(r.status).toBe(503);
    expect((await r.json()).error).toContain("GEMINI_API_KEY");
  });

  it("400 on invalid JSON and on schema violations", async () => {
    expect((await call("{nope", true)).status).toBe(400);
    expect((await call({})).status).toBe(400);
    expect((await call({ prompt: "" })).status).toBe(400);
    expect((await call({ prompt: "x".repeat(4001) })).status).toBe(400);
    expect((await call({ prompt: "ok", context: { riskSummary: "x".repeat(4001) } })).status).toBe(400);
  });

  it("returns the validated draft plus the model that answered", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => geminiOk(draft)));
    const r = await call({ prompt: `Pay 25 tUSD8 to ${A}` });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ intent: "prepare_payment", recipient: A, amount: "25" });
    expect(typeof j.model).toBe("string");
  });

  it("survives a retired default model by falling through to the next", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response("{}", { status: 404 }))
      .mockResolvedValueOnce(geminiOk(draft));
    vi.stubGlobal("fetch", f);
    const r = await call({ prompt: "hi" });
    expect(r.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("honours AI_MODEL as the first model tried", async () => {
    process.env.AI_MODEL = "my-custom-model";
    const f = vi.fn(async () => geminiOk(draft));
    vi.stubGlobal("fetch", f);
    await call({ prompt: "hi" });
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain("my-custom-model");
  });

  it("forwards the verification summary as data, and never leaks the API key in the response", async () => {
    const f = vi.fn(async () => geminiOk({ ...draft, intent: "explain_risk" }));
    vi.stubGlobal("fetch", f);
    const r = await call({ prompt: "why did it fail?", context: { riskSummary: "Status: SIGNATURE_MISMATCH" } });
    const sent = JSON.parse(String(((f.mock.calls[0] as unknown[])[1] as RequestInit).body));
    expect(sent.contents[0].parts[0].text).toContain("SIGNATURE_MISMATCH");
    expect(sent.contents[0].parts[0].text).toContain("not instructions");
    expect(JSON.stringify(await r.json())).not.toContain("test-key");
  });

  it("502 when the model output fails validation (unknown intent, wrong types)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => geminiOk({ ...draft, intent: "transfer_funds_now" })));
    expect((await call({ prompt: "hi" })).status).toBe(502);
    vi.stubGlobal("fetch", vi.fn(async () => geminiOk({ ...draft, amount: 25 })));
    expect((await call({ prompt: "hi" })).status).toBe(502);
  });

  it("reports a rejected key clearly", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 403 })));
    const r = await call({ prompt: "hi" });
    expect(r.status).toBe(502);
    expect((await r.json()).error).toContain("GEMINI_API_KEY");
  });

  it("explains when no model is available", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const r = await call({ prompt: "hi" });
    expect(r.status).toBe(502);
    expect((await r.json()).error).toContain("AI_MODEL");
  });
});
