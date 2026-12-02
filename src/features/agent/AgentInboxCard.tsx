"use client";

import { useEffect, useMemo, useState } from "react";
import { usePublicClient, useWriteContract } from "wagmi";
import { createWalletClient, formatUnits, http, isAddress, type Address } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { Bot, CheckCircle2, Inbox, Loader2, UserCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { INBOX_ADDRESS, QDAY, TUSD8, explorerTxUrl } from "@/constants/app";
import { explainSettlementError } from "@/lib/blockchain/settlement";
import { SettlementFlowError, settleSignedRequest } from "@/lib/blockchain/settlePayment";
import { buildAgentDeps, buildSettleDeps, type WriteContractFn } from "@/lib/blockchain/settleDeps";
import { qdayChain } from "@/lib/blockchain/chains";
import { settleAsAgentFlow } from "@/lib/agent/agentSettle";
import { shortAddress } from "@/lib/utils";
import { formatExpiry } from "@/features/inbox/format";
import { planAgentBatch, type PlannedPayment } from "@/features/inbox/inboxItems";
import { useInbox } from "@/features/inbox/useInbox";
import { rememberSettlement } from "./rememberPayment";
import { useAgentPolicy } from "./useAgentPolicy";
import { useAgentSession } from "./agentSession";

type RowState = { status: "running" | "paid" | "failed"; message?: string; txHash?: string };

/**
 * The agent clears invoices that were delivered to the owner's wallet. For each open request the card
 * shows whether the owner's policy lets the agent pay it. The agent pays the eligible ones; the rest wait
 * for the owner. The contract still enforces every limit on each payment.
 */
export function AgentInboxCard({
  owner,
  settlement,
  agentAccount,
  onChanged,
}: {
  owner: Address;
  settlement: Address;
  agentAccount: PrivateKeyAccount | null;
  onChanged: () => void;
}) {
  const { agentInput } = useAgentSession();
  const agentAddress = agentAccount?.address ?? (isAddress(agentInput) ? (agentInput as Address) : undefined);
  const { policy, usage } = useAgentPolicy(owner, agentAddress);
  const inbox = useInbox(owner, "addressed");
  const publicClient = usePublicClient({ chainId: QDAY.chainId });
  const { writeContractAsync } = useWriteContract();

  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [running, setRunning] = useState(false);

  const [nowSec, setNowSec] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  useEffect(() => {
    const id = setInterval(() => setNowSec(BigInt(Math.floor(Date.now() / 1000))), 15_000);
    return () => clearInterval(id);
  }, []);

  const agentWallet = useMemo(
    () =>
      agentAccount
        ? createWalletClient({ account: agentAccount, chain: qdayChain, transport: http(QDAY.rpcUrl) })
        : null,
    [agentAccount],
  );

  if (!INBOX_ADDRESS) return null;

  const plan: PlannedPayment[] | null = policy?.active && usage ? planAgentBatch(inbox.items, policy, usage, nowSec) : null;
  const pending = (p: PlannedPayment) => rows[p.item.requestHash]?.status !== "paid";
  const eligible = (plan ?? []).filter((p) => p.preview.ok && pending(p));
  const waiting = (plan ?? []).filter((p) => !p.preview.ok && pending(p));
  const eligibleTotal = eligible.reduce((sum, p) => sum + BigInt(p.item.request.amount), 0n);

  const setRow = (hash: string, state: RowState) => setRows((r) => ({ ...r, [hash]: state }));
  const fail = (hash: string, e: unknown) =>
    setRow(hash, { status: "failed", message: e instanceof SettlementFlowError ? e.message : explainSettlementError(e) });

  const payEligible = async () => {
    if (!publicClient || !agentWallet) return;
    setRunning(true);
    const deps = buildAgentDeps(publicClient, agentWallet, settlement);
    for (const p of eligible) {
      const hash = p.item.requestHash;
      setRow(hash, { status: "running" });
      try {
        const res = await settleAsAgentFlow(deps, owner, p.item.request);
        rememberSettlement(p.item.request, owner, res.txHash, res.requestHash);
        setRow(hash, { status: "paid", txHash: res.txHash });
        onChanged();
      } catch (e) {
        fail(hash, e); // keep going: one failure must not stop the other invoices
      }
    }
    setRunning(false);
    inbox.refresh();
  };

  const payAsOwner = async (p: PlannedPayment) => {
    if (!publicClient) return;
    const hash = p.item.requestHash;
    setRow(hash, { status: "running" });
    try {
      const write: WriteContractFn = (a) =>
        writeContractAsync({ ...a, chainId: QDAY.chainId } as Parameters<typeof writeContractAsync>[0]);
      const res = await settleSignedRequest(buildSettleDeps(publicClient, write, settlement), p.item.request, owner);
      rememberSettlement(p.item.request, owner, res.txHash, res.requestHash);
      setRow(hash, { status: "paid", txHash: res.txHash });
      onChanged();
      inbox.refresh();
    } catch (e) {
      fail(hash, e);
    }
  };

  const line = (p: PlannedPayment) => {
    const r = p.item.request;
    return (
      <>
        <span className="font-mono text-sm font-medium text-slate-100">
          {formatUnits(BigInt(r.amount), TUSD8.decimals)} {TUSD8.symbol}
        </span>
        <p className="mt-0.5 truncate text-xs text-slate-400">
          from <span className="font-mono" title={r.recipient}>{shortAddress(r.recipient)}</span>
          {r.purpose ? ` · ${r.purpose}` : ""} · expires {formatExpiry(BigInt(r.expiresAt), nowSec)}
        </p>
      </>
    );
  };

  const outcome = (hash: string) => {
    const s = rows[hash];
    if (!s) return null;
    if (s.status === "running") return <p className="mt-1 flex items-center gap-1 text-xs text-slate-400"><Loader2 className="h-3 w-3 animate-spin" /> Paying…</p>;
    if (s.status === "paid")
      return (
        <p className="mt-1 flex items-center gap-1 text-xs text-verified-400">
          <CheckCircle2 className="h-3 w-3" /> Paid
          {s.txHash && <a href={explorerTxUrl(s.txHash)} target="_blank" rel="noreferrer" className="underline">view transaction</a>}
        </p>
      );
    return <p className="mt-1 flex items-start gap-1 text-xs text-danger-400"><XCircle className="mt-0.5 h-3 w-3 shrink-0" /> {s.message}</p>;
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Inbox className="h-4 w-4 text-primary-400" /> Agent inbox
        </CardTitle>
        <CardDescription>
          Invoices delivered to your wallet. The agent pays the ones your policy allows. Anything else waits for you.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!plan && (
          <p className="text-sm text-slate-500">
            {policy && !policy.active
              ? "This agent has no active permission. Grant one above to let it pay invoices."
              : "Grant the agent a permission above to let it pay invoices from here."}
          </p>
        )}
        {inbox.error && <p className="text-sm text-caution-400">{inbox.error}</p>}
        {plan && inbox.loading && <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Reading invoices…</p>}
        {plan && !inbox.loading && eligible.length === 0 && waiting.length === 0 && !Object.keys(rows).length && (
          <p className="py-2 text-sm text-slate-500">No open invoices addressed to you.</p>
        )}

        {plan && (eligible.length > 0 || waiting.length > 0) && (
          <p className="text-sm text-slate-300" data-testid="inbox-summary">
            {eligible.length} the agent can pay ({formatUnits(eligibleTotal, TUSD8.decimals)} {TUSD8.symbol}) · {waiting.length} need your approval
          </p>
        )}

        {eligible.length > 0 && (
          <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800 px-3">
            {eligible.map((p) => (
              <li key={p.item.requestHash} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">{line(p)}</div>
                  <Badge variant="verified"><Bot className="h-3 w-3" /> Agent can pay</Badge>
                </div>
                {outcome(p.item.requestHash)}
              </li>
            ))}
          </ul>
        )}

        {eligible.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={payEligible} disabled={running || !agentAccount}>
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
              Pay {eligible.length} with agent
            </Button>
            {!agentAccount && <span className="text-xs text-slate-500">Generate the demo agent above to run this.</span>}
          </div>
        )}

        {waiting.length > 0 && (
          <ul className="divide-y divide-slate-800 rounded-lg border border-caution-500/30 px-3">
            {waiting.map((p) => (
              <li key={p.item.requestHash} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">{line(p)}</div>
                  {!p.preview.ok && p.preview.needsHuman && (
                    <Button size="sm" variant="secondary" onClick={() => payAsOwner(p)} disabled={rows[p.item.requestHash]?.status === "running"}>
                      <UserCheck className="h-3.5 w-3.5" /> Pay as owner
                    </Button>
                  )}
                </div>
                {!p.preview.ok && <p className="mt-1 text-xs text-caution-400">{p.preview.message}</p>}
                {outcome(p.item.requestHash)}
              </li>
            ))}
          </ul>
        )}

        {Object.entries(rows)
          .filter(([hash, s]) => s.status === "paid" && ![...eligible, ...waiting].some((p) => p.item.requestHash === hash))
          .map(([hash, s]) => (
            <p key={hash} className="flex items-center gap-1 text-xs text-verified-400">
              <CheckCircle2 className="h-3 w-3" /> Paid
              {s.txHash && <a href={explorerTxUrl(s.txHash)} target="_blank" rel="noreferrer" className="underline">view transaction</a>}
            </p>
          ))}
      </CardContent>
    </Card>
  );
}
