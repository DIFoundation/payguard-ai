import { keccak256, parseEventLogs, toHex } from "viem";
import { erc20Abi, registryAbi, settlementAbi } from "./lib.mjs";

/** Signed requests, exact-amount approval, settlement, replay, tampering and expiry. */
export default {
  id: "settlement",
  title: "Signed requests, settlement, replay and tampering",
  requires: [],

  async run(ctx) {
    const { addr, accounts, publicClient, record, send, toArg, amounts, fmt, link, state } = ctx;
    const { recipient, payer, agent } = accounts;
    await ctx.ensureGas(recipient, "recipient");

    if (addr.REGISTRY) {
      const reg = await publicClient.readContract({ address: addr.REGISTRY, abi: registryAbi, functionName: "isRegistered", args: [recipient.address] });
      if (!reg) {
        const { hash } = await send(recipient, { address: addr.REGISTRY, abi: registryAbi, functionName: "registerRecipient", args: [keccak256(toHex("payguard-smoke-profile"))] }, "register");
        record("Recipient registers on PayGuardRegistry", "registered", "OK registered", link(hash));
      } else {
        record("Recipient already registered", "registered", "OK registered");
      }
    }

    // Human payment
    const { base, signature } = await ctx.signRequest({ amount: amounts.unit });
    const { hash: approveTx } = await send(payer, { address: addr.TOKEN, abi: erc20Abi, functionName: "approve", args: [addr.SETTLEMENT, base.amount] }, "approve");
    record("Payer approves exactly the request amount", fmt(base.amount), "OK approved", link(approveTx));

    const before = await publicClient.readContract({ address: addr.TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [recipient.address] });
    const { hash, receipt } = await send(payer, { address: addr.SETTLEMENT, abi: settlementAbi, functionName: "settle", args: [toArg(base), signature] }, "settle");
    const after = await publicClient.readContract({ address: addr.TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [recipient.address] });
    const ev = parseEventLogs({ abi: settlementAbi, eventName: "PaymentSettled", logs: receipt.logs })[0];
    if (after - before !== base.amount || !ev || ev.args.amount !== base.amount) {
      ctx.fail();
      record("Settle a recipient-signed request", fmt(base.amount), "FAIL: balance/event mismatch", link(hash));
    } else {
      const paid = await publicClient.readContract({ address: addr.SETTLEMENT, abi: settlementAbi, functionName: "isPaid", args: [ev.args.requestHash] });
      state.received += base.amount;
      if (!paid) ctx.fail();
      record("Settle a recipient-signed request", `${fmt(base.amount)} to recipient`, paid ? "OK settled, isPaid = true" : "FAIL isPaid false", link(hash));
    }

    await ctx.expectRejected("Replay the same request", "NonceAlreadyUsed", { account: payer, functionName: "settle", args: [toArg(base), signature] });

    // Tamper with a fresh request after signing.
    const t = await ctx.signRequest();
    await send(payer, { address: addr.TOKEN, abi: erc20Abi, functionName: "approve", args: [addr.SETTLEMENT, t.base.amount + amounts.unit] }, "approve");
    await ctx.expectRejected("Tampered amount (+1 token, genuine signature)", "InvalidSignature", {
      account: payer, functionName: "settle", args: [toArg({ ...t.base, amount: t.base.amount + amounts.unit }), t.signature],
    });
    await ctx.expectRejected("Tampered recipient (redirect to payer)", "InvalidRequest", {
      account: payer, functionName: "settle", args: [toArg({ ...t.base, recipient: payer.address }), t.signature],
    });
    await ctx.expectRejected("Tampered recipient (redirect to agent)", "InvalidSignature", {
      account: payer, functionName: "settle", args: [toArg({ ...t.base, recipient: agent.address }), t.signature],
    });
    const stale = await ctx.signRequest({ expiresAt: BigInt(Math.floor(Date.now() / 1000) - 10) });
    await ctx.expectRejected("Expired request", "RequestExpired", { account: payer, functionName: "settle", args: [toArg(stale.base), stale.signature] });

    await send(payer, { address: addr.TOKEN, abi: erc20Abi, functionName: "approve", args: [addr.SETTLEMENT, 0n] }, "clear allowance");
    await ctx.sweepBack();
  },
};
