"use client";

import Link from "next/link";
import { formatUnits } from "viem";
import { ArrowDownLeft, ArrowUpRight, Bot, ExternalLink, History, Loader2, RefreshCw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TUSD8, explorerTxUrl } from "@/constants/app";
import { usePaymentHistory } from "@/lib/storage/local";
import { usePayGuardWallet } from "@/hooks/usePayGuardWallet";
import { useOnChainPayments } from "@/features/history/useOnChainPayments";
import { shortAddress } from "@/lib/utils";

export default function HistoryPage() {
  const wallet = usePayGuardWallet();
  const local = usePaymentHistory();
  const chain = useOnChainPayments(wallet.address);

  // On-chain rows are the truth. Local records add context (purpose) and cover what is not on-chain.
  const localByTx = new Map(
    local.filter((r) => r.txHash).map((r) => [r.txHash!.toLowerCase(), r] as const),
  );
  const onChainTx = new Set(chain.rows.map((r) => r.txHash.toLowerCase()));
  const localOnly = local.filter((r) => !(r.txHash && onChainTx.has(r.txHash.toLowerCase())));

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Transaction history</h1>
          <p className="mt-1 text-sm text-slate-400">
            Payments are read from the blockchain, so they appear on any browser. Drafts and failed attempts exist
            only in this browser and are not on-chain evidence.
          </p>
        </div>
        {wallet.isConnected && (
          <Button size="sm" variant="ghost" onClick={chain.refresh} disabled={chain.loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${chain.loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        )}
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-slate-300">On-chain payments</h2>

        {!wallet.isConnected ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-slate-500">
              Connect your wallet to load its payments from the blockchain.
            </CardContent>
          </Card>
        ) : !chain.configured ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-caution-400">
              PayGuardSettlement is not configured (NEXT_PUBLIC_PAYGUARD_SETTLEMENT).
            </CardContent>
          </Card>
        ) : chain.loading ? (
          <Card>
            <CardContent className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Reading payments from QDay Aevum…
            </CardContent>
          </Card>
        ) : chain.error ? (
          <Card>
            <CardContent className="py-6 text-sm text-caution-400">{chain.error}</CardContent>
          </Card>
        ) : chain.rows.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <History className="h-9 w-9 text-slate-700" />
              <p className="text-sm text-slate-500">No settled payments found for this wallet yet.</p>
              <Link href="/new-payment">
                <Button size="sm">New payment</Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          chain.rows.map((r) => {
            const note = localByTx.get(r.txHash.toLowerCase());
            return (
              <Card key={r.key}>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {r.direction === "sent" ? (
                        <ArrowUpRight className="h-4 w-4 text-slate-400" />
                      ) : (
                        <ArrowDownLeft className="h-4 w-4 text-verified-400" />
                      )}
                      <span className="font-mono text-sm font-medium text-slate-100">
                        {r.direction === "sent" ? "−" : "+"}
                        {formatUnits(r.amount, TUSD8.decimals)} {TUSD8.symbol}
                      </span>
                      <Badge variant={r.direction === "sent" ? "default" : "verified"}>
                        {r.direction === "sent" ? "sent" : "received"}
                      </Badge>
                      {r.byAgent && (
                        <Badge variant="accent">
                          <Bot className="h-3 w-3" /> by agent {r.agent ? shortAddress(r.agent) : ""}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 truncate text-xs text-slate-500">
                      {r.direction === "sent" ? "to" : "from"}{" "}
                      <span className="font-mono" title={r.counterparty}>
                        {shortAddress(r.counterparty)}
                      </span>
                      {r.reference ? ` · ref ${r.reference}` : ""}
                      {note?.purpose ? ` · ${note.purpose}` : ""}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600">block {r.block.toString()}</p>
                  </div>
                  <a
                    href={explorerTxUrl(r.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1 text-xs text-primary-300 hover:underline"
                  >
                    {r.txHash.slice(0, 14)}… <ExternalLink className="h-3 w-3" />
                  </a>
                </CardContent>
              </Card>
            );
          })
        )}
      </section>

      {localOnly.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium text-slate-300">This browser&apos;s records</h2>
          <p className="-mt-1 text-xs text-slate-500">
            Drafts, failed attempts, and plain transfers that are not settlement payments. Stored locally and never
            treated as evidence.
          </p>
          {localOnly.map((r) => (
            <Card key={r.id}>
              <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-medium text-slate-100">
                      {formatUnits(BigInt(r.amount), TUSD8.decimals)} {TUSD8.symbol}
                    </span>
                    <Badge variant={r.kind === "confirmed" ? "verified" : r.kind === "failed" ? "danger" : "default"}>
                      {r.kind}
                    </Badge>
                    {r.settledVia === "direct-transfer" && <Badge variant="caution">unprotected transfer</Badge>}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {r.purpose || "No purpose"} {r.reference ? `· ref ${r.reference}` : ""}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">to {r.recipient}</p>
                  <p className="mt-0.5 text-[11px] text-slate-600">{new Date(r.createdAt).toLocaleString()}</p>
                </div>
                {r.txHash && (
                  <a
                    href={explorerTxUrl(r.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1 text-xs text-primary-300 hover:underline"
                  >
                    {r.txHash.slice(0, 14)}… <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </CardContent>
            </Card>
          ))}
        </section>
      )}
    </div>
  );
}
