#!/usr/bin/env node
/**
 * PayGuard end-to-end smoke test against a live chain (QDay Aevum testnet by default).
 *
 * It produces the "proof" transactions for the README: a real settlement, a rejected tampered
 * request, a replay attempt, an agent payment inside policy, an agent blocked above its cap, and
 * an agent blocked after revocation. Every expected failure is asserted by its exact error name.
 *
 *   node --env-file=.env.smoke scripts/smoke-test.mjs
 *
 * Required env: SETTLEMENT, TOKEN, PAYER_KEY
 * Optional env: RPC_URL, REGISTRY, EXPLORER_URL, RECIPIENT_KEY, AGENT_KEY (fresh wallets are generated
 *   when omitted and funded with a little gas by the payer), BROADCAST_REVERTS (default true),
 *   SWEEP_BACK (default true: the recipient returns the tokens it received), GAS_TOP_UP (default 0.001),
 *   UNIT_AMOUNT (default 1), OUT
 *
 * Budget: the payer needs ~2 tUSD8 (returned to the payer at the end) and a little gas.
 * Use throwaway TESTNET keys only.
 */
import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  formatUnits,
  http,
  keccak256,
  parseAbi,
  parseEther,
  parseUnits,
  parseEventLogs,
  toHex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const env = process.env;
const need = (k) => {
  if (!env[k]) throw new Error(`Missing env var ${k}`);
  return env[k];
};

const RPC_URL = env.RPC_URL ?? "https://rpc-test.qday.info";
const SETTLEMENT = need("SETTLEMENT");
const TOKEN = need("TOKEN");
const REGISTRY = env.REGISTRY || null;
const EXPLORER = env.EXPLORER_URL ?? (env.RPC_URL ? "" : "https://explorer-test.qday.info");
const BROADCAST_REVERTS = (env.BROADCAST_REVERTS ?? "true") !== "false";
const SWEEP_BACK = (env.SWEEP_BACK ?? "true") !== "false";
const GAS_TOP_UP = env.GAS_TOP_UP ?? "0.001";
const UNIT_AMOUNT = env.UNIT_AMOUNT ?? "1"; // tokens per base payment
const OUT = env.OUT ?? "docs/LIVE_TRANSACTIONS.md";

// Self-contained ABI: this also independently checks the deployed contract matches the app's ABI.
const settlementAbi = parseAbi([
  "struct PaymentRequest { address recipient; address payer; uint256 chainId; address token; uint256 amount; string paymentRef; string purpose; uint256 expiresAt; bytes32 nonce; }",
  "function settle(PaymentRequest r, bytes signature) returns (bytes32)",
  "function settleAsAgent(address owner, PaymentRequest r, bytes signature) returns (bytes32)",
  "function setPolicy(address agent, address token, uint128 perTxCap, uint128 dailyCap, uint64 expiry, bool registeredOnly)",
  "function revokeAgent(address agent)",
  "function hashRequest(PaymentRequest r) view returns (bytes32)",
  "function checkRequest(PaymentRequest r, bytes signature, address payer) view returns (uint8, bytes32)",
  "function isPaid(bytes32 requestHash) view returns (bool)",
  "event PaymentSettled(bytes32 indexed requestHash, address indexed recipient, address indexed payer, address agent, address token, uint256 amount, string paymentRef)",
  "error RequestExpired()",
  "error WrongChain()",
  "error WrongPayer()",
  "error InvalidRequest()",
  "error NonceAlreadyUsed()",
  "error InvalidSignature()",
  "error TransferAmountMismatch()",
  "error NoActivePolicy()",
  "error PolicyExpired()",
  "error TokenNotAllowed()",
  "error ExceedsPerTxCap()",
  "error ExceedsDailyCap()",
  "error RecipientNotRegistered()",
  "error InvalidPolicy()",
]);
const erc20Abi = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
const registryAbi = parseAbi([
  "function isRegistered(address) view returns (bool)",
  "function registerRecipient(bytes32 profileHash)",
]);

const TYPES = {
  PaymentRequest: [
    { name: "recipient", type: "address" },
    { name: "payer", type: "address" },
    { name: "chainId", type: "uint256" },
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "reference", type: "string" },
    { name: "purpose", type: "string" },
    { name: "expiresAt", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

const generatedRecipient = !env.RECIPIENT_KEY;
const recipient = privateKeyToAccount(env.RECIPIENT_KEY ?? generatePrivateKey());
const payer = privateKeyToAccount(need("PAYER_KEY"));
const agent = privateKeyToAccount(env.AGENT_KEY ?? generatePrivateKey());

const publicClient = createPublicClient({ transport: http(RPC_URL) });
const chainId = await publicClient.getChainId();
const chain = {
  id: chainId,
  name: `chain-${chainId}`,
  nativeCurrency: { name: "native", symbol: "NATIVE", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
};
const wallet = (account) => createWalletClient({ account, chain, transport: http(RPC_URL) });

const decimals = await publicClient.readContract({ address: TOKEN, abi: erc20Abi, functionName: "decimals" });
const symbol = await publicClient.readContract({ address: TOKEN, abi: erc20Abi, functionName: "symbol" });
const units = (n) => parseUnits(String(n), decimals);
const fmt = (v) => `${formatUnits(v, decimals)} ${symbol}`;

// Small amounts on purpose: the whole run spends 2 units and the recipient sweeps them back.
const U = Number(UNIT_AMOUNT);
const HUMAN_AMOUNT = units(U); //        1 unit  (human payment)
const AGENT_AMOUNT = units(U); //        1 unit  (agent payment inside policy)
const ESCALATE_AMOUNT = units(3 * U); // 3 units (above the per-payment cap, never settles)
const PER_TX_CAP = units(2 * U); //      2 units
const DAILY_CAP = units(4 * U); //       4 units

const rows = [];
const link = (h) => (EXPLORER ? `[\`${h.slice(0, 10)}…\`](${EXPLORER}/tx/${h})` : `\`${h}\``);
const log = (m) => console.log(m);
let failures = 0;
let received = 0n; // tokens the recipient has received in this run

function record(step, expected, outcome, tx, note = "") {
  rows.push({ step, expected, outcome, tx, note });
  log(`  ${outcome.startsWith("OK") ? "✓" : "✗"} ${step}: ${outcome}${tx ? `  ${tx}` : ""}`);
}

const revertName = (err) => {
  if (err instanceof BaseError) {
    const r = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return r.data?.errorName ?? r.reason ?? "unknown";
  }
  return null;
};

async function send(account, params, label) {
  const hash = await wallet(account).writeContract({ ...params, account, chain });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${label} reverted unexpectedly (${hash})`);
  return { hash, receipt };
}

async function signRequest(over = {}) {
  const base = {
    recipient: recipient.address,
    payer: "0x0000000000000000000000000000000000000000",
    chainId: BigInt(chainId),
    token: TOKEN,
    amount: HUMAN_AMOUNT,
    reference: `SMOKE-${Date.now().toString(36)}`,
    purpose: "PayGuard smoke test",
    expiresAt: BigInt(Math.floor(Date.now() / 1000) + 3600),
    nonce: toHex(randomBytes(32)),
    ...over,
  };
  const signature = await recipient.signTypedData({
    domain: { name: "PayGuard", version: "1", chainId, verifyingContract: SETTLEMENT },
    types: TYPES,
    primaryType: "PaymentRequest",
    message: base,
  });
  return { base, signature };
}

const toArg = (b) => ({
  recipient: b.recipient,
  payer: b.payer,
  chainId: b.chainId,
  token: b.token,
  amount: b.amount,
  paymentRef: b.reference,
  purpose: b.purpose,
  expiresAt: b.expiresAt,
  nonce: b.nonce,
});

/** Expect the call to be rejected with `errorName`; optionally force the reverted tx onto the chain. */
async function expectRejected(step, errorName, { account, functionName, args }) {
  try {
    await publicClient.simulateContract({ address: SETTLEMENT, abi: settlementAbi, functionName, args, account });
    failures++;
    record(step, errorName, "FAIL: contract would have ACCEPTED it", "");
    return;
  } catch (e) {
    const got = revertName(e);
    if (got !== errorName) {
      failures++;
      record(step, errorName, `FAIL: got ${got ?? e.shortMessage ?? e.message}`, "");
      return;
    }
  }
  let tx = "";
  let note = "rejected in simulation";
  if (BROADCAST_REVERTS) {
    try {
      const hash = await wallet(account).writeContract({
        address: SETTLEMENT,
        abi: settlementAbi,
        functionName,
        args,
        account,
        chain,
        gas: 500_000n, // explicit gas skips estimation so the failed tx is actually mined
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      tx = link(hash);
      note = receipt.status === "reverted" ? "reverted on-chain" : "UNEXPECTEDLY SUCCEEDED";
      if (receipt.status !== "reverted") {
        failures++;
        record(step, errorName, "FAIL: tx succeeded", tx);
        return;
      }
    } catch (e) {
      note = `rejected (broadcast failed: ${(e.shortMessage ?? e.message).slice(0, 60)})`;
    }
  }
  record(step, errorName, `OK ${errorName}`, tx, note);
}

log(`\nPayGuard smoke test`);
log(`  RPC        ${RPC_URL}  (chain ${chainId})`);
log(`  Settlement ${SETTLEMENT}`);
log(`  Token      ${TOKEN} (${symbol}, ${decimals} decimals)`);
log(`  Recipient  ${recipient.address}\n  Payer      ${payer.address}\n  Agent      ${agent.address}\n`);

// ---- Preflight ---------------------------------------------------------------------------
for (const [name, addr] of [["PayGuardSettlement", SETTLEMENT], ["token", TOKEN]]) {
  const code = await publicClient.getCode({ address: addr });
  if (!code || code === "0x") throw new Error(`No contract code at ${name} address ${addr} on chain ${chainId}`);
}
const payerBal = await publicClient.readContract({ address: TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [payer.address] });
const needTokens = HUMAN_AMOUNT + AGENT_AMOUNT; // returned to the payer at the end unless SWEEP_BACK=false
if (payerBal < needTokens) throw new Error(`Payer has ${fmt(payerBal)} but needs at least ${fmt(needTokens)}.`);
if ((await publicClient.getBalance({ address: payer.address })) === 0n) {
  throw new Error(`The payer wallet ${payer.address} has no native gas token.`);
}
// Fresh recipient/agent wallets get a little gas from the payer.
async function fundGas(account, label) {
  if ((await publicClient.getBalance({ address: account.address })) > 0n) return;
  const hash = await wallet(payer).sendTransaction({ account: payer, chain, to: account.address, value: parseEther(GAS_TOP_UP) });
  await publicClient.waitForTransactionReceipt({ hash });
  record(`Payer sends the ${label} gas`, `${GAS_TOP_UP} native`, "OK funded", link(hash));
}
await fundGas(recipient, "recipient");

// Independent digest check: our local EIP-712 hashing must equal the contract's.
{
  const { base } = await signRequest({ reference: "digest-check" });
  const onChain = await publicClient.readContract({ address: SETTLEMENT, abi: settlementAbi, functionName: "hashRequest", args: [toArg(base)] });
  const { hashTypedData } = await import("viem");
  const local = hashTypedData({
    domain: { name: "PayGuard", version: "1", chainId, verifyingContract: SETTLEMENT },
    types: TYPES,
    primaryType: "PaymentRequest",
    message: base,
  });
  if (local !== onChain) throw new Error(`Digest mismatch: local ${local} vs contract ${onChain}`);
  record("EIP-712 digest equals contract hashRequest", "match", "OK match", "");
}

// ---- Optional: register the recipient ----------------------------------------------------
if (REGISTRY) {
  const reg = await publicClient.readContract({ address: REGISTRY, abi: registryAbi, functionName: "isRegistered", args: [recipient.address] });
  if (!reg) {
    const { hash } = await send(recipient, { address: REGISTRY, abi: registryAbi, functionName: "registerRecipient", args: [keccak256(toHex("payguard-smoke-profile"))] }, "register");
    record("Recipient registers on PayGuardRegistry", "registered", "OK registered", link(hash));
  } else {
    record("Recipient already registered", "registered", "OK registered", "");
  }
}

// ---- A. Human payment --------------------------------------------------------------------
log("\nA. Human payment");
{
  const { base, signature } = await signRequest();
  const { hash: approveTx } = await send(payer, { address: TOKEN, abi: erc20Abi, functionName: "approve", args: [SETTLEMENT, base.amount] }, "approve");
  record("Payer approves exactly the request amount", fmt(base.amount), "OK approved", link(approveTx));

  const before = await publicClient.readContract({ address: TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [recipient.address] });
  const { hash, receipt } = await send(payer, { address: SETTLEMENT, abi: settlementAbi, functionName: "settle", args: [toArg(base), signature] }, "settle");
  const after = await publicClient.readContract({ address: TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [recipient.address] });
  const ev = parseEventLogs({ abi: settlementAbi, eventName: "PaymentSettled", logs: receipt.logs })[0];
  if (after - before !== base.amount || !ev || ev.args.amount !== base.amount) {
    failures++;
    record("Settle a recipient-signed request", fmt(base.amount), "FAIL: balance/event mismatch", link(hash));
  } else {
    const paid = await publicClient.readContract({ address: SETTLEMENT, abi: settlementAbi, functionName: "isPaid", args: [ev.args.requestHash] });
    received += base.amount;
    record("Settle a recipient-signed request", `${fmt(base.amount)} to recipient`, paid ? "OK settled, isPaid = true" : "FAIL isPaid false", link(hash));
  }

  // Replay the very same request.
  await expectRejected("Replay the same request", "NonceAlreadyUsed", { account: payer, functionName: "settle", args: [toArg(base), signature] });

  // Tamper with a fresh request after signing.
  const t = await signRequest();
  await send(payer, { address: TOKEN, abi: erc20Abi, functionName: "approve", args: [SETTLEMENT, t.base.amount + units(1)] }, "approve");
  await expectRejected("Tampered amount (+1 token, genuine signature)", "InvalidSignature", {
    account: payer, functionName: "settle", args: [toArg({ ...t.base, amount: t.base.amount + units(1) }), t.signature],
  });
  await expectRejected("Tampered recipient (redirect to payer)", "InvalidRequest", {
    account: payer, functionName: "settle", args: [toArg({ ...t.base, recipient: payer.address }), t.signature],
  });
  await expectRejected("Tampered recipient (redirect to agent)", "InvalidSignature", {
    account: payer, functionName: "settle", args: [toArg({ ...t.base, recipient: agent.address }), t.signature],
  });
  const stale = await signRequest({ expiresAt: BigInt(Math.floor(Date.now() / 1000) - 10) });
  await expectRejected("Expired request", "RequestExpired", {
    account: payer, functionName: "settle", args: [toArg(stale.base), stale.signature],
  });
}

// ---- B. Agent payments -------------------------------------------------------------------
log(`\nB. Agent payments (policy: per-payment ${fmt(PER_TX_CAP)}, daily ${fmt(DAILY_CAP)})`);
{
  await fundGas(agent, "agent");
  const expiry = BigInt(Math.floor(Date.now() / 1000) + 3600);
  await send(payer, { address: TOKEN, abi: erc20Abi, functionName: "approve", args: [SETTLEMENT, DAILY_CAP] }, "approve ceiling");
  const { hash: polTx } = await send(payer, { address: SETTLEMENT, abi: settlementAbi, functionName: "setPolicy", args: [agent.address, TOKEN, PER_TX_CAP, DAILY_CAP, expiry, false] }, "setPolicy");
  record("Payer grants the agent a policy", `≤${fmt(PER_TX_CAP)}/payment, ≤${fmt(DAILY_CAP)}/24h, 1h`, "OK granted", link(polTx));

  const ok = await signRequest({ amount: AGENT_AMOUNT });
  const { hash, receipt } = await send(agent, { address: SETTLEMENT, abi: settlementAbi, functionName: "settleAsAgent", args: [payer.address, toArg(ok.base), ok.signature] }, "settleAsAgent");
  const ev = parseEventLogs({ abi: settlementAbi, eventName: "PaymentSettled", logs: receipt.logs })[0];
  const byAgent = ev?.args.agent?.toLowerCase() === agent.address.toLowerCase();
  if (!byAgent) failures++;
  else received += AGENT_AMOUNT;
  record("Agent pays inside policy", fmt(AGENT_AMOUNT), byAgent ? "OK settled by agent" : "FAIL event agent mismatch", link(hash));

  const big = await signRequest({ amount: ESCALATE_AMOUNT });
  await expectRejected(`Agent tries ${fmt(ESCALATE_AMOUNT)} (above the per-payment cap)`, "ExceedsPerTxCap", { account: agent, functionName: "settleAsAgent", args: [payer.address, toArg(big.base), big.signature] });

  const evil = await signRequest({ amount: AGENT_AMOUNT });
  await expectRejected("Compromised agent redirects funds to itself", "InvalidSignature", {
    account: agent, functionName: "settleAsAgent", args: [payer.address, toArg({ ...evil.base, recipient: agent.address }), evil.signature],
  });

  const { hash: revTx } = await send(payer, { address: SETTLEMENT, abi: settlementAbi, functionName: "revokeAgent", args: [agent.address] }, "revoke");
  record("Payer revokes the agent", "permission removed", "OK revoked", link(revTx));
  const after = await signRequest({ amount: AGENT_AMOUNT });
  await expectRejected("Agent tries again after revocation", "NoActivePolicy", { account: agent, functionName: "settleAsAgent", args: [payer.address, toArg(after.base), after.signature] });
  await send(payer, { address: TOKEN, abi: erc20Abi, functionName: "approve", args: [SETTLEMENT, 0n] }, "clear allowance");
}

// ---- Return the tokens ---------------------------------------------------------------------
if (SWEEP_BACK && received > 0n) {
  const { hash } = await send(recipient, { address: TOKEN, abi: erc20Abi, functionName: "transfer", args: [payer.address, received] }, "sweep");
  record("Recipient returns the tokens to the payer", fmt(received), "OK returned", link(hash));
}

// ---- Report ------------------------------------------------------------------------------
const md = [
  "# Live transactions",
  "",
  `Generated by \`scripts/smoke-test.mjs\` on ${new Date().toISOString()} against chain ${chainId}.`,
  "",
  `| | |`,
  `|---|---|`,
  `| PayGuardSettlement | \`${SETTLEMENT}\` |`,
  `| Token | \`${TOKEN}\` (${symbol}) |`,
  `| Recipient | \`${recipient.address}\`${generatedRecipient ? " (generated for this run)" : ""} |`,
  `| Payer | \`${payer.address}\` |`,
  `| Agent | \`${agent.address}\` |`,
  "",
  "| # | Step | Expected | Result | Transaction | Note |",
  "|---|---|---|---|---|---|",
  ...rows.map((r, i) => `| ${i + 1} | ${r.step} | ${r.expected} | ${r.outcome} | ${r.tx || "-"} | ${r.note || ""} |`),
  "",
  failures === 0 ? "All checks passed." : `**${failures} check(s) failed.**`,
  "",
].join("\n");
writeFileSync(OUT, md);
log(`\n${failures === 0 ? "All checks passed" : `${failures} check(s) FAILED`}. Report written to ${OUT}`);
process.exit(failures === 0 ? 0 : 1);
