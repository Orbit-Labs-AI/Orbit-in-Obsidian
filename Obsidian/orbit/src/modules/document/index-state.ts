import {
  registeredFiles,
  type FileKey,
  type FileState,
} from "../../contracts/document.ts";
import type { Files, Look, Rec, Stamp } from "../../kernel/index.ts";
import { findFileInfo, isUnderFolder, normalizePath, samePath } from "./paths.ts";

export type FileRecord = Rec<typeof registeredFiles>;
export type Departures = Map<FileKey, { readonly from: string; readonly to: string | null }>;

export function compareStamps(a: Pick<Stamp, "act" | "n">, b: Pick<Stamp, "act" | "n">): number {
  return a.n - b.n || (a.act < b.act ? -1 : a.act === b.act ? 0 : 1);
}

function compareRowsForCanonical(a: FileRecord, b: FileRecord): number {
  return compareStamps(a.$.made, b.$.made) || (a.file < b.file ? -1 : a.file === b.file ? 0 : 1);
}

function pathKey(path: string): string {
  return /[^\x00-\x7f]/.test(path) ? path.normalize("NFC") : path;
}

function addToBucket(map: Map<string, FileKey | FileKey[]>, path: string, key: FileKey): boolean {
  const existing = map.get(path);
  if (existing === undefined) {
    map.set(path, key);
    return false;
  }
  if (typeof existing === "string") {
    if (existing === key) return false;
    map.set(path, [existing, key]);
    return true;
  }
  if (!existing.includes(key)) existing.push(key);
  return existing.length > 1;
}

function removeFromBucket(map: Map<string, FileKey | FileKey[]>, path: string, key: FileKey): void {
  const existing = map.get(path);
  if (existing === undefined) return;
  if (typeof existing === "string") {
    if (existing === key) map.delete(path);
    return;
  }
  const index = existing.indexOf(key);
  if (index < 0) return;
  if (existing.length <= 2) {
    const remaining = existing[index === 0 ? 1 : 0];
    if (remaining !== undefined) map.set(path, remaining);
    else map.delete(path);
  } else {
    existing.splice(index, 1);
  }
}

export class RegisterIndex {
  readonly #byKey = new Map<FileKey, FileRecord>();
  readonly #liveByPath = new Map<string, FileKey | FileKey[]>();
  readonly #deletedByPath = new Map<string, FileKey | FileKey[]>();
  readonly #canonicalOf = new Map<FileKey, FileKey>();
  readonly #groupOf = new Map<FileKey, readonly FileKey[]>();
  readonly #aliasLinks = new Set<FileKey>();
  readonly #collidingPaths = new Set<string>();
  readonly #ambiguous = new Set<string>();
  readonly #createdHere: (row: FileRecord) => boolean;

  readonly #departures: Departures;

  constructor(createdHere: (row: FileRecord) => boolean, departures: Departures = new Map()) {
    this.#createdHere = createdHere;
    this.#departures = departures;
  }

  waiting(key: FileKey): boolean {
    return this.#departures.has(this.canonical(key));
  }

  left(path: string): FileKey | undefined {
    for (const [key, move] of this.#departures) if (samePath(move.from, path)) return this.canonical(key);
    return undefined;
  }

  awaitMoves(moves: Departures): void {
    const changed: FileRecord[] = [];
    for (const [key, move] of moves) {
      for (const member of this.groupMembers(key)) {
        const row = this.rowOf(member);
        if (!row || row.gone || !samePath(row.path, move.from)) continue;
        this.#departures.set(member, move);
        changed.push(row);
      }
    }
    this.apply(changed);
  }

  ambiguous(path: string): boolean {
    return this.#ambiguous.has(pathKey(path));
  }

  get size(): number {
    return this.#byKey.size;
  }

  rowOf(key: FileKey): FileRecord | undefined {
    return this.#byKey.get(key);
  }

  cloneRows(): Map<FileKey, FileRecord> {
    return new Map(this.#byKey);
  }

  rebuild(rows: Iterable<FileRecord>): void {
    this.#byKey.clear();
    this.#liveByPath.clear();
    this.#deletedByPath.clear();
    this.#canonicalOf.clear();
    this.#groupOf.clear();
    this.#aliasLinks.clear();
    this.#collidingPaths.clear();
    this.#ambiguous.clear();
    this.#attach(rows, true);
  }

  #detach(key: FileKey): void {
    const row = this.#byKey.get(key);
    if (!row) return;
    this.#byKey.delete(key);
    this.#aliasLinks.delete(key);
    const path = pathKey(row.path);
    removeFromBucket(row.gone ? this.#deletedByPath : this.#liveByPath, path, key);
    if (!Array.isArray(this.#liveByPath.get(path))) this.#collidingPaths.delete(path);
  }

  apply(rows: Iterable<FileRecord>, removed: Iterable<FileKey> = []): void {
    for (const key of removed) {
      this.#detach(key);
      this.#departures.delete(key);
    }
    this.#attach(rows, false);
  }

  #attach(rows: Iterable<FileRecord>, fresh: boolean): void {
    for (const row of rows) {
      const key = row.file;
      if (!fresh) this.#detach(key);
      this.#byKey.set(key, row);
      if (row.sameAs !== null) this.#aliasLinks.add(key);
      if (this.#departures.size) {
        const move = this.#departures.get(key);
        if (move && !row.gone && samePath(move.from, row.path)) continue;
        if (move) this.#departures.delete(key);
      }
      const path = pathKey(row.path);
      if (row.gone) addToBucket(this.#deletedByPath, path, key);
      else if (addToBucket(this.#liveByPath, path, key)) this.#collidingPaths.add(path);
    }
    if (this.#canonicalOf.size || this.#ambiguous.size || this.#aliasLinks.size || this.#collidingPaths.size) this.#rebuildAliases();
  }

  #rebuildAliases(): void {
    this.#canonicalOf.clear();
    this.#groupOf.clear();
    this.#ambiguous.clear();

    const parent = new Map<FileKey, FileKey>();
    const find = (x: FileKey): FileKey => {
      let cur = x;
      while (parent.has(cur) && parent.get(cur) !== cur) {
        cur = parent.get(cur)!;
      }
      let step = x;
      while (step !== cur) {
        const next = parent.get(step)!;
        parent.set(step, cur);
        step = next;
      }
      return cur;
    };
    const unite = (a: FileKey, b: FileKey): void => {
      if (!parent.has(a)) parent.set(a, a);
      if (!parent.has(b)) parent.set(b, b);
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(rb, ra);
    };

    for (const key of this.#aliasLinks) {
      const row = this.#byKey.get(key);
      if (row?.sameAs) unite(key, row.sameAs);
    }
    for (const path of this.#collidingPaths) {
      const bucket = this.#liveByPath.get(path);
      if (!Array.isArray(bucket) || bucket.length < 2) continue;
      const created = new Map<FileKey | null, FileKey>();
      for (const key of bucket) {
        const row = this.#byKey.get(key)!;
        if (row.sameAs || !this.#createdHere(row)) continue;
        const first = created.get(row.replaces);
        if (first) unite(first, key);
        else created.set(row.replaces, key);
      }
    }

    const components = new Map<FileKey, FileKey[]>();
    for (const key of parent.keys()) {
      const root = find(key);
      let list = components.get(root);
      if (!list) components.set(root, list = []);
      list.push(key);
    }

    for (const members of components.values()) {
      const present = members
        .map(key => this.#byKey.get(key))
        .filter((row): row is FileRecord => row !== undefined);
      let winner: FileKey;
      if (present.length > 0) {
        present.sort(compareRowsForCanonical);
        winner = present[0]!.file;
      } else {
        members.sort();
        winner = members[0]!;
      }

      const ordered = [...members].sort((a, b) => {
        if (a === winner) return -1;
        if (b === winner) return 1;
        const ra = this.#byKey.get(a);
        const rb = this.#byKey.get(b);
        if (ra && rb) return compareStamps(ra.$.made, rb.$.made) || (a < b ? -1 : 1);
        if (ra) return -1;
        if (rb) return 1;
        return a < b ? -1 : a === b ? 0 : 1;
      });
      const frozen = Object.freeze(ordered);
      this.#groupOf.set(winner, frozen);
      for (const member of ordered) this.#canonicalOf.set(member, winner);
    }
    for (const path of this.#collidingPaths) {
      const bucket = this.#liveByPath.get(path);
      if (!Array.isArray(bucket)) continue;
      const roots = new Set(bucket.map(key => this.canonical(key)).filter(key => {
        const row = this.#byKey.get(key);
        return row && !row.gone && pathKey(row.path) === path;
      }));
      if (roots.size > 1) this.#ambiguous.add(path);
    }
  }

  canonical(key: FileKey): FileKey {
    return this.#canonicalOf.get(key) ?? key;
  }

  same(a: FileKey, b: FileKey): boolean {
    return a === b || this.canonical(a) === this.canonical(b);
  }

  keysOfKey(key: FileKey): readonly FileKey[] {
    const root = this.canonical(key);
    const group = this.#groupOf.get(root);
    if (group) return group;
    return this.#byKey.has(root) ? [root] : [key];
  }

  #liveKeyAtClean(clean: string): FileKey | undefined {
    const matchedPath = pathKey(clean);
    if (this.#ambiguous.has(matchedPath)) return undefined;
    const bucket = this.#liveByPath.get(matchedPath);
    if (!bucket) return undefined;
    if (typeof bucket === "string") {
      const root = this.canonical(bucket);
      const rootRow = this.#byKey.get(root);
      return rootRow && !rootRow.gone && pathKey(rootRow.path) === matchedPath ? root : undefined;
    }
    for (const k of bucket) {
      const candidate = this.canonical(k);
      const row = this.#byKey.get(candidate);
      if (row && !row.gone && pathKey(row.path) === matchedPath) return candidate;
    }
    return undefined;
  }

  keyOf(path: string): FileKey | undefined {
    const clean = normalizePath(path);
    if (!clean) return undefined;
    return this.#liveKeyAtClean(clean);
  }

  #deletedKeyAtClean(clean: string): FileKey | undefined {
    const matchedPath = pathKey(clean);
    const bucket = this.#deletedByPath.get(matchedPath);
    if (!bucket) return undefined;
    if (typeof bucket === "string") {
      const root = this.canonical(bucket);
      const rootRow = this.#byKey.get(root);
      return rootRow?.gone && pathKey(rootRow.path) === matchedPath ? root : undefined;
    }
    let best: FileRecord | undefined;
    for (const key of bucket) {
      const root = this.canonical(key);
      const row = this.#byKey.get(root);
      if (!row || !row.gone || pathKey(row.path) !== matchedPath) continue;
      if (!best || compareStamps(row.$.last, best.$.last) > 0) best = row;
    }
    return best?.file;
  }

  deletedKeyOf(path: string): FileKey | undefined {
    const clean = normalizePath(path);
    if (!clean) return undefined;
    return this.#deletedKeyAtClean(clean);
  }

  keysOf(target: FileKey | string): readonly FileKey[] {
    if (target.startsWith("file:")) {
      const key = target as FileKey;
      const root = this.canonical(key);
      if (!this.#byKey.has(root) && !this.#groupOf.has(root)) return [];
      return this.keysOfKey(root);
    }
    const found = this.keyOf(target);
    return found ? this.keysOfKey(found) : [];
  }

  about(key: FileKey, look: Look, vault: Files | undefined): FileState {
    const root = this.canonical(key);
    const row = this.#byKey.get(root);
    if (!row) {
      const rootFate = look.fate(registeredFiles, root);
      if (rootFate === "deleted") {
        const old = look.deleted(registeredFiles, root);
        return { is: "deleted", key: root, path: old?.path ?? null, keys: this.keysOfKey(root) };
      }
      if (rootFate === "on-its-way") {
        return { is: "on-its-way", key: root, path: null, keys: this.keysOfKey(root) };
      }
      if (key !== root) {
        const keyFate = look.fate(registeredFiles, key);
        if (keyFate === "deleted") {
          const old = look.deleted(registeredFiles, key);
          return { is: "deleted", key: root, path: old?.path ?? null, keys: this.keysOfKey(root) };
        }
        if (keyFate === "on-its-way") {
          return { is: "on-its-way", key: root, path: null, keys: this.keysOfKey(root) };
        }
      }
      return { is: "unknown", key };
    }

    const keys = this.keysOfKey(root);
    if (row.gone) {
      return { is: "deleted", key: root, path: row.path, keys };
    }
    const info = this.waiting(root) || this.ambiguous(row.path) ? undefined : findFileInfo(vault, row.path);
    if (info) {
      return { is: "here", key: root, path: row.path, file: info, keys };
    }
    return { is: "on-its-way", key: root, path: row.path, keys };
  }

  hasLivePath(path: string): boolean {
    return this.#liveKeyAtClean(path) !== undefined;
  }

  liveUnderFolder(folder: string): { readonly key: FileKey; readonly path: string }[] {
    const out: { key: FileKey; path: string }[] = [];
    this.forEachLiveCanonical((key, path) => {
      if (isUnderFolder(path, folder)) out.push({ key, path });
    });
    return out;
  }

  forEachLiveCanonical(visit: (key: FileKey, path: string) => void): void {
    if (!this.#groupOf.size && !this.#ambiguous.size && !this.#departures.size) {
      for (const row of this.#byKey.values()) if (!row.gone) visit(row.file, row.path);
      return;
    }
    for (const row of this.#byKey.values()) {
      if (!row.gone && !this.waiting(row.file) && this.canonical(row.file) === row.file && !this.ambiguous(row.path)) visit(row.file, row.path);
    }
  }

  forEachDeletedCanonical(visit: (key: FileKey, path: string) => void): void {
    for (const path of this.#deletedByPath.keys()) {
      const key = this.#deletedKeyAtClean(path);
      if (key) visit(key, this.#byKey.get(key)!.path);
    }
  }

  carrierAliases(): { readonly alias: FileKey; readonly into: FileKey }[] {
    const out: { readonly alias: FileKey; readonly into: FileKey }[] = [];
    for (const [alias, { to }] of this.#departures) {
      if (!to || this.canonical(alias) !== alias) continue;
      const into = this.keyOf(to);
      if (into && !this.same(alias, into)) out.push({ alias, into });
    }
    return out;
  }

  pendingAliasSyncFor(deviceId: string): { readonly alias: FileKey; readonly into: FileKey }[] {
    const out = this.carrierAliases();
    for (const [canonical, members] of this.#groupOf) {
      const canonicalRow = this.#byKey.get(canonical);
      for (const member of members) {
        if (member === canonical) continue;
        const row = this.#byKey.get(member);
        if (!row) continue;
        if (row.sameAs !== canonical) {
          if (row.$.made.device === deviceId) {
            out.push({ alias: member, into: canonical });
          }
        } else if (
          canonicalRow
          && (row.path !== canonicalRow.path || row.gone !== canonicalRow.gone)
          && (canonicalRow.$.last.device === deviceId || row.$.made.device === deviceId)
        ) {
          out.push({ alias: member, into: canonical });
        }
      }
    }
    return out;
  }

  groupMembers(key: FileKey): readonly FileKey[] {
    const root = this.canonical(key);
    return this.#groupOf.get(root) ?? [root];
  }
}
