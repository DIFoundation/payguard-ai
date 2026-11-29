"use client";

import { useSyncExternalStore } from "react";
import type { Hex } from "viem";

/**
 * In-memory session for the Agent page.
 *
 * Why this exists: testing agent mode means leaving the page (to sign a request with another
 * wallet) and coming back. Component state would be destroyed by that navigation, silently
 * orphaning the demo agent key. This module-level store survives client-side navigation.
 *
 * It is NOT browser storage: nothing is written to localStorage, sessionStorage or IndexedDB.
 * A page refresh or closing the tab forgets everything, including the demo agent key.
 */
export interface AgentSession {
  /** Throwaway testnet key for the demo agent. Memory only. */
  agentPk: Hex | null;
  /** Agent address typed or generated in the permission form. */
  agentInput: string;
  /** The signed request JSON pasted into the agent runner (not sensitive). */
  requestRaw: string;
}

const EMPTY: AgentSession = { agentPk: null, agentInput: "", requestRaw: "" };

let session: AgentSession = EMPTY;
const listeners = new Set<() => void>();

export function getAgentSession(): AgentSession {
  return session;
}

export function updateAgentSession(patch: Partial<AgentSession>): void {
  session = { ...session, ...patch };
  listeners.forEach((l) => l());
}

export function resetAgentSession(): void {
  session = EMPTY;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** React hook: re-renders when the session changes. Server snapshot is always empty. */
export function useAgentSession(): AgentSession {
  return useSyncExternalStore(subscribe, getAgentSession, () => EMPTY);
}
