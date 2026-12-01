import { describe, expect, it } from "vitest";
import { requestState } from "./requestStatus";

const base = { paid: false, consumed: false, expiresAt: 1_000n, nowSec: 500n };

describe("requestState", () => {
  it("is open before expiry when nothing has happened", () => {
    expect(requestState(base)).toBe("open");
  });
  it("is still open at the exact expiry second (the contract uses `>`)", () => {
    expect(requestState({ ...base, nowSec: 1_000n })).toBe("open");
  });
  it("expires one second later", () => {
    expect(requestState({ ...base, nowSec: 1_001n })).toBe("expired");
  });
  it("is paid when a receipt exists (a paid request also consumes its nonce)", () => {
    expect(requestState({ ...base, paid: true, consumed: true })).toBe("paid");
  });
  it("stays paid after the expiry time has passed", () => {
    expect(requestState({ ...base, paid: true, consumed: true, nowSec: 99_999n })).toBe("paid");
  });
  it("is cancelled when the nonce is consumed without a receipt", () => {
    expect(requestState({ ...base, consumed: true })).toBe("cancelled");
  });
  it("cancelled wins over expired (the recipient acted)", () => {
    expect(requestState({ ...base, consumed: true, nowSec: 5_000n })).toBe("cancelled");
  });
});
