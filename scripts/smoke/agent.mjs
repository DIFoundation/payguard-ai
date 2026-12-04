import { parseEventLogs } from "viem";
import { erc20Abi, settlementAbi } from "./lib.mjs";

/** Agent permissions: pay inside the policy, escalate above the cap, resist a compromised agent, revoke. */
export default {
  id: "agent",
  title: "Agent permissions: policy, cap, compromise and revocation",
  requires: [],

  async run(ctx) {
    const { addr, accounts, publicClient, record, send, toArg, amounts, fmt, link, state } = ctx;
    const { recipient, payer, agent } = accounts;
    await ctx.ensureGas(recipient, "recipient");
    await ctx.ensureGas(agent, "agent");

    const expiry = BigInt(Math.floor(Date.now() / 1000) + 3600);
    await send(payer, { address: addr.TOKEN, abi: erc20Abi, functionName: "approve", args: [addr.SETTLEMENT, amounts.dailyCap] }, "approve ceiling");
    const { hash: polTx } = await send(payer, { address: addr.SETTLEMENT, abi: settlementAbi, functionName: "setPolicy", args: [agent.address, addr.TOKEN, amounts.perTxCap, amounts.dailyCap, expiry, false] }, "setPolicy");
    record("Payer grants the agent a policy", `≤${fmt(amounts.perTxCap)}/payment, ≤${fmt(amounts.dailyCap)}/24h, 1h`, "OK granted", link(polTx));

    const ok = await ctx.signRequest({ amount: amounts.unit });
    const { hash, receipt } = await send(agent, { address: addr.SETTLEMENT, abi: settlementAbi, functionName: "settleAsAgent", args: [payer.address, toArg(ok.base), ok.signature] }, "settleAsAgent");
    const ev = parseEventLogs({ abi: settlementAbi, eventName: "PaymentSettled", logs: receipt.logs })[0];
    const byAgent = ev?.args.agent?.toLowerCase() === agent.address.toLowerCase();
    if (!byAgent) ctx.fail();
    else state.received += amounts.unit;
    record("Agent pays inside policy", fmt(amounts.unit), byAgent ? "OK settled by agent" : "FAIL event agent mismatch", link(hash));

    const big = await ctx.signRequest({ amount: amounts.unit * 3n });
    await ctx.expectRejected(`Agent tries ${fmt(big.base.amount)} (above the per-payment cap)`, "ExceedsPerTxCap", { account: agent, functionName: "settleAsAgent", args: [payer.address, toArg(big.base), big.signature] });

    const evil = await ctx.signRequest({ amount: amounts.unit });
    await ctx.expectRejected("Compromised agent redirects funds to itself", "InvalidSignature", {
      account: agent, functionName: "settleAsAgent", args: [payer.address, toArg({ ...evil.base, recipient: agent.address }), evil.signature],
    });

    const { hash: revTx } = await send(payer, { address: addr.SETTLEMENT, abi: settlementAbi, functionName: "revokeAgent", args: [agent.address] }, "revoke");
    record("Payer revokes the agent", "permission removed", "OK revoked", link(revTx));
    const after = await ctx.signRequest({ amount: amounts.unit });
    await ctx.expectRejected("Agent tries again after revocation", "NoActivePolicy", { account: agent, functionName: "settleAsAgent", args: [payer.address, toArg(after.base), after.signature] });

    await send(payer, { address: addr.TOKEN, abi: erc20Abi, functionName: "approve", args: [addr.SETTLEMENT, 0n] }, "clear allowance");
    await ctx.sweepBack();
  },
};
