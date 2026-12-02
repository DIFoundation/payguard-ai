/** "in 2h 5m", "in 45s", "expired". For showing how long a request can still be paid. */
export function formatExpiry(expiresAt: bigint, nowSec: bigint): string {
  const left = expiresAt - nowSec;
  if (left < 0n) return "expired";
  const s = Number(left);
  if (s < 60) return `in ${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `in ${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `in ${h}h ${m % 60}m`;
  return `in ${Math.floor(h / 24)}d`;
}

/** Byte length as the contract counts it (UTF-8), not characters. */
export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export const MAX_REFERENCE_BYTES = 64;
export const MAX_PURPOSE_BYTES = 140;

/** True if the request's text fits what PayGuardInbox accepts. */
export function fitsInbox(reference: string, purpose: string): boolean {
  return utf8Bytes(reference) <= MAX_REFERENCE_BYTES && utf8Bytes(purpose) <= MAX_PURPOSE_BYTES;
}
