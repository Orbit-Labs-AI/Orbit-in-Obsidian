import { oldKinds } from "../../contracts/old-records.ts";
import { deviceTakers, type TransferSupport } from "../../contracts/transfer.ts";
import type { Module, Words } from "../../kernel/index.ts";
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
    repository?: { ready: boolean; sent: boolean; local: boolean; follows: boolean; problem?: Words } | null;
    live?: () => { native: string; legacy: string; pending: boolean; sharesList: boolean };
  }>;
  readonly readers?: ReadonlySet<string>;
  readonly guard?: () => Pick<TransferSupport, "turn" | "unread">;
  readonly running?: boolean;
}

const active = (state: string) => state === "working" || state === "settled";

export async function loadTransferSupport(context: ReadyContext): Promise<TransferSupport> {
  const details = await Promise.resolve().then(context.details).catch(() => null);
  const { team, sync, git, repository, live } = details ?? {};
  const current = () => {
    try { return live?.(); } catch { return undefined; }
  };
  const problem = () => {
    const now = current();
    if (!now) return { zh: "无法核实本机的同步状态。", en: "Cannot verify sync on this device." };
    if (git && !repository?.ready) return repository?.problem ?? { zh: "无法核实此仓库的 Git 状态。", en: "Cannot verify the Git repository for this vault." };
    if (team && sync) return { zh: "团队仓库需使用 Git，不能使用个人同步。", en: "Team vaults need Git instead of personal Sync." };
    if ((team || now.legacy !== "off") && !repository?.follows) return { zh: "当前分支需要可用的 Git 同步远端。", en: "This branch needs a Git remote for sync." };
    if (sync !== (now.native !== "off") || sync && !active(now.native) || now.legacy !== "off" && !active(now.legacy)) {
      return { zh: "尚未确认需要的同步服务正在运行。", en: "The required sync service is not confirmed running." };
    }
    return undefined;
  };
  const missing = () => oldPlaces.filter(place => place.by && !context.readers?.has(place.by)).map(place => place.name);
  const guard = team ? await Promise.resolve().then(() => context.guard?.()).catch(() => null) : undefined;
  const unknownTurn = { is: "after" as const, maintainers: [] };
  const unknownGuard = { zh: "团队保护规则", en: "Team protection rules" };
  return {
    carrierReady: () => !problem(),
    carrierProblem: problem,
    recordsReady: () => missing().length === 0,
    missingReader: () => missing()[0],
    allSent() {
      const now = current();
      return !!now && now.pending === false && (now.native === "off" || now.native === "settled") &&
        (now.legacy === "off" || now.legacy === "settled") && (!git || repository?.sent === true);
    },
    listIsLocal: () => current()?.sharesList === false && (!git || repository?.local === true),
    carrierRunning() {
      const now = current();
      return !!now && (active(now.native) || (context.running ?? active(now.legacy)));
    },
    async turn() {
      if (team === false) return { is: "now" };
      try { return await guard?.turn?.() ?? unknownTurn; }
      catch { return unknownTurn; }
    },
    async unread() {
      const absent = missing();
      try { return absent.concat(await guard?.unread?.() ?? (!details || guard === null ? [unknownGuard] : [])); }
      catch { return [...absent, unknownGuard]; }
    },
  };
}
