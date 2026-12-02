// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { InboxPanel } from "./InboxPanel";
import { fixtureItem, OWNER } from "./fixtures";
import type { InboxItem } from "./inboxItems";

vi.mock("@/constants/app", async (orig) => ({
  ...(await orig<typeof import("@/constants/app")>()),
  INBOX_ADDRESS: "0x2222222222222222222222222222222222222222",
}));

type Result = { items: InboxItem[]; loading: boolean; error?: string; refresh: () => void; configured: boolean };
let addressed: Result;
let board: Result;
const useInbox = vi.fn((...args: unknown[]) => (args[1] === "addressed" ? addressed : board));
vi.mock("./useInbox", () => ({ useInbox: (...args: unknown[]) => useInbox(...args) }));

const result = (items: InboxItem[], over: Partial<Result> = {}): Result => ({
  items, loading: false, refresh: vi.fn(), configured: true, ...over,
});

beforeEach(() => {
  addressed = result([]);
  board = result([]);
  useInbox.mockClear();
});
afterEach(cleanup);

describe("InboxPanel", () => {
  it("lists trusted requests addressed to you and lets you pick one", () => {
    const a = fixtureItem({ tier: "saved", request: { amount: "25000000", purpose: "Website" } });
    addressed = result([a]);
    const onSelect = vi.fn();
    render(<InboxPanel address={OWNER} onSelect={onSelect} />);
    expect(screen.getByText("25 tUSD8")).toBeInTheDocument();
    expect(screen.getByText("Saved contact")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(onSelect).toHaveBeenCalledWith(a.request);
  });

  it("keeps unverified senders collapsed behind a warning", () => {
    const trusted = fixtureItem({ tier: "registered" });
    const stranger = fixtureItem({ tier: "unverified", request: { purpose: "Totally legit" } });
    addressed = result([trusted, stranger]);
    const { container } = render(<InboxPanel address={OWNER} onSelect={vi.fn()} />);
    const details = container.querySelector("details")!;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(within(details).getByText(/Unverified senders \(1\)/)).toBeInTheDocument();
    expect(within(details).getByText(/like email from a stranger/i)).toBeInTheDocument();
    expect(within(details).getByText(/Totally legit/)).toBeInTheDocument();
  });

  it("shows the number of open requests on the tab, counting every sender", () => {
    addressed = result([fixtureItem(), fixtureItem({ tier: "unverified" }), fixtureItem({ state: "paid" })]);
    render(<InboxPanel address={OWNER} onSelect={vi.fn()} />);
    expect(screen.getByRole("tab", { name: "For you (2)" })).toBeInTheDocument();
  });

  it("hides paid, cancelled and expired requests until asked, and they cannot be reviewed", () => {
    addressed = result([fixtureItem(), fixtureItem({ state: "paid", request: { purpose: "Old invoice" } })]);
    render(<InboxPanel address={OWNER} onSelect={vi.fn()} />);
    expect(screen.queryByText(/Old invoice/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/show paid, cancelled and expired/i));
    expect(screen.getByText(/Old invoice/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Review" })).toHaveLength(1); // only the open one
  });

  it("does not load the public board until you open that tab", () => {
    render(<InboxPanel address={OWNER} onSelect={vi.fn()} />);
    expect(useInbox).toHaveBeenCalledWith(undefined, "public", { enabled: false });
    fireEvent.click(screen.getByRole("tab", { name: "Public" }));
    expect(useInbox).toHaveBeenLastCalledWith(undefined, "public", { enabled: true });
  });

  it("public board: warns, and hides unverified senders unless you opt in", () => {
    board = result([
      fixtureItem({ tier: "registered", request: { purpose: "Registered shop" } }),
      fixtureItem({ tier: "unverified", request: { purpose: "Send me money" } }),
    ]);
    render(<InboxPanel address={OWNER} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Public" }));
    expect(screen.getByText(/anyone can publish one/i)).toBeInTheDocument();
    expect(screen.getByText(/Registered shop/)).toBeInTheDocument();
    expect(screen.queryByText(/Send me money/)).toBeNull();

    fireEvent.click(screen.getByLabelText(/show 1 request from unverified senders/i));
    expect(screen.getByText(/Send me money/)).toBeInTheDocument();
  });

  it("explains empty states per tab", () => {
    render(<InboxPanel address={OWNER} onSelect={vi.fn()} />);
    expect(screen.getByText("No open requests addressed to you.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Public" }));
    expect(screen.getByText("No open public requests.")).toBeInTheDocument();
  });

  it("shows read errors and a loading state", () => {
    addressed = result([], { error: "Could not read the inbox: boom" });
    const { rerender } = render(<InboxPanel address={OWNER} onSelect={vi.fn()} />);
    expect(screen.getByText(/Could not read the inbox: boom/)).toBeInTheDocument();
    addressed = result([], { loading: true });
    rerender(<InboxPanel address={OWNER} onSelect={vi.fn()} />);
    expect(screen.getByText(/Reading requests from the chain/)).toBeInTheDocument();
  });

  it("refresh asks the active tab to reload", () => {
    render(<InboxPanel address={OWNER} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /refresh/i }));
    expect(addressed.refresh).toHaveBeenCalled();
  });
});
