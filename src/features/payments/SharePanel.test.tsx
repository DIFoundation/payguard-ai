// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { SharePanel } from "./SharePanel";
import type { RequestStatus } from "./useRequestStatus";
import { parseRequestInput } from "@/lib/signatures/requestLink";
import { buildPaymentRequestTypedData, generateNonce } from "@/lib/signatures/paymentRequest";
import { QDAY, TUSD8 } from "@/constants/app";
import type { PaymentRequestData, SignedPaymentRequest } from "@/types";

let status: RequestStatus;
let walletAddress: string | undefined;
const writeContractAsync = vi.fn();
const waitForTransactionReceipt = vi.fn();

vi.mock("wagmi", () => ({
  usePublicClient: () => ({ waitForTransactionReceipt }),
  useWriteContract: () => ({ writeContractAsync }),
}));
vi.mock("@/hooks/usePayGuardWallet", () => ({ usePayGuardWallet: () => ({ address: walletAddress }) }));
vi.mock("./useRequestStatus", () => ({ useRequestStatus: () => status }));

const SETTLEMENT = "0x76B28d8A0e95dBF90eDE0cB4C709e6dE30b761C0" as Address;
const account = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const OTHER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

async function signed(): Promise<SignedPaymentRequest> {
  const data: PaymentRequestData = {
    recipient: account.address,
    payer: "0x0000000000000000000000000000000000000000",
    chainId: QDAY.chainId,
    token: TUSD8.address,
    amount: "50000000",
    reference: "INV-7",
    purpose: "Logo design",
    expiresAt: "1900000000",
    nonce: generateNonce(),
  };
  const signature = await account.signTypedData(buildPaymentRequestTypedData(data, SETTLEMENT));
  return { ...data, verifyingContract: SETTLEMENT, signature, signer: account.address };
}

const open: RequestStatus = { state: "open", loading: false, byAgent: false };

beforeEach(() => {
  status = open;
  walletAddress = account.address;
  writeContractAsync.mockReset();
  waitForTransactionReceipt.mockReset();
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(cleanup);

describe("SharePanel", () => {
  it("shows a link that, pasted back into the app, recovers exactly the signed request", async () => {
    const req = await signed();
    render(<SharePanel signed={req} />);
    const link = (screen.getByLabelText("Payment link") as HTMLInputElement).value;
    expect(link.startsWith(`${window.location.origin}/pay#r=`)).toBe(true);
    const back = parseRequestInput(link)!;
    expect(back.signature).toBe(req.signature);
    expect(back.amount).toBe("50000000");
    expect(back.recipient.toLowerCase()).toBe(account.address.toLowerCase());
  });

  it("renders a scannable QR code for that link", async () => {
    const { container } = render(<SharePanel signed={await signed()} />);
    const qr = container.querySelector('[aria-label="QR code for the payment link"] svg');
    expect(qr).not.toBeNull();
    expect(qr!.querySelectorAll("path").length).toBeGreaterThan(0);
  });

  it("copies the link to the clipboard", async () => {
    render(<SharePanel signed={await signed()} />);
    const link = (screen.getByLabelText("Payment link") as HTMLInputElement).value;
    fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(link));
    expect(await screen.findByRole("button", { name: /copied/i })).toBeInTheDocument();
  });

  it("offers WhatsApp and email sharing with the link included", async () => {
    render(<SharePanel signed={await signed()} />);
    const link = (screen.getByLabelText("Payment link") as HTMLInputElement).value;
    const wa = screen.getByRole("button", { name: /whatsapp/i }).closest("a")!;
    expect(decodeURIComponent(wa.getAttribute("href")!)).toContain(link);
    expect(decodeURIComponent(wa.getAttribute("href")!)).toContain("50 tUSD8 for Logo design");
    const mail = screen.getByRole("button", { name: /email/i }).closest("a")!;
    expect(mail.getAttribute("href")!.startsWith("mailto:")).toBe(true);
  });

  it("keeps the raw JSON available under Advanced", async () => {
    const req = await signed();
    render(<SharePanel signed={req} />);
    expect(screen.getByText("Advanced: raw JSON")).toBeInTheDocument();
    expect(document.querySelector("pre")!.textContent).toContain(req.signature);
  });

  it("shows no publish option when the inbox is not configured", async () => {
    render(<SharePanel signed={await signed()} />);
    expect(screen.queryByTestId("publish-section")).toBeNull();
  });

  describe("live status", () => {
    it("open: waiting for payment", async () => {
      render(<SharePanel signed={await signed()} />);
      expect(screen.getByRole("status")).toHaveTextContent("Waiting for payment");
    });

    it("paid: confirms, names the payer, and links to the transaction", async () => {
      status = { state: "paid", loading: false, byAgent: true, paidBy: OTHER as Address, txHash: ("0x" + "ab".repeat(32)) as Hex };
      render(<SharePanel signed={await signed()} />);
      const s = screen.getByRole("status");
      expect(s).toHaveTextContent("Paid");
      expect(s).toHaveTextContent("via agent");
      expect(screen.getByRole("link", { name: /view transaction/i }).getAttribute("href")).toContain("ab".repeat(32));
    });

    it.each([["cancelled", "Cancelled"], ["expired", "Expired"]] as const)("%s", async (state, label) => {
      status = { state, loading: false, byAgent: false };
      render(<SharePanel signed={await signed()} />);
      expect(screen.getByRole("status")).toHaveTextContent(label);
    });

    it("shows Checking while the first read is in flight", async () => {
      status = { ...open, loading: true };
      render(<SharePanel signed={await signed()} />);
      expect(screen.getByRole("status")).toHaveTextContent("Checking");
    });
  });

  describe("cancel", () => {
    it("is offered to the recipient while the request is open", async () => {
      render(<SharePanel signed={await signed()} />);
      expect(screen.getByRole("button", { name: /cancel request/i })).toBeInTheDocument();
    });

    it("is NOT offered to anyone else", async () => {
      walletAddress = OTHER;
      render(<SharePanel signed={await signed()} />);
      expect(screen.queryByRole("button", { name: /cancel request/i })).toBeNull();
    });

    it.each(["paid", "cancelled", "expired"] as const)("is not offered once the request is %s", async (state) => {
      status = { state, loading: false, byAgent: false };
      render(<SharePanel signed={await signed()} />);
      expect(screen.queryByRole("button", { name: /cancel request/i })).toBeNull();
    });

    it("calls cancelRequest with the request's nonce on the settlement contract", async () => {
      const req = await signed();
      writeContractAsync.mockResolvedValue("0xdead");
      waitForTransactionReceipt.mockResolvedValue({ status: "success" });
      render(<SharePanel signed={req} />);
      fireEvent.click(screen.getByRole("button", { name: /cancel request/i }));
      await waitFor(() => expect(writeContractAsync).toHaveBeenCalledOnce());
      expect(writeContractAsync.mock.calls[0][0]).toMatchObject({
        address: SETTLEMENT,
        functionName: "cancelRequest",
        args: [req.nonce],
      });
    });

    it("shows a plain-language message if cancelling fails", async () => {
      writeContractAsync.mockRejectedValue(new Error("User rejected the request."));
      render(<SharePanel signed={await signed()} />);
      fireEvent.click(screen.getByRole("button", { name: /cancel request/i }));
      expect(await screen.findByText(/rejected the request/i)).toBeInTheDocument();
    });
  });
});
