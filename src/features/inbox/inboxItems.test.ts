import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import {
  applySpend,
  dedupeByHash,
  deriveState,
  groupByTrust,
  planAgentBatch,
  requestFromLog,
  senderTier,
  sortItems,
  type InboxItem,
  type PublishedLog,
} from "./inboxItems";
import {
  buildPaymentRequestTypedData,
  generateNonce,
  recoverPaymentRequestSigner,
} from "@/lib/signatures/paymentRequest";
import { QDAY, TUSD8 } from "@/constants/app";
import type { AgentPolicy } from "@/lib/agent/policy";
import type { PaymentRequestData, SignedPaymentRequest } from "@/types";

const SETTLEMENT = "0x76B28d8A0e95dBF90eDE0cB4C709e6dE30b761C0" as Address;
const NOW = 1_800_000_000n;
const ONE = 1_000_000n;
const account = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

async function signed(over: Partial<PaymentRequestData> = {}): Promise<SignedPaymentRequest> {
  const data: PaymentRequestData = {
    recipient: account.address,
    payer: "0x0000000000000000000000000000000000000000",
    chainId: QDAY.chainId,
    token: TUSD8.address,
    amount: String(10n * ONE),
    reference: "INV-9",
    purpose: "Café ☕ logo",
    expiresAt: String(NOW + 3600n),
    nonce: generateNonce(),
    ...over,
  };
  const signature = await account.signTypedData(buildPaymentRequestTypedData(data, SETTLEMENT));
  return { ...data, verifyingContract: SETTLEMENT, signature, signer: account.address };
}

function logOf(req: SignedPaymentRequest, block = 5n, logIndex = 0, n = 1): PublishedLog {
  return {
    transactionHash: tx(n),
    logIndex,
    blockNumber: block,
    args: {
      requestHash: tx(n + 1000),
      recipient: req.recipient as Address,
      payer: req.payer as Address,
      token: req.token as Address,
      amount: BigInt(req.amount),
      expiresAt: BigInt(req.expiresAt),
      nonce: req.nonce as Hex,
      paymentRef: req.reference,
      purpose: req.purpose,
      signature: req.signature as Hex,
    },
  };
}

const item = (req: SignedPaymentRequest, over: Partial<InboxItem> = {}): InboxItem => ({
  requestHash: tx(1),
  request: req,
  state: "open",
  tier: "registered",
  registered: true,
  block: 1n,
  txHash: tx(1),
  ...over,
});

describe("requestFromLog", () => {
  it("rebuilds exactly the request that was signed, so its signature still verifies", async () => {
    const req = await signed();
    const rebuilt = requestFromLog(logOf(req), { chainId: QDAY.chainId, verifyingContract: SETTLEMENT })!;
    expect(rebuilt).toEqual(req);
    const { signature, signer, verifyingContract, ...data } = rebuilt;
    void signer;
    const who = await recoverPaymentRequestSigner(data, signature as Hex, verifyingContract);
    expect(who?.toLowerCase()).toBe(account.address.toLowerCase());
  });

  it("returns null when the event is missing any field", async () => {
    const full = logOf(await signed());
    for (const k of ["recipient", "payer", "token", "amount", "expiresAt", "nonce", "paymentRef", "purpose", "signature"] as const) {
      const broken = { ...full, args: { ...full.args, [k]: undefined } };
      expect(requestFromLog(broken, { chainId: 1, verifyingContract: SETTLEMENT }), k).toBeNull();
    }
  });

  it("accepts empty reference and purpose (they are valid)", async () => {
    const req = await signed({ reference: "", purpose: "" });
    expect(requestFromLog(logOf(req), { chainId: QDAY.chainId, verifyingContract: SETTLEMENT })).not.toBeNull();
  });
});

describe("dedupeByHash", () => {
  it("keeps the newest event per request, and skips events with no hash", async () => {
    const req = await signed();
    const a = { ...logOf(req, 5n, 0), args: { ...logOf(req).args, requestHash: tx(77) } };
    const b = { ...logOf(req, 9n, 0, 2), args: { ...logOf(req).args, requestHash: tx(77) } };
    const c = { ...logOf(req, 9n, 3, 3), args: { ...logOf(req).args, requestHash: tx(77) } };
    const noHash = { ...logOf(req), args: { ...logOf(req).args, requestHash: undefined } };
    const out = dedupeByHash([a, b, c, noHash]);
    expect(out).toHaveLength(1);
    expect(out[0].logIndex).toBe(3);
  });

  it("treats the hash case-insensitively", async () => {
    const req = await signed();
    const lower = { ...logOf(req, 1n), args: { ...logOf(req).args, requestHash: ("0x" + "ab".repeat(32)) as Hex } };
    const upper = { ...logOf(req, 2n, 0, 2), args: { ...logOf(req).args, requestHash: ("0x" + "AB".repeat(32)) as Hex } };
    expect(dedupeByHash([lower, upper])).toHaveLength(1);
  });
});

describe("senderTier / deriveState", () => {
  it("saved beats registered beats unverified", () => {
    expect(senderTier({ saved: true, registered: true })).toBe("saved");
    expect(senderTier({ saved: false, registered: true })).toBe("registered");
    expect(senderTier({ saved: false, registered: false })).toBe("unverified");
  });

  it("derives state from on-chain facts", async () => {
    const req = await signed();
    expect(deriveState({ paid: false, consumed: false }, req, NOW)).toBe("open");
    expect(deriveState({ paid: true, consumed: true }, req, NOW)).toBe("paid");
    expect(deriveState({ paid: false, consumed: true }, req, NOW)).toBe("cancelled");
    expect(deriveState({ paid: false, consumed: false }, req, NOW + 10_000n)).toBe("expired");
  });
});

describe("sorting and grouping", () => {
  it("open first by soonest expiry, closed after by newest block", async () => {
    const soon = item(await signed({ expiresAt: String(NOW + 100n) }), { requestHash: tx(1) });
    const later = item(await signed({ expiresAt: String(NOW + 900n) }), { requestHash: tx(2) });
    const paidOld = item(await signed(), { state: "paid", block: 3n });
    const paidNew = item(await signed(), { state: "paid", block: 8n });
    const out = sortItems([paidOld, later, paidNew, soon]);
    expect(out).toEqual([soon, later, paidNew, paidOld]);
  });

  it("hides closed requests by default and separates unverified senders", async () => {
    const trusted = item(await signed(), { tier: "saved" });
    const stranger = item(await signed(), { tier: "unverified" });
    const closed = item(await signed(), { state: "expired" });
    const hidden = groupByTrust([trusted, stranger, closed], { showClosed: false });
    expect(hidden.trusted).toEqual([trusted]);
    expect(hidden.unverified).toEqual([stranger]);
    expect(groupByTrust([trusted, closed], { showClosed: true }).trusted).toHaveLength(2);
  });
});

describe("applySpend", () => {
  it("accumulates inside the window and starts a new window after 24h", () => {
    expect(applySpend({ windowStart: NOW - 100n, spent: 5n }, 3n, NOW)).toEqual({ windowStart: NOW - 100n, spent: 8n });
    expect(applySpend({ windowStart: NOW - 86_400n, spent: 99n }, 3n, NOW)).toEqual({ windowStart: NOW, spent: 3n });
    expect(applySpend({ windowStart: 0n, spent: 0n }, 4n, NOW)).toEqual({ windowStart: NOW, spent: 4n });
  });
});

describe("planAgentBatch (what the agent may pay from the inbox)", () => {
  const policy = (o: Partial<AgentPolicy> = {}): AgentPolicy => ({
    token: TUSD8.address,
    perTxCap: 10n * ONE,
    dailyCap: 25n * ONE,
    expiry: NOW + 86_400n,
    registeredOnly: false,
    active: true,
    ...o,
  });
  const fresh = { windowStart: 0n, spent: 0n };

  it("pays within the caps and spends the daily budget in order of urgency", async () => {
    const a = item(await signed({ amount: String(10n * ONE), expiresAt: String(NOW + 100n) }), { requestHash: tx(1) });
    const b = item(await signed({ amount: String(10n * ONE), expiresAt: String(NOW + 200n) }), { requestHash: tx(2) });
    const c = item(await signed({ amount: String(10n * ONE), expiresAt: String(NOW + 300n) }), { requestHash: tx(3) });
    const plan = planAgentBatch([c, a, b], policy(), fresh, NOW);
    expect(plan.map((p) => p.item.requestHash)).toEqual([tx(1), tx(2), tx(3)]); // soonest expiry first
    expect(plan.map((p) => p.preview.ok)).toEqual([true, true, false]); // 10 + 10 fit, third exceeds 25
    expect(plan[2].preview).toMatchObject({ ok: false, reason: "ExceedsDailyCap", needsHuman: true });
  });

  it("flags a request above the per-payment cap for the human", async () => {
    const big = item(await signed({ amount: String(11n * ONE) }));
    const [p] = planAgentBatch([big], policy(), fresh, NOW);
    expect(p.preview).toMatchObject({ ok: false, reason: "ExceedsPerTxCap" });
  });

  it("respects registered-only using the REAL registry status, not the display tier", async () => {
    const savedAndRegistered = item(await signed(), { tier: "saved", registered: true });
    const savedNotRegistered = item(await signed(), { tier: "saved", registered: false });
    const plan = planAgentBatch([savedAndRegistered, savedNotRegistered], policy({ registeredOnly: true }), fresh, NOW);
    const byReg = plan.map((p) => [p.item.registered, p.preview.ok]);
    expect(byReg).toContainEqual([true, true]);
    expect(byReg).toContainEqual([false, false]);
  });

  it("ignores requests that are not open", async () => {
    const paid = item(await signed(), { state: "paid" });
    const cancelled = item(await signed(), { state: "cancelled" });
    expect(planAgentBatch([paid, cancelled], policy(), fresh, NOW)).toEqual([]);
  });

  it("blocks everything when the policy is revoked or expired", async () => {
    const i = item(await signed());
    expect(planAgentBatch([i], policy({ active: false }), fresh, NOW)[0].preview).toMatchObject({ reason: "NoActivePolicy" });
    expect(planAgentBatch([i], policy({ expiry: NOW - 1n }), fresh, NOW)[0].preview).toMatchObject({ reason: "PolicyExpired" });
  });

  it("accounts for spending that already happened today", async () => {
    const i = item(await signed({ amount: String(10n * ONE) }));
    const used = { windowStart: NOW - 60n, spent: 20n * ONE };
    expect(planAgentBatch([i], policy(), used, NOW)[0].preview).toMatchObject({ reason: "ExceedsDailyCap" });
  });
});
