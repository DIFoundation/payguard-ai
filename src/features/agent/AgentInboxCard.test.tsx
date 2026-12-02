// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { AgentInboxCard } from "./AgentInboxCard";
import { fixtureItem, OWNER } from "@/features/inbox/fixtures";
import { resetAgentSession } from "./agentSession";
import { SettlementFlowError } from "@/lib/blockchain/settlePayment";
import type { AgentPolicy, AgentUsage } from "@/lib/agent/policy";
import type { InboxItem } from "@/features/inbox/inboxItems";

vi.mock("@/constants/app", async (orig) => ({
  ...(await orig<typeof import("@/constants/app")>()),
  INBOX_ADDRESS: "0x2222222222222222222222222222222222222222",
}));
vi.mock("wagmi", () => ({
  usePublicClient: () => ({}),
  useWriteContract: () => ({ writeContractAsync: vi.fn() }),
}));
let inboxItems: InboxItem[] = [];
const inboxRefresh = vi.fn();
vi.mock("@/features/inbox/useInbox", () => ({
  useInbox: () => ({ items: inboxItems, loading: false, refresh: inboxRefresh, configured: true }),
}));
let policy: AgentPolicy | undefined;
let usage: AgentUsage | undefined;
vi.mock("./useAgentPolicy", () => ({ useAgentPolicy: () => ({ policy, usage, allowance: 1_000_000_000n, refetch: vi.fn() }) }));

const settleAsAgentFlow = vi.fn();
const settleSignedRequest = vi.fn();
vi.mock("@/lib/agent/agentSettle", async (orig) => ({ ...(await orig<object>()), settleAsAgentFlow: (...a: unknown[]) => settleAsAgentFlow(...a) }));
vi.mock("@/lib/blockchain/settlePayment", async (orig) => ({ ...(await orig<object>()), settleSignedRequest: (...a: unknown[]) => settleSignedRequest(...a) }));
vi.mock("@/lib/blockchain/settleDeps", () => ({ buildAgentDeps: () => ({}), buildSettleDeps: () => ({}) }));
const remember = vi.fn();
vi.mock("./rememberPayment", () => ({ rememberSettlement: (...a: unknown[]) => remember(...a) }));

const ONE = 1_000_000n;
const agent = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b2865c" .padEnd(66, "0") as Hex);
const SETTLEMENT = "0x76B28d8A0e95dBF90eDE0cB4C709e6dE30b761C0" as const;
const TOKEN = "0x456569838f1d43009A91ebA4263147Afd7233483" as const;

const activePolicy = (o: Partial<AgentPolicy> = {}): AgentPolicy => ({
  token: TOKEN, perTxCap: 10n * ONE, dailyCap: 25n * ONE,
  expiry: BigInt(Math.floor(Date.now() / 1000)) + 86_400n, registeredOnly: false, active: true, ...o,
});

const tenEach = () => [
  fixtureItem({ request: { amount: String(10n * ONE), purpose: "Invoice A", expiresAt: "4102444900" } }),
  fixtureItem({ request: { amount: String(10n * ONE), purpose: "Invoice B", expiresAt: "4102445000" } }),
  fixtureItem({ request: { amount: String(10n * ONE), purpose: "Invoice C", expiresAt: "4102445100" } }),
];

const ui = (account: typeof agent | null = agent) => (
  <AgentInboxCard owner={OWNER} settlement={SETTLEMENT} agentAccount={account} onChanged={onChanged} />
);
const onChanged = vi.fn();

beforeEach(() => {
  policy = activePolicy();
  usage = { windowStart: 0n, spent: 0n };
  inboxItems = tenEach();
  [settleAsAgentFlow, settleSignedRequest, remember, inboxRefresh, onChanged].forEach((m) => m.mockReset());
  settleAsAgentFlow.mockImplementation(async (_d: unknown, _o: unknown, req: { nonce: string }) => ({ txHash: `0xtx${req.nonce.slice(-4)}`, requestHash: `0xh${req.nonce.slice(-4)}` }));
  resetAgentSession();
});
afterEach(cleanup);

describe("AgentInboxCard", () => {
  it("summarises what the agent may pay (cumulative daily cap) and what needs the owner", () => {
    render(ui());
    // 10 + 10 fit within 25; the third would exceed the daily cap.
    expect(screen.getByTestId("inbox-summary")).toHaveTextContent("2 the agent can pay (20 tUSD8) · 1 need your approval");
    expect(screen.getAllByText("Agent can pay")).toHaveLength(2);
    expect(screen.getByText(/24-hour spending limit/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /pay 2 with agent/i })).toBeEnabled();
  });

  it("pays only the eligible invoices, in order, and records each payment", async () => {
    render(ui());
    fireEvent.click(screen.getByRole("button", { name: /pay 2 with agent/i }));
    await waitFor(() => expect(settleAsAgentFlow).toHaveBeenCalledTimes(2));
    const paid = settleAsAgentFlow.mock.calls.map((c) => (c[2] as { purpose: string }).purpose);
    expect(paid).toEqual(["Invoice A", "Invoice B"]); // soonest expiry first, never Invoice C
    await waitFor(() => expect(remember).toHaveBeenCalledTimes(2));
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(inboxRefresh).toHaveBeenCalled();
    expect(await screen.findAllByText("Paid")).toHaveLength(2);
  });

  it("one failed invoice does not stop the others, and says why", async () => {
    settleAsAgentFlow
      .mockRejectedValueOnce(new SettlementFlowError("ERC20InsufficientAllowance", "The owner's token allowance is too low."))
      .mockResolvedValueOnce({ txHash: "0xtxB", requestHash: "0xhB" });
    render(ui());
    fireEvent.click(screen.getByRole("button", { name: /pay 2 with agent/i }));
    expect(await screen.findByText(/allowance is too low/i)).toBeInTheDocument();
    await waitFor(() => expect(settleAsAgentFlow).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Paid")).toBeInTheDocument();
    expect(remember).toHaveBeenCalledTimes(1); // only the successful one is recorded
  });

  it("offers 'Pay as owner' for a limit the owner can override, and runs the human flow", async () => {
    settleSignedRequest.mockResolvedValue({ txHash: "0xowner", requestHash: "0xh" });
    render(ui());
    fireEvent.click(screen.getByRole("button", { name: /pay as owner/i }));
    await waitFor(() => expect(settleSignedRequest).toHaveBeenCalledOnce());
    expect((settleSignedRequest.mock.calls[0][1] as { purpose: string }).purpose).toBe("Invoice C");
    expect(settleSignedRequest.mock.calls[0][2]).toBe(OWNER);
    expect(await screen.findByText("Paid")).toBeInTheDocument();
    expect(remember).toHaveBeenCalledOnce();
  });

  it("a request above the per-payment cap goes to the owner, not the agent", () => {
    inboxItems = [fixtureItem({ request: { amount: String(11n * ONE), purpose: "Big one" } })];
    render(ui());
    expect(screen.getByText(/above the agent's per-payment limit/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pay \d+ with agent/i })).toBeNull();
    expect(screen.getByRole("button", { name: /pay as owner/i })).toBeInTheDocument();
  });

  it("respects registered-only using the real registry status", () => {
    policy = activePolicy({ registeredOnly: true });
    inboxItems = [
      fixtureItem({ registered: true, request: { purpose: "Known" } }),
      fixtureItem({ registered: false, tier: "unverified", request: { purpose: "Stranger" } }),
    ];
    render(ui());
    expect(screen.getByTestId("inbox-summary")).toHaveTextContent("1 the agent can pay");
    expect(screen.getByText(/only pay PayGuard-registered recipients/i)).toBeInTheDocument();
  });

  it("does nothing (no buttons) when the agent has no active permission", () => {
    policy = activePolicy({ active: false });
    render(ui());
    expect(screen.getByText(/no active permission/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pay/i })).toBeNull();
    expect(settleAsAgentFlow).not.toHaveBeenCalled();
  });

  it("needs the demo agent to run, and says so", () => {
    render(ui(null));
    expect(screen.getByRole("button", { name: /pay 2 with agent/i })).toBeDisabled();
    expect(screen.getByText(/generate the demo agent/i)).toBeInTheDocument();
  });

  it("says so when there is nothing to pay", () => {
    inboxItems = [];
    render(ui());
    expect(screen.getByText("No open invoices addressed to you.")).toBeInTheDocument();
  });

  it("ignores paid or cancelled requests", () => {
    inboxItems = [fixtureItem({ state: "paid" }), fixtureItem({ state: "cancelled" })];
    render(ui());
    expect(screen.queryByTestId("inbox-summary")).toBeNull();
  });
});

// keep act imported for future async state flushing helpers
void act;
