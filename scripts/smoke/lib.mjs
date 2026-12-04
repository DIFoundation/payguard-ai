/**
 * Shared toolkit for the PayGuard live smoke test.
 *
 * Each feature is a scenario in scripts/smoke/*.mjs. Scenarios receive a context built here, so adding a
 * new feature to the smoke test means adding one file and one line in scripts/smoke-test.mjs.
 */
import { randomBytes } from "node:crypto";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  formatUnits,
  hashTypedData,
  http,
  parseAbi,
  parseEther,
  parseUnits,
  toHex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

// Self-contained ABIs: they also independently confirm the deployed contracts match what the app expects.
const REQUEST_STRUCT =
  "struct PaymentRequest { address recipient; address payer; uint256 chainId; address token; uint256 amount; string paymentRef; string purpose; uint256 expiresAt; bytes32 nonce; }";

export const settlementAbi = parseAbi([
  REQUEST_STRUCT,
  "function settle(PaymentRequest r, bytes signature) returns (bytes32)",
  "function settleAsAgent(address owner, PaymentRequest r, bytes signature) returns (bytes32)",
  "function setPolicy(address agent, address token, uint128 perTxCap, uint128 dailyCap, uint64 expiry, bool registeredOnly)",
  "function revokeAgent(address agent)",
  "function cancelRequest(bytes32 nonce)",
  "function hashRequest(PaymentRequest r) view returns (bytes32)",
  "function checkRequest(PaymentRequest r, bytes signature, address payer) view returns (uint8, bytes32)",
  "function isPaid(bytes32 requestHash) view returns (bool)",
  "function consumed(address recipient, bytes32 nonce) view returns (bool)",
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

export const inboxAbi = parseAbi([
  REQUEST_STRUCT,
  "function publish(PaymentRequest r, bytes signature) returns (bytes32)",
  "function settlement() view returns (address)",
  "event RequestPublished(bytes32 indexed requestHash, address indexed recipient, address indexed payer, address token, uint256 amount, uint256 expiresAt, bytes32 nonce, string paymentRef, string purpose, bytes signature)",
  "error NotRecipient()",
  "error TextTooLong()",
  "error RequestRejected(uint8 status)",
]);

export const erc20Abi = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

export const registryAbi = parseAbi([
  "function isRegistered(address) view returns (bool)",
  "function registerRecipient(bytes32 profileHash)",
]);

export const REQUEST_TYPES = {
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

/** `PayGuardSettlement.Status` values, as `RequestRejected(status)` reports them. */
export const STATUS = { Ok: 0, Expired: 1, WrongChain: 2, WrongPayer: 3, InvalidRequest: 4, NonceUsed: 5, InvalidSignature: 6 };

export const ZERO = "0x0000000000000000000000000000000000000000";

/** Name and arguments of a custom-error revert, or null if the error was not a contract revert. */
export function revertInfo(err) {
  if (err instanceof BaseError) {
    const r = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) {
      return { name: r.data?.errorName ?? r.reason ?? "unknown", args: r.data?.args ?? [] };
    }
  }
  return null;
}

export async function createContext(env, { outPath }) {
  const need = (k) => {
    if (!env[k]) throw new Error(`Missing env var ${k}`);
    return env[k];
  };

  const RPC_URL = env.RPC_URL ?? "https://rpc-test.qday.info";
  const EXPLORER = env.EXPLORER_URL ?? (env.RPC_URL ? "" : "https://explorer-test.qday.info");
  const addr = {
    SETTLEMENT: need("SETTLEMENT"),
    TOKEN: need("TOKEN"),
    REGISTRY: env.REGISTRY || null,
    INBOX: env.INBOX || null,
  };
  const BROADCAST_REVERTS = (env.BROADCAST_REVERTS ?? "true") !== "false";
  const SWEEP_BACK = (env.SWEEP_BACK ?? "true") !== "false";
  const GAS_TOP_UP = env.GAS_TOP_UP ?? "0.001";
  const U = Number(env.UNIT_AMOUNT ?? "1");

  const generatedRecipient = !env.RECIPIENT_KEY;
  const accounts = {
    recipient: privateKeyToAccount(env.RECIPIENT_KEY ?? generatePrivateKey()),
    payer: privateKeyToAccount(need("PAYER_KEY")),
    agent: privateKeyToAccount(env.AGENT_KEY ?? generatePrivateKey()),
  };

  const publicClient = createPublicClient({ transport: http(RPC_URL) });
  const chainId = await publicClient.getChainId();
  const chain = {
    id: chainId,
    name: `chain-${chainId}`,
    nativeCurrency: { name: "native", symbol: "NATIVE", decimals: 18 },
    rpcUrls: { default: { http: [RPC_URL] } },
  };
  const wallet = (account) => createWalletClient({ account, chain, transport: http(RPC_URL) });

  const decimals = await publicClient.readContract({ address: addr.TOKEN, abi: erc20Abi, functionName: "decimals" });
  const symbol = await publicClient.readContract({ address: addr.TOKEN, abi: erc20Abi, functionName: "symbol" });
  const units = (n) => parseUnits(String(n), decimals);
  const fmt = (v) => `${formatUnits(v, decimals)} ${symbol}`;

  // Small amounts on purpose: tokens are returned to the payer after every scenario.
  const amounts = {
    unit: units(U), //            1 unit
    big: units(2 * U), //         2 units: above the per-payment cap of 1 unit
    perTxCap: units(U), //        agent per-payment cap
    dailyCap: units(4 * U), //    agent 24-hour cap (and the allowance ceiling)
  };

  const rows = [];
  const state = { failures: 0, received: 0n, scenario: "preflight", gasUsed: [] };
  const link = (h) => (EXPLORER ? `[\`${h.slice(0, 10)}…\`](${EXPLORER}/tx/${h})` : `\`${h}\``);

  const ctx = {
    env, RPC_URL, EXPLORER, addr, accounts, generatedRecipient, publicClient, chainId, chain, wallet,
    decimals, symbol, units, fmt, amounts, rows, state, link, outPath,
    flags: { BROADCAST_REVERTS, SWEEP_BACK, GAS_TOP_UP },

    log: (m) => console.log(m),

    record(step, expected, outcome, tx = "", note = "") {
      rows.push({ scenario: state.scenario, step, expected, outcome, tx, note });
      const mark = /^(OK|INFO)/.test(outcome) ? "✓" : /^(WARN|SKIPPED)/.test(outcome) ? "!" : "✗";
      console.log(`  ${mark} ${step}: ${outcome}${tx ? `  ${tx}` : ""}`);
    },
    fail() {
      state.failures++;
    },

    latestBlock: () => publicClient.getBlockNumber({ cacheTime: 0 }),

    /** Send a transaction and require it to succeed. Returns the hash and receipt. */
    async send(account, params, label) {
      const hash = await wallet(account).writeContract({ ...params, account, chain });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(`${label} reverted unexpectedly (${hash})`);
      return { hash, receipt };
    },

    /** Top up a wallet with a little native gas from the payer when it is (nearly) empty. */
    async ensureGas(account, label) {
      const low = parseEther(GAS_TOP_UP) / 4n;
      if ((await publicClient.getBalance({ address: account.address })) > low) return;
      const hash = await wallet(accounts.payer).sendTransaction({ account: accounts.payer, chain, to: account.address, value: parseEther(GAS_TOP_UP) });
      await publicClient.waitForTransactionReceipt({ hash });
      ctx.record(`Payer sends the ${label} gas`, `${GAS_TOP_UP} native`, "OK funded", link(hash));
    },

    digest: (base) =>
      hashTypedData({
        domain: { name: "PayGuard", version: "1", chainId, verifyingContract: addr.SETTLEMENT },
        types: REQUEST_TYPES,
        primaryType: "PaymentRequest",
        message: base,
      }),

    /** The recipient signs a request. `over` can change any field, e.g. { payer, amount, expiresAt }. */
    async signRequest(over = {}, signer = accounts.recipient) {
      const base = {
        recipient: signer.address,
        payer: ZERO,
        chainId: BigInt(chainId),
        token: addr.TOKEN,
        amount: amounts.unit,
        reference: `SMOKE-${Date.now().toString(36)}-${randomBytes(2).toString("hex")}`,
        purpose: "PayGuard smoke test",
        expiresAt: BigInt(Math.floor(Date.now() / 1000) + 3600),
        nonce: toHex(randomBytes(32)),
        ...over,
      };
      const signature = await signer.signTypedData({
        domain: { name: "PayGuard", version: "1", chainId, verifyingContract: addr.SETTLEMENT },
        types: REQUEST_TYPES,
        primaryType: "PaymentRequest",
        message: base,
      });
      return { base, signature };
    },

    /** The Solidity struct uses `paymentRef` because `reference` is a reserved word. */
    toArg: (b) => ({
      recipient: b.recipient, payer: b.payer, chainId: b.chainId, token: b.token, amount: b.amount,
      paymentRef: b.reference, purpose: b.purpose, expiresAt: b.expiresAt, nonce: b.nonce,
    }),

    /**
     * Expect a call to be rejected with a specific custom error (and, optionally, specific arguments).
     * The rejected transaction is also mined, with explicit gas, so the revert is visible on the explorer.
     */
    async expectRejected(step, expected, { account, address = addr.SETTLEMENT, abi = settlementAbi, functionName, args }) {
      const want = typeof expected === "string" ? { name: expected } : expected;
      const label = want.args ? `${want.name}(${want.args.join(",")})` : want.name;
      try {
        await publicClient.simulateContract({ address, abi, functionName, args, account });
        ctx.fail();
        ctx.record(step, label, "FAIL: the contract would have ACCEPTED it");
        return;
      } catch (e) {
        const got = revertInfo(e);
        const argsMatch = !want.args || (got && want.args.every((v, i) => String(got.args[i]) === String(v)));
        if (!got || got.name !== want.name || !argsMatch) {
          ctx.fail();
          ctx.record(step, label, `FAIL: got ${got ? `${got.name}(${got.args.join(",")})` : (e.shortMessage ?? e.message)}`);
          return;
        }
      }
      let tx = "";
      let note = "rejected in simulation";
      if (BROADCAST_REVERTS) {
        try {
          const hash = await wallet(account).writeContract({ address, abi, functionName, args, account, chain, gas: 500_000n });
          const receipt = await publicClient.waitForTransactionReceipt({ hash });
          tx = link(hash);
          if (receipt.status !== "reverted") {
            ctx.fail();
            ctx.record(step, label, "FAIL: the transaction succeeded", tx);
            return;
          }
          note = "reverted on-chain";
        } catch (e) {
          note = `rejected (broadcast failed: ${(e.shortMessage ?? e.message).slice(0, 60)})`;
        }
      }
      ctx.record(step, label, `OK ${label}`, tx, note);
    },

    /** The recipient returns the tokens it received, so the payer ends the scenario where it started. */
    async sweepBack() {
      if (!SWEEP_BACK || state.received <= 0n) return;
      const amount = state.received;
      const { hash } = await ctx.send(accounts.recipient, { address: addr.TOKEN, abi: erc20Abi, functionName: "transfer", args: [accounts.payer.address, amount] }, "sweep");
      state.received = 0n;
      ctx.record("Recipient returns the tokens to the payer", fmt(amount), "OK returned", link(hash));
    },
  };
  return ctx;
}
