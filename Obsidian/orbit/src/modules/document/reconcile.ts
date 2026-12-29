import { parentOf } from "../../shared/paths.ts";
import type { FileKey } from "../../contracts/document.ts";
import type { FileChange, FileInfo, Files } from "../../kernel/index.ts";
import type { Departures, FileRecord, RegisterIndex } from "./index-state.ts";
import { basename, extname, findFileInfo, isUnderFolder, normalizePath, rebasePath, samePath } from "./paths.ts";

export type SnapshotEntry = readonly [path: string, bytes: number, changed: number];

export class SnapshotMap {
  readonly departures: Departures = new Map();
  readonly pending = new Map<FileKey, string>();
  readonly #offsets = new Map<FileKey, number>();
  readonly #assumed = new Set<FileKey>();
  readonly #inTransit = new Map<string, FileKey>();
  #flat: (string | number)[] = [];
  #indexed = true;

  static parse(raw: string | undefined): SnapshotMap {
    const out = new SnapshotMap();
    if (!raw) return out;
    try {
      let parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && "departures" in parsed && "entries" in parsed && Array.isArray(parsed.departures)) {
        for (const entry of parsed.departures) {
          if (!Array.isArray(entry)) continue;
          const [key, move] = entry;
          if (typeof key === "string" && key.startsWith("file:") && typeof move?.from === "string" &&
              (move.to === null || typeof move.to === "string")) out.departures.set(key as FileKey, move);
        }
        if ("pending" in parsed && Array.isArray(parsed.pending)) {
          for (const item of parsed.pending) {
            if (Array.isArray(item) && typeof item[0] === "string" && typeof item[1] === "string") out.pending.set(item[0] as FileKey, item[1]);
          }
        }
        if ("assumed" in parsed && Array.isArray(parsed.assumed)) {
          for (const key of parsed.assumed) if (typeof key === "string") out.#assumed.add(key as FileKey);
        }
        parsed = parsed.entries;
      }
      if (Array.isArray(parsed)) {
        out.#flat = parsed as (string | number)[];
        out.#indexed = false;
        return out;
      }
      if (!parsed || typeof parsed !== "object") return out;
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (!k.startsWith("file:") || !Array.isArray(v) || v.length !== 3) continue;
        const [path, bytes, changed] = v as [unknown, unknown, unknown];
        if (typeof path === "string" && typeof bytes === "number" && typeof changed === "number") {
          out.set(k as FileKey, path, bytes, changed);
        }
      }
    } catch {
      return out;
    }
    return out;
  }

  #ensureOffsets(): void {
    if (this.#indexed) return;
    this.#indexed = true;
    const flat = this.#flat;
    const offsets = this.#offsets;
    for (let i = 0; i + 3 < flat.length; i += 4) {
      const k = flat[i];
      const path = flat[i + 1];
      const bytes = flat[i + 2];
      const changed = flat[i + 3];
      if (typeof k === "string" && k.charCodeAt(0) === 102 && typeof path === "string" && typeof bytes === "number" && typeof changed === "number") {
        offsets.set(k as FileKey, i);
      }
    }
  }

  matchesHint(offset: number, key: FileKey, path: string, bytes: number, changed: number): boolean {
    if (!this.#indexed) {
      const flat = this.#flat;
      if (offset + 3 < flat.length && flat[offset] === key && flat[offset + 1] === path && flat[offset + 2] === bytes && flat[offset + 3] === changed) {
        return true;
      }
      this.#ensureOffsets();
    }
    return this.matches(key, path, bytes, changed);
  }

  awaitingFile(key: FileKey, path: string, vault: Files | undefined): boolean {
    this.#ensureOffsets();
    const offset = this.#offsets.get(key);
    if (offset === undefined || this.#assumed.has(key)) return false;
    const before = this.#flat[offset + 1] as string;
    if (samePath(before, path)) return false;
    const old = findFileInfo(vault, before);
    if (!old || !this.matches(key, before, old.bytes, old.changed)) return false;
    this.#inTransit.set(before.normalize("NFC"), key);
    return true;
  }

  movingFrom(path: string): FileKey | undefined {
    return this.#inTransit.get(path.normalize("NFC"));
  }

  #forgetOrigin(key: FileKey, offset: number): void {
    if (!this.#inTransit.size) return;
    const path = (this.#flat[offset + 1] as string).normalize("NFC");
    if (this.#inTransit.get(path) === key) this.#inTransit.delete(path);
  }

  matches(key: FileKey, path: string, bytes: number, changed: number): boolean {
    this.#ensureOffsets();
    const idx = this.#offsets.get(key);
    if (idx === undefined) return false;
    const flat = this.#flat;
    return flat[idx + 1] === path && flat[idx + 2] === bytes && flat[idx + 3] === changed;
  }

  get(key: FileKey): SnapshotEntry | undefined {
    this.#ensureOffsets();
    const idx = this.#offsets.get(key);
    if (idx === undefined) return undefined;
    const flat = this.#flat;
    return [flat[idx + 1] as string, flat[idx + 2] as number, flat[idx + 3] as number];
  }

  set(key: FileKey, path: string, bytes: number, changed: number, assumed = false): void {
    this.#ensureOffsets();
    if (assumed) this.#assumed.add(key);
    else this.#assumed.delete(key);
    const existing = this.#offsets.get(key);
    if (existing !== undefined) {
      this.#forgetOrigin(key, existing);
      this.#flat[existing + 1] = path;
      this.#flat[existing + 2] = bytes;
      this.#flat[existing + 3] = changed;
      return;
    }
    const idx = this.#flat.length;
    this.#flat.push(key, path, bytes, changed);
    this.#offsets.set(key, idx);
  }

  delete(key: FileKey): boolean {
    this.#ensureOffsets();
    this.pending.delete(key);
    this.#assumed.delete(key);
    const offset = this.#offsets.get(key);
    if (offset !== undefined) this.#forgetOrigin(key, offset);
    return this.#offsets.delete(key);
  }

  serialize(): string {
    this.#ensureOffsets();
    const encode = (entries: (string | number)[]) => JSON.stringify(this.departures.size || this.#assumed.size || this.pending.size
      ? { entries, departures: [...this.departures], pending: [...this.pending], assumed: [...this.#assumed] } : entries);
    if (this.#offsets.size * 4 === this.#flat.length) {
      return encode(this.#flat);
    }
    const compact: (string | number)[] = [];
    for (const [key, idx] of this.#offsets) {
      compact.push(key, this.#flat[idx + 1]!, this.#flat[idx + 2]!, this.#flat[idx + 3]!);
    }
    return encode(compact);
  }
}

export interface MissingEntry {
  readonly key: FileKey;
  readonly path: string;
  readonly bytes: number;
  readonly changed: number;
}

export interface MovePair {
  readonly from: string;
  readonly to: string;
}

export interface ReconcilePlan {
  readonly moved: readonly MovePair[];
  readonly deleted: readonly string[];
  readonly missing: readonly string[];
  readonly restored: readonly string[];
  readonly merged: readonly { readonly alias: FileKey; readonly into: FileKey }[];
  readonly snapshotDirty: boolean;
  readonly diskTouched: boolean;
}

export function parseSnapshot(raw: string | undefined): SnapshotMap {
  return SnapshotMap.parse(raw);
}

export function serializeSnapshot(snapshot: SnapshotMap): string {
  return snapshot.serialize();
}

function addAncestors(folders: Set<string>, filePath: string): void {
  let slash = filePath.lastIndexOf("/");
  while (slash > 0) {
    const dir = filePath.slice(0, slash);
    if (folders.has(dir)) break;
    folders.add(dir);
    slash = dir.lastIndexOf("/");
  }
}

function metaSignature(bytes: number, changed: number): string {
  return `${bytes}:${changed}`;
}

function candidateFolderMove(
  fromPath: string,
  toPath: string,
  liveDiskFolders: ReadonlySet<string>,
): { readonly fromDir: string; readonly toDir: string } | undefined {
  const fromParts = fromPath.split("/");
  const toParts = toPath.split("/");
  if (fromParts.length < 2 || toParts.length < 2) return undefined;
  let matched = 0;
  while (
    matched < fromParts.length - 1
    && matched < toParts.length - 1
    && fromParts[fromParts.length - 1 - matched] === toParts[toParts.length - 1 - matched]
  ) {
    matched++;
  }
  if (matched === 0) return undefined;
  let chosen: { readonly fromDir: string; readonly toDir: string } | undefined;
  for (let strip = 1; strip <= matched; strip++) {
    const fromDir = fromParts.slice(0, fromParts.length - strip).join("/");
    const toDir = toParts.slice(0, toParts.length - strip).join("/");
    if (!fromDir || !toDir || fromDir === toDir) continue;
    if (liveDiskFolders.has(fromDir)) break;
    chosen = { fromDir, toDir };
  }
  return chosen;
}

export function matchOfflineMoves(
  missing: readonly MissingEntry[],
  appeared: readonly FileInfo[],
  liveDiskFolders: ReadonlySet<string>,
): { readonly moved: MovePair[]; readonly deleted: string[] } {
  const moved: MovePair[] = [];
  if (missing.length === 0) return { moved, deleted: [] };

  const matchedMissing = new Set<string>();
  const matchedAppeared = new Set<string>();

  if (appeared.length > 0) {
    const appearedByPath = new Map<string, FileInfo>();
    const appearedByMeta = new Map<string, FileInfo[]>();
    for (const info of appeared) {
      appearedByPath.set(info.path, info);
      if (info.changed > 0) {
        const sig = metaSignature(info.bytes, info.changed);
        let list = appearedByMeta.get(sig);
        if (!list) appearedByMeta.set(sig, list = []);
        list.push(info);
      }
    }

    const folderVotes = new Map<string, { readonly fromDir: string; readonly toDir: string; count: number }>();
    for (const item of missing) {
      if (item.changed <= 0) continue;
      const candidates = appearedByMeta.get(metaSignature(item.bytes, item.changed));
      if (!candidates || candidates.length !== 1) continue;
      const target = candidates[0]!;
      if (basename(item.path) !== basename(target.path) || parentOf(item.path) === parentOf(target.path)) continue;
      const pair = candidateFolderMove(item.path, target.path, liveDiskFolders);
      if (!pair) continue;
      const key = pair.fromDir + "\0" + pair.toDir;
      const entry = folderVotes.get(key);
      if (entry) entry.count++;
      else folderVotes.set(key, { fromDir: pair.fromDir, toDir: pair.toDir, count: 1 });
    }

    const fromTargets = new Map<string, Set<string>>();
    const toSources = new Map<string, Set<string>>();
    const strongFolders: { readonly fromDir: string; readonly toDir: string; readonly count: number }[] = [];
    for (const entry of folderVotes.values()) {
      if (entry.count < 2) continue;
      strongFolders.push(entry);
      let targets = fromTargets.get(entry.fromDir);
      if (!targets) fromTargets.set(entry.fromDir, targets = new Set());
      targets.add(entry.toDir);
      let sources = toSources.get(entry.toDir);
      if (!sources) toSources.set(entry.toDir, sources = new Set());
      sources.add(entry.fromDir);
    }

    strongFolders.sort((a, b) => b.count - a.count || a.fromDir.length - b.fromDir.length);
    for (const { fromDir, toDir } of strongFolders) {
      if ((fromTargets.get(fromDir)?.size ?? 0) !== 1 || (toSources.get(toDir)?.size ?? 0) !== 1) continue;
      for (const item of missing) {
        if (matchedMissing.has(item.path) || !isUnderFolder(item.path, fromDir)) continue;
        const targetPath = rebasePath(item.path, fromDir, toDir);
        const found = appearedByPath.get(targetPath);
        if (!found || matchedAppeared.has(found.path)) continue;
        matchedMissing.add(item.path);
        matchedAppeared.add(found.path);
        moved.push({ from: item.path, to: found.path });
      }
    }

    const remMissingBySig = new Map<string, MissingEntry[]>();
    for (const item of missing) {
      if (matchedMissing.has(item.path) || item.changed <= 0) continue;
      const sig = metaSignature(item.bytes, item.changed);
      let list = remMissingBySig.get(sig);
      if (!list) remMissingBySig.set(sig, list = []);
      list.push(item);
    }

    const remAppearedBySig = new Map<string, FileInfo[]>();
    for (const info of appeared) {
      if (matchedAppeared.has(info.path) || info.changed <= 0) continue;
      const sig = metaSignature(info.bytes, info.changed);
      let list = remAppearedBySig.get(sig);
      if (!list) remAppearedBySig.set(sig, list = []);
      list.push(info);
    }

    for (const [sig, mList] of remMissingBySig) {
      if (mList.length !== 1) continue;
      const aList = remAppearedBySig.get(sig);
      if (!aList || aList.length !== 1) continue;
      const item = mList[0]!;
      const target = aList[0]!;
      if (item.bytes === 0 && extname(item.path) !== extname(target.path)) continue;
      matchedMissing.add(item.path);
      matchedAppeared.add(target.path);
      moved.push({ from: item.path, to: target.path });
    }
  }

  const deleted: string[] = [];
  for (const item of missing) {
    if (!matchedMissing.has(item.path)) deleted.push(item.path);
  }
  return { moved, deleted };
}

function settleDepartures(index: RegisterIndex, snapshot: SnapshotMap, vault: Files | undefined, change?: FileChange): boolean {
  if (!vault || !snapshot.departures.size) return false;
  const returned: FileRecord[] = [];
  const moves = new Map(change?.moved.map(move => [normalizePath(move.to), normalizePath(move.from)]));
  const created = new Set(change?.files.filter(entry => entry.is === "created").map(entry => normalizePath(entry.path)));
  const destinations = new Set([...snapshot.departures.values()].map(move => move.to));
  for (const [key, { from, to }] of snapshot.departures) {
    const row = index.rowOf(key);
    const info = findFileInfo(vault, from);
    const back = info && (snapshot.matches(key, from, info.bytes, info.changed) ||
      (to ? moves.get(from) === to : created.has(from)));
    if (!back && (change || (to && findFileInfo(vault, to)) || (info && destinations.has(from)))) continue;
    snapshot.departures.delete(key);
    if (row) returned.push(row);
  }
  if (!returned.length) return false;
  index.apply(returned);
  return true;
}

export function canRestore(index: RegisterIndex, vault: Files | undefined, key: FileKey): boolean {
  const row = index.rowOf(key);
  if (!row?.gone || index.deletedKeyOf(row.path) !== key) return false;
  const moved = !!row.missingAt && !samePath(row.missingAt, row.path);
  if (index.hasLivePath(row.path)) return moved && !!index.createdAt(row.path) && !!findFileInfo(vault, row.path);
  return moved || !!findFileInfo(vault, row.path);
}

export function planStartupReconciliation(
  index: RegisterIndex,
  snapshot: SnapshotMap,
  vault: Files | undefined,
  deviceId: string,
): ReconcilePlan {
  let snapshotDirty = settleDepartures(index, snapshot, vault);
  const merged = index.pendingAliasSyncFor(deviceId);
  if (!vault) {
    return { moved: [], deleted: [], missing: [], restored: [], merged, snapshotDirty: false, diskTouched: false };
  }

  const missing: MissingEntry[] = [];
  const doubtful = new Map<string, FileInfo>();
  const restored: string[] = [];

  const moved: MovePair[] = [];
  const hasPending = snapshot.pending.size > 0;
  let hint = 0;
  index.forEachLiveCanonical((key, path) => {
    const exact = vault.get(path);
    const info = exact ? (exact.folder ? undefined : exact) : findFileInfo(vault, path);
    if (hasPending) {
      const pending = snapshot.pending.get(key);
      if (pending) {
        if (!info && findFileInfo(vault, pending)) { moved.push({ from: path, to: pending }); return; }
        if (info && snapshot.pending.delete(key)) snapshotDirty = true;
      }
    }
    if (info && snapshot.matchesHint(hint, key, path, info.bytes, info.changed)) {
      hint += 4;
      return;
    }
    hint += 4;
    if (snapshot.awaitingFile(key, path, vault)) return;
    const prev = snapshot.get(key);
    if (prev && prev[0] === path) {
      missing.push({ key, path, bytes: prev[1], changed: prev[2] });
      if (info) doubtful.set(path.normalize("NFC"), info);
    } else if (info) {
      snapshot.set(key, path, info.bytes, info.changed);
      snapshotDirty = true;
    }
  });

  index.forEachDeletedCanonical((key, path) => {
    if (canRestore(index, vault, key)) restored.push(path);
  });

  const deleted: string[] = [];
  if (missing.length > 0) {
    const appeared: FileInfo[] = [];
    const liveDiskFolders = new Set<string>();
    for (const info of vault.all()) {
      if (info.folder) continue;
      const clean = normalizePath(info.path);
      if (!clean) continue;
      addAncestors(liveDiskFolders, clean);
      if (index.hasLivePath(clean) && !doubtful.has(clean.normalize("NFC"))) continue;
      appeared.push(clean === info.path ? info : { ...info, path: clean });
    }
    const matched = matchOfflineMoves(missing, appeared, liveDiskFolders);
    moved.push(...matched.moved);
    const targets = new Set(moved.map(move => move.to.normalize("NFC")));
    for (const path of matched.deleted) {
      const normalized = path.normalize("NFC");
      const info = doubtful.get(normalized);
      if (!info || targets.has(normalized)) {
        deleted.push(path);
      } else {
        const key = index.keyOf(path)!;
        snapshot.set(key, path, info.bytes, info.changed, true);
        snapshotDirty = true;
      }
    }
  }

  return { moved, deleted: [], missing: deleted, restored, merged, snapshotDirty, diskTouched: false };
}

export function planLiveFileChange(
  change: FileChange,
  index: RegisterIndex,
  snapshot: SnapshotMap,
  vault: Files | undefined,
): ReconcilePlan {
  const moved: MovePair[] = [];
  const deleted: string[] = [];
  const restored: string[] = [];
  let snapshotDirty = settleDepartures(index, snapshot, vault, change);
  let diskTouched = snapshotDirty;

  const departed: Departures = new Map();
  const doubtful: MissingEntry[] = [];
  const delivered: FileInfo[] = [];
  const refresh = new Set<FileKey>();
  const movedFromOriginal = new Map<string, string>();
  const movedTargets = new Set<string>();

  const recordDeparture = (key: FileKey, from: string, to: string): void => {
    const prev = snapshot.get(key);
    if (prev && !samePath(prev[0], from)) refresh.add(key);
    else departed.set(key, { from, to });
  };

  const recordMove = (from: string, to: string): void => {
    movedFromOriginal.set(from, to);
    movedTargets.add(to);
  };

  const refreshSnapshotAt = (liveKey: FileKey, assumed: boolean): void => {
    const livePath = index.rowOf(liveKey)!.path;
    const info = findFileInfo(vault, livePath);
    if (info && !snapshot.awaitingFile(liveKey, livePath, vault) && !snapshot.matches(liveKey, livePath, info.bytes, info.changed)) {
      snapshot.set(liveKey, livePath, info.bytes, info.changed, assumed);
      snapshotDirty = true;
    }
  };

  const pending = new Map<string, FileKey>();
  if (change.moved.length) for (const [key, path] of snapshot.pending) pending.set(path, key);
  for (const entry of change.moved) {
    const from = normalizePath(entry.from);
    const to = normalizePath(entry.to);
    if (!from || !to || from === to) continue;
    if (entry.origin.is === "carrier") {
      diskTouched = true;
      if (entry.folder) {
        for (const child of index.liveUnderFolder(from)) {
          recordDeparture(child.key, child.path, rebasePath(child.path, from, to));
        }
        for (const child of index.liveUnderFolder(to)) refresh.add(child.key);
      } else {
        const source = index.keyOf(from);
        if (source) recordDeparture(source, from, to);
        const target = index.keyOf(to);
        if (target) refresh.add(target);
      }
      continue;
    }
    const follow = (key: FileKey, next: string) => {
      const row = index.rowOf(key);
      if (row && !samePath(row.path, next)) recordMove(row.path, next);
      else if (snapshot.pending.delete(key)) snapshotDirty = true;
    };
    if (entry.folder) {
      for (const [path, key] of pending) if (isUnderFolder(path, from)) follow(key, rebasePath(path, from, to));
      const liveChildren = index.liveUnderFolder(from);
      for (const child of liveChildren) {
        if (movedFromOriginal.has(child.path)) continue;
        recordMove(child.path, rebasePath(child.path, from, to));
      }
    } else {
      const liveKey = index.keyOf(from);
      if (liveKey) recordMove(index.rowOf(liveKey)?.path ?? from, to);
      else if (pending.has(from)) follow(pending.get(from)!, to);
    }
  }

  const inferred = new Set<string>();
  const localDeletedMissing: MissingEntry[] = [];
  const localAppeared: FileInfo[] = [];

  for (const entry of change.files) {
    const path = normalizePath(entry.path);
    if (!path) continue;
    if (entry.origin.is === "carrier") {
      diskTouched = true;
      const liveKey = index.keyOf(path);
      if (entry.is === "deleted") {
        if (liveKey && !departed.has(liveKey)) departed.set(liveKey, { from: path, to: null });
        continue;
      }
      const info = findFileInfo(vault, path);
      if (!info) continue;
      if (!liveKey) {
        if (index.deletedKeyOf(path) && !index.left(path)) restored.push(path);
        else delivered.push(info);
        continue;
      }
      const prev = snapshot.get(liveKey);
      if (prev && samePath(prev[0], path) && (prev[1] !== info.bytes || prev[2] !== info.changed)) {
        doubtful.push({ key: liveKey, path, bytes: prev[1], changed: prev[2] });
        delivered.push(info);
      }
      refresh.add(liveKey);
      continue;
    }

    if (entry.is === "changed") {
      const liveKey = index.keyOf(path);
      if (liveKey) refreshSnapshotAt(liveKey, entry.origin.is === "other");
      continue;
    }

    if (entry.is === "deleted") {
      if (movedFromOriginal.has(path) || findFileInfo(vault, path)) continue;
      const liveKey = index.keyOf(path);
      if (!liveKey) continue;
      const livePath = index.rowOf(liveKey)?.path ?? path;
      if (movedFromOriginal.has(livePath)) continue;
      if (entry.origin.is === "other") inferred.add(livePath);
      const prev = snapshot.get(liveKey);
      if (prev && prev[0] === livePath) {
        localDeletedMissing.push({ key: liveKey, path: livePath, bytes: prev[1], changed: prev[2] });
      } else {
        deleted.push(livePath);
      }
      continue;
    }

    if (entry.is === "created") {
      diskTouched = true;
      if (movedTargets.has(path)) continue;
      const liveKey = index.keyOf(path);
      if (liveKey) {
        refreshSnapshotAt(liveKey, entry.origin.is === "other");
        continue;
      }
      if (index.deletedKeyOf(path)) {
        restored.push(path);
        continue;
      }
      const info = findFileInfo(vault, path);
      if (info) localAppeared.push(info);
    }
  }

  for (const [from, to] of movedFromOriginal) {
    if (from !== to) moved.push({ from, to });
  }

  if (doubtful.length && delivered.length) {
    const folders = new Set<string>();
    for (const info of delivered) addAncestors(folders, info.path);
    for (const { from, to } of matchOfflineMoves(doubtful, delivered, folders).moved) {
      const key = index.keyOf(from);
      if (key && !departed.has(key)) departed.set(key, { from, to });
    }
  }
  if (departed.size) {
    for (const { to } of departed.values()) {
      if (!to) continue;
      const occupant = index.keyOf(to);
      if (!occupant || departed.has(occupant)) continue;
      const before = snapshot.get(occupant);
      if (before && samePath(before[0], to)) departed.set(occupant, { from: to, to: null });
    }
    index.awaitMoves(departed);
    snapshotDirty = true;
  }
  for (const key of refresh) {
    if (!index.waiting(key)) refreshSnapshotAt(key, true);
  }

  if (localDeletedMissing.length > 0) {
    if (localAppeared.length > 0) {
      const liveDiskFolders = new Set<string>();
      for (const info of localAppeared) addAncestors(liveDiskFolders, info.path);
      const matched = matchOfflineMoves(localDeletedMissing, localAppeared, liveDiskFolders);
      for (const m of matched.moved) moved.push(m);
      for (const d of matched.deleted) deleted.push(d);
    } else {
      for (const item of localDeletedMissing) deleted.push(item.path);
    }
  }

  return {
    moved, deleted: deleted.filter(path => !inferred.has(path)), missing: deleted.filter(path => inferred.has(path)),
    restored, merged: index.carrierAliases(), snapshotDirty, diskTouched,
  };
}
