import { formatUnits } from "viem";
import { TUSD8 } from "@/constants/app";
import type { VerificationResult } from "@/features/verification/useVerification";

const MAX = 3500;

/**
 * Turn the app's own deterministic verification result into plain text for the AI to explain.
 * Everything here comes from the risk engine and signature check, never from the model.
 * Returns null when there is nothing to explain.
 */
export function buildRiskSummary(
  v: Pick<
    VerificationResult,
    "status" | "risk" | "request" | "signatureValid" | "signer" | "registered" | "expired" | "parseError"
  >,
): string | null {
  if (!v.request && !v.parseError) return null;

  const lines: string[] = [];
  if (v.parseError && !v.request) {
    lines.push(`The pasted text is not a valid PayGuard signed request: ${v.parseError}`);
    return lines.join("\n").slice(0, MAX);
  }

  const r = v.request!;
  lines.push(`Verification status: ${v.status}`);
  lines.push(`Recommendation: ${v.risk.recommendation} (ruleset ${v.risk.version})`);
  lines.push("Request facts:");
  lines.push(`- Recipient: ${r.recipient}`);
  lines.push(`- Amount: ${formatUnits(BigInt(r.amount), TUSD8.decimals)} ${TUSD8.symbol}`);
  lines.push(`- Token: ${r.token}`);
  lines.push(`- Chain ID: ${r.chainId}`);
  lines.push(`- Reference: ${r.reference || "(none)"}; Purpose: ${r.purpose || "(none)"}`);
  lines.push(`- Expires: ${new Date(Number(r.expiresAt) * 1000).toISOString()} (expired: ${v.expired ?? "unknown"})`);
  lines.push(
    `- Signature valid for this contract: ${v.signatureValid ?? "unknown"}; recovered signer: ${v.signer ?? "unknown"}`,
  );
  lines.push(`- Recipient registered in PayGuardRegistry: ${v.registered ?? "unknown"}`);

  if (v.risk.findings.length === 0) {
    lines.push("Findings: none.");
  } else {
    lines.push("Findings:");
    for (const f of v.risk.findings) {
      lines.push(`- [${f.severity}] ${f.code}: ${f.title}. ${f.explanation} Recommended action: ${f.action}`);
    }
  }
  return lines.join("\n").slice(0, MAX);
}
