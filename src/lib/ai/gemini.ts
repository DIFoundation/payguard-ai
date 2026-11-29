/**
 * Thin, testable wrapper around the Gemini generateContent REST API.
 * Server-side only: the API key is passed in, never read from the environment here.
 */

/**
 * Tried in order when AI_MODEL is unset or unavailable. Google retires models regularly (for example
 * gemini-2.0-flash was scheduled to shut down in June 2026), so a single hard-coded name is fragile.
 * Check https://ai.google.dev/gemini-api/docs/deprecations for the current list.
 */
export const DEFAULT_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-2.5-flash",
] as const;

export class GeminiError extends Error {
  constructor(
    /** HTTP status the API route should answer with. */
    public readonly status: number,
    message: string,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = "GeminiError";
  }
}

/** The configured model first (if any), then the defaults, without duplicates. */
export function candidateModels(configured?: string | null): string[] {
  const list = [configured?.trim(), ...DEFAULT_MODELS].filter((m): m is string => !!m);
  return [...new Set(list)];
}

/** Join the text parts of the first candidate, skipping "thought" parts. */
export function extractText(data: unknown): string | null {
  const parts = (data as { candidates?: { content?: { parts?: unknown[] } }[] })?.candidates?.[0]?.content
    ?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts
    .filter((p): p is { text: string; thought?: boolean } => {
      const part = p as { text?: unknown; thought?: unknown };
      return typeof part?.text === "string" && part.thought !== true;
    })
    .map((p) => p.text)
    .join("");
  return text.trim() ? text : null;
}

/** Parse JSON that may be wrapped in a markdown code fence. */
export function parseModelJson(text: string): unknown {
  const fenced = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return JSON.parse(fenced ? fenced[1] : text.trim());
}

type FetchFn = typeof fetch;

/** A model that does not exist (or no longer exists) answers 404, sometimes 400 with a "not found" message. */
function isModelUnavailable(status: number, body: string): boolean {
  return status === 404 || (status === 400 && /not found|not supported|is not available|invalid model/i.test(body));
}

export async function generateJson(opts: {
  apiKey: string;
  models: string[];
  system: string;
  user: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
}): Promise<{ model: string; json: unknown }> {
  const doFetch = opts.fetchFn ?? fetch;
  const tried: string[] = [];

  for (const model of opts.models) {
    tried.push(model);
    let res: Response;
    try {
      res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": opts.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: opts.system }] },
          contents: [{ role: "user", parts: [{ text: opts.user }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000),
      });
    } catch (e) {
      if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
        throw new GeminiError(504, "The AI provider timed out. Try again.");
      }
      throw new GeminiError(502, "Could not reach the AI provider.", e instanceof Error ? e.message : undefined);
    }

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      if (isModelUnavailable(res.status, body)) continue; // try the next model
      if (res.status === 401 || res.status === 403) {
        throw new GeminiError(502, `The AI provider rejected the API key (HTTP ${res.status}). Check GEMINI_API_KEY.`);
      }
      if (res.status === 429) {
        throw new GeminiError(429, "The AI provider rate limit or quota was reached. Try again shortly.");
      }
      throw new GeminiError(502, `AI provider error (${res.status}).`, body.slice(0, 300));
    }

    const data: unknown = await res.json().catch(() => null);
    const text = extractText(data);
    if (!text) throw new GeminiError(502, "Empty response from the AI provider.");
    try {
      return { model, json: parseModelJson(text) };
    } catch {
      throw new GeminiError(502, "The AI returned malformed JSON.");
    }
  }

  throw new GeminiError(
    502,
    `None of the Gemini models were available (tried: ${tried.join(", ")}). Set AI_MODEL to a current model name.`,
  );
}
