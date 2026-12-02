// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { InboxPanel } from "./InboxPanel";
import { OWNER } from "./fixtures";

// No NEXT_PUBLIC_PAYGUARD_INBOX: the feature must disappear completely instead of breaking.
vi.mock("@/constants/app", async (orig) => ({
  ...(await orig<typeof import("@/constants/app")>()),
  INBOX_ADDRESS: "",
}));
vi.mock("./useInbox", () => ({
  useInbox: () => ({ items: [], loading: false, refresh: vi.fn(), configured: false }),
}));

afterEach(cleanup);

describe("inbox not configured", () => {
  it("renders nothing", () => {
    const { container } = render(<InboxPanel address={OWNER} onSelect={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
