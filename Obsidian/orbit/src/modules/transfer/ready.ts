import type { TransferSupport } from "../../contracts/transfer.ts";

export interface ReadyContext {
  readonly details: () => Promise<{ team: boolean; sync: boolean; git: boolean; policy: boolean }>;
}

export async function loadTransferSupport(_context: ReadyContext): Promise<TransferSupport> {
  return {
    carrierReady: () => false,
    recordsReady: () => false,
    allSent: () => false,
    listIsLocal: () => false,
    carrierRunning: () => false,
    turn: async () => ({ is: "now" }),
    unread: async () => [],
  };
}
