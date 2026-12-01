import { PayLinkClient } from "@/features/payments/PayLinkClient";

export const metadata = {
  title: "Pay a request — PayGuard AI",
  // Payment links carry a signed request in the URL fragment. Keep them out of search indexes.
  robots: { index: false, follow: false },
};

export default function PayPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Payment request</h1>
        <p className="mt-1 text-sm text-slate-400">
          Someone sent you a PayGuard payment request. Check who you are paying and the amount, then authorize it
          in your wallet. The contract rejects the payment if anything was changed after the recipient signed it.
        </p>
      </div>
      <PayLinkClient />
    </div>
  );
}
