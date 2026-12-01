// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { privateKeyToAccount } from "viem/accounts";
import type { Address } from "viem";
import { PayLinkClient } from "./PayLinkClient";
import { encodeRequestCode } from "@/lib/signatures/requestLink";
import { buildPaymentRequestTypedData, generateNonce } from "@/lib/signatures/paymentRequest";
import { QDAY, TUSD8 } from "@/constants/app";
import type { PaymentRequestData, SignedPaymentRequest } from "@/types";

// Capture the props the page hands to the (heavy, wallet-dependent) payment flow.
const flowProps = vi.fn();
vi.mock("./NewPaymentFlow", () => ({
  NewPaymentFlow: (props: Record<string, unknown>) => {
    flowProps(props);
    return <div data-testid="flow" />;
  },
}));

const SETTLEMENT = "0x76B28d8A0e95dBF90eDE0cB4C709e6dE30b761C0" as Address;
const account = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");

async function signed(over: Partial<PaymentRequestData> = {}): Promise<SignedPaymentRequest> {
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
    ...over,
  };
  const signature = await account.signTypedData(buildPaymentRequestTypedData(data, SETTLEMENT));
  return { ...data, verifyingContract: SETTLEMENT, signature, signer: account.address };
}

const setHash = (hash: string) => window.history.replaceState(null, "", `/pay${hash}`);

afterEach(() => {
  cleanup();
  flowProps.mockClear();
  window.history.replaceState(null, "", "/");
});

describe("PayLinkClient (/pay)", () => {
  it("explains what to do when the link has no request", () => {
    setHash("");
    render(<PayLinkClient />);
    expect(screen.getByText(/none was found/i)).toBeInTheDocument();
    expect(flowProps).not.toHaveBeenCalled();
  });

  it("rejects a corrupted link and never opens the payment flow", async () => {
    const code = encodeRequestCode(await signed());
    setHash(`#r=${code.slice(0, -10)}`);
    render(<PayLinkClient />);
    expect(screen.getByText(/not a valid PayGuard payment link/i)).toBeInTheDocument();
    expect(screen.getByText(/Do not pay it/i)).toBeInTheDocument();
    expect(flowProps).not.toHaveBeenCalled();
  });

  it("rejects a link that is not ours at all", () => {
    setHash("#r=hello");
    render(<PayLinkClient />);
    expect(screen.getByText(/not a valid PayGuard payment link/i)).toBeInTheDocument();
    expect(flowProps).not.toHaveBeenCalled();
  });

  it("opens the locked payment flow, prefilled from the request", async () => {
    const req = await signed();
    const hash = `#r=${encodeRequestCode(req)}`;
    setHash(hash);
    render(<PayLinkClient />);
    expect(screen.getByTestId("flow")).toBeInTheDocument();
    const props = flowProps.mock.calls[0][0];
    expect(props.requestLocked).toBe(true);
    expect(props.initialRequestRaw).toBe(hash);
    expect(props.initialDraft).toEqual({
      recipient: req.recipient,
      amount: "50",
      purpose: "Logo design",
      reference: "INV-7",
    });
  });

  it("switches to the new request if the link changes while the page is open", async () => {
    const a = await signed({ amount: "1000000" });
    const b = await signed({ amount: "2000000" });
    setHash(`#r=${encodeRequestCode(a)}`);
    render(<PayLinkClient />);
    expect(flowProps.mock.calls.at(-1)![0].initialDraft.amount).toBe("1");

    setHash(`#r=${encodeRequestCode(b)}`);
    await act(async () => {
      window.dispatchEvent(new Event("hashchange"));
    });
    expect(flowProps.mock.calls.at(-1)![0].initialDraft.amount).toBe("2");
  });
});
