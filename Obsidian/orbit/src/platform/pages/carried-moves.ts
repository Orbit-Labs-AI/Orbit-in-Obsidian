import type { TAbstractFile, TFile, TFolder, Vault } from "obsidian";
import type { HeldWhy } from "../../contracts/sync.ts";
import type { OriginTracker } from "../services/files.ts";
import type { PagesEngine } from "./engine.ts";

export interface CarriedMove {
  readonly from: string;
  readonly to: string;
  isSeen(bytes: Uint8Array | null): boolean;
}

export interface MoveStep {
  readonly from: string;
  readonly to: string;
}

export interface MoveJournal {
  begin(temporary: string, steps: readonly MoveStep[]): Promise<void>;
  end(): Promise<void>;
}

interface ActiveMove {
  readonly origFrom: string;
  from: string;
  readonly to: string;
  isSeen(bytes: Uint8Array | null): boolean;
}

interface DoneStep extends MoveStep {
  readonly childSuffixes?: readonly string[];
}

const sameCase = (a: string, b: string) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

function isVaultFolder(item: TAbstractFile | null | undefined): item is TFolder {
  return !!item && "children" in item && Array.isArray((item as TFolder).children);
}

function descendantFiles(folder: TFolder): TFile[] {
  const out: TFile[] = [];
  const stack: TAbstractFile[] = [...folder.children];
  while (stack.length) {
    const item = stack.pop()!;
    if (isVaultFolder(item)) stack.push(...item.children);
    else out.push(item as TFile);
  }
  return out;
}

function nextCaseFolderRename(entries: readonly ActiveMove[]): { readonly oldDir: string; readonly newDir: string } | null {
  let best: { readonly depth: number; readonly oldDir: string; readonly newDir: string } | null = null;
  for (const { from, to } of entries) {
    const fParts = from.split("/").slice(0, -1);
    const tParts = to.split("/").slice(0, -1);
    const limit = Math.min(fParts.length, tParts.length);
    for (let d = 1; d <= limit; d++) {
      if (fParts.slice(0, d - 1).join("/") !== tParts.slice(0, d - 1).join("/")) break;
      if (fParts[d - 1] !== tParts[d - 1] && sameCase(fParts[d - 1]!, tParts[d - 1]!)) {
        const oldDir = fParts.slice(0, d).join("/");
        const newDir = tParts.slice(0, d).join("/");
        if (!best || d < best.depth || d === best.depth && oldDir < best.oldDir) best = { depth: d, oldDir, newDir };
        break;
      }
    }
  }
  return best ? { oldDir: best.oldDir, newDir: best.newDir } : null;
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
  async function rollback(done: readonly DoneStep[]): Promise<boolean> {
    let ok = true;
    for (let i = done.length - 1; i >= 0; i--) {
      const { from, to, childSuffixes } = done[i]!;
      const item = vault.getAbstractFileByPath(to);
      if (!item || item.path !== to) { ok = false; continue; }
      try {
        origins.markCarrier(from);
        if (childSuffixes) for (const suffix of childSuffixes) origins.markCarrier(from + suffix);
        await vault.rename(item, from);
        if (item.path !== from) ok = false;
      } catch {
        ok = false;
      }
    }
    return ok;
  }

  return async (
    pairs: readonly CarriedMove[],
    verify: () => Promise<void>,
    issue: (error: unknown) => HeldWhy,
    journal?: MoveJournal,
  ) => {
    const result = new Map<string, HeldWhy | null>();
    const { adapter } = vault;
    let active: ActiveMove[] = pairs.map(({ from, to, isSeen }) => ({ origFrom: from, from, to, isSeen }));

    for (let candidate = nextCaseFolderRename(active); candidate; candidate = nextCaseFolderRename(active)) {
      const { oldDir, newDir } = candidate;
      const prefix = oldDir + "/";
      const affected = active.filter(item => item.from.startsWith(prefix));
      const targets = new Set(affected.map(item => item.to.split("/").slice(0, oldDir.split("/").length).join("/")));
      const folder = vault.getAbstractFileByPath(oldDir);
      if (targets.size !== 1 || !targets.has(newDir) || !isVaultFolder(folder) || folder.path !== oldDir) {
        const why: HeldWhy = !folder ? "busy" : "name";
        for (const item of affected) result.set(item.origFrom, why);
        active = active.filter(item => !affected.includes(item));
        continue;
      }
      const covered = new Set(affected.map(item => item.from));
      if (descendantFiles(folder).some(file => !covered.has(file.path))) {
        for (const item of affected) result.set(item.origFrom, "name");
        active = active.filter(item => !affected.includes(item));
        continue;
      }
      const childSuffixes = affected.map(item => item.from.slice(oldDir.length));
      const paths = affected.flatMap((item, i) => [item.from, newDir + childSuffixes[i]!]);
      let reason: HeldWhy = "open";
      let completed = false;
      try {
        await engine.moving(paths, async ready => {
          const done: DoneStep[] = [];
          let journaled = false;
          try {
            const currentFolder = vault.getAbstractFileByPath(oldDir);
            if (!isVaultFolder(currentFolder) || currentFolder.path !== oldDir
              || descendantFiles(currentFolder).some(file => !covered.has(file.path))) { reason = "busy"; return; }
            for (const item of affected) {
              const file = vault.getFileByPath(item.from);
              if (!file || file.path !== item.from || !item.isSeen(new Uint8Array(await adapter.readBinary(item.from)))) { reason = "busy"; return; }
            }
            const slash = oldDir.lastIndexOf("/");
            const parent = slash >= 0 ? oldDir.slice(0, slash + 1) : "";
            const temporary = parent + "Move (Orbit kept " + crypto.randomUUID() + ")";
            const steps: MoveStep[] = [{ from: oldDir, to: temporary }, { from: temporary, to: newDir }];
            await verify();
            if (vault.getAbstractFileByPath(temporary) || await adapter.exists(temporary)) { reason = "name"; return; }
            if (!ready()) return;
            await journal?.begin(temporary, steps);
            journaled = true;
            origins.markCarrier(temporary);
            for (const suffix of childSuffixes) origins.markCarrier(temporary + suffix);
            await vault.rename(currentFolder, temporary);
            if (currentFolder.path !== temporary) { reason = "busy"; return; }
            done.push({ from: oldDir, to: temporary, childSuffixes });
            await verify();
            for (let i = 0; i < affected.length; i++) {
              const tempPath = temporary + childSuffixes[i]!;
              const file = vault.getFileByPath(tempPath);
              if (!file || file.path !== tempPath || !affected[i]!.isSeen(new Uint8Array(await adapter.readBinary(tempPath)))) { reason = "busy"; return; }
            }
            if (!ready()) return;
            origins.markCarrier(newDir);
            for (const suffix of childSuffixes) origins.markCarrier(newDir + suffix);
            await vault.rename(currentFolder, newDir);
            if (currentFolder.path !== newDir) { reason = "busy"; return; }
            done.push({ from: temporary, to: newDir, childSuffixes });
            completed = true;
          } catch (error) {
            reason = issue(error);
          } finally {
            if (!completed) {
              const unwound = !done.length || await rollback(done);
              if (unwound && journaled) await journal?.end();
              else if (!unwound) reason = "uncertain";
            } else if (journaled) {
              await journal?.end();
            }
          }
        });
      } catch (error) { reason = issue(error); }
      if (completed) {
        const finished = new Set<ActiveMove>();
        for (let i = 0; i < affected.length; i++) {
          const item = affected[i]!;
          item.from = newDir + childSuffixes[i]!;
          if (item.from === item.to) {
            result.set(item.origFrom, null);
            finished.add(item);
          }
        }
        active = active.filter(item => !finished.has(item));
      } else {
        for (const item of affected) result.set(item.origFrom, reason);
        active = active.filter(item => !affected.includes(item));
      }
    }

    for (const group of moveGroups(active)) {
      const paths = group.flatMap(({ from, to }) => [from, to]);
      let reason: HeldWhy = "open";
      try {
        await engine.moving(paths, async ready => {
          const done: DoneStep[] = [];
          let journaled = false;
          let completed = false;
          try {
            const first = group[0]!, last = group.at(-1)!;
            const cycle = first.to === last.from;
            const changeCase = sameCase(first.from, first.to);
            const terminal = !cycle && !changeCase;
            if (terminal && (vault.getAbstractFileByPath(first.to) || await adapter.exists(first.to))) { reason = "name"; return; }
            for (const { from, isSeen } of group) {
              if (!vault.getFileByPath(from) || !isSeen(new Uint8Array(await adapter.readBinary(from)))) { reason = "busy"; return; }
            }
            async function move(pair: ActiveMove, from: string, to: string) {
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
              done.push({ from, to });
              return true;
            }
            if (terminal) {
              for (const pair of group) if (!await move(pair, pair.from, pair.to)) return;
            } else {
              const slash = last.from.lastIndexOf("/");
              const dot = last.from.lastIndexOf(".");
              const folder = last.from.slice(0, slash + 1);
              const extension = dot > slash ? last.from.slice(dot) : "";
              const temporary = folder + "Move (Orbit kept " + crypto.randomUUID() + ")" + extension;
              const steps: MoveStep[] = [
                { from: last.from, to: temporary },
                ...group.slice(0, -1).map(({ from, to }) => ({ from, to })),
                { from: temporary, to: last.to },
              ];
              if (vault.getAbstractFileByPath(temporary) || await adapter.exists(temporary)) { reason = "name"; return; }
              await journal?.begin(temporary, steps);
              journaled = true;
              if (!await move(last, last.from, temporary)) return;
              for (const pair of group.slice(0, -1)) if (!await move(pair, pair.from, pair.to)) return;
              if (!await move(last, temporary, last.to)) return;
            }
            completed = true;
            for (const { origFrom } of group) result.set(origFrom, null);
          } catch (error) {
            reason = issue(error);
          } finally {
            if (!completed) {
              const unwound = !done.length || await rollback(done);
              if (unwound && journaled) await journal?.end();
              else if (!unwound) reason = "uncertain";
            } else if (journaled) {
              await journal?.end();
            }
          }
        });
      } catch (error) { reason = issue(error); }
      for (const { origFrom } of group) if (!result.has(origFrom)) result.set(origFrom, reason);
    }
    return result;
  };
}
