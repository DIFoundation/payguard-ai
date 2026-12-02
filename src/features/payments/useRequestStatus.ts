"use client";

import { useEffect, useMemo, useState } from "react";
import { usePublicClient, useReadContract } from "wagmi";
import { getAbiItem, type Address, type Hex } from "viem";
import { settlementAbi } from "@/lib/blockchain/settlementAbi";
import { fetchLogsInRanges } from "@/lib/blockchain/logs";
import { requestData } from "@/lib/blockchain/settlePayment";
import { paymentRequestDigest } from "@/lib/signatures/paymentRequest";
import { QDAY, SETTLEMENT_DEPLOY_BLOCK } from "@/constants/app";
import { requestState, type RequestState } from "./requestStatus";
import type { SignedPaymentRequest } from "@/types";

export interface RequestStatus {
  state: RequestState;
  /** True until the first on-chain read returns. */
  loading: boolean;
  txHash?: Hex;
  paidBy?: Address;
  byAgent: boolean;
  requestHash?: Hex;
}

/** Live status of a signed request, polled from PayGuardSettlement every few seconds. */
export function useRequestStatus(req: SignedPaymentRequest | null): RequestStatus {
  const publicClient = usePublicClient({ chainId: QDAY.chainId });
  const settlement = req?.verifyingContract;

  const requestHash = useMemo(
    () => (req ? paymentRequestDigest(requestData(req), req.verifyingContract) : undefined),
    [req],
  );

  const paidQ = useReadContract({
    address: settlement,
    abi: settlementAbi,
    functionName: "isPaid",
    args: requestHash ? [requestHash] : undefined,
    chainId: QDAY.chainId,
    query: { enabled: !!req && !!requestHash, refetchInterval: 4_000 },
  });
  const consumedQ = useReadContract({
    address: settlement,
    abi: settlementAbi,
    functionName: "consumed",
    args: req ? [req.recipient as Address, req.nonce as Hex] : undefined,
    chainId: QDAY.chainId,
    query: { enabled: !!req, refetchInterval: 4_000 },
  });

  // A ticking clock so an open request flips to "expired" without any chain activity.
  const [nowSec, setNowSec] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  useEffect(() => {
    const id = setInterval(() => setNowSec(BigInt(Math.floor(Date.now() / 1000))), 5_000);
    return () => clearInterval(id);
  }, []);

  const paid = paidQ.data === true;
  const state: RequestState = req
    ? requestState({ paid, consumed: consumedQ.data === true, expiresAt: BigInt(req.expiresAt), nowSec })
    : "open";

  // Once paid, find the transaction (and who paid) from the PaymentSettled event for this request.
  const [found, setFound] = useState<{ key: Hex; txHash: Hex; payer?: Address; agent?: Address } | null>(null);
  useEffect(() => {
    if (!paid || !requestHash || !publicClient || !settlement) return;
    let cancelled = false;
    const event = getAbiItem({ abi: settlementAbi, name: "PaymentSettled" });
    (async () => {
      const latest = await publicClient.getBlockNumber({ cacheTime: 0 });
      const logs = await fetchLogsInRanges(
        (a, b) => publicClient.getLogs({ address: settlement, event, args: { requestHash }, fromBlock: a, toBlock: b }),
        SETTLEMENT_DEPLOY_BLOCK,
        latest,
      );
      const log = logs[0];
      if (!cancelled && log) {
        setFound({ key: requestHash, txHash: log.transactionHash, payer: log.args.payer, agent: log.args.agent });
      }
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [paid, requestHash, publicClient, settlement]);

  const hit = found && found.key === requestHash ? found : null;
  const ZERO = "0x0000000000000000000000000000000000000000";
  return {
    state,
    loading: !!req && paidQ.data === undefined,
    txHash: hit?.txHash,
    paidBy: hit?.payer,
    byAgent: !!hit?.agent && hit.agent.toLowerCase() !== ZERO,
    requestHash,
  };
}
