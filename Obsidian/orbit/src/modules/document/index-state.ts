import {
  registeredFiles,
  type FileKey,
  type FileState,
} from "../../contracts/document.ts";
import type { Files, Look, Rec, Stamp } from "../../kernel/index.ts";
import type { moves, outcomes } from "../../contracts/lifecycle.ts";
import { findFileInfo, isUnderFolder, normalizePath, rebasePath, samePath } from "./paths.ts";

export type FileRecord = Rec<typeof registeredFiles>;
export type Departures = Map<FileKey, { readonly from: string; readonly to: string | null }>;

export function compareStamps(a: Pick<Stamp, "act" | "n">, b: Pick<Stamp, "act" | "n">): number {
  return a.n - b.n || (a.act < b.act ? -1 : a.act === b.act ? 0 : 1);
}

export function moreRecent(a: FileRecord, b: FileRecord): boolean {
  return a.$.private === b.$.private ? compareStamps(a.$.last, b.$.last) > 0 : a.$.private;
}

function compareRowsForCanonical(a: FileRecord, b: FileRecord): number {
  return Number(a.$.private) - Number(b.$.private) || compareStamps(a.$.made, b.$.made) || (a.file < b.file ? -1 : a.file === b.file ? 0 : 1);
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
  readonly #privateLinks = new Map<FileKey, Set<FileKey>>();
  readonly #privatePathKeys = new Set<FileKey>();
  readonly #livePrivateKeys = new Set<FileKey>();
  readonly #privatePath: (path: string) => boolean;
  readonly #collidingPaths = new Set<string>();
  readonly #createdHere: (row: FileRecord) => boolean;
  readonly #awaiting: (row: FileRecord) => boolean;

  readonly #departures: Departures;

  constructor(createdHere: (row: FileRecord) => boolean, departures: Departures = new Map(), awaiting: (row: FileRecord) => boolean = () => false,
    privatePath: (path: string) => boolean = () => false,
  ) {
    this.#privatePath = privatePath;
    this.#awaiting = awaiting;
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
    this.#privateLinks.clear();
    this.#privatePathKeys.clear();
    this.#livePrivateKeys.clear();
    this.#collidingPaths.clear();
    this.#attach(rows, true);
  }

  #detach(key: FileKey): void {
    const row = this.#byKey.get(key);
    if (!row) return;
    this.#byKey.delete(key);
    this.#aliasLinks.delete(key);
    this.#privatePathKeys.delete(key);
    this.#livePrivateKeys.delete(key);
    if (row.$.private) for (const shared of row.sharedKeys) {
      const links = this.#privateLinks.get(shared);
      links?.delete(key);
      if (!links?.size) this.#privateLinks.delete(shared);
    }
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
    const byKey = this.#byKey;
    const liveByPath = this.#liveByPath;
    const hasDepartures = this.#departures.size > 0;
    for (const row of rows) {
      const key = row.file;
      if (!fresh) this.#detach(key);
      byKey.set(key, row);
      if (row.sameAs !== null) this.#aliasLinks.add(key);
      if (row.$.private) {
        if (!row.gone) this.#livePrivateKeys.add(key);
        for (const shared of row.sharedKeys) {
          let links = this.#privateLinks.get(shared);
          if (!links) this.#privateLinks.set(shared, links = new Set());
          links.add(key);
        }
      } else if (!row.gone && this.#privatePath(row.path)) {
        this.#privatePathKeys.add(key);
      }
      if (hasDepartures && this.#departures.size) {
        const move = this.#departures.get(key);
        if (move && !row.gone && samePath(move.from, row.path)) continue;
        if (move) this.#departures.delete(key);
      }
      const path = pathKey(row.path);
      if (row.gone) addToBucket(this.#deletedByPath, path, key);
      else if (liveByPath.get(path) === undefined) liveByPath.set(path, key);
      else if (addToBucket(liveByPath, path, key)) this.#collidingPaths.add(path);
    }
    if (this.#canonicalOf.size || this.#aliasLinks.size || this.#collidingPaths.size) this.#rebuildAliases();
  }

  #rebuildAliases(): void {
    this.#canonicalOf.clear();
    this.#groupOf.clear();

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
      if (row?.sameAs && this.#byKey.get(row.sameAs)?.$.private === row.$.private) unite(key, row.sameAs);
    }
    for (const path of this.#collidingPaths) {
      const bucket = this.#liveByPath.get(path);
      if (!Array.isArray(bucket) || bucket.length < 2) continue;
      const shared = new Map<FileKey | null, FileKey>();
      const personal = new Map<FileKey | null, FileKey>();
      for (const key of bucket) {
        const row = this.#byKey.get(key)!;
        if (row.sameAs || !this.#createdHere(row)) continue;
        const created = row.$.private ? personal : shared;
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
        if (ra && rb) return compareRowsForCanonical(ra, rb);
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

  #liveKeyAtClean(clean: string, mine?: boolean): FileKey | undefined {
    const matchedPath = pathKey(clean);
    const bucket = this.#liveByPath.get(matchedPath);
    if (!bucket) return undefined;
    if (typeof bucket === "string") {
      const root = this.canonical(bucket);
      const rootRow = this.#byKey.get(root);
      return rootRow && !rootRow.gone && (mine === undefined || rootRow.$.private === mine) && pathKey(rootRow.path) === matchedPath ? root : undefined;
    }
    let leader: FileRecord | undefined;
    let awaiting = true;
    for (const k of bucket) {
      const row = this.#byKey.get(this.canonical(k));
      if (!row || row.gone || (mine !== undefined && row.$.private !== mine) || pathKey(row.path) !== matchedPath) continue;
      const pending = this.#awaiting(row);
      if (!leader || (row.$.private !== leader.$.private
        ? row.$.private === this.#privatePath(clean)
        : pending === awaiting ? compareRowsForCanonical(row, leader) < 0 : awaiting)) {
        leader = row;
        awaiting = pending;
      }
    }
    return leader?.file;
  }

  keyOf(path: string, mine?: boolean): FileKey | undefined {
    const clean = normalizePath(path);
    if (!clean) return undefined;
    return this.#liveKeyAtClean(clean, mine);
  }

  #deletedKeyAtClean(clean: string, mine?: boolean): FileKey | undefined {
    const matchedPath = pathKey(clean);
    const bucket = this.#deletedByPath.get(matchedPath);
    if (!bucket) return undefined;
    if (typeof bucket === "string") {
      const root = this.canonical(bucket);
      const rootRow = this.#byKey.get(root);
      return rootRow?.gone && (mine === undefined || rootRow.$.private === mine) && pathKey(rootRow.path) === matchedPath ? root : undefined;
    }
    let best: FileRecord | undefined;
    for (const key of bucket) {
      const root = this.canonical(key);
      const row = this.#byKey.get(root);
      if (!row || !row.gone || (mine !== undefined && row.$.private !== mine) || pathKey(row.path) !== matchedPath) continue;
      if (!best || (row.$.private !== best.$.private ? row.$.private === this.#privatePath(clean) : moreRecent(row, best))) best = row;
    }
    return best?.file;
  }

  deletedKeyOf(path: string, mine?: boolean): FileKey | undefined {
    const clean = normalizePath(path);
    if (!clean) return undefined;
    return this.#deletedKeyAtClean(clean, mine);
  }

  privateFor(key: FileKey, look: Look): FileKey | undefined {
    const root = this.canonical(key);
    const row = look.get(registeredFiles, root);
    if (!row || row.$.private) return row?.file;
    if (!row.gone) {
      const atPath = this.#liveKeyAtClean(row.path, true);
      if (atPath && look.get(registeredFiles, atPath)) return atPath;
    }
    for (const shared of this.groupMembers(root)) {
      const links = this.#privateLinks.get(shared);
      if (!links || !look.get(registeredFiles, shared)) continue;
      for (const link of links) {
        const candidate = this.canonical(link);
        if (look.get(registeredFiles, link) && look.get(registeredFiles, candidate)) return candidate;
      }
    }
    return undefined;
  }

  keysOf(key: FileKey, look: Look): readonly FileKey[] {
    if (!look.get(registeredFiles, key)) return [];
    const personal = this.privateFor(key, look);
    if (!personal) return this.groupMembers(key).filter(member => look.get(registeredFiles, member));
    const row = look.get(registeredFiles, personal)!;
    const shared = !row.gone && this.#liveKeyAtClean(row.path, false);
    const keys = new Set<FileKey>();
    const add = (file: FileKey) => {
      for (const member of this.groupMembers(file)) if (look.get(registeredFiles, member)) keys.add(member);
    };
    if (shared && !this.#privatePath(row.path)) add(shared);
    add(personal);
    for (const member of keys) {
      const record = this.#byKey.get(member);
      if (record?.$.private) for (const linked of record.sharedKeys) add(linked);
    }
    if (shared) add(shared);
    return [...keys];
  }

  about(key: FileKey, look: Look, vault: Files | undefined, viewer: "owner" | "shared" | "register" = "register"): FileState {
    const keys = this.keysOf(key, look);
    const root = keys[0] ?? key;
    const row = look.get(registeredFiles, root);
    if (!row) {
      for (const candidate of root === key ? [root] : [root, key]) {
        const fate = look.fate(registeredFiles, candidate);
        if (fate === "deleted") return { is: fate, key: root, path: look.deleted(registeredFiles, candidate)?.path ?? null, keys: [root] };
        if (fate === "on-its-way") return { is: fate, key: root, path: null, keys: [root] };
      }
      return { is: "unknown", key };
    }

    const mine = this.#privatePath(row.path);
    const info = row.gone || this.#liveKeyAtClean(row.path) !== root || this.#awaiting(row) ? undefined : findFileInfo(vault, row.path);
    if (mine && !row.$.private) {
      if (!info || viewer === "shared") return { is: "deleted", key: root, path: null, keys };
      if (viewer === "register") return { is: "unknown", key };
    }
    const state = { key: root, path: row.path, keys, private: mine };
    if (row.gone) return { is: "deleted", ...state };
    if (info) {
      return { is: "here", ...state, file: info };
    }
    return { is: "on-its-way", ...state };
  }

  createdAt(path: string): FileKey | undefined {
    const key = this.keyOf(path);
    const row = key && this.rowOf(key);
    return row && !row.replaces && this.#createdHere(row) ? key : undefined;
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
    if (!this.#groupOf.size && !this.#collidingPaths.size && !this.#departures.size) {
      for (const row of this.#byKey.values()) if (!row.gone) visit(row.file, row.path);
      return;
    }
    for (const row of this.#byKey.values()) {
      if (!row.gone && this.#liveKeyAtClean(row.path) === row.file) visit(row.file, row.path);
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

  privateMoveCandidates(): readonly FileKey[] {
    if (!this.#privatePathKeys.size && !this.#livePrivateKeys.size && !this.#privateLinks.size) return [];
    const keys = new Set<FileKey>(this.#privatePathKeys);
    for (const key of this.#livePrivateKeys) {
      const row = this.#byKey.get(key);
      if (!row || row.gone) continue;
      const shared = this.#liveKeyAtClean(row.path, false);
      if (shared) keys.add(shared);
    }
    for (const shared of this.#privateLinks.keys()) {
      keys.add(this.canonical(shared));
    }
    return [...keys];
  }
}

export type LifecycleMoveRow = Rec<typeof moves>;
export type LifecycleOutcomeRow = Rec<typeof outcomes>;

export interface DeletionMeta {
  readonly at?: string;
  readonly by?: string;
}

export type LifecycleResolution =
  | { readonly is: "deleted"; readonly path: string; readonly file: FileKey | null; readonly at?: string; readonly by?: string }
  | { readonly is: "moved"; readonly from: string; readonly to: string; readonly file: FileKey | null };

const ISO_MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const MAX_HOPS = 32;

function isValidMoment(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_MOMENT.test(value)) return false;
  const day = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().startsWith(day);
}

export function extractDeletionMeta(stamp: Stamp | null | undefined): DeletionMeta {
  if (!stamp) return {};
  const at = isValidMoment(stamp.at) ? stamp.at : undefined;
  const person = typeof stamp.by?.person === "string" ? stamp.by.person.trim().slice(0, 200) : "";
  const by = person || undefined;
  return {
    ...(at !== undefined ? { at } : {}),
    ...(by !== undefined ? { by } : {}),
  };
}

interface AppliedMove {
  readonly move: LifecycleMoveRow;
  readonly outcome: LifecycleOutcomeRow;
  readonly dest: string;
}

function collectAppliedMoves(
  moveRows: Iterable<LifecycleMoveRow>,
  outcomeOf: (ticket: LifecycleMoveRow["ticket"]) => LifecycleOutcomeRow | undefined,
): AppliedMove[] {
  const out: AppliedMove[] = [];
  for (const move of moveRows) {
    const outcome = outcomeOf(move.ticket);
    if (!outcome) continue;
    if (outcome.state !== "applied" && outcome.state !== "not-returned") continue;
    const dest = normalizePath(outcome.destination || move.destination);
    out.push({ move, outcome, dest });
  }
  out.sort((a, b) => compareStamps(a.move.$.made, b.move.$.made));
  return out;
}

function moveTargetForPath(entry: AppliedMove, cleanPath: string): { readonly to: string | null; readonly file: FileKey | null } | undefined {
  const { move, outcome, dest } = entry;
  if (outcome.left.some(p => samePath(normalizePath(p), cleanPath))) return undefined;
  if (outcome.back.some(p => samePath(normalizePath(p), cleanPath))) return undefined;

  const movePath = normalizePath(move.path);
  if (!move.folder && samePath(movePath, cleanPath)) {
    return { to: move.action === "delete" ? null : dest || null, file: move.file };
  }
  if (move.folder && isUnderFolder(cleanPath, movePath)) {
    const rebased = move.action === "delete" || !dest ? null : rebasePath(cleanPath, movePath, dest);
    return { to: rebased, file: null };
  }
  for (const along of move.along) {
    if (samePath(normalizePath(along.path), cleanPath)) {
      const alongTo = normalizePath(along.to);
      return { to: move.action === "delete" ? null : alongTo || null, file: null };
    }
  }
  return undefined;
}

export function resolveLifecycleByPath(
  moveRows: Iterable<LifecycleMoveRow>,
  outcomeOf: (ticket: LifecycleMoveRow["ticket"]) => LifecycleOutcomeRow | undefined,
  startPath: string,
): LifecycleResolution | undefined {
  const applied = collectAppliedMoves(moveRows, outcomeOf);
  if (!applied.length) return undefined;

  let currentPath = normalizePath(startPath);
  if (!currentPath) return undefined;
  let afterStamp: Stamp | undefined;
  let lastFile: FileKey | null = null;
  let lastDeleted: { readonly path: string; readonly file: FileKey | null; readonly stamp: Stamp } | undefined;
  let moved = false;
  const visited = new Set<string>([pathKey(currentPath)]);

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    let best: { readonly entry: AppliedMove; readonly target: { readonly to: string | null; readonly file: FileKey | null } } | undefined;
    for (const entry of applied) {
      if (afterStamp && compareStamps(entry.move.$.made, afterStamp) <= 0) continue;
      const target = moveTargetForPath(entry, currentPath);
      if (target) best = { entry, target };
    }
    if (!best) break;
    afterStamp = best.entry.move.$.made;
    if (best.target.file) lastFile = best.target.file;
    if (best.entry.move.action === "delete") {
      lastDeleted = { path: currentPath, file: lastFile, stamp: best.entry.move.$.made };
      break;
    }
    const nextPath = best.target.to;
    if (!nextPath || samePath(nextPath, currentPath)) break;
    const nextKey = pathKey(nextPath);
    if (visited.has(nextKey)) break;
    visited.add(nextKey);
    currentPath = nextPath;
    moved = true;
  }

  if (lastDeleted) {
    const meta = extractDeletionMeta(lastDeleted.stamp);
    return { is: "deleted", path: lastDeleted.path, file: lastDeleted.file, ...meta };
  }
  if (moved) {
    return { is: "moved", from: normalizePath(startPath), to: currentPath, file: lastFile };
  }
  return undefined;
}

export function resolveLifecycleByKey(
  moveRows: Iterable<LifecycleMoveRow>,
  outcomeOf: (ticket: LifecycleMoveRow["ticket"]) => LifecycleOutcomeRow | undefined,
  keys: readonly FileKey[],
): LifecycleResolution | undefined {
  const keySet = new Set(keys);
  if (!keySet.size) return undefined;
  const applied = collectAppliedMoves(moveRows, outcomeOf);
  let latest: AppliedMove | undefined;
  for (const entry of applied) {
    if (entry.move.file && keySet.has(entry.move.file)) {
      const movePath = normalizePath(entry.move.path);
      if (entry.outcome.left.some(p => samePath(normalizePath(p), movePath))) continue;
      if (entry.outcome.back.some(p => samePath(normalizePath(p), movePath))) continue;
      latest = entry;
    }
  }
  if (!latest) return undefined;
  const movePath = normalizePath(latest.move.path);
  if (latest.move.action === "delete") {
    const meta = extractDeletionMeta(latest.move.$.made);
    return { is: "deleted", path: movePath, file: latest.move.file, ...meta };
  }
  if (latest.dest && !samePath(latest.dest, movePath)) {
    const chained = resolveLifecycleByPath(moveRows, outcomeOf, latest.dest);
    if (chained) return { ...chained, file: chained.file ?? latest.move.file };
    return { is: "moved", from: movePath, to: latest.dest, file: latest.move.file };
  }
  return undefined;
}

export function findLifecycleDeletionMeta(
  moveRows: Iterable<LifecycleMoveRow>,
  outcomeOf: (ticket: LifecycleMoveRow["ticket"]) => LifecycleOutcomeRow | undefined,
  keys: readonly FileKey[],
  deletedPath: string | null,
  goneStamp: Stamp | null | undefined,
): DeletionMeta {
  const keySet = new Set(keys);
  const clean = deletedPath ? normalizePath(deletedPath) : "";
  const applied = collectAppliedMoves(moveRows, outcomeOf);
  let matched: AppliedMove | undefined;
  for (const entry of applied) {
    if (entry.move.action !== "delete") continue;
    const byKey = entry.move.file !== null && keySet.has(entry.move.file);
    const byPath = clean ? moveTargetForPath(entry, clean) !== undefined : false;
    if (byKey || byPath) matched = entry;
  }
  if (matched) {
    const moveStamp = matched.move.$.made;
    const moveMeta = extractDeletionMeta(moveStamp);
    const goneMeta = extractDeletionMeta(goneStamp);
    const moveMs = moveMeta.at ? Date.parse(moveMeta.at) : NaN;
    const goneMs = goneMeta.at ? Date.parse(goneMeta.at) : NaN;
    const preferMove = !goneMeta.at
      || !goneMeta.by
      || Boolean(moveStamp.old)
      || (Number.isFinite(moveMs) && Number.isFinite(goneMs) && goneMs - moveMs >= 0 && goneMs - moveMs < 60_000)
      || (goneStamp ? compareStamps(moveStamp, goneStamp) >= 0 : true);
    if (preferMove && (moveMeta.at || moveMeta.by)) {
      return {
        ...(moveMeta.at ? { at: moveMeta.at } : goneMeta.at ? { at: goneMeta.at } : {}),
        ...(moveMeta.by ? { by: moveMeta.by } : goneMeta.by ? { by: goneMeta.by } : {}),
      };
    }
  }
  return extractDeletionMeta(goneStamp);
}
