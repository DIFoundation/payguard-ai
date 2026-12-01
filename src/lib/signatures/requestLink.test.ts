import { describe, expect, it } from "vitest";
import { bytesToHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildRequestLink,
  decodeRequestCode,
  encodeRequestCode,
  extractRequestCode,
  parseRequestInput,
} from "./requestLink";
import {
  buildPaymentRequestTypedData,
  encodeSignedRequest,
  generateNonce,
  recoverPaymentRequestSigner,
} from "./paymentRequest";
import { QDAY, TUSD8 } from "@/constants/app";
import type { PaymentRequestData, SignedPaymentRequest } from "@/types";

const SETTLEMENT = "0x76B28d8A0e95dBF90eDE0cB4C709e6dE30b761C0" as Address;
const account = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const ZERO = "0x0000000000000000000000000000000000000000" as Address;

async function makeSigned(over: Partial<PaymentRequestData> = {}): Promise<SignedPaymentRequest> {
  const data: PaymentRequestData = {
    recipient: account.address,
    payer: ZERO,
    chainId: QDAY.chainId,
    token: TUSD8.address,
    amount: "50000000",
    reference: "INV-1042",
    purpose: "Design invoice",
    expiresAt: "1900000000",
    nonce: generateNonce(),
    ...over,
  };
  const signature = await account.signTypedData(buildPaymentRequestTypedData(data, SETTLEMENT));
  return { ...data, verifyingContract: SETTLEMENT, signature, signer: account.address };
}

/** Deterministic PRNG so fuzz tests never flake. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}
const randBytes = (r: () => number, n: number) => Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
const randAddr = (r: () => number) => bytesToHex(randBytes(r, 20)) as Address;
const norm = (q: SignedPaymentRequest) => JSON.stringify(q, (_k, v) => (typeof v === "string" ? v.toLowerCase() : v));

describe("compact request code", () => {
  it("round-trips a real signed request", async () => {
    const req = await makeSigned();
    const back = decodeRequestCode(encodeRequestCode(req))!;
    expect(norm(back)).toBe(norm(req));
  });

  it("the decoded request still verifies against its real signature", async () => {
    const req = await makeSigned();
    const back = decodeRequestCode(encodeRequestCode(req))!;
    const { signature, signer, verifyingContract, ...data } = back;
    void signer;
    const recovered = await recoverPaymentRequestSigner(data, signature as Hex, verifyingContract);
    expect(recovered?.toLowerCase()).toBe(account.address.toLowerCase());
  });

  it("is much shorter than the JSON, and link-sized", async () => {
    const req = await makeSigned();
    const code = encodeRequestCode(req);
    const link = buildRequestLink("https://payguard.vercel.app", req);
    expect(code.length).toBeLessThan(300);
    expect(link.length).toBeLessThan(340);
    expect(code.length).toBeLessThan(encodeSignedRequest(req).length / 2);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/); // URL-safe, no padding
  });

  it("handles a bound payer, a distinct signer, unicode text and empty text", async () => {
    const payer = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;
    const a = await makeSigned({ payer, reference: "", purpose: "Café ☕ 設計 🎨" });
    expect(decodeRequestCode(encodeRequestCode(a))).toMatchObject({ payer, reference: "", purpose: "Café ☕ 設計 🎨" });

    const b = { ...(await makeSigned()), signer: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address };
    expect(decodeRequestCode(encodeRequestCode(b))!.signer).toBe(b.signer);
    expect(decodeRequestCode(encodeRequestCode(b))!.recipient).toBe(account.address);
  });

  it("round-trips 300 random requests exactly (including long signatures and huge amounts)", () => {
    const r = rng(42);
    for (let i = 0; i < 300; i++) {
      const sigLen = r() < 0.7 ? 65 : 1 + Math.floor(r() * 200);
      const req: SignedPaymentRequest = {
        recipient: randAddr(r),
        payer: r() < 0.5 ? ZERO : randAddr(r),
        chainId: 1 + Math.floor(r() * 1_000_000),
        token: randAddr(r),
        amount: BigInt(`0x${bytesToHex(randBytes(r, 1 + Math.floor(r() * 31))).slice(2)}`).toString(),
        reference: "ref-" + Math.floor(r() * 1e9),
        purpose: r() < 0.3 ? "💸 " + "x".repeat(Math.floor(r() * 80)) : "",
        expiresAt: String(1_700_000_000 + Math.floor(r() * 400_000_000)),
        nonce: bytesToHex(randBytes(r, 32)),
        verifyingContract: randAddr(r),
        signature: bytesToHex(randBytes(r, sigLen)),
        signer: randAddr(r),
      };
      const back = decodeRequestCode(encodeRequestCode(req));
      expect(back, `case ${i}`).not.toBeNull();
      expect(norm(back!), `case ${i}`).toBe(norm(req));
    }
  });
});

describe("decoder safety (untrusted input)", () => {
  it("never throws on garbage and returns null", () => {
    const r = rng(7);
    const junk = [
      "", " ", "not a code", "////", "AAAA", "A".repeat(5000), "%%%%%%", "0x1234", "{}", "null",
      ...Array.from({ length: 200 }, () => Buffer.from(randBytes(r, Math.floor(r() * 300))).toString("base64url")),
    ];
    for (const j of junk) expect(decodeRequestCode(j)).toBeNull();
  });

  it("rejects every truncation of a valid code", async () => {
    const code = encodeRequestCode(await makeSigned());
    for (let n = 0; n < code.length; n++) expect(decodeRequestCode(code.slice(0, n)), `len ${n}`).toBeNull();
  });

  it("rejects trailing bytes appended to a valid code", async () => {
    const code = encodeRequestCode(await makeSigned());
    expect(decodeRequestCode(code + "AAAA")).toBeNull();
    expect(decodeRequestCode(code + "A")).toBeNull();
  });

  it("a corrupted character either fails to decode or yields a DIFFERENT request, never the original", async () => {
    const req = await makeSigned();
    const code = encodeRequestCode(req);
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let decodedDifferent = 0;
    for (let i = 0; i < code.length; i++) {
      const c = alphabet[(alphabet.indexOf(code[i]) + 1) % alphabet.length];
      const mutated = code.slice(0, i) + c + code.slice(i + 1);
      const back = decodeRequestCode(mutated);
      if (back) {
        decodedDifferent++;
        expect(norm(back)).not.toBe(norm(req));
      }
    }
    expect(decodedDifferent).toBeGreaterThan(0); // some mutations still parse...
    // ...and every one of those is caught later: the signature no longer matches the changed fields.
  });

  it("a mutated request that still decodes fails signature verification", async () => {
    const req = await makeSigned();
    const code = encodeRequestCode(req);
    // mutate inside the amount (just after recipient 20 + token 20 + contract 20 + 2 header bytes + chain varint)
    const bytes = Buffer.from(code, "base64url");
    bytes[2 + 20 + 20 + 20 + 3] ^= 0x01;
    const back = decodeRequestCode(Buffer.from(bytes).toString("base64url"));
    if (back) {
      const { signature, signer, verifyingContract, ...data } = back;
      void signer;
      const recovered = await recoverPaymentRequestSigner(data, signature as Hex, verifyingContract);
      expect(recovered?.toLowerCase()).not.toBe(account.address.toLowerCase());
    }
  });

  it("rejects a wrong version, unknown flag bits, a zero chain id and an out-of-range amount", async () => {
    const req = await makeSigned();
    const bytes = Buffer.from(encodeRequestCode(req), "base64url");

    const v = Buffer.from(bytes); v[0] = 9;
    expect(decodeRequestCode(v.toString("base64url"))).toBeNull();

    const f = Buffer.from(bytes); f[1] |= 0x80;
    expect(decodeRequestCode(f.toString("base64url"))).toBeNull();

    const zeroChain = encodeRequestCode({ ...req, chainId: 1 });
    const zb = Buffer.from(zeroChain, "base64url"); zb[2 + 20 + 20 + 20] = 0; // chain varint -> 0
    expect(decodeRequestCode(zb.toString("base64url"))).toBeNull();

    const huge = encodeRequestCode({ ...req, amount: (1n << 256n).toString() });
    expect(decodeRequestCode(huge)).toBeNull();
  });

  it("accepts only the canonical encoding: padding bits and non-minimal varints are rejected", async () => {
    const req = await makeSigned();
    const code = encodeRequestCode(req);
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    // The last character carries unused padding bits: changing only those must NOT decode to the same request.
    const last = alphabet.indexOf(code[code.length - 1]);
    for (let delta = 1; delta < 4; delta++) {
      const variant = code.slice(0, -1) + alphabet[(last + delta) % 64];
      const back = decodeRequestCode(variant);
      expect(back === null || norm(back) !== norm(req)).toBe(true);
    }
    // A non-minimal varint (amount with a redundant continuation byte) is not what we produce.
    const bytes = Buffer.from(code, "base64url");
    const amountAt = 2 + 20 + 20 + 20 + 3; // header + three addresses + 3-byte chain id varint
    const padded = Buffer.concat([bytes.subarray(0, amountAt), Buffer.from([bytes[amountAt] | 0x80, 0x00]), bytes.subarray(amountAt + 1)]);
    expect(decodeRequestCode(padded.toString("base64url"))).toBeNull();
  });

  it("every string that decodes re-encodes to itself (no two codes mean the same request)", async () => {
    const code = encodeRequestCode(await makeSigned());
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    for (let i = 0; i < code.length; i++) {
      for (const c of [alphabet[(alphabet.indexOf(code[i]) + 5) % 64], alphabet[(alphabet.indexOf(code[i]) + 31) % 64]]) {
        const back = decodeRequestCode(code.slice(0, i) + c + code.slice(i + 1));
        if (back) expect(encodeRequestCode(back)).toBe(code.slice(0, i) + c + code.slice(i + 1));
      }
    }
  });

  it("rejects invalid UTF-8 in text fields", async () => {
    const req = await makeSigned({ reference: "AB", purpose: "" });
    const bytes = Buffer.from(encodeRequestCode(req), "base64url");
    const at = bytes.indexOf(Buffer.from("AB")); // reference text
    bytes[at] = 0xff; // invalid UTF-8
    expect(decodeRequestCode(bytes.toString("base64url"))).toBeNull();
  });
});

describe("links and flexible input", () => {
  it("builds a fragment link: the payload is never in the path or query string", async () => {
    const req = await makeSigned();
    const link = buildRequestLink("https://app.example.com/", req);
    const u = new URL(link);
    expect(u.pathname).toBe("/pay");
    expect(u.search).toBe("");
    expect(u.hash.startsWith("#r=")).toBe(true);
    expect(link).not.toContain("//pay");
  });

  it("parses every form a person might paste", async () => {
    const req = await makeSigned();
    const code = encodeRequestCode(req);
    const forms = [
      buildRequestLink("https://app.example.com", req),
      `  ${buildRequestLink("http://localhost:3000", req)}  \n`,
      `#r=${code}`,
      `r=${code}`,
      `https://app.example.com/pay?utm=x#r=${code}`,
      code,
      encodeSignedRequest(req),
    ];
    for (const f of forms) expect(norm(parseRequestInput(f)!), f.slice(0, 40)).toBe(norm(req));
  });

  it("returns null for anything else", async () => {
    const req = await makeSigned();
    for (const bad of ["", "hello", "https://example.com/pay", "https://example.com/pay#r=", "javascript:alert(1)", "ftp://x/#r=" + encodeRequestCode(req), "{bad json", "0x1234"]) {
      expect(parseRequestInput(bad), bad).toBeNull();
    }
  });

  it("extractRequestCode finds the code or nothing", async () => {
    const code = encodeRequestCode(await makeSigned());
    expect(extractRequestCode(`https://x.io/pay#r=${code}`)).toBe(code);
    expect(extractRequestCode("https://x.io/pay")).toBeNull();
    expect(extractRequestCode("{}")).toBeNull();
  });
});
