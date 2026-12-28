import {
  registeredFiles,
  type FileKey,
  type FileState,
} from "../../contracts/document.ts";
import type { Files, Look, Rec, Stamp } from "../../kernel/index.ts";
import { findFileInfo, isUnderFolder, normalizePath } from "./paths.ts";

export type FileRecord = Rec<typeof registeredFiles>;

export function compareStamps(a: Pick<Stamp, "act" | "n">, b: Pick<Stamp, "act" | "n">): number {
  return a.n - b.n || (a.act < b.act ? -1 : a.act === b.act ? 0 : 1);
}

function compareRowsForCanonical(a: FileRecord, b: FileRecord): number {
  return compareStamps(a.$.made, b.$.made) || (a.file < b.file ? -1 : a.file === b.file ? 0 : 1);
}

function lookupBucket(
  map: Map<string, FileKey | FileKey[]>,
  clean: string,
): { readonly path: string; readonly bucket: FileKey | FileKey[] } | undefined {
  const exact = map.get(clean);
  if (exact !== undefined) return { path: clean, bucket: exact };
  let ascii = true;
  for (let i = 0; i < clean.length; i++) {
    if (clean.charCodeAt(i) > 127) {
      ascii = false;
      break;
    }
  }
  if (ascii) return undefined;
  const nfc = clean.normalize("NFC");
  if (nfc !== clean) {
    const found = map.get(nfc);
    if (found !== undefined) return { path: nfc, bucket: found };
  }
  const nfd = clean.normalize("NFD");
  if (nfd !== clean && nfd !== nfc) {
    const found = map.get(nfd);
    if (found !== undefined) return { path: nfd, bucket: found };
  }
  return undefined;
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

    const byKey = this.#byKey;
    const liveByPath = this.#liveByPath;
    for (const row of rows) {
      const id = row.file;
      byKey.set(id, row);
      if (row.sameAs !== null) this.#aliasLinks.add(id);
      if (!row.gone) {
        const path = row.path;
        const existing = liveByPath.get(path);
        if (existing === undefined) {
          liveByPath.set(path, id);
        } else if (typeof existing === "string") {
          if (existing !== id) {
            liveByPath.set(path, [existing, id]);
            this.#collidingPaths.add(path);
          }
        } else {
          if (!existing.includes(id)) existing.push(id);
          this.#collidingPaths.add(path);
        }
      } else {
        addToBucket(this.#deletedByPath, row.path, id);
      }
    }

    if (this.#aliasLinks.size > 0 || this.#collidingPaths.size > 0) {
      this.#rebuildAliases();
    }
  }

  upsert(row: FileRecord): { readonly key: FileKey; readonly from: string | null; readonly to: string | null } {
    const previous = this.#byKey.get(row.file);
    const wasAlias = this.#aliasLinks.has(row.file) || this.#canonicalOf.has(row.file);
    let from: string | null = null;
    if (previous) {
      if (!previous.gone) {
        from = previous.path;
        removeFromBucket(this.#liveByPath, previous.path, previous.file);
        if (!Array.isArray(this.#liveByPath.get(previous.path))) {
          this.#collidingPaths.delete(previous.path);
        }
      } else {
        removeFromBucket(this.#deletedByPath, previous.path, previous.file);
      }
    }

    this.#byKey.set(row.file, row);
    if (row.sameAs !== null) this.#aliasLinks.add(row.file);
    else this.#aliasLinks.delete(row.file);

    let to: string | null = null;
    if (row.gone) {
      addToBucket(this.#deletedByPath, row.path, row.file);
    } else {
      to = row.path;
      if (addToBucket(this.#liveByPath, row.path, row.file)) {
        this.#collidingPaths.add(row.path);
      }
    }

    const needsAliases = wasAlias || row.sameAs !== null || this.#collidingPaths.size > 0 || this.#aliasLinks.size > 0;
    if (needsAliases) this.#rebuildAliases();
    return { key: this.canonical(row.file), from, to };
  }

  remove(key: FileKey): boolean {
    const previous = this.#byKey.get(key);
    if (!previous) return false;
    const wasAlias = this.#aliasLinks.has(key) || this.#canonicalOf.has(key);
    this.#byKey.delete(key);
    this.#aliasLinks.delete(key);
    if (previous.gone) {
      removeFromBucket(this.#deletedByPath, previous.path, key);
    } else {
      removeFromBucket(this.#liveByPath, previous.path, key);
      if (!Array.isArray(this.#liveByPath.get(previous.path))) {
        this.#collidingPaths.delete(previous.path);
      }
    }
    if (wasAlias || this.#aliasLinks.size > 0 || this.#collidingPaths.size > 0) {
      this.#rebuildAliases();
    }
    return true;
  }

  #rebuildAliases(): void {
    this.#canonicalOf.clear();
    this.#groupOf.clear();
    if (this.#aliasLinks.size === 0 && this.#collidingPaths.size === 0) return;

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
      const first = bucket[0]!;
      for (let i = 1; i < bucket.length; i++) unite(first, bucket[i]!);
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
    const hit = lookupBucket(this.#liveByPath, clean);
    if (!hit) return undefined;
    const { path: matchedPath, bucket } = hit;
    if (typeof bucket === "string") {
      const root = this.canonical(bucket);
      const rootRow = this.#byKey.get(root);
      return rootRow && !rootRow.gone && rootRow.path === matchedPath ? root : undefined;
    }
    for (const k of bucket) {
      const candidate = this.canonical(k);
      const row = this.#byKey.get(candidate);
      if (row && !row.gone && row.path === matchedPath) return candidate;
    }
    return undefined;
  }

  keyOf(path: string): FileKey | undefined {
    const clean = normalizePath(path);
    if (!clean) return undefined;
    return this.#liveKeyAtClean(clean);
  }

  #deletedKeyAtClean(clean: string): FileKey | undefined {
    const hit = lookupBucket(this.#deletedByPath, clean);
    if (!hit) return undefined;
    const { path: matchedPath, bucket } = hit;
    if (typeof bucket === "string") {
      const root = this.canonical(bucket);
      const rootRow = this.#byKey.get(root);
      return rootRow?.gone && rootRow.path === matchedPath ? root : undefined;
    }
    let best: FileRecord | undefined;
    for (const key of bucket) {
      const root = this.canonical(key);
      const row = this.#byKey.get(root);
      if (!row || !row.gone || row.path !== matchedPath) continue;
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
    const info = findFileInfo(vault, row.path);
    if (info) {
      return { is: "here", key: root, path: row.path, file: info, keys };
    }
    return { is: "on-its-way", key: root, path: row.path, keys };
  }

  hasLivePath(path: string): boolean {
    return this.#liveKeyAtClean(path) !== undefined;
  }

  hasDeletedPath(path: string): boolean {
    return this.#deletedKeyAtClean(path) !== undefined;
  }

  liveUnderFolder(folder: string): { readonly key: FileKey; readonly path: string }[] {
    const out: { readonly key: FileKey; readonly path: string }[] = [];
    const seen = this.#groupOf.size > 0 ? new Set<FileKey>() : undefined;
    for (const [path, bucket] of this.#liveByPath) {
      if (!isUnderFolder(path, folder)) continue;
      if (typeof bucket === "string") {
        const key = this.canonical(bucket);
        if (seen) {
          if (seen.has(key)) continue;
          const row = this.#byKey.get(key);
          if (!row || row.gone || row.path !== path) continue;
          seen.add(key);
        }
        out.push({ key, path });
      } else {
        for (const member of bucket) {
          const key = this.canonical(member);
          if (seen?.has(key)) continue;
          const row = this.#byKey.get(key);
          if (!row || row.gone || row.path !== path) continue;
          seen?.add(key);
          out.push({ key, path });
          break;
        }
      }
    }
    return out;
  }

  forEachLiveCanonical(visit: (key: FileKey, path: string) => void): void {
    if (this.#groupOf.size === 0) {
      for (const [path, bucket] of this.#liveByPath) {
        visit(typeof bucket === "string" ? bucket : bucket[0]!, path);
      }
      return;
    }
    const yielded = new Set<FileKey>();
    for (const [path, bucket] of this.#liveByPath) {
      const candidates = typeof bucket === "string" ? [bucket] : bucket;
      for (const member of candidates) {
        const key = this.canonical(member);
        if (yielded.has(key)) continue;
        const row = this.#byKey.get(key);
        if (row && !row.gone && row.path === path) {
          yielded.add(key);
          visit(key, path);
        }
      }
    }
  }

  forEachDeletedCanonical(visit: (key: FileKey, path: string) => void): void {
    if (this.#deletedByPath.size === 0) return;
    for (const [path, bucket] of this.#deletedByPath) {
      const key = typeof bucket === "string" ? this.canonical(bucket) : this.#deletedKeyAtClean(path);
      if (!key) continue;
      const row = this.#byKey.get(key);
      if (row && row.gone && row.path === path) visit(key, path);
    }
  }

  pendingAliasSyncFor(deviceId: string): { readonly alias: FileKey; readonly into: FileKey }[] {
    if (this.#groupOf.size === 0) return [];
    const out: { readonly alias: FileKey; readonly into: FileKey }[] = [];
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
