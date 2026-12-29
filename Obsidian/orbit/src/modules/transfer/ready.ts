import { oldKinds } from "../../contracts/old-records.ts";
import { deviceTakers, type TransferSupport } from "../../contracts/transfer.ts";
import type { Module } from "../../kernel/index.ts";
import { oldPlaces } from "./places.ts";

export function registeredReaders(modules: readonly Module[]) {
  const ids = new Set<string>();
  for (const { of } of modules) {
    ids.add(of.id);
    for (const op of Object.values(of.operations ?? {})) ids.add(op.id);
    for (const gift of of.gives ?? []) if (gift.to === oldKinds || gift.to === deviceTakers) ids.add(gift.id);
  }
  return ids;
}

interface ReadyContext {
  readonly details: () => Promise<{
    team: boolean; sync: boolean; git: boolean; policy: boolean;
    repository?: { ready: boolean; sent: boolean; local: boolean } | null;
    live?: () => { native: string; legacy: string; pending: boolean; sharesList: boolean };
  }>;
  readonly readers?: ReadonlySet<string>;
  readonly guard?: () => Pick<TransferSupport, "turn" | "unread">;
  readonly running?: boolean;
}

const active = (state: string) => state === "working" || state === "settled";

export async function loadTransferSupport(context: ReadyContext): Promise<TransferSupport> {
  const { team, sync, git, repository, live } = await context.details();
  const missing = () => oldPlaces.find(place => place.by && !context.readers?.has(place.by))?.name;
  return {
    carrierReady() {
      const now = live?.();
      if (!now || sync !== (now.native !== "off") || sync && (team || !active(now.native))) return false;
      return !(team || now.legacy !== "off") || !!(git && repository?.ready && (now.legacy === "off" || active(now.legacy)));
    },
    recordsReady: () => !missing(),
    missingReader: missing,
    allSent() {
      const now = live?.();
      return !!now && !now.pending && (now.native === "off" || now.native === "settled") &&
        (now.legacy === "off" || now.legacy === "settled") && (!git || repository?.sent === true);
    },
    listIsLocal: () => live?.().sharesList === false && (!git || repository?.local === true),
    carrierRunning() {
      const now = live?.();
      return !!now && (active(now.native) || (context.running ?? active(now.legacy)));
    },
    ...(team ? context.guard?.() ?? { turn: async () => ({ is: "after" as const, maintainers: [] }) }
      : { turn: async () => ({ is: "now" as const }), unread: async () => [] }),
  };
}
