"use client";

import { useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
import { formatUnits } from "viem";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { TUSD8 } from "@/constants/app";
import { parseRequestInput } from "@/lib/signatures/requestLink";
import { NewPaymentFlow } from "./NewPaymentFlow";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/**
 * The /pay page body. The request travels in the URL fragment (#r=...), which the browser never sends
 * to a server, so it is read on the client. Whatever is in the link is untrusted: it is decoded strictly
 * and then goes through the same signature check, risk report and on-chain settlement as any payment.
 */
export function PayLinkClient() {
  // `null` on the server and during hydration, so we never flash "no request" before the hash is read.
  const hash = useSyncExternalStore<string | null>(subscribe, () => window.location.hash, () => null);
  const request = useMemo(() => (hash ? parseRequestInput(hash) : null), [hash]);

  if (hash === null) {
    return <div className="h-48 animate-pulse rounded-xl border border-slate-800 bg-navy-900/40" />;
  }

  if (!hash) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-sm text-slate-400">This page needs a payment link, but none was found in the address.</p>
          <Link href="/new-payment">
            <Button size="sm">Paste a request instead</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  if (!request) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-sm text-danger-400">
            This is not a valid PayGuard payment link. It may be incomplete or was changed. Do not pay it. Ask the
            recipient to send it again.
          </p>
          <Link href="/new-payment">
            <Button size="sm" variant="secondary">Go to New Payment</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <NewPaymentFlow
      key={hash}
      requestLocked
      initialRequestRaw={hash}
      initialDraft={{
        recipient: request.recipient,
        amount: formatUnits(BigInt(request.amount), TUSD8.decimals),
        purpose: request.purpose,
        reference: request.reference,
      }}
    />
  );
}
