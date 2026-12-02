import { describe, expect, it } from "vitest";
import { BaseError, ContractFunctionRevertedError, encodeErrorResult } from "viem";
import { inboxAbi } from "./inboxAbi";
import { explainSettlementError } from "./settlement";

/** Build the error viem throws when a contract call reverts with a custom error. */
function revert(errorName: "NotRecipient" | "TextTooLong" | "RequestRejected", args?: readonly unknown[]) {
  const data = encodeErrorResult({ abi: inboxAbi, errorName, args: args as never });
  const reverted = new ContractFunctionRevertedError({ abi: inboxAbi, data, functionName: "publish" });
  return new BaseError("The contract function \"publish\" reverted.", { cause: reverted });
}

describe("explainSettlementError for the inbox", () => {
  it.each([
    [1, /expired/i],
    [2, /different network/i],
    [3, /different payer/i],
    [5, /already paid or was cancelled/i],
    [6, /signature does not match/i],
  ])("RequestRejected(status %i) explains WHY the request cannot be published", (status, text) => {
    const msg = explainSettlementError(revert("RequestRejected", [status]));
    expect(msg).toMatch(/^Cannot publish:/);
    expect(msg).toMatch(text);
  });

  it("NotRecipient and TextTooLong have plain messages", () => {
    expect(explainSettlementError(revert("NotRecipient"))).toMatch(/only the wallet that signed/i);
    expect(explainSettlementError(revert("TextTooLong"))).toMatch(/64 bytes.*140 bytes/i);
  });
});
