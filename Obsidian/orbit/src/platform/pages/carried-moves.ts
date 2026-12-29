import type { Vault } from "obsidian";
import type { HeldWhy } from "../../contracts/sync.ts";
import type { OriginTracker } from "../services/files.ts";
import type { PagesEngine } from "./engine.ts";

export interface CarriedMove {
  readonly from: string;
  readonly to: string;
  isSeen(bytes: Uint8Array | null): boolean;
}

export function moveGroups<T extends Pick<CarriedMove, "from" | "to">>(pairs: readonly T[]): T[][] {
  const sources = new Map(pairs.map(pair => [pair.from, pair]));
  const incoming = new Map(pairs.map(pair => [pair.to, pair]));
  const groups: T[][] = [];
  function collect(first: T) {
    const group: T[] = [];
    let pair: T | undefined = first;
    while (pair && sources.delete(pair.from)) {
      group.push(pair);
      pair = incoming.get(pair.from);
    }
    if (group.length) groups.push(group);
  }
  for (const pair of pairs) if (!sources.has(pair.to)) collect(pair);
  for (const pair of sources.values()) collect(pair);
  return groups;
}

interface Host {
  readonly vault: Vault;
  readonly origins: Pick<OriginTracker, "markCarrier">;
  readonly engine: Pick<PagesEngine, "moving">;
}

export function carriedMoves({ vault, origins, engine }: Host) {
  return async (pairs: readonly CarriedMove[], verify: () => Promise<void>, issue: (error: unknown) => HeldWhy) => {
    const result = new Map<string, HeldWhy | null>();
    const { adapter } = vault;
    for (const group of moveGroups(pairs)) {
      const paths = group.flatMap(({ from, to }) => [from, to]);
      let reason: HeldWhy = "open";
      try {
        await engine.moving(paths, async ready => {
          const first = group[0]!, last = group.at(-1)!;
          const cycle = first.to === last.from;
          const changeCase = first.from.toLowerCase() === first.to.toLowerCase();
          const terminal = !cycle && !changeCase;
          if (terminal && (vault.getAbstractFileByPath(first.to) || await adapter.exists(first.to))) { reason = "name"; return; }
          for (const { from, isSeen } of group) {
            if (!vault.getFileByPath(from) || !isSeen(new Uint8Array(await adapter.readBinary(from)))) { reason = "busy"; return; }
          }
          async function move(pair: CarriedMove, from: string, to: string) {
            const file = vault.getFileByPath(from);
            if (!file || file.path !== from) { reason = "busy"; return false; }
            const parent = to.slice(0, to.lastIndexOf("/"));
            if (to.includes("/") && !await adapter.exists(parent)) {
              if (!ready()) return false;
              origins.markCarrier(parent);
              await vault.createFolder(parent);
            }
            await verify();
            if (vault.getAbstractFileByPath(to) || await adapter.exists(to)) { reason = "name"; return false; }
            if (file.path !== from || !pair.isSeen(new Uint8Array(await adapter.readBinary(from)))) { reason = "busy"; return false; }
            if (!ready()) return false;
            origins.markCarrier(to);
            await vault.rename(file, to);
            if (file.path !== to) { reason = "busy"; return false; }
            return true;
          }
          if (terminal) {
            for (const pair of group) if (!await move(pair, pair.from, pair.to)) return;
          } else {
            const folder = last.from.slice(0, last.from.lastIndexOf("/") + 1), extension = last.from.slice(last.from.lastIndexOf("."));
            const temporary = folder + "Move (Orbit kept " + crypto.randomUUID() + ")" + extension;
            if (!await move(last, last.from, temporary)) return;
            for (const pair of group.slice(0, -1)) if (!await move(pair, pair.from, pair.to)) return;
            if (!await move(last, temporary, last.to)) return;
          }
          for (const { from } of group) result.set(from, null);
        });
      } catch (error) { reason = issue(error); }
      for (const { from } of group) if (!result.has(from)) result.set(from, reason);
    }
    return result;
  };
}
