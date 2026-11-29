import { describe, expect, it } from "vitest";
import { buildRiskSummary } from "./riskSummary";
import type { VerificationResult } from "@/features/verification/useVerification";
import type { SignedPaymentRequest } from "@/types";

const request: SignedPaymentRequest = {
  recipient: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  payer: "0x0000000000000000000000000000000000000000",
  chainId: 44005,
  token: "0x456569838f1d43009A91ebA4263147Afd7233483",
  amount: "50000000",
  reference: "INV-1",
  purpose: "Design invoice",
  expiresAt: "1900000000",
  nonce: `0x${"ab".repeat(32)}`,
  verifyingContract: "0x00000000000000000000000000000000000fa11e",
  signature: "0x1234",
  signer: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
};

const base = {
  status: "SIGNATURE_MISMATCH",
  request,
  signatureValid: false,
  signer: "0x2222222222222222222222222222222222222222",
  registered: false,
  expired: false,
  parseError: null,
  risk: {
    version: "1.0.0",
    recommendation: "DO_NOT_PROCEED",
    evaluatedAt: 0,
    findings: [
      {
        code: "SIGNATURE_INVALID",
        title: "Signature does not match",
        severity: "critical",
        explanation: "The recovered signer is not the recipient.",
        evidence: "signature",
        action: "Do not pay this request.",
      },
    ],
  },
} as unknown as VerificationResult;

describe("buildRiskSummary", () => {
  it("returns null when there is nothing to explain", () => {
    expect(buildRiskSummary({ ...base, request: null, parseError: null })).toBeNull();
  });

  it("reports an unparseable request without inventing facts", () => {
    const s = buildRiskSummary({ ...base, request: null, parseError: "Invalid JSON" })!;
    expect(s).toContain("not a valid PayGuard signed request");
    expect(s).not.toContain("Recipient:");
  });

  it("states real facts and findings, with the amount in token units", () => {
    const s = buildRiskSummary(base)!;
    expect(s).toContain("Verification status: SIGNATURE_MISMATCH");
    expect(s).toContain("Recommendation: DO_NOT_PROCEED");
    expect(s).toContain("Amount: 50 tUSD8");
    expect(s).toContain("Signature valid for this contract: false");
    expect(s).toContain("[critical] SIGNATURE_INVALID");
    expect(s).toContain("Do not pay this request.");
  });

  it("says 'unknown' rather than guessing missing evidence", () => {
    const s = buildRiskSummary({ ...base, signatureValid: null, signer: null, registered: null, expired: null })!;
    expect(s).toContain("Signature valid for this contract: unknown");
    expect(s).toContain("registered in PayGuardRegistry: unknown");
  });

  it("is capped in length", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      ...base.risk.findings[0],
      code: `F${i}`,
      explanation: "x".repeat(100),
    }));
    const s = buildRiskSummary({ ...base, risk: { ...base.risk, findings: many } })!;
    expect(s.length).toBeLessThanOrEqual(3500);
  });
});
