import { Suspense } from "react";
import { NewPaymentFlow } from "@/features/payments/NewPaymentFlow";
import { parseDraftParams } from "@/features/payments/draftParams";

export const metadata = { title: "New Payment — PayGuard AI" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Reads the query string. It is a separate component because runtime data such as searchParams must
 * sit inside a <Suspense> boundary (cacheComponents), so the static header can still be prerendered.
 * A draft may arrive from the AI assistant: values are sanitised and only prefill editable fields.
 */
async function DraftedPayment({ searchParams }: { searchParams: SearchParams }) {
  const initialDraft = parseDraftParams(await searchParams);
  return <NewPaymentFlow initialDraft={initialDraft} />;
}

export default function NewPaymentPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">New payment</h1>
        <p className="mt-1 text-sm text-slate-400">
          Verify the recipient, review the risk report, then authorize the tUSD8 transfer in your wallet.
        </p>
      </div>
      <Suspense fallback={<div className="h-48 animate-pulse rounded-xl border border-slate-800 bg-navy-900/40" />}>
        <DraftedPayment searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
