import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getAgentSession,
  resetAgentSession,
  updateAgentSession,
} from "./agentSession";

afterEach(() => resetAgentSession());

describe("agentSession (in-memory, survives navigation, never persisted)", () => {
  it("starts empty", () => {
    expect(getAgentSession()).toEqual({ agentPk: null, agentInput: "", requestRaw: "" });
  });

  it("merges updates and keeps untouched fields", () => {
    updateAgentSession({ agentInput: "0xabc" });
    updateAgentSession({ requestRaw: "{}" });
    expect(getAgentSession()).toMatchObject({ agentInput: "0xabc", requestRaw: "{}", agentPk: null });
  });

  it("returns a stable snapshot between changes (required by useSyncExternalStore)", () => {
    expect(getAgentSession()).toBe(getAgentSession());
    updateAgentSession({ agentInput: "x" });
    const a = getAgentSession();
    expect(getAgentSession()).toBe(a);
  });

  it("reset forgets everything, including the agent key", () => {
    updateAgentSession({ agentPk: `0x${"11".repeat(32)}`, agentInput: "0xabc", requestRaw: "{}" });
    resetAgentSession();
    expect(getAgentSession().agentPk).toBeNull();
    expect(getAgentSession().agentInput).toBe("");
  });

  it("never touches browser storage", () => {
    const spies = ["localStorage", "sessionStorage"].map((k) => {
      const store = { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() };
      vi.stubGlobal(k, store);
      return store;
    });
    updateAgentSession({ agentPk: `0x${"22".repeat(32)}` });
    spies.forEach((s) => expect(s.setItem).not.toHaveBeenCalled());
    vi.unstubAllGlobals();
  });
});
