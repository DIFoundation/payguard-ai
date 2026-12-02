"use client";

import { useEffect, useState } from "react";
import { usePublicClient } from "wagmi";
import { getAbiItem, type Address, type Hex } from "viem";
import { inboxAbi } from "@/lib/blockchain/inboxAbi";
import { fetchLogsInRanges } from "@/lib/blockchain/logs";
import { INBOX_ADDRESS, INBOX_DEPLOY_BLOCK, QDAY } from "@/constants/app";

/** Has this request already been published to the inbox? Looks the request hash up in the event log. */
export function useInboxPublication(requestHash: Hex | undefined) {
  const publicClient = usePublicClient({ chainId: QDAY.chainId });
  const [bump, setBump] = useState(0);
  const key = `${requestHash}:${bump}`;
  const [found, setFound] = useState<{ key: string; txHash: Hex | null } | null>(null);

  useEffect(() => {
    if (!INBOX_ADDRESS || !requestHash || !publicClient) return;
    let cancelled = false;
    const event = getAbiItem({ abi: inboxAbi, name: "RequestPublished" });
    (async () => {
      const latest = await publicClient.getBlockNumber({ cacheTime: 0 });
      const logs = await fetchLogsInRanges(
        (a, b) => publicClient.getLogs({ address: INBOX_ADDRESS as Address, event, args: { requestHash }, fromBlock: a, toBlock: b }),
        INBOX_DEPLOY_BLOCK,
        latest,
      );
      if (!cancelled) setFound({ key, txHash: logs[0]?.transactionHash ?? null });
    })().catch(() => {
      if (!cancelled) setFound({ key, txHash: null });
    });
    return () => {
      cancelled = true;
    };
  }, [publicClient, requestHash, key]);

  const current = found?.key === key ? found : null;
  return {
    published: !!current?.txHash,
    txHash: current?.txHash ?? undefined,
    checking: !!INBOX_ADDRESS && !!requestHash && !current,
    refresh: () => setBump((b) => b + 1),
  };
}
