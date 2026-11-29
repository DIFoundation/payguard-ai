import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODELS,
  GeminiError,
  candidateModels,
  extractText,
  generateJson,
  parseModelJson,
} from "./gemini";

const ok = (text: string, extra: object[] = []) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [...extra, { text }] } }] }), { status: 200 });
const status = (code: number, body = "{}") => new Response(body, { status: code });
const args = (fetchFn: typeof fetch, models = ["m1", "m2", "m3"]) => ({
  apiKey: "KEY",
  models,
  system: "sys",
  user: "hi",
  fetchFn,
});

describe("candidateModels", () => {
  it("puts the configured model first and removes duplicates", () => {
    const l = candidateModels(DEFAULT_MODELS[1]);
    expect(l[0]).toBe(DEFAULT_MODELS[1]);
    expect(new Set(l).size).toBe(l.length);
    expect(l).toContain(DEFAULT_MODELS[0]);
  });
  it("falls back to the defaults when nothing is configured", () => {
    expect(candidateModels(undefined)).toEqual([...DEFAULT_MODELS]);
    expect(candidateModels("  ")).toEqual([...DEFAULT_MODELS]);
  });
  it("does not default to the retired gemini-2.0-flash", () => {
    expect(candidateModels(undefined)).not.toContain("gemini-2.0-flash");
  });
});

describe("extractText / parseModelJson", () => {
  it("joins text parts and skips thought parts", () => {
    const data = { candidates: [{ content: { parts: [{ text: "reasoning", thought: true }, { text: '{"a":' }, { text: "1}" }] } }] };
    expect(extractText(data)).toBe('{"a":1}');
  });
  it("returns null for empty or malformed responses", () => {
    expect(extractText({})).toBeNull();
    expect(extractText(null)).toBeNull();
    expect(extractText({ candidates: [{ content: { parts: [{ text: "  " }] } }] })).toBeNull();
  });
  it("parses plain and fenced JSON", () => {
    expect(parseModelJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseModelJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseModelJson('```\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => parseModelJson("not json")).toThrow();
  });
});

describe("generateJson", () => {
  it("sends the key in a header (never in the URL) and returns the parsed JSON and model", async () => {
    const f = vi.fn(async () => ok('{"intent":"general"}'));
    const r = await generateJson(args(f as unknown as typeof fetch));
    expect(r).toEqual({ model: "m1", json: { intent: "general" } });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain("KEY");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("KEY");
    expect(String(init.body)).toContain("application/json");
  });

  it("moves on to the next model when one is retired (404)", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(status(404))
      .mockResolvedValueOnce(status(404))
      .mockResolvedValueOnce(ok('{"x":1}'));
    const r = await generateJson(args(f as unknown as typeof fetch));
    expect(r.model).toBe("m3");
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("treats a 400 'model not found' like a retired model", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(status(400, '{"error":{"message":"models/m1 is not found for API version v1beta"}}'))
      .mockResolvedValueOnce(ok("{}"));
    expect((await generateJson(args(f as unknown as typeof fetch))).model).toBe("m2");
  });

  it("does NOT fall through on a rejected key: reports it and stops", async () => {
    const f = vi.fn(async () => status(403));
    const err = await generateJson(args(f as unknown as typeof fetch)).catch((e) => e);
    expect(err).toBeInstanceOf(GeminiError);
    expect(err.message).toContain("GEMINI_API_KEY");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("reports rate limiting with status 429", async () => {
    const f = vi.fn(async () => status(429));
    const err = await generateJson(args(f as unknown as typeof fetch)).catch((e) => e);
    expect(err.status).toBe(429);
  });

  it("lists every model it tried when none exist", async () => {
    const f = vi.fn(async () => status(404));
    const err = await generateJson(args(f as unknown as typeof fetch)).catch((e) => e);
    expect(err.message).toContain("m1, m2, m3");
    expect(err.message).toContain("AI_MODEL");
  });

  it("reports malformed model output and empty responses", async () => {
    const bad = await generateJson(args(vi.fn(async () => ok("not json")) as unknown as typeof fetch)).catch((e) => e);
    expect(bad.message).toContain("malformed JSON");
    const empty = await generateJson(args(vi.fn(async () => status(200, "{}")) as unknown as typeof fetch)).catch((e) => e);
    expect(empty.message).toContain("Empty response");
  });

  it("maps a timeout to 504 and a network failure to 502", async () => {
    const t = Object.assign(new Error("t"), { name: "TimeoutError" });
    expect((await generateJson(args(vi.fn(async () => { throw t; }) as unknown as typeof fetch)).catch((e) => e)).status).toBe(504);
    expect((await generateJson(args(vi.fn(async () => { throw new Error("down"); }) as unknown as typeof fetch)).catch((e) => e)).status).toBe(502);
  });
});
