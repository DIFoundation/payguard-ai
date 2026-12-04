import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BadgeCheck, Bot, FileSignature, ListChecks, Radar, ScrollText } from "lucide-react";

export const metadata = { title: "How it works — PayGuard AI" };

const ITEMS = [
  {
    icon: <FileSignature className="h-5 w-5" />,
    title: "1. Recipient creates a signed request",
    body: "The payee fills in recipient, optional intended payer, chain, token, amount (base units), reference, purpose, expiry, and a random nonce, then signs the EIP-712 typed data with their wallet. The signature is bound to one chain and one PayGuardSettlement contract. The result is a short payment link and QR code (the request travels in the part of the URL after the #, which browsers never send to a server). The raw JSON remains available under Advanced. Recipients can also publish a request on-chain (optional): it then appears in the payer's New Payment page, and an agent can clear the invoices that fit its policy.",
  },
  {
    icon: <BadgeCheck className="h-5 w-5" />,
    title: "2. Signature verification",
    body: "PayGuard recovers the signer from the EIP-712 digest and confirms it matches the stated recipient. The chain, token, expiry, and settlement contract are checked against the active network and current time.",
  },
  {
    icon: <Radar className="h-5 w-5" />,
    title: "3. Deterministic risk assessment",
    body: "A versioned rules engine evaluates invalid addresses, wrong chain or token, expired requests, signer and payer mismatches, detail mismatches, registry status, contract destinations, and balance sufficiency. Every finding includes an explanation, evidence source, and recommended action.",
  },
  {
    icon: <ListChecks className="h-5 w-5" />,
    title: "4. Human review and on-chain settlement",
    body: "The payer reviews the full details and risk report, approves exactly the request amount (never an unlimited allowance), and calls settle. The contract re-verifies the recipient's signature, nonce, payer and expiry inside the transaction, so an altered request reverts instead of paying.",
  },
  {
    icon: <Bot className="h-5 w-5" />,
    title: "5. Agent mode",
    body: "An owner can grant an AI agent a permission instead of a key: one token, a per-payment cap, a 24-hour spending cap (a fixed window that starts at the first spend), an expiry of at most 30 days, and optionally registered recipients only. The agent can only pay requests the recipient already signed. Above its cap it must ask the owner, and the owner can revoke it at any moment.",
  },
  {
    icon: <ScrollText className="h-5 w-5" />,
    title: "6. Receipts and audit trail",
    body: "PayGuard never marks a payment complete from a transaction hash alone. It waits for a successful receipt and checks that the on-chain PaymentSettled event matches the signed request. Grants, revocations and payments are all read back from chain events.",
  },
];

export default function HowItWorksPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold text-white">How PayGuard works</h1>
        <p className="mt-2 text-slate-400">
          Confirmation of Payee for stablecoin payments, enforced on-chain, with bounded authority for AI agents.
        </p>
      </div>
      <div className="flex flex-col gap-4">
        {ITEMS.map((item) => (
          <Card key={item.title}>
            <CardHeader className="flex-row items-center gap-3 space-y-0">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-600/15 text-primary-400">
                {item.icon}
              </span>
              <CardTitle className="text-base">{item.title}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-slate-400">{item.body}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardContent className="p-5 text-sm text-slate-400">
          <strong className="text-slate-200">Important limitations.</strong> A valid signature proves
          the signer controls the wallet and agreed to the payment details at signing time — it does
          not prove legal identity, legitimacy, or that off-chain obligations will be honored.
          PayGuardRegistry registration is opt-in wallet control evidence only. An agent can still be wrong
          about what to pay; the on-chain limits bound the damage but do not judge the invoice. This is
          unaudited testnet software. Always verify recipients through a trusted channel for
          high-value payments.
        </CardContent>
      </Card>
    </div>
  );
}
