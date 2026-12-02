"use client";

import { useEffect, useMemo, useState } from "react";
import { usePublicClient } from "wagmi";
import { getAbiItem, type Address, type Hex } from "viem";
import { inboxAbi } from "@/lib/blockchain/inboxAbi";
import { settlementAbi } from "@/lib/blockchain/settlementAbi";
import { registryAbi } from "@/lib/blockchain/wagmi";
import { fetchLogsInRanges } from "@/lib/blockchain/logs";
import {
  INBOX_ADDRESS,
  INBOX_DEPLOY_BLOCK,
  QDAY,
  REGISTRY_ADDRESS,
  SETTLEMENT_ADDRESS,
} from "@/constants/app";
import { useSavedRecipients } from "@/lib/storage/local";
import {
  dedupeByHash,
  deriveState,
  requestFromLog,
  senderTier,
  sortItems,
  type InboxItem,
  type PublishedLog,
} from "./inboxItems";

export type InboxMode = "addressed" | "public";

const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const MAX_ITEMS = 60;
const REFRESH_MS = 20_000;

type BaseItem = Omit<InboxItem, "tier">;

/**
 * Event scan cache, kept in memory only. After the first scan, a refresh only asks for blocks newer
 * than the last one seen, so polling stays cheap even on long-lived chains.
 */
const scanCache = new Map<string, { cursor: bigint; logs: PublishedLog[] }>();

/**
 * Requests published to PayGuardInbox: either those addressed to `address`, or the public board
 * (requests with no payer). Statuses come straight from PayGuardSettlement.
 */
export function useInbox(address: Address | undefined, mode: InboxMode, opts: { enabled?: boolean } = {}) {
  const publicClient = usePublicClient({ chainId: QDAY.chainId });
  const saved = useSavedRecipients();
  const [manual, setManual] = useState(0);
  const configured = !!INBOX_ADDRESS && !!SETTLEMENT_ADDRESS;
  const enabled = (opts.enabled ?? true) && configured && !!publicClient && (mode === "public" || !!address);
  const key = `${mode}:${address ?? "-"}:${manual}`;
  const [state, setState] = useState<{ key: string; items: BaseItem[]; error?: string } | null>(null);

  // Quiet background refresh while the tab is visible.
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") setManual((m) => m + 1);
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !publicClient) return;
    let cancelled = false;
    const inbox = INBOX_ADDRESS as Address;
    const settlement = SETTLEMENT_ADDRESS as Address;
    const payerFilter = mode === "addressed" ? (address as Address) : ZERO;
    const cacheKey = `${inbox}:${payerFilter.toLowerCase()}`;
    const event = getAbiItem({ abi: inboxAbi, name: "RequestPublished" });

    (async () => {
      try {
        const latest = await publicClient.getBlockNumber({ cacheTime: 0 });
        const cached = scanCache.get(cacheKey);
        const from = cached ? cached.cursor + 1n : INBOX_DEPLOY_BLOCK;
        const fresh = (await fetchLogsInRanges(
          (a, b) => publicClient.getLogs({ address: inbox, event, args: { payer: payerFilter }, fromBlock: a, toBlock: b }),
          from,
          latest,
        )) as PublishedLog[];
        const all = [...(cached?.logs ?? []), ...fresh];
        scanCache.set(cacheKey, { cursor: latest, logs: all });

        const newest = dedupeByHash(all)
          .sort((a, b) => (a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber > b.blockNumber ? -1 : 1))
          .slice(0, MAX_ITEMS);

        const nowSec = BigInt(Math.floor(Date.now() / 1000));
        const registeredCache = new Map<string, boolean>();
        const isRegistered = async (who: Address): Promise<boolean> => {
          if (!REGISTRY_ADDRESS) return false;
          const k = who.toLowerCase();
          if (!registeredCache.has(k)) {
            registeredCache.set(
              k,
              (await publicClient.readContract({ address: REGISTRY_ADDRESS, abi: registryAbi, functionName: "isRegistered", args: [who] })) as boolean,
            );
          }
          return registeredCache.get(k)!;
        };

        const items = (
          await Promise.all(
            newest.map(async (log): Promise<BaseItem | null> => {
              const request = requestFromLog(log, { chainId: QDAY.chainId, verifyingContract: settlement });
              if (!request || !log.args.requestHash) return null;
              const [paid, consumed, registered] = await Promise.all([
                publicClient.readContract({ address: settlement, abi: settlementAbi, functionName: "isPaid", args: [log.args.requestHash] }),
                publicClient.readContract({ address: settlement, abi: settlementAbi, functionName: "consumed", args: [request.recipient as Address, request.nonce as Hex] }),
                isRegistered(request.recipient as Address),
              ]);
              return {
                requestHash: log.args.requestHash,
                request,
                state: deriveState({ paid, consumed }, request, nowSec),
                registered,
                block: log.blockNumber,
                txHash: log.transactionHash,
              };
            }),
          )
        ).filter((i): i is BaseItem => i !== null);

        if (!cancelled) setState({ key, items });
      } catch (e) {
        if (!cancelled) {
          setState({
            key,
            items: [],
            error: e instanceof Error ? `Could not read the inbox: ${e.message.slice(0, 120)}` : "Could not read the inbox.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, publicClient, address, mode, key]);

  const savedSet = useMemo(() => new Set(saved.map((s) => s.address.toLowerCase())), [saved]);
  const items: InboxItem[] = useMemo(
    () =>
      sortItems(
        (state?.items ?? []).map((i) => ({
          ...i,
          tier: senderTier({ saved: savedSet.has(i.request.recipient.toLowerCase()), registered: i.registered }),
        })),
      ),
    [state, savedSet],
  );

  return {
    items,
    configured,
    loading: enabled && state?.key !== key && !state?.error,
    error: state?.error,
    refresh: () => setManual((m) => m + 1),
  };
}
