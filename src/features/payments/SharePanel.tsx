"use client";

import { useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { usePublicClient, useWriteContract } from "wagmi";
import { formatUnits, type Hex } from "viem";
import {
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Globe,
  ExternalLink,
  Loader2,
  Mail,
  MessageCircle,
  Share2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { usePayGuardWallet } from "@/hooks/usePayGuardWallet";
import { settlementAbi } from "@/lib/blockchain/settlementAbi";
import { inboxAbi } from "@/lib/blockchain/inboxAbi";
import { fitsInbox } from "@/features/inbox/format";
import { useInboxPublication } from "@/features/inbox/useInboxPublication";
import { explainSettlementError, toContractRequest } from "@/lib/blockchain/settlement";
import { requestData } from "@/lib/blockchain/settlePayment";
import { buildRequestLink } from "@/lib/signatures/requestLink";
import { encodeSignedRequest } from "@/lib/signatures/paymentRequest";
import { INBOX_ADDRESS, QDAY, TUSD8, explorerTxUrl } from "@/constants/app";
import { shortAddress } from "@/lib/utils";
import { STATE_LABEL } from "./requestStatus";
import { useRequestStatus } from "./useRequestStatus";
import type { SignedPaymentRequest } from "@/types";

/** Everything the recipient needs after signing: a link, a QR code, share buttons, and live status. */
export function SharePanel({ signed }: { signed: SignedPaymentRequest }) {
  const wallet = usePayGuardWallet();
  const publicClient = usePublicClient({ chainId: QDAY.chainId });
  const { writeContractAsync } = useWriteContract();
  const status = useRequestStatus(signed);

  const [copied, setCopied] = useState<"link" | "json" | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const publication = useInboxPublication(status.requestHash);

  // Built from the current origin, so it works on localhost and on the deployed site alike.
  const link = useMemo(() => buildRequestLink(window.location.origin, signed), [signed]);
  const json = useMemo(() => encodeSignedRequest(signed), [signed]);
  const amount = formatUnits(BigInt(signed.amount), TUSD8.decimals);
  const message = `Payment request: ${amount} ${TUSD8.symbol}${signed.purpose ? ` for ${signed.purpose}` : ""}`;
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const isOpen = status.state === "open";
  const isRecipient = !!wallet.address && wallet.address.toLowerCase() === signed.recipient.toLowerCase();

  const copy = async (text: string, which: "link" | "json") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard unavailable (insecure context): the text is selectable in the box */
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `payguard-request-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const publish = async () => {
    if (!publicClient || !wallet.address || !INBOX_ADDRESS) return;
    setPublishError(null);
    setPublishing(true);
    try {
      const args = [toContractRequest(requestData(signed)), signed.signature as Hex] as const;
      // Simulate first: a rejection (expired, wrong signature, too long...) is explained before any gas is spent.
      await publicClient.simulateContract({ address: INBOX_ADDRESS, abi: inboxAbi, functionName: "publish", args, account: wallet.address });
      const hash = await writeContractAsync({ address: INBOX_ADDRESS, abi: inboxAbi, functionName: "publish", args, chainId: QDAY.chainId });
      await publicClient.waitForTransactionReceipt({ hash });
      publication.refresh();
    } catch (e) {
      setPublishError(explainSettlementError(e));
    } finally {
      setPublishing(false);
    }
  };

  const cancel = async () => {
    if (!publicClient) return;
    setCancelError(null);
    setCancelling(true);
    try {
      const hash = await writeContractAsync({
        address: signed.verifyingContract,
        abi: settlementAbi,
        functionName: "cancelRequest",
        args: [signed.nonce as Hex],
        chainId: QDAY.chainId,
      });
      await publicClient.waitForTransactionReceipt({ hash });
    } catch (e) {
      setCancelError(explainSettlementError(e));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Share this request</CardTitle>
        <CardDescription>
          Send the link or let the payer scan the code. They verify every protected field before paying you.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {/* Live status */}
        <div
          className={`flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm ${
            status.state === "paid"
              ? "border-verified-500/30 bg-verified-500/10 text-verified-400"
              : status.state === "open"
                ? "border-primary-500/30 bg-primary-500/10 text-primary-300"
                : "border-caution-500/30 bg-caution-500/10 text-caution-400"
          }`}
          role="status"
        >
          {status.state === "paid" ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : status.state === "open" ? (
            <Clock className="h-4 w-4 animate-pulse" />
          ) : (
            <XCircle className="h-4 w-4" />
          )}
          <span className="font-medium">
            {status.loading ? "Checking…" : STATE_LABEL[status.state]}
          </span>
          {status.state === "paid" && (
            <span className="text-xs text-slate-300">
              {amount} {TUSD8.symbol}
              {status.paidBy ? ` from ${shortAddress(status.paidBy)}` : ""}
              {status.byAgent ? " (via agent)" : ""}
            </span>
          )}
          {status.txHash && (
            <a
              href={explorerTxUrl(status.txHash)}
              target="_blank"
              rel="noreferrer"
              className="ml-auto flex items-center gap-1 text-xs underline"
            >
              View transaction <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Badge variant="verified">Signature attached</Badge>
          <Badge variant="info">Chain {QDAY.chainId}</Badge>
          <Badge variant="default">
            {amount} {TUSD8.symbol}
          </Badge>
        </div>

        {/* Link */}
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-slate-400">Payment link</p>
          <div className="flex gap-2">
            <Input
              readOnly
              value={link}
              onFocus={(e) => e.currentTarget.select()}
              className="font-mono text-xs"
              aria-label="Payment link"
            />
            <Button variant="secondary" onClick={() => copy(link, "link")} className="shrink-0">
              {copied === "link" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied === "link" ? "Copied" : "Copy"}
            </Button>
          </div>
          <p className="text-[11px] text-slate-500">
            The request lives in the part of the link after the <code>#</code>, which browsers never send to any
            server.
          </p>
        </div>

        {/* QR + share */}
        <div className="flex flex-wrap items-start gap-5">
          <div
            className={`rounded-xl bg-white p-3 transition-opacity ${isOpen ? "" : "opacity-30"}`}
            aria-label="QR code for the payment link"
          >
            <QRCodeSVG value={link} size={176} level="M" marginSize={0} />
          </div>
          <div className="flex min-w-[10rem] flex-col gap-2">
            {canNativeShare && (
              <Button
                variant="secondary"
                onClick={() => navigator.share({ title: "Payment request", text: message, url: link }).catch(() => {})}
              >
                <Share2 className="h-4 w-4" /> Share…
              </Button>
            )}
            <a
              href={`https://wa.me/?text=${encodeURIComponent(`${message}\n${link}`)}`}
              target="_blank"
              rel="noreferrer"
            >
              <Button variant="secondary" className="w-full">
                <MessageCircle className="h-4 w-4" /> WhatsApp
              </Button>
            </a>
            <a href={`mailto:?subject=${encodeURIComponent("Payment request")}&body=${encodeURIComponent(`${message}\n\n${link}`)}`}>
              <Button variant="secondary" className="w-full">
                <Mail className="h-4 w-4" /> Email
              </Button>
            </a>
            {isOpen && isRecipient && (
              <Button variant="ghost" onClick={cancel} disabled={cancelling}>
                {cancelling ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                Cancel request
              </Button>
            )}
          </div>
        </div>
        {cancelError && <p className="text-sm text-danger-400">{cancelError}</p>}

        {INBOX_ADDRESS && isRecipient && isOpen && (
          <div className="flex flex-col gap-2 rounded-lg border border-slate-800 bg-navy-950/40 p-3 text-sm" data-testid="publish-section">
            <p className="font-medium text-slate-200">Deliver through the inbox (optional)</p>
            <p className="text-xs text-slate-400">
              {signed.payer.toLowerCase() === "0x0000000000000000000000000000000000000000"
                ? "This request has no specific payer, so it would appear on the public requests board."
                : `It will appear in ${shortAddress(signed.payer)}'s New Payment page.`}
            </p>
            <p className="flex items-start gap-2 text-xs text-caution-400">
              <Globe className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Publishing is public and permanent: the amount, purpose and payer are visible to everyone on-chain. You
              can still cancel the request so it can no longer be paid. For privacy, share the link or QR instead.
            </p>
            {publication.published ? (
              <p className="flex items-center gap-2 text-xs text-verified-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> Published to the inbox
                {publication.txHash && (
                  <a href={explorerTxUrl(publication.txHash)} target="_blank" rel="noreferrer" className="underline">
                    view transaction
                  </a>
                )}
              </p>
            ) : !fitsInbox(signed.reference, signed.purpose) ? (
              <p className="text-xs text-slate-500">
                The reference (max 64 bytes) or purpose (max 140 bytes) is too long to publish. Share the link instead,
                or sign a shorter request.
              </p>
            ) : (
              <div>
                <Button size="sm" variant="secondary" onClick={publish} disabled={publishing || publication.checking}>
                  {publishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
                  Publish to inbox
                </Button>
              </div>
            )}
            {publishError && <p className="text-xs text-danger-400">{publishError}</p>}
          </div>
        )}

        <details className="rounded-lg border border-slate-800 bg-navy-950/40 p-3 text-sm">
          <summary className="cursor-pointer text-slate-400">Advanced: raw JSON</summary>
          <pre className="mt-3 max-h-48 overflow-auto rounded-lg border border-slate-800 bg-navy-950/70 p-3 text-xs text-slate-300">
            {json}
          </pre>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => copy(json, "json")}>
              {copied === "json" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied === "json" ? "Copied" : "Copy JSON"}
            </Button>
            <Button size="sm" variant="outline" onClick={download}>
              <Download className="h-3.5 w-3.5" /> Download
            </Button>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
