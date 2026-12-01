import { getAddress, hexToBytes, bytesToHex, type Address, type Hex } from "viem";
import { decodeSignedRequest } from "./paymentRequest";
import type { SignedPaymentRequest } from "@/types";

/**
 * Compact binary encoding of a signed payment request, for payment links and QR codes.
 *
 * The 700-character JSON is not chat- or QR-friendly. This packs the same fields into roughly 200
 * bytes (about 270 base64url characters). It is a transport format only: nothing here is trusted.
 * Whatever is decoded still goes through full signature verification, and a link that was tampered
 * with either fails to decode or fails the signature check.
 *
 * Layout (all integers are unsigned LEB128 varints):
 *   [0x02 version][flags][recipient 20][payer 20, if flag0][token 20][verifyingContract 20]
 *   [signer 20, if flag1][chainId][amount][expiresAt][nonce 32]
 *   [len, reference utf8][len, purpose utf8][len, signature bytes]
 * flag0 = a specific payer is set (otherwise: any payer, the zero address)
 * flag1 = the signer differs from the recipient (otherwise: they are the same address)
 */

const VERSION = 2;
const ZERO = "0x0000000000000000000000000000000000000000";
const MAX_CODE_CHARS = 4096;
const MAX_TEXT_BYTES = 1000;
const MAX_SIG_BYTES = 1024;
const UINT256_MAX = (1n << 256n) - 1n;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// ---------------------------------------------------------------- varint

function writeVarint(out: number[], value: bigint): void {
  let v = value;
  while (v >= 0x80n) {
    out.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  out.push(Number(v));
}

class Reader {
  private i = 0;
  constructor(private readonly b: Uint8Array) {}

  byte(): number {
    if (this.i >= this.b.length) throw new Error("truncated");
    return this.b[this.i++];
  }
  bytes(n: number): Uint8Array {
    if (n < 0 || this.i + n > this.b.length) throw new Error("truncated");
    const s = this.b.slice(this.i, this.i + n);
    this.i += n;
    return s;
  }
  varint(): bigint {
    let result = 0n;
    for (let shift = 0n; shift < 280n; shift += 7n) {
      const b = this.byte();
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
    }
    throw new Error("varint too long");
  }
  get done(): boolean {
    return this.i === this.b.length;
  }
}

// ---------------------------------------------------------------- base64url

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(code: string): Uint8Array {
  const b64 = code.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// ---------------------------------------------------------------- encode / decode

/** Pack a signed request into a short URL-safe code. */
export function encodeRequestCode(req: SignedPaymentRequest): string {
  const out: number[] = [VERSION];
  const hasPayer = !same(req.payer, ZERO);
  const signerDiffers = !same(req.signer, req.recipient);
  out.push((hasPayer ? 1 : 0) | (signerDiffers ? 2 : 0));

  const addr = (a: string) => out.push(...hexToBytes(a as Hex));
  addr(req.recipient);
  if (hasPayer) addr(req.payer);
  addr(req.token);
  addr(req.verifyingContract);
  if (signerDiffers) addr(req.signer);

  writeVarint(out, BigInt(req.chainId));
  writeVarint(out, BigInt(req.amount));
  writeVarint(out, BigInt(req.expiresAt));
  out.push(...hexToBytes(req.nonce as Hex));

  const enc = new TextEncoder();
  for (const text of [req.reference, req.purpose]) {
    const bytes = enc.encode(text);
    writeVarint(out, BigInt(bytes.length));
    out.push(...bytes);
  }
  const sig = hexToBytes(req.signature as Hex);
  writeVarint(out, BigInt(sig.length));
  out.push(...sig);

  return toBase64Url(Uint8Array.from(out));
}

/** Decode a code back into a request. Returns null for anything malformed. Never throws. */
export function decodeRequestCode(code: string): SignedPaymentRequest | null {
  try {
    const c = code.trim();
    if (!c || c.length > MAX_CODE_CHARS || !/^[A-Za-z0-9_-]+$/.test(c)) return null;
    const r = new Reader(fromBase64Url(c));

    if (r.byte() !== VERSION) return null;
    const flags = r.byte();
    if ((flags & ~3) !== 0) return null;

    const addr = (): Address => getAddress(bytesToHex(r.bytes(20)));
    const recipient = addr();
    const payer = flags & 1 ? addr() : (ZERO as Address);
    const token = addr();
    const verifyingContract = addr();
    const signer = flags & 2 ? addr() : recipient;

    const chainId = r.varint();
    const amount = r.varint();
    const expiresAt = r.varint();
    if (chainId <= 0n || chainId > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    if (amount > UINT256_MAX || expiresAt > UINT256_MAX) return null;

    const nonce = bytesToHex(r.bytes(32));
    if (!HEX32.test(nonce)) return null;

    const dec = new TextDecoder("utf-8", { fatal: true });
    const text = (): string => {
      const n = r.varint();
      if (n > BigInt(MAX_TEXT_BYTES)) throw new Error("text too long");
      return dec.decode(r.bytes(Number(n)));
    };
    const reference = text();
    const purpose = text();

    const sigLen = r.varint();
    if (sigLen === 0n || sigLen > BigInt(MAX_SIG_BYTES)) return null;
    const signature = bytesToHex(r.bytes(Number(sigLen)));

    if (!r.done) return null; // trailing bytes: not something we produced

    const request: SignedPaymentRequest = {
      recipient,
      payer,
      chainId: Number(chainId),
      token,
      amount: amount.toString(),
      reference,
      purpose,
      expiresAt: expiresAt.toString(),
      nonce,
      verifyingContract,
      signature,
      signer,
    };

    // Canonical form only. Base64 padding bits, non-minimal varints and redundant flags would otherwise let
    // many different strings decode to the same request, which breaks de-duplication. Accept exactly what
    // the encoder produces.
    return encodeRequestCode(request) === c ? request : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- links and flexible input

const LINK_KEY = "r";

/** `https://host/pay#r=<code>`. The code sits in the URL fragment, which browsers never send to a server. */
export function buildRequestLink(origin: string, req: SignedPaymentRequest): string {
  return `${origin.replace(/\/+$/, "")}/pay#${LINK_KEY}=${encodeRequestCode(req)}`;
}

/** Pull the code out of a full link, a `#r=` fragment, or a bare code. Returns null if none is found. */
export function extractRequestCode(input: string): string | null {
  const t = input.trim();
  if (!t || t.startsWith("{")) return null;

  const fromParams = (params: string): string | null => {
    const v = new URLSearchParams(params).get(LINK_KEY);
    return v && v.length > 0 ? v : null;
  };

  if (/^https?:\/\//i.test(t)) {
    try {
      return fromParams(new URL(t).hash.replace(/^#/, ""));
    } catch {
      return null;
    }
  }
  // Any other URL scheme (ftp:, javascript:, data:, ...) is not a PayGuard link.
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return null;
  if (t.startsWith("#") || t.startsWith(`${LINK_KEY}=`) || t.includes(`#${LINK_KEY}=`)) {
    return fromParams(t.slice(t.indexOf("#") + 1).replace(/^#/, ""));
  }
  return /^[A-Za-z0-9_-]{40,}$/.test(t) ? t : null;
}

/**
 * Accepts everything a person might paste: a payment link, a bare code, or the full JSON.
 * Returns a request, or null if it is none of those. Never throws.
 */
export function parseRequestInput(raw: string): SignedPaymentRequest | null {
  const t = raw.trim();
  if (!t) return null;
  if (t.startsWith("{")) return decodeSignedRequest(t);
  const code = extractRequestCode(t);
  return code ? decodeRequestCode(code) : null;
}
