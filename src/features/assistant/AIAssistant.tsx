"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Bot, Loader2, Send, Sparkles } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useVerification } from "@/features/verification/useVerification";
import { usePayGuardWallet } from "@/hooks/usePayGuardWallet";
import { TUSD8 } from "@/constants/app";
import { guardDraft, type GuardedDraft } from "./draftGuard";
import { buildRiskSummary } from "./riskSummary";

const outputSchema = z.object({
  intent: z.string(),
  recipient: z.string().nullable(),
  amount: z.string().nullable(),
  token: z.string().nullable(),
  purpose: z.string().nullable(),
  reference: z.string().nullable(),
  expiresInHours: z.number().nullable(),
  missingFields: z.array(z.string()),
  questions: z.array(z.string()),
  explanation: z.string(),
  model: z.string().optional(),
});

type AssistantOutput = z.infer<typeof outputSchema>;

const EXAMPLES = [
  "Prepare a payment of 25 tUSD8 to 0x456569838f1d43009A91ebA4263147Afd7233483 for a design invoice.",
  "Verify this recipient before I pay: 0x456569838f1d43009A91ebA4263147Afd7233483",
  "Explain why this payment request failed verification.",
];

export function AIAssistant() {
  const router = useRouter();
  const wallet = usePayGuardWallet();
  const [prompt, setPrompt] = useState("");
  const [signedRaw, setSignedRaw] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ output: AssistantOutput; guard: GuardedDraft } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The assistant explains PayGuard's own deterministic verification, never its own opinion.
  const verification = useVerification({
    requestRaw: signedRaw,
    token: TUSD8.address,
    payer: wallet.address ?? null,
    balanceBaseUnits: wallet.tokenBalance?.value.toString() ?? null,
  });
  const hasRequest = signedRaw.trim().length > 0;
  const verifying = hasRequest && verification.loading;

  const submit = async (text?: string) => {
    const p = (text ?? prompt).trim();
    if (!p || loading || verifying) return;
    setLoading(true);
    setError(null);
    setResult(null);
    const riskSummary = buildRiskSummary(verification);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: p, context: riskSummary ? { riskSummary } : undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Assistant request failed.");
        return;
      }
      const parsed = outputSchema.safeParse(data);
      if (!parsed.success) {
        setError("Assistant returned an unexpected response shape.");
        return;
      }
      // Deterministic check of the AI's draft against what you actually wrote.
      const guard = guardDraft(`${p}\n${riskSummary ?? ""}`, parsed.data, { userMessage: p });
      setResult({ output: parsed.data, guard });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setLoading(false);
    }
  };

  const useAsDraft = () => {
    if (!result?.guard.canOpenDraft) return;
    const { output, guard } = result;
    const params = new URLSearchParams();
    if (guard.recipient) params.set("recipient", guard.recipient);
    if (guard.amount) params.set("amount", guard.amount);
    if (output.purpose) params.set("purpose", output.purpose);
    if (output.reference) params.set("reference", output.reference);
    router.push(`/new-payment?${params.toString()}`);
  };

  const output = result?.output;
  const guard = result?.guard;

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card className="lg:col-span-3">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-accent-400" /> PayGuard Assistant
          </CardTitle>
          <CardDescription>
            Draft payments and get explanations. The assistant never signs or sends transactions —
            every payment still requires your explicit wallet authorization.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder='e.g. "Prepare a payment of 25 tUSD8 to 0x… for a design invoice."'
            className="min-h-28"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />

          <details className="rounded-lg border border-slate-800 bg-navy-950/40 p-3 text-sm">
            <summary className="cursor-pointer text-slate-300">
              Add a signed request to explain (optional)
            </summary>
            <p className="mt-2 text-xs text-slate-500">
              Paste a payment link or JSON. PayGuard verifies it first, and the assistant explains those real findings
              instead of guessing.
            </p>
            <Textarea
              value={signedRaw}
              onChange={(e) => setSignedRaw(e.target.value)}
              placeholder='{"v":2,"recipient":"0x…",…}'
              spellCheck={false}
              className="mt-2 min-h-24 font-mono text-xs"
            />
            {hasRequest && (
              <p className="mt-2 text-xs text-slate-400">
                {verifying
                  ? "Verifying…"
                  : verification.request
                    ? `Verification: ${verification.status.replaceAll("_", " ").toLowerCase()}`
                    : "That is not a valid PayGuard payment request."}
              </p>
            )}
          </details>

          <div className="flex items-center gap-2">
            <Button onClick={() => submit()} disabled={!prompt.trim() || loading || verifying}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {loading ? "Thinking…" : "Ask"}
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-xs text-slate-500">Try an example:</p>
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                onClick={() => {
                  setPrompt(ex);
                  submit(ex);
                }}
                className="rounded-lg border border-slate-800 bg-navy-950/50 p-2.5 text-left text-xs text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200"
              >
                {ex}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4 lg:col-span-2">
        {error && (
          <Card>
            <CardContent className="p-4 text-sm text-danger-400">{error}</CardContent>
          </Card>
        )}
        {output && guard && (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">Draft result</CardTitle>
                <Badge variant="accent">
                  <Sparkles className="h-3 w-3" /> {output.intent.replaceAll("_", " ")}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <p className="text-slate-300">{output.explanation}</p>
              {guard.warnings.length > 0 && (
                <ul className="flex flex-col gap-2">
                  {guard.warnings.map((w) => (
                    <li
                      key={w.code}
                      className="flex items-start gap-2 rounded-lg border border-caution-500/30 bg-caution-500/10 p-2.5 text-xs text-caution-400"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {w.message}
                    </li>
                  ))}
                </ul>
              )}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                {guard.recipient && <><dt className="text-slate-500">Recipient</dt><dd className="truncate font-mono text-slate-200" title={guard.recipient}>{guard.recipient}</dd></>}
                {guard.amount && <><dt className="text-slate-500">Amount</dt><dd className="text-slate-200">{guard.amount} {TUSD8.symbol}</dd></>}
                {output.purpose && <><dt className="text-slate-500">Purpose</dt><dd className="text-slate-200">{output.purpose}</dd></>}
                {output.reference && <><dt className="text-slate-500">Reference</dt><dd className="text-slate-200">{output.reference}</dd></>}
              </dl>
              {output.missingFields.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-medium text-caution-400">Missing information</p>
                  <ul className="list-inside list-disc text-xs text-slate-400">
                    {output.missingFields.map((f) => <li key={f}>{f}</li>)}
                  </ul>
                </div>
              )}
              {output.questions.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-medium text-primary-300">Questions</p>
                  <ul className="list-inside list-disc text-xs text-slate-400">
                    {output.questions.map((q) => <li key={q}>{q}</li>)}
                  </ul>
                </div>
              )}
              {output.intent === "prepare_payment" && guard.canOpenDraft && (
                <Button size="sm" variant="secondary" onClick={useAsDraft}>
                  Open as payment draft
                </Button>
              )}
              <p className="text-[11px] text-slate-600">
                AI output is a draft suggestion only. It cannot sign, send, or verify payments.
                {output.model ? ` Model: ${output.model}.` : ""}
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
