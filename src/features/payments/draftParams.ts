import { isAddress } from "viem";

/** A payment draft that can prefill the New Payment form (e.g. from the AI assistant). */
export interface PaymentDraft {
  recipient: string;
  amount: string;
  purpose: string;
  reference: string;
}

export const EMPTY_DRAFT: PaymentDraft = { recipient: "", amount: "", purpose: "", reference: "" };

const AMOUNT = /^\d+(\.\d{1,6})?$/;

function first(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

/** Strip control characters, trim, and cap the length. */
function clean(v: string | string[] | undefined, max: number): string {
  return [...first(v)]
    .filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
    .join("")
    .trim()
    .slice(0, max);
}

/**
 * Parse prefill values from URL query parameters. URLs are untrusted input, so anything that is not
 * a valid address / decimal amount is dropped. The values only prefill editable fields; the payer
 * still reviews them and the deterministic verification still runs on whatever ends up in the form.
 */
export function parseDraftParams(
  params: Record<string, string | string[] | undefined>,
): PaymentDraft {
  // Not truncated to 42: an over-long address must be rejected, never silently shortened into a valid one.
  const recipient = clean(params.recipient, 100);
  const amount = clean(params.amount, 20);
  return {
    recipient: isAddress(recipient, { strict: false }) ? recipient : "",
    amount: AMOUNT.test(amount) && Number(amount) > 0 ? amount : "",
    purpose: clean(params.purpose, 120),
    reference: clean(params.reference, 60),
  };
}
