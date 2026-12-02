// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SharePanel } from "./SharePanel";
import type { RequestStatus } from "./useRequestStatus";
import { fixtureRequest } from "@/features/inbox/fixtures";
import type { Address, Hex } from "viem";

const { INBOX } = vi.hoisted(() => ({ INBOX: "0x2222222222222222222222222222222222222222" }));
vi.mock("@/constants/app", async (orig) => ({ ...(await orig<typeof import("@/constants/app")>()), INBOX_ADDRESS: INBOX }));

const RECIPIENT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
let status: RequestStatus;
let walletAddress: string | undefined;
const writeContractAsync = vi.fn();
const waitForTransactionReceipt = vi.fn();
const simulateContract = vi.fn();
vi.mock("wagmi", () => ({
  usePublicClient: () => ({ waitForTransactionReceipt, simulateContract }),
  useWriteContract: () => ({ writeContractAsync }),
}));
vi.mock("@/hooks/usePayGuardWallet", () => ({ usePayGuardWallet: () => ({ address: walletAddress }) }));
vi.mock("./useRequestStatus", () => ({ useRequestStatus: () => status }));

let publication = { published: false, txHash: undefined as Hex | undefined, checking: false, refresh: vi.fn() };
vi.mock("@/features/inbox/useInboxPublication", () => ({ useInboxPublication: () => publication }));

const open: RequestStatus = { state: "open", loading: false, byAgent: false, requestHash: `0x${"cd".repeat(32)}` };

beforeEach(() => {
  status = open;
  walletAddress = RECIPIENT;
  publication = { published: false, txHash: undefined, checking: false, refresh: vi.fn() };
  [writeContractAsync, waitForTransactionReceipt, simulateContract].forEach((m) => m.mockReset());
  Object.assign(navigator, { clipboard: { writeText: vi.fn() } });
});
afterEach(cleanup);

describe("SharePanel: publish to inbox", () => {
  it("is offered to the recipient of an open request, with a clear privacy warning", () => {
    render(<SharePanel signed={fixtureRequest()} />);
    const s = screen.getByTestId("publish-section");
    expect(s).toHaveTextContent("public and permanent");
    expect(s).toHaveTextContent("public requests board"); // no specific payer
    expect(screen.getByRole("button", { name: /publish to inbox/i })).toBeInTheDocument();
  });

  it("says who will see an addressed request", () => {
    const payer = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address;
    render(<SharePanel signed={fixtureRequest({ payer })} />);
    expect(screen.getByTestId("publish-section")).toHaveTextContent("0x3C44…93BC's New Payment page");
  });

  it("is hidden for other wallets and for requests that are no longer open", () => {
    walletAddress = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
    const { unmount } = render(<SharePanel signed={fixtureRequest()} />);
    expect(screen.queryByTestId("publish-section")).toBeNull();
    unmount();

    walletAddress = RECIPIENT;
    status = { ...open, state: "paid" };
    render(<SharePanel signed={fixtureRequest()} />);
    expect(screen.queryByTestId("publish-section")).toBeNull();
  });

  it("simulates first, then publishes with the Solidity field names (paymentRef) and the signature", async () => {
    simulateContract.mockResolvedValue({});
    writeContractAsync.mockResolvedValue("0xabc");
    waitForTransactionReceipt.mockResolvedValue({ status: "success" });
    const req = fixtureRequest({ reference: "INV-7", purpose: "Café ☕" });
    render(<SharePanel signed={req} />);
    fireEvent.click(screen.getByRole("button", { name: /publish to inbox/i }));
    await waitFor(() => expect(writeContractAsync).toHaveBeenCalledOnce());

    const sim = simulateContract.mock.calls[0][0];
    const write = writeContractAsync.mock.calls[0][0];
    expect(sim.functionName).toBe("publish");
    expect(sim.account).toBe(RECIPIENT);
    expect(write.address).toBe(INBOX);
    const [contractReq, signature] = write.args;
    expect(contractReq).toMatchObject({ paymentRef: "INV-7", purpose: "Café ☕", amount: 10_000_000n, nonce: req.nonce });
    expect(contractReq.reference).toBeUndefined(); // `reference` is reserved in Solidity
    expect(signature).toBe(req.signature);
    await waitFor(() => expect(publication.refresh).toHaveBeenCalled());
  });

  it("a rejected simulation shows the reason and sends nothing (no gas spent)", async () => {
    simulateContract.mockRejectedValue(new Error("This payment request has expired."));
    render(<SharePanel signed={fixtureRequest()} />);
    fireEvent.click(screen.getByRole("button", { name: /publish to inbox/i }));
    expect(await screen.findByText(/has expired/i)).toBeInTheDocument();
    expect(writeContractAsync).not.toHaveBeenCalled();
  });

  it("explains instead of offering Publish when the text is too long for the inbox", () => {
    render(<SharePanel signed={fixtureRequest({ purpose: "x".repeat(141) })} />);
    expect(screen.getByTestId("publish-section")).toHaveTextContent("too long to publish");
    expect(screen.queryByRole("button", { name: /publish to inbox/i })).toBeNull();
  });

  it("counts bytes, so 36 emoji (144 bytes) are too long", () => {
    render(<SharePanel signed={fixtureRequest({ purpose: "🎨".repeat(36) })} />);
    expect(screen.queryByRole("button", { name: /publish to inbox/i })).toBeNull();
  });

  it("shows 'Published' with the transaction instead of the button once published", () => {
    publication = { ...publication, published: true, txHash: `0x${"ef".repeat(32)}` as Hex };
    render(<SharePanel signed={fixtureRequest()} />);
    expect(screen.getByTestId("publish-section")).toHaveTextContent("Published to the inbox");
    expect(screen.getByRole("link", { name: /view transaction/i }).getAttribute("href")).toContain("ef".repeat(32));
    expect(screen.queryByRole("button", { name: /publish to inbox/i })).toBeNull();
  });
});
