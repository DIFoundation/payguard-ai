#!/usr/bin/env node
/**
 * PayGuard live smoke test: end-to-end proof against deployed contracts (QDay Aevum testnet by default).
 *
 *   node --env-file=.env.smoke scripts/smoke-test.mjs [--only a,b] [--skip c] [--list]
 *
 * Each feature is a scenario in scripts/smoke/. Every expected rejection is asserted by its exact error
 * name, and rejected transactions are mined so the reverts are visible on the explorer.
 * To cover a new feature, add scripts/smoke/<feature>.mjs and list it in SCENARIOS below.
 *
 * Required env: SETTLEMENT, TOKEN, PAYER_KEY
 * Optional env: INBOX (enables the inbox scenario), REGISTRY, RPC_URL, EXPLORER_URL, RECIPIENT_KEY, AGENT_KEY,
 *   BROADCAST_REVERTS, SWEEP_BACK, GAS_TOP_UP, UNIT_AMOUNT, OUT
 * Budget: the payer needs about 3 tUSD8 and a little gas. Tokens are returned after each scenario.
 * Use throwaway TESTNET keys only.
 */
import { writeFileSync } from "node:fs";
import { hashTypedData } from "viem";
import { createContext, erc20Abi, settlementAbi, REQUEST_TYPES } from "./smoke/lib.mjs";
import settlement from "./smoke/settlement.mjs";
import agent from "./smoke/agent.mjs";
import inbox from "./smoke/inbox.mjs";

// ---- add new feature scenarios here, in the order they should run -----------------------------------
const SCENARIOS = [settlement, agent, inbox];
// -----------------------------------------------------------------------------------------------------

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? (argv[i + 1] ?? "").split(",").filter(Boolean) : null;
};

if (argv.includes("--list")) {
  for (const s of SCENARIOS) console.log(`${s.id.padEnd(12)} ${s.title}${s.requires.length ? `  (needs ${s.requires.join(", ")})` : ""}`);
  process.exit(0);
}

const only = flag("only");
const skip = flag("skip") ?? [];
const unknown = [...(only ?? []), ...skip].filter((id) => !SCENARIOS.some((s) => s.id === id));
if (unknown.length) {
  console.error(`Unknown scenario(s): ${unknown.join(", ")}. Available: ${SCENARIOS.map((s) => s.id).join(", ")}`);
  process.exit(2);
}
const selected = SCENARIOS.filter((s) => (!only || only.includes(s.id)) && !skip.includes(s.id));
const filtered = selected.length !== SCENARIOS.length;
// A partial run must never overwrite the full proof report.
const outPath = process.env.OUT ?? (filtered ? `docs/LIVE_TRANSACTIONS_${selected.map((s) => s.id).join("-")}.md` : "docs/LIVE_TRANSACTIONS.md");

const ctx = await createContext(process.env, { outPath });
const { addr, accounts, publicClient, chainId, symbol, decimals, record, state } = ctx;

console.log(`\nPayGuard smoke test`);
console.log(`  RPC        ${ctx.RPC_URL}  (chain ${chainId})`);
console.log(`  Settlement ${addr.SETTLEMENT}`);
console.log(`  Inbox      ${addr.INBOX ?? "(not configured)"}`);
console.log(`  Token      ${addr.TOKEN} (${symbol}, ${decimals} decimals)`);
console.log(`  Recipient  ${accounts.recipient.address}${ctx.generatedRecipient ? " (generated)" : ""}\n  Payer      ${accounts.payer.address}\n  Agent      ${accounts.agent.address}`);
console.log(`  Running    ${selected.map((s) => s.id).join(", ")}\n`);

// ---- preflight ---------------------------------------------------------------------------------------
state.scenario = "preflight";
const toCheck = [["PayGuardSettlement", addr.SETTLEMENT], ["token", addr.TOKEN]];
if (addr.INBOX && selected.some((s) => s.requires.includes("INBOX"))) toCheck.push(["PayGuardInbox", addr.INBOX]);
for (const [name, a] of toCheck) {
  const code = await publicClient.getCode({ address: a });
  if (!code || code === "0x") throw new Error(`No contract code at ${name} address ${a} on chain ${chainId}`);
}
const needUnits = BigInt(Math.max(...selected.map((s) => s.tokensNeeded ?? 1)));
const payerBal = await publicClient.readContract({ address: addr.TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [accounts.payer.address] });
if (payerBal < ctx.amounts.unit * needUnits) throw new Error(`Payer has ${ctx.fmt(payerBal)} but needs at least ${ctx.fmt(ctx.amounts.unit * needUnits)}.`);
if ((await publicClient.getBalance({ address: accounts.payer.address })) === 0n) throw new Error(`The payer wallet ${accounts.payer.address} has no native gas token.`);

{
  // Our local EIP-712 hashing must equal the contract's.
  const { base } = await ctx.signRequest({ reference: "digest-check" });
  const onChain = await publicClient.readContract({ address: addr.SETTLEMENT, abi: settlementAbi, functionName: "hashRequest", args: [ctx.toArg(base)] });
  const local = hashTypedData({
    domain: { name: "PayGuard", version: "1", chainId, verifyingContract: addr.SETTLEMENT },
    types: REQUEST_TYPES, primaryType: "PaymentRequest", message: base,
  });
  if (local !== onChain) throw new Error(`Digest mismatch: local ${local} vs contract ${onChain}`);
  record("EIP-712 digest equals contract hashRequest", "match", "OK match");
}

// ---- scenarios ---------------------------------------------------------------------------------------
for (const s of selected) {
  state.scenario = s.id;
  console.log(`\n${s.title}`);
  const missing = s.requires.filter((k) => !addr[k]);
  if (missing.length) {
    record(`Skipped: ${s.id}`, `${missing.join(", ")} configured`, `SKIPPED (set ${missing.join(", ")} to run it)`);
    continue;
  }
  try {
    await s.run(ctx);
  } catch (e) {
    ctx.fail();
    record(`Scenario ${s.id} stopped`, "completes", `FAIL: ${(e.shortMessage ?? e.message).slice(0, 160)}`);
  }
}

// ---- report ------------------------------------------------------------------------------------------
const titles = { preflight: "Preflight", ...Object.fromEntries(SCENARIOS.map((s) => [s.id, s.title])) };
const order = ["preflight", ...selected.map((s) => s.id)];
let n = 0;
const sections = order
  .filter((id) => ctx.rows.some((r) => r.scenario === id))
  .map((id) => [
    `## ${titles[id]}`,
    "",
    "| # | Step | Expected | Result | Transaction | Note |",
    "|---|---|---|---|---|---|",
    ...ctx.rows.filter((r) => r.scenario === id).map((r) => `| ${++n} | ${r.step} | ${r.expected} | ${r.outcome} | ${r.tx || "-"} | ${r.note || ""} |`),
    "",
  ].join("\n"));

const md = [
  "# Live transactions",
  "",
  `Generated by \`scripts/smoke-test.mjs\` on ${new Date().toISOString()} against chain ${chainId}.`,
  `Scenarios run: ${selected.map((s) => s.id).join(", ")}${filtered ? " (partial run)" : ""}.`,
  "",
  "| | |",
  "|---|---|",
  `| PayGuardSettlement | \`${addr.SETTLEMENT}\` |`,
  `| PayGuardInbox | ${addr.INBOX ? `\`${addr.INBOX}\`` : "not configured"} |`,
  `| Token | \`${addr.TOKEN}\` (${symbol}) |`,
  `| Recipient | \`${accounts.recipient.address}\`${ctx.generatedRecipient ? " (generated for this run)" : ""} |`,
  `| Payer | \`${accounts.payer.address}\` |`,
  `| Agent | \`${accounts.agent.address}\` |`,
  "",
  ...sections,
  state.failures === 0 ? "All checks passed." : `**${state.failures} check(s) failed.**`,
  "",
].join("\n");
writeFileSync(outPath, md);
console.log(`\n${state.failures === 0 ? "All checks passed" : `${state.failures} check(s) FAILED`} (${ctx.rows.length} steps). Report written to ${outPath}`);
process.exit(state.failures === 0 ? 0 : 1);
