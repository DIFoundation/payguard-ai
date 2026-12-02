"use client";

import { useEffect, useState } from "react";
import { usePublicClient } from "wagmi";
import { getAbiItem, type Address } from "viem";
import { settlementAbi } from "@/lib/blockchain/settlementAbi";
import { fetchLogsInRanges } from "@/lib/blockchain/logs";
import { QDAY, SETTLEMENT_ADDRESS, SETTLEMENT_DEPLOY_BLOCK } from "@/constants/app";
import { buildOnChainPayments, type OnChainPayment } from "./paymentRows";

/**
 * Payments this wallet sent (directly or through an agent) and received, read straight from
 * PayGuardSettlement events. It does not depend on this browser's local storage.
 */
export function useOnChainPayments(address?: Address) {
  const publicClient = usePublicClient({ chainId: QDAY.chainId });
  const [manual, setManual] = useState(0);
  const ready = !!publicClient && !!address && !!SETTLEMENT_ADDRESS;
  const key = `${address}:${SETTLEMENT_ADDRESS}:${manual}`;
  const [state, setState] = useState<{ key: string; rows: OnChainPayment[]; error?: string } | null>(null);

  useEffect(() => {
    if (!ready || !publicClient || !address) return;
    let cancelled = false;
    const settlement = SETTLEMENT_ADDRESS as Address;
    const event = getAbiItem({ abi: settlementAbi, name: "PaymentSettled" });
    (async () => {
      try {
        const latest = await publicClient.getBlockNumber({ cacheTime: 0 });
        const [sent, received] = await Promise.all([
          fetchLogsInRanges(
            (a, b) => publicClient.getLogs({ address: settlement, event, args: { payer: address }, fromBlock: a, toBlock: b }),
            SETTLEMENT_DEPLOY_BLOCK,
            latest,
          ),
          fetchLogsInRanges(
            (a, b) => publicClient.getLogs({ address: settlement, event, args: { recipient: address }, fromBlock: a, toBlock: b }),
            SETTLEMENT_DEPLOY_BLOCK,
            latest,
          ),
        ]);
        if (!cancelled) setState({ key, rows: buildOnChainPayments(sent, received, address) });
      } catch (e) {
        if (!cancelled) {
          setState({
            key,
            rows: [],
            error: e instanceof Error ? `Could not read payments from the chain: ${e.message.slice(0, 120)}` : "Could not read payments from the chain.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, publicClient, address, key]);

  const current = state?.key === key ? state : null;
  return {
    rows: current?.rows ?? [],
    error: current?.error,
    loading: ready && !current,
    configured: !!SETTLEMENT_ADDRESS,
    refresh: () => setManual((m) => m + 1),
  };
}
