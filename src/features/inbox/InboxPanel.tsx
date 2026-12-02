"use client";

import { useEffect, useState } from "react";
import { formatUnits, type Address } from "viem";
import { AlertTriangle, Inbox, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { INBOX_ADDRESS, TUSD8 } from "@/constants/app";
import { shortAddress } from "@/lib/utils";
import { formatExpiry } from "./format";
import { groupByTrust, type InboxItem, type SenderTier } from "./inboxItems";
import { useInbox } from "./useInbox";
import type { SignedPaymentRequest } from "@/types";

const TIER_LABEL: Record<SenderTier, string> = {
  saved: "Saved contact",
  registered: "Registered",
  unverified: "Unverified",
};
const TIER_VARIANT = { saved: "verified", registered: "info", unverified: "caution" } as const;

function Row({
  item,
  now,
  onSelect,
}: {
  item: InboxItem;
  now: bigint;
  onSelect: (r: SignedPaymentRequest) => void;
}) {
  const r = item.request;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-medium text-slate-100">
            {formatUnits(BigInt(r.amount), TUSD8.decimals)} {TUSD8.symbol}
          </span>
          <Badge variant={TIER_VARIANT[item.tier]}>{TIER_LABEL[item.tier]}</Badge>
          {item.state !== "open" && <Badge variant="default">{item.state}</Badge>}
        </div>
        <p className="mt-0.5 truncate text-xs text-slate-400">
          from <span className="font-mono" title={r.recipient}>{shortAddress(r.recipient)}</span>
          {r.purpose ? ` · ${r.purpose}` : ""}
          {r.reference ? ` · ref ${r.reference}` : ""}
        </p>
        <p className="mt-0.5 text-[11px] text-slate-600">
          {item.state === "open" ? `expires ${formatExpiry(BigInt(r.expiresAt), now)}` : item.state}
        </p>
      </div>
      {item.state === "open" && (
        <Button size="sm" variant="secondary" onClick={() => onSelect(r)}>
          Review
        </Button>
      )}
    </li>
  );
}

/**
 * Requests delivered through PayGuardInbox. "For you" lists requests addressed to this wallet. "Public"
 * lists requests open to anyone, with unknown senders hidden unless you ask to see them. Nothing here is
 * trusted: choosing a request only loads it into the form, where it is fully verified before you pay.
 */
export function InboxPanel({
  address,
  onSelect,
}: {
  address: Address | undefined;
  onSelect: (request: SignedPaymentRequest) => void;
}) {
  const [tab, setTab] = useState<"addressed" | "public">("addressed");
  const [showClosed, setShowClosed] = useState(false);
  const [showUnverifiedPublic, setShowUnverifiedPublic] = useState(false);

  // Clock for "expires in ..." labels: initialised once, then refreshed (never read during render).
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  useEffect(() => {
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 15_000);
    return () => clearInterval(id);
  }, []);

  const addressed = useInbox(address, "addressed", { enabled: true });
  const board = useInbox(undefined, "public", { enabled: tab === "public" });

  if (!INBOX_ADDRESS) return null;

  const active = tab === "addressed" ? addressed : board;
  const groups = groupByTrust(active.items, { showClosed });
  const openForYou = groupByTrust(addressed.items, { showClosed: false });
  const forYouCount = openForYou.trusted.length + openForYou.unverified.length;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Inbox className="h-4 w-4 text-primary-400" /> Payment requests
          </CardTitle>
          <Button size="sm" variant="ghost" onClick={active.refresh} disabled={active.loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${active.loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>
        <CardDescription>
          Requests that recipients delivered on-chain. Pick one to load it, then verify and pay as usual.
        </CardDescription>
        <div className="mt-2 flex gap-2" role="tablist">
          <Button size="sm" variant={tab === "addressed" ? "secondary" : "ghost"} role="tab" aria-selected={tab === "addressed"} onClick={() => setTab("addressed")}>
            For you{forYouCount > 0 ? ` (${forYouCount})` : ""}
          </Button>
          <Button size="sm" variant={tab === "public" ? "secondary" : "ghost"} role="tab" aria-selected={tab === "public"} onClick={() => setTab("public")}>
            Public
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {tab === "public" && (
          <p className="flex items-start gap-2 rounded-lg border border-slate-800 bg-navy-950/40 p-3 text-xs text-slate-400">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-caution-400" />
            Anyone can pay these, and anyone can publish one. Registered recipients are shown first. Make sure you
            know who you are paying.
          </p>
        )}

        {active.error && <p className="text-sm text-caution-400">{active.error}</p>}
        {active.loading && (
          <p className="flex items-center gap-2 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Reading requests from the chain…
          </p>
        )}

        {!active.loading && !active.error && groups.trusted.length === 0 && groups.unverified.length === 0 && (
          <p className="py-4 text-center text-sm text-slate-500">
            {tab === "addressed" ? "No open requests addressed to you." : "No open public requests."}
          </p>
        )}

        {groups.trusted.length > 0 && (
          <ul className="divide-y divide-slate-800">
            {groups.trusted.map((i) => (
              <Row key={i.requestHash} item={i} now={now} onSelect={onSelect} />
            ))}
          </ul>
        )}

        {groups.unverified.length > 0 &&
          (tab === "addressed" ? (
            <details className="rounded-lg border border-caution-500/30 bg-caution-500/5 p-3">
              <summary className="cursor-pointer text-sm text-caution-400">
                Unverified senders ({groups.unverified.length})
              </summary>
              <p className="mt-2 text-xs text-slate-400">
                You do not know these wallets and they are not registered. Treat them like email from a stranger.
              </p>
              <ul className="mt-1 divide-y divide-slate-800">
                {groups.unverified.map((i) => (
                  <Row key={i.requestHash} item={i} now={now} onSelect={onSelect} />
                ))}
              </ul>
            </details>
          ) : (
            <div className="flex flex-col gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
                <input
                  type="checkbox"
                  checked={showUnverifiedPublic}
                  onChange={(e) => setShowUnverifiedPublic(e.target.checked)}
                  className="h-4 w-4 accent-primary-500"
                />
                Show {groups.unverified.length} request{groups.unverified.length > 1 ? "s" : ""} from unverified senders
              </label>
              {showUnverifiedPublic && (
                <ul className="divide-y divide-slate-800 rounded-lg border border-caution-500/30 px-3">
                  {groups.unverified.map((i) => (
                    <Row key={i.requestHash} item={i} now={now} onSelect={onSelect} />
                  ))}
                </ul>
              )}
            </div>
          ))}

        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-500">
          <input
            type="checkbox"
            checked={showClosed}
            onChange={(e) => setShowClosed(e.target.checked)}
            className="h-4 w-4 accent-primary-500"
          />
          Show paid, cancelled and expired
        </label>
      </CardContent>
    </Card>
  );
}
