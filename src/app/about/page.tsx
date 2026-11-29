import { Card, CardContent } from "@/components/ui/card";
import { APP_NAME, APP_TAGLINE } from "@/constants/app";

export const metadata = { title: "About — PayGuard AI" };

export default function AboutPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold text-white">About {APP_NAME}</h1>
        <p className="mt-2 text-lg text-primary-300">{APP_TAGLINE}</p>
      </div>
      <Card>
        <CardContent className="flex flex-col gap-3 p-6 text-sm leading-6 text-slate-300">
          <p>
            {APP_NAME} is an AI-assisted Confirmation of Payee application for stablecoin payments on
            the QDay Aevum network. It was built for the QDay Aevum Builder Challenge.
          </p>
          <p>
            The problem: stablecoin transfers are irreversible and pseudonymous. A single wrong
            address, altered invoice, or replayed payment request can move funds permanently. Banks
            solved this for fiat with Confirmation of Payee — PayGuard brings the same protection to
            on-chain stablecoin payments.
          </p>
          <p>
            The approach: recipients cryptographically sign payment requests (EIP-712), payers
            verify the signature and every protected field, a deterministic risk engine explains what
            was checked, and a settlement contract enforces the signature on-chain. The human always
            authorizes payments from their own wallet, or sets the limits an agent must stay within.
          </p>
          <p>
            The extension: AI agents increasingly pay on our behalf. {APP_NAME} lets an owner grant an
            agent a scoped, expiring, revocable on-chain permission with spending caps. The agent can only
            pay requests the recipient signed, so a prompt-injected or compromised agent cannot redirect
            funds. Every grant, payment and revocation is an auditable on-chain event.
          </p>
          <p className="text-slate-500">
            PayGuard is a hackathon project. It is not audited, not a custodian, and not financial
            advice. Use it on testnet only.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
