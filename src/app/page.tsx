import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Ban,
  Bot,
  FileSignature,
  Gauge,
  ScanSearch,
  ShieldCheck,
  Timer,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { APP_TAGLINE, QDAY, TUSD8 } from "@/constants/app";

const STEPS = [
  {
    icon: <FileSignature className="h-5 w-5" />,
    title: "Recipient signs the request",
    body: "The payee signs an EIP-712 request binding wallet, amount, token, chain, expiry, and a single-use nonce.",
  },
  {
    icon: <ScanSearch className="h-5 w-5" />,
    title: "You verify before paying",
    body: "PayGuard checks the signature, every protected field, registry status and a deterministic risk report. No black-box scores.",
  },
  {
    icon: <ShieldCheck className="h-5 w-5" />,
    title: "The contract enforces it",
    body: "PayGuardSettlement re-verifies the signature on-chain. Change one field and the payment reverts. It is not just a warning.",
  },
  {
    icon: <Bot className="h-5 w-5" />,
    title: "Agents pay inside your limits",
    body: "Let an AI agent pay invoices under on-chain caps and expiry. Revoke it instantly. You approve anything above the limit.",
  },
];

const CONTROLS = [
  { icon: <BadgeCheck className="h-4 w-4" />, label: "Pays only requests the recipient signed" },
  { icon: <Gauge className="h-4 w-4" />, label: "Per-payment cap and a 24-hour spending cap" },
  { icon: <Timer className="h-4 w-4" />, label: "Expiring permission, 30 days at most" },
  { icon: <Ban className="h-4 w-4" />, label: "Instant revoke, enforced in the same block" },
  { icon: <Wallet className="h-4 w-4" />, label: "No custody: the contract never holds funds" },
];

export default function LandingPage() {
  return (
    <div className="flex flex-col">
      {/* Hero */}
      <section className="relative overflow-hidden py-20 sm:py-28">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(59,130,246,0.12),transparent_60%)]" />
        <div className="relative mx-auto flex max-w-4xl flex-col items-center text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-4 py-1.5 text-xs text-primary-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            Payment firewall for people and AI agents
          </div>
          <h1 className="text-4xl font-bold tracking-tight text-white sm:text-6xl">
            {APP_TAGLINE}
          </h1>
          <p className="mt-5 max-w-2xl text-lg text-slate-400">
            The recipient signs the exact payment they expect, and the blockchain refuses to settle
            anything else. Let an AI agent pay {TUSD8.symbol} invoices on {QDAY.name} within limits you
            set, and a prompt-injected agent still cannot redirect your money.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/agent">
              <Button size="lg">Try agent mode <ArrowRight className="h-4 w-4" /></Button>
            </Link>
            <Link href="/request">
              <Button size="lg" variant="secondary">Create a signed request</Button>
            </Link>
          </div>
        </div>
      </section>

      {/* Steps */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <Card key={s.title} className="border-slate-800 bg-navy-900/60">
              <CardContent className="flex flex-col gap-3 p-5">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary-600/15 text-primary-400">
                  {s.icon}
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">Step {i + 1}</p>
                  <h3 className="mt-0.5 font-semibold text-slate-100">{s.title}</h3>
                  <p className="mt-1.5 text-sm text-slate-400">{s.body}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Differentiator: on-chain enforcement */}
      <section className="border-y border-slate-800/60 bg-navy-900/40 py-16">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-2">
          <div>
            <div className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-verified-400">
              <BadgeCheck className="h-4 w-4" /> The core innovation
            </div>
            <h2 className="text-3xl font-bold text-white">Verified requests, enforced on-chain</h2>
            <p className="mt-4 text-slate-400">
              Recipients sign payment requests with EIP-712 typed data. The signature binds the wallet,
              amount, token, chain, reference, purpose, expiry, and a unique nonce. The settlement
              contract checks that signature inside the transaction, so tampering fails at the one place
              that cannot be bypassed.
            </p>
            <p className="mt-3 text-slate-400">
              Replays are blocked by single-use nonces, and recipients can cancel an unpaid request at any
              time. No trusted middleman. No fabricated safety scores.
            </p>
          </div>
          <Card className="border-slate-700">
            <CardContent className="p-6 font-mono text-xs leading-6 text-slate-300">
              <p className="text-slate-500">{"// what a hijacked agent tries"}</p>
              <p><span className="text-accent-400">settleAsAgent</span>(owner, {"{"}</p>
              <p className="pl-4">recipient: <span className="text-danger-400">&quot;0xATTACKER&quot;</span>, <span className="text-slate-500">{"// was 0xMERCHANT"}</span></p>
              <p className="pl-4">amount: <span className="text-primary-300">50000000</span>, ...</p>
              <p>{"}"}, signature)</p>
              <p className="mt-3 text-verified-400">✗ reverted: InvalidSignature</p>
              <p className="text-slate-500">{"// no funds moved"}</p>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Agent controls */}
      <section className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-primary-300">
            <Bot className="h-4 w-4" /> Built for AI agents
          </div>
          <h2 className="text-3xl font-bold text-white">Autonomy with a leash you control</h2>
          <p className="mt-3 text-slate-400">
            Give an agent a scoped permission instead of a key. The blockchain enforces every limit, and
            every grant, payment and revocation is an auditable on-chain event.
          </p>
        </div>
        <ul className="mx-auto mt-8 grid max-w-3xl gap-3 sm:grid-cols-2">
          {CONTROLS.map((c) => (
            <li
              key={c.label}
              className="flex items-center gap-3 rounded-lg border border-slate-800 bg-navy-900/60 px-4 py-3 text-sm text-slate-300"
            >
              <span className="text-primary-400">{c.icon}</span>
              {c.label}
            </li>
          ))}
        </ul>
      </section>

      {/* CTA */}
      <section className="mx-auto max-w-4xl px-4 pb-20 text-center sm:px-6">
        <h2 className="text-3xl font-bold text-white">See it in action</h2>
        <p className="mx-auto mt-3 max-w-xl text-slate-400">
          A merchant signs a request. A customer or an agent pays it on {QDAY.name}. Then try the
          tampered version and watch the contract refuse it.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/request"><Button size="lg" variant="secondary">Create a request</Button></Link>
          <Link href="/new-payment"><Button size="lg" variant="secondary">Make a payment</Button></Link>
          <Link href="/verify"><Button size="lg" variant="secondary">Verify a recipient</Button></Link>
        </div>
        <p className="mt-6 text-xs text-slate-500">
          Testnet software. Not audited. Do not use with real funds.
        </p>
      </section>
    </div>
  );
}
