import { getAbiItem } from "viem";
import { erc20Abi, inboxAbi, settlementAbi, STATUS, ZERO } from "./lib.mjs";

const published = getAbiItem({ abi: inboxAbi, name: "RequestPublished" });

/**
 * PayGuardInbox end to end: a recipient publishes, the payer discovers the request through the event log,
 * pays it (directly and through an agent), cancels, and every kind of invalid publish is rejected.
 */
export default {
  id: "inbox",
  title: "PayGuardInbox: publish, discover, pay, cancel and rejections",
  requires: ["INBOX"],
  tokensNeeded: 3, // peak outlay in units; the recipient returns tokens during the scenario

  async run(ctx) {
    const { addr, accounts, publicClient, record, send, toArg, amounts, fmt, link, state } = ctx;
    const { recipient, payer, agent } = accounts;
    await ctx.ensureGas(recipient, "recipient");
    await ctx.ensureGas(agent, "agent");

    // ---- wiring: the inbox must point at the settlement contract we are testing
    const wired = await publicClient.readContract({ address: addr.INBOX, abi: inboxAbi, functionName: "settlement" });
    if (wired.toLowerCase() !== addr.SETTLEMENT.toLowerCase()) {
      ctx.fail();
      record("Inbox points at this settlement contract", addr.SETTLEMENT, `FAIL: inbox.settlement() = ${wired}`);
      return;
    }
    record("Inbox points at this settlement contract", addr.SETTLEMENT, "OK wired");

    const startBlock = await ctx.latestBlock();

    // ---- helpers
    const publish = async (r, label) => {
      const out = await send(recipient, { address: addr.INBOX, abi: inboxAbi, functionName: "publish", args: [toArg(r.base), r.signature] }, label);
      state.gasUsed.push(out.receipt.gasUsed);
      return out;
    };
    const readInbox = (payerFilter) =>
      publicClient.getLogs({ address: addr.INBOX, event: published, args: { payer: payerFilter }, fromBlock: startBlock, toBlock: "latest" });
    const rebuild = (log) => ({
      base: {
        recipient: log.args.recipient, payer: log.args.payer, chainId: BigInt(ctx.chainId), token: log.args.token,
        amount: log.args.amount, reference: log.args.paymentRef, purpose: log.args.purpose,
        expiresAt: log.args.expiresAt, nonce: log.args.nonce,
      },
      signature: log.args.signature,
    });
    const sameRequest = (a, b) =>
      ["recipient", "payer", "token", "amount", "reference", "purpose", "expiresAt", "nonce"].every((k) => String(a.base[k]).toLowerCase() === String(b.base[k]).toLowerCase()) &&
      a.signature === b.signature;
    const statusOf = async (r) => {
      const [paid, consumed] = await Promise.all([
        publicClient.readContract({ address: addr.SETTLEMENT, abi: settlementAbi, functionName: "isPaid", args: [ctx.digest(r.base)] }),
        publicClient.readContract({ address: addr.SETTLEMENT, abi: settlementAbi, functionName: "consumed", args: [r.base.recipient, r.base.nonce] }),
      ]);
      return paid ? "paid" : consumed ? "cancelled" : "open";
    };
    const expectStatus = (step, want, got) => {
      if (got !== want) ctx.fail();
      record(step, want, got === want ? `OK ${got}` : `FAIL: ${got}`);
    };
    /** Publish, then read the request back through the inbox like a payer's app would. */
    const deliver = async (stepName, r, payerFilter) => {
      const { hash, receipt } = await publish(r, stepName);
      record(stepName, "published", "OK published", link(hash), `gas used ${receipt.gasUsed}`);
      const logs = await readInbox(payerFilter);
      const log = logs.find((l) => l.args.requestHash === ctx.digest(r.base));
      const back = log ? rebuild(log) : null;
      const intact = !!back && sameRequest(r, back);
      if (!intact) ctx.fail();
      record("…and the payer finds it through the inbox", "found, every field intact", intact ? "OK found, rebuilt from the event" : "FAIL: not found or fields differ");
      return back;
    };
    const settleHuman = (back) =>
      send(payer, { address: addr.SETTLEMENT, abi: settlementAbi, functionName: "settle", args: [toArg(back.base), back.signature] }, "settle");

    // ---- 1. addressed request, paid by the payer
    const r1 = await ctx.signRequest({ payer: payer.address, amount: amounts.unit, reference: "IBX-1", purpose: "Inbox addressed ☕ 設計" });
    const back1 = await deliver("Recipient publishes a request addressed to the payer", r1, payer.address);
    if (back1) {
      expectStatus("Status read from the chain before payment", "open", await statusOf(back1));
      await send(payer, { address: addr.TOKEN, abi: erc20Abi, functionName: "approve", args: [addr.SETTLEMENT, back1.base.amount] }, "approve");
      const { hash } = await settleHuman(back1);
      state.received += back1.base.amount;
      record("Payer pays the request rebuilt from the inbox", fmt(back1.base.amount), "OK settled", link(hash));
      expectStatus("Status read from the chain after payment", "paid", await statusOf(back1));
    }
    await ctx.expectRejected("Publishing an already-paid request", { name: "RequestRejected", args: [STATUS.NonceUsed] }, {
      account: recipient, address: addr.INBOX, abi: inboxAbi, functionName: "publish", args: [toArg(r1.base), r1.signature],
    });
    await ctx.sweepBack();

    // ---- 2. an agent clears invoices from the inbox
    await send(payer, { address: addr.TOKEN, abi: erc20Abi, functionName: "approve", args: [addr.SETTLEMENT, amounts.dailyCap] }, "approve ceiling");
    const expiry = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const { hash: polTx } = await send(payer, { address: addr.SETTLEMENT, abi: settlementAbi, functionName: "setPolicy", args: [agent.address, addr.TOKEN, amounts.perTxCap, amounts.dailyCap, expiry, false] }, "setPolicy");
    record("Payer grants the agent a policy", `≤${fmt(amounts.perTxCap)}/payment`, "OK granted", link(polTx));

    const r2 = await ctx.signRequest({ payer: payer.address, amount: amounts.unit, reference: "IBX-2", purpose: "Agent invoice" });
    const back2 = await deliver("Recipient publishes an invoice the agent may pay", r2, payer.address);
    if (back2) {
      const { hash, receipt } = await send(agent, { address: addr.SETTLEMENT, abi: settlementAbi, functionName: "settleAsAgent", args: [payer.address, toArg(back2.base), back2.signature] }, "settleAsAgent");
      state.received += back2.base.amount;
      record("Agent pays the invoice it read from the inbox", fmt(back2.base.amount), receipt.status === "success" ? "OK settled by agent" : "FAIL", link(hash));
    }

    const r3 = await ctx.signRequest({ payer: payer.address, amount: amounts.big, reference: "IBX-3", purpose: "Above the agent's cap" });
    const back3 = await deliver("Recipient publishes an invoice above the agent's cap", r3, payer.address);
    if (back3) {
      await ctx.expectRejected(`Agent cannot pay ${fmt(back3.base.amount)} (above its per-payment cap)`, "ExceedsPerTxCap", {
        account: agent, functionName: "settleAsAgent", args: [payer.address, toArg(back3.base), back3.signature],
      });
      const { hash } = await settleHuman(back3);
      state.received += back3.base.amount;
      record("Owner pays the escalated invoice", fmt(back3.base.amount), "OK settled", link(hash));
    }
    const { hash: revTx } = await send(payer, { address: addr.SETTLEMENT, abi: settlementAbi, functionName: "revokeAgent", args: [agent.address] }, "revoke");
    record("Payer revokes the agent", "permission removed", "OK revoked", link(revTx));
    await send(payer, { address: addr.TOKEN, abi: erc20Abi, functionName: "approve", args: [addr.SETTLEMENT, 0n] }, "clear allowance");
    await ctx.sweepBack();

    // ---- 3. cancelling a published request
    const r4 = await ctx.signRequest({ payer: payer.address, amount: amounts.unit, reference: "IBX-4", purpose: "Will be cancelled" });
    const back4 = await deliver("Recipient publishes a request, then changes their mind", r4, payer.address);
    const { hash: cancelTx } = await send(recipient, { address: addr.SETTLEMENT, abi: settlementAbi, functionName: "cancelRequest", args: [r4.base.nonce] }, "cancel");
    record("Recipient cancels the published request", "cancelled", "OK cancelled", link(cancelTx));
    if (back4) {
      expectStatus("Status read from the chain after cancelling", "cancelled", await statusOf(back4));
      await ctx.expectRejected("Paying a cancelled request", "NonceAlreadyUsed", {
        account: payer, functionName: "settle", args: [toArg(back4.base), back4.signature],
      });
    }
    await ctx.expectRejected("Publishing a cancelled request", { name: "RequestRejected", args: [STATUS.NonceUsed] }, {
      account: recipient, address: addr.INBOX, abi: inboxAbi, functionName: "publish", args: [toArg(r4.base), r4.signature],
    });

    // ---- 4. everything invalid is refused at the door
    const reject = (step, expected, account, r) =>
      ctx.expectRejected(step, expected, { account, address: addr.INBOX, abi: inboxAbi, functionName: "publish", args: [toArg(r.base), r.signature] });

    const valid = await ctx.signRequest({ amount: amounts.unit });
    await reject("Someone other than the signer publishes the request", "NotRecipient", payer, valid);
    const expired = await ctx.signRequest({ expiresAt: BigInt(Math.floor(Date.now() / 1000) - 10) });
    await reject("Publishing an expired request", { name: "RequestRejected", args: [STATUS.Expired] }, recipient, expired);
    const tampered = await ctx.signRequest({ amount: amounts.unit });
    await reject("Publishing a request altered after signing", { name: "RequestRejected", args: [STATUS.InvalidSignature] }, recipient,
      { ...tampered, base: { ...tampered.base, amount: tampered.base.amount + amounts.unit } });
    const otherChain = await ctx.signRequest({ chainId: 1n });
    await reject("Publishing a request signed for another chain", { name: "RequestRejected", args: [STATUS.WrongChain] }, recipient, otherChain);
    const tooLong = await ctx.signRequest({ purpose: "x".repeat(141) });
    await reject("Publishing a purpose over the 140-byte limit", "TextTooLong", recipient, tooLong);

    // ---- 5. a public request reaches the public board, never an addressed inbox
    const r5 = await ctx.signRequest({ payer: ZERO, amount: amounts.unit, reference: "IBX-5", purpose: "Open to anyone" });
    const back5 = await deliver("Recipient publishes a public request (no payer)", r5, ZERO);
    const addressedLogs = await readInbox(payer.address);
    const leaked = addressedLogs.some((l) => l.args.requestHash === ctx.digest(r5.base));
    if (leaked) ctx.fail();
    record("A public request does not appear in an addressed inbox", "absent", leaked ? "FAIL: leaked" : "OK absent");
    if (back5) {
      await send(payer, { address: addr.TOKEN, abi: erc20Abi, functionName: "approve", args: [addr.SETTLEMENT, back5.base.amount] }, "approve");
      const { hash } = await settleHuman(back5);
      state.received += back5.base.amount;
      record("Anyone can pay a public request", fmt(back5.base.amount), "OK settled", link(hash));
      expectStatus("Status read from the chain after payment", "paid", await statusOf(back5));
    }
    await ctx.sweepBack();

    // ---- 6. measurements the app depends on
    if (state.gasUsed.length) {
      const g = state.gasUsed;
      const avg = g.reduce((a, b) => a + b, 0n) / BigInt(g.length);
      record("Gas used by publish (per request)", "measured", "INFO measured", "", `min ${g.reduce((a, b) => (b < a ? b : a))}, avg ${avg}, max ${g.reduce((a, b) => (b > a ? b : a))} over ${g.length} publishes`);
    }
    const latest = await ctx.latestBlock();
    let accepted = null;
    for (const span of [1_000_000n, 100_000n, 10_000n, 1_000n]) {
      const from = latest >= span ? latest - span + 1n : 0n;
      try {
        await publicClient.getLogs({ address: addr.SETTLEMENT, fromBlock: from, toBlock: latest });
        accepted = latest >= span ? span : latest + 1n;
        break;
      } catch {
        /* try a smaller window */
      }
    }
    if (accepted === null) {
      record("RPC eth_getLogs window", "≥ 1,000 blocks", "WARN rejected even a 1,000-block window", "", "history and inbox scans fall back to smaller ranges, but may be slow");
    } else {
      record("RPC eth_getLogs window", "measured", `INFO accepts at least ${accepted} blocks per query`, "", accepted === latest + 1n ? "the whole chain was accepted in a single query" : accepted >= 100_000n ? "history, audit trail and inbox can scan in a few requests" : "the app halves ranges automatically");
    }
  },
};
