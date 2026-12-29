import { canonical, digest, LAST_N, namedAuthor, parents, splitId, written, type Act, type ActId } from "./act.ts";
import { confirmed, evidenceFor, mayErase, reviewShared, sharedMarker, type EraseRights } from "./erase-auth.ts";
import { redact, targetKey, validRedaction, type ErasePlan, type EraseResult, type EraseStatusInfo, type RedactResult, type Rule, type Target } from "./erase.ts";
import type { Rec, Stamp } from "../declare.ts";
import type { AnyCollection, Archive, Difference, Health, KeyOf, Look, Revision } from "./record.ts";
import { decoded, writeWhole, type Host } from "./host.ts";
import { Log } from "./log.ts";
import { personal, PRIVATE_FILE_RETENTION_MS, refers, separate, type FileRemoval } from "./private.ts";
import { collectPrivateFiles, hasPrivateFile, PRIVATE_FILE, Refusal, type Fields, type Type } from "./schema.ts";
import { created, Order, Seen, stampOf, type Receipt } from "./seen.ts";
import { GONE, ORDER, Table, type DeviceAnswer, type Recovery, type Row } from "./table.ts";
import type { Work } from "../work.ts";

export interface Query<T> { readonly where?: (row: T) => boolean; readonly order?: (a: T, b: T) => number; readonly limit?: number }
export interface LiveIndex<C extends AnyCollection> {
  rebuild(rows: Iterable<Rec<C>>): void;
  apply(rows: readonly Rec<C>[], removed: readonly KeyOf<C>[]): void;
}
export type News = (act: Act, past: boolean, local?: boolean) => void;
type Write = Omit<Act, "v" | "act" | "device" | "n" | "at" | "after" | "solo">;
interface Image { readonly print: string; readonly file: string; readonly since: string[]; readonly delta?: string }
type File = [name: string, holds: string | null, length: number, joined?: number];
export interface Head {
  erased?: [string, ActId][];
  copyWork?: { readonly device: string; readonly pending: ActId[] };
  pendingEraseFiles?: string[];
  v: 1; owner?: string; author?: string; device: string; began: boolean; origins: string; seen: string; n: number; mine?: ActId; missing: ActId[];
  personal?: { owner: string; linked?: boolean; groups?: string[]; acts: string; ids: string; n: number; mine?: ActId };
  catalog?: string; files: File[]; unread: [string, string][]; incoming: [Act, boolean][]; blocked: [Act, boolean][];
  since: [ActId, string][]; skips: string[]; names: [string, string][]; first: [string, Stamp][]; keys: [string, Receipt][]; images: [string, Image][]; more: unknown;
}
const HEAD = "kernel/head.json";
export const IMAGES = "kernel:images";
const DELTA = 200;
const RETRY_LOAD = "kernel:retry-load";
const when = (ms: number) => new Date(Math.min(8.64e15, Math.max(0, Number.isFinite(ms) ? ms : 0))).toISOString();

function collectFieldPath(fields: ReadonlyMap<string, Type<any>>, path: string, value: unknown, out: Set<string>): void {
  if (value === null || value === undefined || path === GONE || path.startsWith(ORDER)) return;
  const slash = path.indexOf("/"), raw = fields.get(slash < 0 ? path : path.slice(0, slash));
  if (!raw) return;
  if (slash < 0) return collectPrivateFiles(raw, value, out);
  const type = raw.maybe && raw.of ? raw.of : raw, member = path.slice(slash + 1);
  if (type.names?.privateFile && PRIVATE_FILE.test(member)) out.add(member);
  if (type.plain && value === true) { if (type.of?.privateFile && PRIVATE_FILE.test(member)) out.add(member); }
  else if (type.of) collectPrivateFiles(type.of, value, out);
}

function collectRowPrivateFiles(table: Table, row: Row, fields: ReadonlyMap<string, Type<any>>, out: Set<string>): void {
  const shown = table.get(row.id) ?? table.deleted(row.id);
  if (shown) for (const [name, type] of fields) collectPrivateFiles(type, (shown as Record<string, unknown>)[name], out);
  for (const [path, heads] of row.heads) for (const head of heads) collectFieldPath(fields, path, head.value, out);
}

export async function memory(host: Host): Promise<Head | undefined> {
  const head = decoded(await host.local.read(HEAD));
  if (head?.v === 1 && typeof head.device === "string" && Array.isArray(head.files) && Array.isArray(head.images)) return head;
}

export function pendingReceipt(previous?: Act, next?: Act): Act | undefined {
  if (previous?.via !== "module") return next?.via === "module" ? next : undefined;
  return next?.via === "module" && (next.hops ?? 0) > (previous.hops ?? 0) ? next : previous;
}

class Live {
  readonly #query: Query<any>;
  readonly #show: (rows: readonly any[], act: Act | undefined, change: Difference<string>) => void;
  #cause: Act | undefined;
  readonly #dirty = new Set<string>();
  readonly #byId = new Map<string, Rec<any>>();
  #rows: Rec<any>[] = [];
  #page: readonly Rec<any>[] | undefined;
  #table: Table | undefined;
  #reset = false;
  constructor(query: Query<any>, show: (rows: readonly any[], act: Act | undefined, change: Difference<string>) => void) { this.#query = query; this.#show = show; }

  attach(table: Table | undefined, act?: Act): void {
    this.#table = table;
    if (table) this.#key = row => table.key(row);
    if (act) this.#cause = pendingReceipt(this.#cause, act) ?? act;
    this.#reset = true;
  }
  touch(id: string, act: Act): void { this.#dirty.add(id); this.#cause = act; }
  #key = (row: Rec<any>): string => row.id as string;
  #order = (a: Rec<any>, b: Rec<any>): number => this.#key(a) === this.#key(b) ? 0 : this.#query.order?.(a, b) || Number(a.$.private) - Number(b.$.private) || created(a.$.made, b.$.made) || (this.#key(a) < this.#key(b) ? -1 : 1);
  #at(row: Rec<any>): number {
    let lo = 0, hi = this.#rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.#order(this.#rows[mid]!, row) < 0) lo = mid + 1; else hi = mid;
    }
    return lo;
  }
  show(): void {
    if (this.#reset) {
      this.#byId.clear();
      for (const row of this.#table?.all() ?? []) if (this.#query.where?.(row) ?? true) this.#byId.set(this.#key(row), row);
      this.#rows = [...this.#byId.values()].sort(this.#order);
      this.#reset = false;
    } else for (const id of this.#dirty) {
      const before = this.#byId.get(id), now = this.#table?.get(id);
      if (before) { this.#rows.splice(this.#at(before), 1); this.#byId.delete(id); }
      if (now && (this.#query.where?.(now) ?? true)) {
        this.#byId.set(id, now);
        this.#rows.splice(this.#at(now), 0, now);
      }
    }
    this.#dirty.clear();
    const page = this.#rows.slice(0, this.#query.limit);
    const cause = this.#cause;
    this.#cause = undefined;
    if (this.#page?.length === page.length && page.every((row, i) => row === this.#page![i])) return;
    let change: Difference<string> = { all: true };
    if (this.#page) {
      const was = new Map(this.#page.map(row => [this.#key(row), row])), now = new Set(page.map(row => this.#key(row)));
      const came = page.filter(row => !was.has(this.#key(row))).map(row => this.#key(row));
      const went = [...was.keys()].filter(id => !now.has(id));
      const changed = page.filter(row => was.has(this.#key(row)) && was.get(this.#key(row)) !== row).map(row => this.#key(row));
      if (came.length + went.length + changed.length <= 200) change = { came, went, changed };
    }
    return this.#show(this.#page = Object.freeze(page), cause, change);
  }
}

export class Unopened extends Refusal {
  readonly collection: string;
  constructor(collection: string) {
    super("failed", `the records "${collection}" are not open here; name them in "reads"`);
    this.collection = collection;
  }
}

export class Store {
  readonly #host: Host;
  readonly #work: Work;
  readonly #news: News;
  readonly #stop: AbortSignal;
  readonly device: string;
  readonly log: Log;
  readonly lookUp: Omit<Look, "by"> = {
    readPrivate: () => true,
    nameOf: key => this.nameOf(key),
    get: (of, id) => this.table(of).get(id) as any,
    deleted: (of, id) => this.table(of).deleted(id) as any,
    deletedOf: of => this.table(of).deletedOf() as any,
    all: (of, scope) => this.table(of).all(scope) as any,
    fate: (of, id) => {
      const table = this.table(of), fate = table.fate(id);
      return fate === "erased" ? "deleted" : fate !== "travelling" ? fate : table.missing(id).length ? "on-its-way" : "unknown";
    },
    wrote: (of, id, field, member) => this.table(of).heads(id, member === undefined ? field : field + "/" + member)[0]?.stamp ?? null,
  };
  readonly archive: Archive = {
    asOf: async (of, id, at) => {
      const log = await this.history(of, id), wanted = new Set([this.#order.name(at)]), table = new Table(of, this.#order);
      for (const act of [...this.#order.replay(log)].reverse()) if (wanted.has(this.#order.name(act.act))) {
        for (const c of act.do) if (c.in === of.id && c.id === id) for (const parent of parents(c)) wanted.add(this.#order.name(parent));
      }
      table.replay(log.filter(act => wanted.has(this.#order.name(act.act))));
      return table.get(id) as any;
    },
    travel: async act => this.log.travel(act),
    text: async (of, id, field) => {
      const table = this.table(of), heads = table.heads(id, field), revision = table.revision(id);
      if (of.place === "device") return { text: String(heads[0]?.value ?? ""), revision, clashes: [] };
      const all = await this.log.findAll(new Set(heads.map(h => h.stamp.act)));
      const values = heads.map(head => {
        const value = written(all.get(head.stamp.act), of.id, id, field);
        if (value === undefined) throw new Refusal("on-its-way", "a text is not here yet");
        return String(value ?? "");
      });
      const text = values[0] ?? "";
      return { text, revision, clashes: heads.slice(1).flatMap((h, i) => values[i + 1] === text ? [] : [{ mine: text, theirs: values[i + 1]!, wrote: h.stamp }]) };
    },
    texts: async (of, ids, field) => {
      const table = this.table(of), heads = ids.flatMap(id => table.heads(id, field).slice(0, 1).map(head => [id, head.stamp.act] as const));
      if (of.place === "device") return new Map(heads.map(([id]) => [id, String(table.heads(id, field)[0]?.value ?? "")]));
      const acts = await this.log.findAll(new Set(heads.map(([, act]) => act)));
      return new Map(heads.map(([id, act]) => {
        const value = written(acts.get(act), of.id, id, field);
        if (value === undefined) throw new Refusal("on-its-way", "a text is not here yet");
        return [id, String(value ?? "")];
      }));
    },
  };
  #order = new Order();
  #scrubEpoch = 0;
  #scrubbedEpoch = 0;
  #redacting = false;
  onRewrite?: () => void;
  readonly #provenErase = new Set<ActId>();
  readonly #erasedAt = new Map<ActId, string>();
  readonly #copyWork = new Map<ActId, Target[]>();
  readonly #deferred = new Map<ActId, [Act, boolean]>();
  readonly #sharedFiles = new Set<string>();
  readonly #neededForErase = new Set<string>();
  readonly #sharedMasks = new Map<ActId, [Act, boolean]>();
  readonly #approved = new WeakSet<Act>();

  shareErase(rights: EraseRights, signal: AbortSignal): () => void {
    this.log.rights = rights;
    signal.addEventListener("abort", () => { if (this.log.rights === rights) this.log.rights = undefined; }, { once: true });
    const retry = () => { if (!signal.aborted) this.#retryShared(); };
    retry();
    return retry;
  }

  preservesLog(original: Act, candidate: Act): boolean {
    if ((candidate.erase || candidate.redacted) && !this.log.signed.has(candidate)) return false;
    if (JSON.stringify(original) === JSON.stringify(candidate)) return true;
    if (!candidate.redacted) return false;
    const targets = new Set<string>(), eraseActs = new Set<ActId>();
    for (const c of candidate.do) if (c.redacted) {
      const key = targetKey(c);
      if (this.#order.erased.get(key) !== c.redacted.by || this.privateAct(c.redacted.by)) return false;
      targets.add(key);
      eraseActs.add(c.redacted.by);
    }
    return this.validRedaction(original, candidate, { targets, eraseActs });
  }

  #retryShared(): void {
    const [first] = this.#sharedFiles;
    if (!first) return;
    for (const name of this.#sharedFiles) this.#paths.add(name);
    this.#sharedFiles.clear();
    this.#neededForErase.clear();
    void this.look(first);
  }

  async #reviewShared(markers: readonly [Act, boolean, string][]): Promise<void> {
    const rights = this.log.rights;
    if (!markers.length) return;
    const valid = rights && await reviewShared(this.log, markers.map(([act]) => act), rights);
    if (this.#stop.aborted) return;
    for (const [act, past, file] of markers) {
      if (this.knows(act.act)) continue;
      if (rights !== this.log.rights || !valid?.has(act)) {
        this.#sharedFiles.add(file);
        for (const change of act.do) this.#neededForErase.add(targetKey(change));
        continue;
      }
      if (act.do.some(c => this.privateRecord(c.id) || c.seen.some(id => this.privateAct(id)))) continue;
      this.#approved.add(act);
      this.#receive(act, past, false);
    }
  }

  isErased(collection: string, id: string): boolean { return this.#order.erased.has(collection + "/" + id); }
  erasedTargets(): ReadonlySet<string> { return new Set(this.#order.erased.keys()); }
  pendingCopyScrubs(): ReadonlyMap<ActId, readonly Target[]> { return new Map(this.#copyWork); }
  async copiesScrubbed(act: ActId): Promise<void> {
    if (this.#copyWork.delete(act)) await this.saveNow();
  }

  #queueCopies(id: ActId, target: Target): void {
    let targets = this.#copyWork.get(id);
    if (!targets) this.#copyWork.set(id, targets = []);
    targets.push(target);
  }
  validRedaction(original: Act, candidate: Act, rule: Rule): boolean {
    return validRedaction(original, candidate, rule, this.#order.name);
  }
  #privateTargets(act: Act): boolean {
    return act.do.every(c => {
      if (!c.seen.length || c.seen.some(id => this.knows(id) && !this.privateAct(id))) return false;
      if (this.#privateIds.has(c.id)) return true;
      return c.seen.some(id => this.#deferred.get(id)?.[0].do.some(change =>
        change.in === c.in && change.id === c.id && change.redacted?.by === act.act));
    });
  }
  #eraseTrusted(act: Act): boolean {
    return !this.#host.keys || this.log.owns(act) || this.#provenErase.has(act.act);
  }
  #readAct = (act: Act, mine: boolean): Act | undefined => {
    if (act.op === "store.erase" && !act.erase && act.do.some(c => c.in !== "ops.reaches")) return;
    if (mine && act.erase && (act.by.agent || act.by.person !== this.person && act.by.person !== this.log.linked || act.via !== "window"
      || !this.#eraseTrusted(act) || !this.#privateTargets(act))) return;
    if (!mine && act.erase && !this.#approved.has(act) && (!this.log.signed.has(act) ||
      !act.do.every(c => this.#order.erased.get(targetKey(c)) === act.act))) return;
    if (act.redacted && (!mine && !this.log.signed.has(act) ||
      act.do.some(c => c.redacted && this.#order.erased.get(targetKey(c)) !== c.redacted.by))) return;
    return redact(act, this.#order.erased, this.#order.name);
  };
  async #ensureLoaded(collectionId: string): Promise<{ readonly table: Table | undefined; readonly loaded: AnyCollection | undefined }> {
    const current = this.#tables.get(collectionId);
    if (current) return { table: current, loaded: undefined };
    const of = this.#schemas.get(collectionId);
    if (!of) return { table: undefined, loaded: undefined };
    await this.load(of);
    return { table: this.#tables.get(collectionId), loaded: of };
  }
  async erase(input: ErasePlan, signal?: AbortSignal): Promise<EraseResult> {
    const { by, targets, revisions } = input;
    const mine = input.scope === "private";
    if (by.agent || by.person !== this.person || !mine && !this.#host.keys) throw new Refusal("not-allowed", "only a person with erase rights may erase records");
    if (!targets.length || targets.length > 500) throw new Refusal(targets.length ? "too-many" : "empty", "choose up to 500 records");
    if (targets.some(t => this.privateRecord(t.id) !== mine)) throw new Refusal("mixed-scope", "private and shared records must be erased separately");
    if (!mine && targets.some(target => !this.log.rights?.allows(target.in))) throw new Refusal("not-allowed", "this record cannot be erased");
    const evidence = mine ? undefined : await evidenceFor(this.log, targets);
    const loaded: AnyCollection[] = [];
    const candidateAttachments = new Set<string>();
    if (mine) for (const hash of input.attachments ?? []) if (PRIVATE_FILE.test(hash)) candidateAttachments.add(hash);
    let changes: Act["do"];
    try {
      for (const target of targets) {
        const entry = await this.#ensureLoaded(target.in);
        if (entry.loaded) loaded.push(entry.loaded);
      }
      const unique = new Set<string>();
      changes = targets.map(target => {
        const table = this.#tables.get(target.in), { id } = target, key = targetKey(target);
        if (this.isErased(target.in, id)) throw new Refusal("erased", "already erased");
        if (unique.has(key) || !table || table.of.place === "device" || table.fate(id) === "travelling" ||
          (table.get(id) ?? table.deleted(id))?.$.private !== mine || table.revision(id) !== revisions.get(key)) {
          throw new Refusal("stale", "review the current record before erasing");
        }
        unique.add(key);
        const fileFields = this.#privateFileCols.get(target.in)?.fields;
        const row = table.rows.get(id);
        const change = table.change(id, { [GONE]: true });
        if (evidence && (!mayErase(this.log.rights, by, target.in, row?.made) ||
          !confirmed(change, evidence.get(key)!, by.person, this.log.rights?.maintains(by.person) === true)))
          throw new Refusal("not-allowed", "only the author or a verified maintainer may erase this record");
        if (mine && fileFields && row) collectRowPrivateFiles(table, row, fileFields, candidateAttachments);
        return change;
      });
    } finally {
      for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id));
    }
    const act = await this.#commit({
      op: "store.erase", via: "window", by, erase: changes.map(({ in: of, id }) => ({ in: of, id })), do: changes,
      ...(input.req && input.sum && { req: input.req, sum: input.sum }),
    }, signal, undefined, mine, saved => {
      if (!mine) this.#approved.add(saved);
      input.onCommitted?.(saved.act);
    });
    this.#redacting = true;
    try { await this.#scrubErased(); }
    finally { this.#redacting = false; }
    const rewrite = await this.redactOwn(signal);
    const removedAttachments = candidateAttachments.size ? await this.#eraseUnreferencedAttachments(candidateAttachments) : 0;
    return { act: act.act, rewrittenFiles: rewrite.rewrittenFiles, pendingRemovals: rewrite.pendingRemovals, removedAttachments };
  }
  #rewrite(signal?: AbortSignal): Promise<RedactResult> {
    const shared = [...this.#order.erased.values()].some(id => !this.privateAct(id));
    return this.log.redactOwn(act => redact(act, this.#order.erased, this.#order.name), shared, signal);
  }

  async redactOwn(signal?: AbortSignal): Promise<RedactResult> {
    if (!this.#order.erased.size) return { rewrittenFiles: 0, removedFiles: 0, pendingRemovals: 0 };
    return this.#work.do([IMAGES], "now", async () => {
      await this.log.settle();
      const result = await this.#rewrite(signal);
      if (result.rewrittenFiles || result.removedFiles) {
        this.#redacting = true;
        try { await this.#save(); }
        finally { this.#redacting = false; }
        this.onRewrite?.();
      }
      return result;
    }, signal);
  }
  async #eraseUnreferencedAttachments(candidates: ReadonlySet<string>): Promise<number> {
    if (!candidates.size || this.#stop.aborted) return 0;
    await this.log.settle();
    if (this.#hasUnloadedPrivateWork()) return 0;
    if (this.log.privacy.owner !== undefined && [...this.log.unread.values()].some(why => why.startsWith("not-allowed:"))) return 0;
    const loaded: AnyCollection[] = [];
    try {
      const revision = this.#privateRevision;
      const keep = new Set<string>();
      const sources = this.#schemas.size
        ? [...this.#privateFileCols.values()]
        : [...this.#tables.values()].flatMap(table => {
          const fields = new Map(Object.entries(table.of.fields as Fields).filter(([, t]) => hasPrivateFile(t)));
          return fields.size ? [{ of: table.of, fields }] : [];
        });
      for (const { of, fields } of sources) {
        if (!this.has(of)) { await this.load(of); loaded.push(of); }
        const table = this.#tables.get(of.id);
        if (!table || this.#retry.has(of.id)) return 0;
        for (const row of table.rows.values()) collectRowPrivateFiles(table, row, fields, keep);
      }
      const removable = [...candidates].filter(hash => !keep.has(hash));
      if (!removable.length || revision !== this.#privateRevision || this.#hasUnloadedPrivateWork()) return 0;
      return await this.log.privacy.eraseFiles(removable);
    } finally {
      for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id));
    }
  }
  async eraseStatus(): Promise<EraseStatusInfo> {
    if (!this.#order.erased.size) {
      return { erasedRecords: 0, pendingOwnRemovals: 0, pendingDevices: [], restoredBackupFiles: 0 };
    }
    for (const eraseId of new Set(this.#order.erased.values())) {
      if (!this.#erasedAt.has(eraseId)) {
        const found = await this.log.find(eraseId);
        if (found) this.#erasedAt.set(eraseId, found.at);
      }
    }
    const fallback = when(this.#host.clock.now());
    const needsRedact = (act: Act) => redact(act, this.#order.erased, this.#order.name) !== act;
    const eraseAtOf = (act: Act): string => {
      let earliest = "";
      for (const change of act.do) {
        if (change.redacted) continue;
        const eraseId = this.#order.erased.get(targetKey(change));
        if (!eraseId) continue;
        const at = this.#erasedAt.get(eraseId) ?? fallback;
        if (!earliest || at < earliest) earliest = at;
      }
      return earliest || fallback;
    };
    const logStatus = await this.log.eraseStatus(needsRedact, eraseAtOf);
    return { erasedRecords: this.#order.erased.size, ...logStatus };
  }
  async inspectEraseTargets(
    targets: readonly { readonly of: string; readonly key: string }[],
    by: Act["by"],
    allowPrivate: boolean,
  ): Promise<readonly { readonly of: string; readonly key: string; readonly scope: "private" | "shared"; readonly label: string; readonly revision: Revision; readonly attachments: readonly string[] }[]> {
    const loaded: AnyCollection[] = [];
    try {
      const out: { readonly of: string; readonly key: string; readonly scope: "private" | "shared"; readonly label: string; readonly revision: Revision; readonly attachments: readonly string[] }[] = [];
      for (const { of: ofId, key } of targets) {
        if (this.isErased(ofId, key)) throw new Refusal("not-allowed", "this item was already erased for good");
        const entry = await this.#ensureLoaded(ofId);
        if (entry.loaded) loaded.push(entry.loaded);
        const table = entry.table;
        if (!table || table.of.place === "device") throw new Refusal("not-allowed", "this item cannot be erased");
        const row = table.get(key) ?? table.deleted(key);
        if (!row) throw new Refusal("not-allowed", "record is not available");
        const isPrivate = row.$.private === true;
        if (isPrivate && (!allowPrivate || by.person !== this.person)) throw new Refusal("not-allowed", "private record is not visible to this caller");
        if (!isPrivate && (!this.#host.keys || !mayErase(this.log.rights, by, ofId, table.rows.get(key)?.made)))
          throw new Refusal("not-allowed", "only the author or a verified maintainer may erase this record");
        const shownField = table.of.shownAs;
        const rawLabel = typeof shownField === "string" ? (row as Record<string, unknown>)[shownField] : undefined;
        const label = typeof rawLabel === "string" && rawLabel.trim() ? rawLabel.trim() : key;
        const attachments = new Set<string>();
        const fileFields = this.#privateFileCols.get(ofId)?.fields;
        const rawRow = table.rows.get(key);
        if (fileFields && rawRow) collectRowPrivateFiles(table, rawRow, fileFields, attachments);
        out.push({ of: ofId, key, scope: isPrivate ? "private" : "shared", label, revision: table.revision(key), attachments: [...attachments] });
      }
      return out;
    } finally {
      for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id));
    }
  }
  async revisionOf(ofId: string, key: string): Promise<Revision | undefined> {
    if (this.isErased(ofId, key)) return undefined;
    const entry = await this.#ensureLoaded(ofId);
    try {
      const table = entry.table;
      if (!table || table.of.place === "device" || table.fate(key) === "travelling") return undefined;
      return table.revision(key);
    } finally {
      if (entry.loaded) await this.unload(entry.loaded, () => this.#isHeld(entry.loaded!.id));
    }
  }
  async wasUndone(actIds: readonly ActId[]): Promise<boolean> {
    if (!actIds.length) return false;
    const wanted = new Set(actIds.map(id => this.#order.name(id)));
    for await (const batch of this.log.all()) {
      for (const act of batch) if (act.undoes && wanted.has(this.#order.name(act.undoes))) return true;
      await this.#work.breathe();
    }
    return false;
  }
  async #sweepStaleErasedImages(): Promise<void> {
    if (!this.#order.erased.size) return;
    const affected = new Set([...this.#order.erased.keys()].map(target => target.slice(0, target.indexOf("/"))));
    for (const path of await this.#host.local.list("kernel")) {
      const old = /^kernel\/(.+)\.[a-z0-9]{8}\.json$/.exec(path)?.[1];
      if (old && affected.has(old) && !old.startsWith("device.") && path !== this.#catalog && path !== this.#index
        && path !== this.#images.get(old)?.file) await this.#host.local.remove(path);
    }
  }
  #forget(act: Act): void {
    this.#erasedAt.set(act.act, act.at);
    for (const target of act.erase!) {
      const key = targetKey(target);
      if (this.#order.erased.has(key)) continue;
      this.#order.erased.set(key, act.act);
      this.#queueCopies(act.act, target);
      const table = this.#tables.get(target.in);
      table?.erase(target.id);
      this.#touch(target.in, target.id, act);
      const image = this.#images.get(target.in);
      if (image?.file) this.#obsolete.add(image.file);
      this.#images.delete(target.in);
      this.#scrubEpoch++;
    }
    for (const [id, [line, past]] of this.#deferred) {
      if (line.erase || !this.#readAct(line, true)) continue;
      this.#deferred.delete(id);
      this.#receive(line, past, true);
    }
    for (const [id, [line, past]] of this.#sharedMasks) {
      if (!this.#readAct(line, false)) continue;
      this.#sharedMasks.delete(id);
      this.#receive(line, past, false);
    }
    for (const entry of [...this.#incoming, ...this.#order.blocked.values()]) {
      entry[0] = redact(entry[0], this.#order.erased, this.#order.name);
    }
  }
  async #scrubErased(): Promise<void> {
    while (this.#scrubbedEpoch < this.#scrubEpoch) {
      const epoch = this.#scrubEpoch;
      let failed = false;
      for await (const batch of this.log.all(() => { failed = true; })) {
        for (const act of batch) if (act.req && act.redacted) {
          const receipt = this.keys.get(act.req);
          if (receipt) receipt.out = undefined;
        }
        await this.#work.breathe();
      }
      await this.purgeDeviceAnswers([...this.#order.erased.keys()].map(key => {
        const slash = key.indexOf("/");
        return { in: key.slice(0, slash), id: key.slice(slash + 1) };
      }));
      await this.saveNow();
      await this.#sweepStaleErasedImages();
      if (failed || this.log.waiting || this.#late) break;
      this.#scrubbedEpoch = epoch;
    }
  }
  get keys() { return this.#order.keys; }
  readonly deviceAnswers = new Map<string, DeviceAnswer>();
  #answersIndexed = false;
  async indexAnswers(): Promise<void> {
    if (this.#answersIndexed) return;
    await this.#work.do([IMAGES], "now", async () => {
      if (this.#answersIndexed) return;
      const local = this.#host.local, prefix = "kernel/device.";
      for (const path of await local.list("kernel")) if (path.startsWith(prefix) && !this.#tables.has(path.slice(prefix.length))) {
        try {
          const text = await local.read(path);
          if (!text) continue;
          const body = await this.#unwrapDevice(text);
          if (body.includes('"answers":')) for (const [key, answer] of JSON.parse(body).answers ?? []) this.deviceAnswers.set(key, answer);
        } catch { }
      }
      this.#answersIndexed = true;
    });
  }
  #n = 0;
  #personalN = 0;
  #linked = false;
  #index = "";
  #indexed = 0;
  get #privateIds() { return this.#order.privateIds; }
  readonly #pendingIds = new Set<string>();
  readonly person: string;
  get privateFiles() { return this.log.privacy; }
  privateAct(id?: string): boolean { return !!id && this.#order.personal.has(id); }
  privateEvent(act?: Act): boolean { return !!act && (this.privateAct(act.act) || act.do.some(c => this.privateRecord(c.id))); }
  privateRecord(id: string): boolean { return this.#privateIds.has(id) || this.#pendingIds.has(id); }
  privatePlace(id: string): boolean {
    if (!this.#privateIds.has(id)) return false;
    for (const table of this.#tables.values()) if (table.fate(id) === "deleted" || table.fate(id) === "erased") return false;
    return true;
  }
  visible(by: Act["by"], id: string): boolean { return by.person === this.person || !this.privateRecord(id); }
  #began = false;
  ready = false;
  #unsaved = false;
  #catalog: string | undefined;
  #previous = "";
  readonly #paths = new Set<string>();
  readonly #reserved = new Map<string, Promise<Act>>();
  readonly #incoming: [Act, boolean][] = [];
  readonly #since = new Map<ActId, string>();
  readonly #partial = new Map<string, Set<ActId>>();
  #scan = false;
  #audit = false;
  #late = false;
  #during: Act[] | undefined;
  readonly #missing = new Set<ActId>();
  readonly #retry = new Set<string>();
  readonly #tables = new Map<string, Table>();
  readonly #images = new Map<string, Image>();
  readonly #obsolete = new Set<string>();
  readonly #lives = new Map<string, Set<Live>>();
  readonly #deviceUnread = new Map<string, string>();
  readonly #unavailable = new Set<string>();
  readonly #indexes = new Map<string, { table: Table; index: LiveIndex<any>; dirty: Set<string>; publish: (act?: Act) => void }>();
  #privateRevision = 0;
  readonly #schemas = new Map<string, AnyCollection>();
  readonly #privateFileCols = new Map<string, { readonly of: AnyCollection; readonly fields: ReadonlyMap<string, Type<any>> }>();
  #isHeld: (id: string) => boolean = () => false;
  #more: () => unknown = () => undefined;

  constructor(host: Host, work: Work, device: string, stop: AbortSignal, news: News, person: string, team: boolean) {
    this.person = person;
    this.#host = host;
    this.#work = work;
    this.#news = news;
    this.#stop = stop;
    this.device = device;
    this.log = new Log(host, device, stop, () => void work.watch("carrier", () => host.carrier?.nudge()), team ? person : undefined, this.#readAct);
  }

  watchPrivateFiles(cols: readonly AnyCollection[], isHeld: (id: string) => boolean): void {
    this.#isHeld = isHeld;
    this.#privateFileCols.clear();
    this.#schemas.clear();
    for (const of of cols) {
      this.#schemas.set(of.id, of);
      const fields = new Map(Object.entries(of.fields as Fields).filter(([, t]) => hasPrivateFile(t)));
      if (fields.size) this.#privateFileCols.set(of.id, { of, fields });
    }
  }
  putPrivateFile(bytes: Uint8Array): Promise<string> { return this.log.privacy.putBytes(bytes); }
  getPrivateFile(name: string): Promise<Uint8Array | undefined> { return this.log.privacy.getBytes(name, hash => this.#ownsPrivateFileOnDisk(hash)); }

  #trashedAt(table: Table, row: Row): number | undefined {
    if (table.fate(row.id) !== "deleted" || row.holes?.size) return;
    const times = (row.heads.get(GONE) ?? []).map(h => h.stamp.at ? Date.parse(h.stamp.at) : NaN);
    return times.length && times.every(Number.isFinite) ? Math.max(...times) : undefined;
  }

  async #ownsPrivateFileOnDisk(name: string): Promise<boolean> {
    const now = this.#host.clock.now(), loaded: AnyCollection[] = [];
    const has = (table: Table | undefined, fields: ReadonlyMap<string, Type<any>>) => {
      if (!table) return false;
      for (const row of table.rows.values()) {
        const at = this.#trashedAt(table, row);
        if (at !== undefined && now - at >= PRIVATE_FILE_RETENTION_MS) continue;
        const found = new Set<string>();
        collectRowPrivateFiles(table, row, fields, found);
        if (found.has(name)) return true;
      }
      return false;
    };
    try {
      for (const { of, fields } of this.#privateFileCols.values()) if (this.has(of) && has(this.#tables.get(of.id), fields)) return true;
      for (const { of, fields } of this.#privateFileCols.values()) if (!this.has(of)) {
        await this.load(of);
        loaded.push(of);
        if (has(this.#tables.get(of.id), fields)) return true;
      }
      return false;
    } finally { for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id)); }
  }

  #base: File[] = [];
  async verified(head: Head | undefined): Promise<Head | undefined> {
    if (!head) return;
    const base = head.catalog ? decoded(await this.#host.local.read(head.catalog)) : [];
    const ids = head.personal ? decoded(await this.#host.local.read(head.personal.ids)) : [];
    if (!Array.isArray(base) || !base.every(row => Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "string")) return;
    if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) return;
    this.#base = base;
    this.#order.privateIds = new Set(ids);
    return head;
  }

  async open(head: Head | undefined, more: () => unknown): Promise<void> {
    this.#more = more;
    if (!head) return this.saveNow();
    this.#began = head.began;
    const order = this.#order;
    this.log.origins = Seen.from(head.origins);
    this.#n = head.n;
    this.log.shared.mine = head.mine;
    if (head.personal) {
      for (const group of head.personal.groups ?? []) this.log.groups.add(group);
      order.personal = Seen.from(head.personal.acts);
      this.log.personal.mine = head.personal.mine;
      this.#personalN = head.personal.n;
      this.#linked = !!head.personal.linked;
      this.#index = head.personal.ids;
      this.#indexed = this.#privateIds.size;
    }
    order.seen = Seen.from(head.seen);
    const pending = head.copyWork?.device === this.device && Array.isArray(head.copyWork.pending) ? new Set(head.copyWork.pending) : undefined;
    for (const [target, id] of head.erased ?? []) {
      order.erased.set(target, id);
      if (!pending || pending.has(id)) {
        const slash = target.indexOf("/");
        this.#queueCopies(id, { in: target.slice(0, slash), id: target.slice(slash + 1) });
      }
    }
    this.#catalog = head.catalog;
    for (const id of head.missing) this.#missing.add(id);
    for (const [name, holds, length, joined] of [...this.#base, ...head.files]) {
      if (holds === null) this.log.files.delete(name);
      else this.log.files.set(name, { holds: Seen.from(holds), length, ...(joined !== undefined && { joined }) });
    }
    this.#base = [];
    for (const path of head.pendingEraseFiles ?? []) this.log.files.delete(path);
    for (const [name] of head.files) this.log.changed.add(name);
    for (const [name, reason] of head.unread) this.log.unread.set(name, reason);
    for (const one of head.incoming) this.#incoming.push(one);
    for (const [key, receipt] of head.keys) order.remember(key, receipt);
    for (const [name, image] of head.images) this.#images.set(name, image);
    await this.#sweepStaleErasedImages();
    for (const [id, since] of head.since) this.#since.set(id, since);
    for (const [name, root] of head.names) order.names.set(name, root);
    for (const [name, stamp] of head.first) order.first.set(name, stamp);
    for (const id of head.skips) order.skipped.add(id);
    for (const [act, past] of head.blocked) this.#receive(act, past);
    this.#previous = JSON.stringify(head);
  }
  origin(act: Act): boolean { return this.log.owns(act); }
  async hash(value: unknown): Promise<string> { return (await this.#host.hash(canonical(value))).slice(0, 20); }

  look(path?: string, audit = false): Promise<void> {
    if (path === undefined) this.#scan = true;
    else if (path.startsWith("log/") || path.startsWith("private/log/")) this.#paths.add(path);
    else return Promise.resolve();
    this.#audit ||= audit;
    return this.#work.once("kernel:look", "now", async () => {
      const startup = !this.ready;
      if (startup) await this.log.clean();
      const first = !this.#began, paths = !this.ready || this.#scan ? undefined : [...this.#paths], verify = this.#audit;
      this.#scan = this.#audit = false;
      this.#paths.clear();
      const markers: [Act, boolean, string][] = [];
      for await (const [name, acts] of this.log.look(paths, verify)) {
        const mine = name.startsWith("private/");
        for (const act of acts) try {
          if (!mine && !act.erase && this.#neededForErase.size && act.do.some(c => this.#neededForErase.has(targetKey(c)))) this.#retryShared();
          if (!mine && (act.erase || act.redacted)) {
            if (!this.log.signed.has(act) || !this.log.rights) {
              this.#sharedFiles.add(name);
              continue;
            }
            if (act.erase && !this.knows(act.act)) {
              if (sharedMarker(act, this.log.rights)) markers.push([act, first && !this.origin(act), name]);
              continue;
            }
          }
          if (mine && act.erase && this.#host.keys && !this.log.owns(act) && !this.#provenErase.has(act.act) && await this.log.proven(act.act)) {
            this.#provenErase.add(act.act);
          }
          this.#receive(act, first && !this.origin(act), mine);
        } catch (error) { this.log.unread.set(name, "invalid act " + act.act + ": " + String(error)); }
        await this.#work.breathe();
      }
      await this.#reviewShared(markers);
      for (const [id, [marker, past]] of this.#deferred) if (marker.erase && this.#readAct(marker, true)) {
        this.#deferred.delete(id);
        this.#receive(marker, past, true);
      }
      if (!this.ready && (this.log.shared.mine || this.log.personal.mine)) {
        const held = this.#held();
        this.#late ||= [...this.log.origins.runs()].some(run => this.#order.seen.covers(...run) && !held.covers(...run));
      }
      if (this.#late || this.#retry.size) await this.#rebuild();
      if (!this.ready && !this.#linked && this.log.linked && this.log.groups.size) {
        try {
          await this.commit({ by: { person: this.person }, via: "automatic", op: "identity.link", do: [],
            link: { author: this.log.linked, groups: [...this.log.groups] } }, undefined, undefined, true);
          this.#linked = true;
        } catch (error) {
          if (!(error instanceof Refusal && error.code === "private")) throw error;
          this.#host.privacy?.tell?.(error.says);
        }
      }
      this.#began = this.ready = true;
      await this.#scrubErased();
      if (this.#order.erased.size && !this.#stop.aborted) await this.redactOwn();
      this.#tell();
      if (first) void this.#work.once("kernel:save", "idle", () => this.#save(), [IMAGES]);
      if (startup) this.#schedulePrivateFileSweep();
    });
  }
  #tell(): void {
    for (const [act, past] of this.#incoming.splice(0)) try { this.#news(act, past); } catch (error) { this.#work.report(act.op, error); }
  }
  #mark = (act: Act, need: string[]): void => {
    for (const id of need) if (!this.#since.has(id)) this.#since.set(id, when(this.#host.clock.now()));
    for (const { in: name, id } of act.do) {
      const key = name + "/" + id, waiting = this.#partial.get(key) ?? new Set<string>();
      if (need.length) this.#partial.set(key, waiting.add(act.act));
      else if (waiting.delete(act.act) && !waiting.size) this.#partial.delete(key);
      const row = this.#tables.get(name)?.rows.get(id);
      if (row) { row.shown = undefined; this.#touch(name, id, act); }
    }
  };
  #receive(raw: Act, history: boolean, mine = this.privateAct(raw.act)): void {
    const order = this.#order;
    if (order.seen.has(raw.act) || order.blocked.has(raw.act)) return;
    const line = this.#readAct(raw, mine);
    if (!line) {
      if (!mine && raw.redacted && this.log.signed.has(raw)) this.#sharedMasks.set(raw.act, [raw, history]);
      if (mine && (raw.redacted || raw.erase && !raw.by.agent && (raw.by.person === this.person || raw.by.person === this.log.linked) && this.#eraseTrusted(raw))) this.#deferred.set(raw.act, [raw, history]);
      return;
    }
    this.#deferred.delete(line.act);
    this.#sharedMasks.delete(line.act);
    if (line.erase) this.#forget(line);
    if (mine) { order.notePrivate(line); this.#privateRevision++; }
    let deletedPrivateFile = false;
    for (const { act, past, twin } of order.take(line, history, this.#mark)) {
      if (this.privateAct(act.act)) this.#personalN = Math.max(this.#personalN, act.n);
      else this.#n = Math.max(this.#n, act.n);
      this.#since.delete(act.act);
      this.#missing.delete(act.act);
      if (act.after && order.absent(act.after)) this.#missing.add(act.after);
      if (order.skipped.has(act.act)) this.#late = true;
      this.#during?.push(act);
      const stamp = stampOf(act);
      for (const change of act.do) {
        if (this.ready && this.#dropsFiles(change)) deletedPrivateFile = true;
        const table = this.#tables.get(change.in);
        if (table && table.of.place !== "device") { table.fold(stamp, change, twin); this.#touch(change.in, change.id, act); }
        const tail = this.#images.get(change.in)?.since;
        if (!table && tail && tail.at(-1) !== act.act) tail.push(act.act);
      }
      if (!twin) this.#incoming.push([act, past]);
    }
    for (const [name, { table, index, dirty, publish }] of this.#indexes) {
      if (!dirty.size) continue;
      const changed: Rec<any>[] = [], removed: string[] = [];
      for (const id of dirty) {
        const row = table.get(id);
        if (row) changed.push(row);
        else removed.push(id);
      }
      dirty.clear();
      try { index.apply(changed, removed); publish(line); } catch (error) { this.#work.report(name, error); }
    }
    if (deletedPrivateFile) this.#schedulePrivateFileSweep();
    if (this.ready) this.keep();
  }
  missing(of: string, id: string): string[] {
    const waiting = [...this.#partial.get(of + "/" + id) ?? []];
    return [...new Set(waiting.flatMap(key => this.#order.blocked.get(key)![0].do.flatMap(parents).filter(id => this.#order.absent(id) && !this.#order.blocked.has(id))))];
  }
  busy(changes: Act["do"]): Promise<void> | undefined {
    const pending = changes.map(c => this.#reserved.get(c.in + "/" + c.id)).filter(p => p !== undefined);
    return pending.length ? Promise.allSettled(pending).then(() => undefined) : undefined;
  }
  commit(what: Write, signal?: AbortSignal, device?: string, privateOnly = false, onSaved?: () => void): Promise<Act> {
    const reachesOnly = what.op === "store.erase" && what.do.length > 0 && what.do.every(c => c.in === "ops.reaches");
    if (what.erase || what.redacted || (what.op === "store.erase" && !reachesOnly) || what.do.some(c => c.redacted)) throw new Refusal("not-allowed", "use the reviewed erase operation");
    if (what.do.some(c => this.isErased(c.in, c.id))) throw new Refusal("erased", "this record was erased for good");
    return this.#commit(what, signal, device, privateOnly, onSaved);
  }
  #commit(what: Write, signal?: AbortSignal, device?: string, privateOnly = false, onSaved?: (act: Act) => void): Promise<Act> {
    if (!namedAuthor(what.by) || what.do.some(({ old }) => old && [old.by, old.made?.by].some(author => author !== undefined && !namedAuthor(author))))
      throw new Refusal("invalid", "an author needs a person and, for an agent, its ID");
    const local = what.do.find(c => this.#tables.get(c.in)?.of.place === "device")?.in ?? device;
    if (local && (this.#tables.get(local)?.of.place !== "device" || what.do.some(c => c.in !== local))) throw new Refusal("invalid", "a device change must stay in one device collection");
    if (this.busy(what.do)) throw new Refusal("stale", "an earlier change is being saved");
    const mine = !local && (privateOnly || this.privateAct(what.cause) || this.privateAct(what.undoes) || what.do.some(c => personal.has(c) || this.privateRecord(c.id)));
    if (mine) {
      if (what.by.person !== this.person || what.do.some(c => !c.made && !this.privateRecord(c.id))) separate();
      for (const c of what.do) this.#pendingIds.add(c.id);
    } else if (!local) {
      if (refers(what, this.#personalN || this.#pendingIds.size || this.#privateIds.size ? id => this.privateRecord(id) || this.privateAct(id) : undefined)) separate();
      for (const c of what.do) {
        const entry = this.#privateFileCols.get(c.in), found = new Set<string>();
        if (entry) for (const [path, value] of Object.entries(c.set)) collectFieldPath(entry.fields, path, value, found);
        if (found.size) separate();
      }
    }
    const n = mine ? this.#personalN = Math.min(LAST_N, this.#personalN + 1) : this.#n = Math.min(LAST_N, this.#n + 1);
    const solo = mine && this.log.privacy.owner === undefined;
    const draft = { v: 1 as const, n, at: when(this.#host.clock.now()), device: this.device, ...what, ...(solo && { solo: this.log.soloGroup() }),
      ...(solo && this.log.groups.size > 1 && { link: { author: this.person, groups: [...this.log.groups] } }) };
    const write = local ? this.#draft({ ...draft, act: this.#host.random(12) + ".1" }, local, signal, onSaved) : this.log.append(draft, mine ? this.log.personal : this.log.shared, signal);
    const saved = write.then(act => {
      if (!local) { onSaved?.(act); this.#receive(act, false, mine); this.#tell(); }
      else try { this.#news(act, false, true); } catch (error) { this.#work.report(act.op, error); }
      return act;
    }).finally(() => {
      for (const c of what.do) { this.#reserved.delete(c.in + "/" + c.id); if (mine) this.#pendingIds.delete(c.id); }
    });
    for (const c of what.do) this.#reserved.set(c.in + "/" + c.id, saved);
    return saved;
  }
  async purgeDeviceAnswers(targets: readonly Target[]): Promise<number> {
    const keys = new Set(targets.map(targetKey));
    return this.#work.do([IMAGES], "now", async () => {
      const local = this.#host.local, prefix = "kernel/device.";
      let removed = 0;
      for (const path of await local.list("kernel")) {
        if (!path.startsWith(prefix)) continue;
        const raw = await local.read(path);
        if (!raw?.includes('"answers":')) continue;
        const data = JSON.parse(raw) as { answers?: [string, DeviceAnswer][]; sum?: string };
        const erase = data.answers?.filter(([, answer]) => answer.targets?.some(t => keys.has(targetKey(t))));
        if (!erase?.length) continue;
        const drop = new Set(erase.map(([key]) => key));
        if (data.sum) {
          const { sum, ...body } = data;
          if ((await this.#host.hash(JSON.stringify(body))).slice(0, 20) !== sum) throw new Refusal("failed", "cannot update damaged device records");
        }
        data.answers = data.answers!.filter(([id]) => !drop.has(id));
        if (data.sum) {
          delete data.sum;
          data.sum = (await this.#host.hash(JSON.stringify(data))).slice(0, 20);
        }
        const text = JSON.stringify(data);
        await writeWhole(local, path, text);
        if (data.sum) await writeWhole(local, "kernel/backup/device." + path.slice(prefix.length), text);
        for (const id of drop) {
          this.#tables.get(path.slice(prefix.length))?.answers.delete(id);
          this.deviceAnswers.delete(id);
          removed++;
        }
      }
      return removed;
    });
  }
  async #draft(act: Act, name: string, signal?: AbortSignal, onSaved?: (act: Act) => void): Promise<Act> {
    await this.#work.do([IMAGES], "now", async () => {
      if (this.#unavailable.has(name)) throw new Refusal("failed", {
        en: "Device settings could not be read. Reopen the workspace before changing them.",
        zh: "无法读取这台设备的设置。请重新打开工作空间后再修改。",
      });
      const table = this.#tables.get(name)!, of = table.of, next = Table.from(of, table.toText(), undefined, table.recovery);
      const stamp = act.via === "module" ? { act: act.act, n: act.n, at: act.at, device: act.device } : stampOf(act);
      for (const change of act.do) next.fold(stamp, change);
      const deleted = new Set<string>();
      for (const id of next.rows.keys()) if (next.fate(id) === "deleted") {
        deleted.add(id);
        next.rows.delete(id);
      }
      if (of.most && next.rows.size > of.most) for (const row of [...next.all()].slice(0, -of.most)) next.rows.delete(next.key(row));
      if (act.req) next.answers.set(act.req, { op: act.op, sum: act.sum!, out: act.out, targets: act.do.map(({ in: of, id }) => ({ in: of, id })) });
      const removed: string[] = [];
      if (deleted.size) for (const [key, receipt] of next.answers) if (receipt.targets?.some(t => t.in === name && deleted.has(t.id))) {
        removed.push(key);
        next.answers.delete(key);
      }
      const body = next.toText();
      const isSettings = name === "config.device-settings";
      const written = isSettings ? body.slice(0, -1) + `,"sum":"${(await this.#host.hash(body)).slice(0, 20)}"}` : body;
      await writeWhole(this.#host.local, "kernel/device." + name, written);
      onSaved?.(act);
      if (isSettings) {
        const backup = "kernel/backup/device." + name;
        await writeWhole(this.#host.local, backup, written).catch(error => this.#work.report(backup, error));
      }
      for (const key of removed) this.deviceAnswers.delete(key);
      if (act.req && next.answers.has(act.req)) this.deviceAnswers.set(act.req, next.answers.get(act.req)!);
      this.#tables.set(name, next);
      this.#attach(name, next, act);
    }, signal);
    if (act.do.some(c => this.#dropsFiles(c))) this.#schedulePrivateFileSweep();
    return act;
  }

  nameOf(key: string, sees?: (of: AnyCollection, id: string) => boolean): string {
    for (const table of this.#tables.values()) {
      const of = table.of, field = of.shownAs, prefix = Object.values(of.key ?? {})[0]?.prefix;
      if (typeof field !== "string" || !prefix || !key.startsWith(prefix + ":") || (sees && !sees(of, key))) continue;
      const label = table.get(key)?.[field];
      if (typeof label === "string" && label) return label;
    }
    return this.#host.person?.id === key ? this.#host.person.name : key;
  }

  table(of: AnyCollection): Table {
    const table = this.#tables.get(of.id);
    if (!table) {
      const error = new Unopened(of.id);
      this.#work.report(of.id, error);
      throw error;
    }
    return table;
  }

  has(of: AnyCollection): boolean { return this.#tables.has(of.id); }
  knows(id: ActId): boolean { return this.#order.seen.has(id); }
  get known(): string { return this.#order.seen.toString(); }

  #publish(table: Table): void {
    const name = table.of.id;
    table.missing = id => [...this.#partial.get(name + "/" + id) ?? []].map(key => {
      const [act] = this.#order.blocked.get(key)!;
      const since = act.do.flatMap(parents).filter(this.#order.absent).map(one => this.#since.get(one)!).sort()[0]!;
      return { device: act.device, since };
    });
    this.#tables.set(name, table);
    this.#attach(name, table);
  }
  #held(): Seen {
    const held = new Seen();
    for (const file of this.log.files.values()) for (const run of file.holds.runs()) held.add(...run);
    return held;
  }
  #restore(acts: Act[]): void {
    const { personal, privateIds, erased } = this.#order;
    this.#order = Object.assign(new Order(), { personal, privateIds, erased });
    this.#partial.clear();
    this.#since.clear();
    this.#missing.clear();
    let shared: Act | undefined, mine: Act | undefined;
    for (const line of acts) for (const { act } of this.#order.take(line, true, this.#mark)) {
      if (act.after && this.#order.absent(act.after)) this.#missing.add(act.after);
      this.#missing.delete(act.act);
      this.#since.delete(act.act);
      if (!this.origin(act)) continue;
      if (this.privateAct(act.act)) { if (!mine || created(mine, act) < 0) mine = act; }
      else if (!shared || created(shared, act) < 0) shared = act;
    }
    this.log.shared.mine = shared?.act;
    this.log.personal.mine = mine?.act;
  }

  #pause = 1000;
  #again(): void {
    if (this.#work.hasTimer(RETRY_LOAD)) return;
    this.#work.after(this.#pause, RETRY_LOAD, () => this.#rebuild());
    this.#pause = Math.min(300_000, this.#pause * 4);
  }
  async prepareIndexRebuild(signal: AbortSignal) {
    const stale = () => new Refusal("stale", "the device indexes changed");
    const inspect = async (stop: AbortSignal) => {
      const known = this.known, files = new Map<string, string>(), names: string[] = [];
      const encoder = new TextEncoder();
      let bytes = 0;
      for (const [name, table] of this.#tables) {
        if (table.of.place === "device") continue;
        names.push(name);
        const path = this.#images.get(name)?.file;
        if (!path) continue;
        const prefix = "kernel/" + name + ".";
        if (!path.startsWith(prefix) || !/^[a-z0-9]{8}\.json$/.test(path.slice(prefix.length)) || path.startsWith("kernel/device.")) throw stale();
        const data = await this.#host.local.read(path);
        if (!data?.startsWith('{"rows":[')) throw stale();
        files.set(path, await this.#host.hash(data));
        bytes += encoder.encode(data).length;
        await this.#work.breathe();
        stop.throwIfAborted();
      }
      if (known !== this.known) throw stale();
      return { indexes: names.length, bytes, files, known, generation: JSON.stringify([names, [...files]]) };
    };
    const plan = await this.#work.do([IMAGES], "now", () => inspect(signal), signal);
    return { indexes: plan.indexes, bytes: plan.bytes, rebuild: async (stop: AbortSignal) => {
      stop.throwIfAborted();
      if (plan.known !== this.known) throw stale();
      const status = await this.check();
      if (status.unread.length || status.missing.length || status.unwritten) throw stale();
      let read = 0;
      await this.#rebuild({ stop, known: plan.known, approved: new Set(plan.files.keys()), verify: async acts => {
        const seen = new Seen();
        for (const act of acts) seen.add(...splitId(act.act));
        if (!this.#order.seen.within(seen) || (await inspect(stop)).generation !== plan.generation) throw stale();
        read = acts.length;
      } });
      return read;
    } };
  }

  async #rebuild(request?: { stop: AbortSignal; known: string; approved: ReadonlySet<string>; verify(acts: readonly Act[]): Promise<void> }): Promise<void> {
    await this.#work.do([IMAGES], "now", async () => {
      const acts: Act[] = this.#during = [];
      let failed = false;
      try {
        for await (const batch of this.log.all(() => { failed = true; })) {
          request?.stop.throwIfAborted();
          acts.push(...batch);
          await this.#work.breathe();
        }
      } finally { this.#during = undefined; }
      if (request) {
        await request.verify(acts);
        request.stop.throwIfAborted();
        if (failed || this.#late || this.#retry.size || this.log.waiting || request.known !== this.known) throw new Refusal("stale", "record replay is incomplete");
      }
      if (failed) return this.#again();
      if (this.#late) {
        if (!this.ready) this.#restore(acts);
        this.#order.repair(acts);
        for (const image of this.#images.values()) this.#obsolete.add(image.file);
        this.#images.clear();
      }
      const ready: Table[] = [];
      for (const [name, old] of this.#tables) if (old.of.place !== "device" && (request || this.#late || this.#retry.has(name))) {
        const table = new Table(old.of, this.#order, old.recovery);
        table.replay(acts);
        ready.push(table);
      }
      for (const table of ready) this.#publish(table);
      if (request) return this.#save(request.approved);
      this.#work.forget(RETRY_LOAD);
      this.#pause = 1000;
      this.#retry.clear();
      this.#late = false;
      this.keep();
    }, request?.stop);
  }

  load(of: AnyCollection, recovery?: Recovery): Promise<void> {
    if (this.has(of)) return Promise.resolve();
    return this.#work.do([IMAGES], "now", async () => {
      if (this.has(of)) return;
      const name = of.id, local = this.#host.local;
      if (of.place === "device") {
        const path = "kernel/device." + name, backupPath = "kernel/backup/device." + name, asidePath = "kernel/aside/device." + name;
        const files = await local.list("kernel");
        const listed = files.includes(path);
        let text: string | undefined, readFailed: unknown;
        if (listed) {
          try {
            text = await local.read(path);
            if (text === undefined) readFailed = new Error("missing listed file");
          }
          catch (error) { readFailed = error; }
        }
        let table: Table | undefined, reason: string | undefined;
        const deviceSettings = name === "config.device-settings";
        const empty = !deviceSettings && text !== undefined && /^[\0\s]*$/.test(text);
        if (readFailed !== undefined) {
          reason = `cannot be read: ${readFailed instanceof Error ? readFailed.message : String(readFailed)}`;
        } else if (text !== undefined && !empty) {
          try {
            table = Table.from(of, await this.#unwrapDevice(text), undefined, recovery);
          } catch (error) {
            reason = error instanceof Error && error.message === "checksum" ? "is cut or was changed" : "malformed device records";
          }
        }
        if (reason) {
          this.#deviceUnread.set(path, reason);
          if (readFailed !== undefined) this.#work.report(path, readFailed);
          else if (deviceSettings) this.#work.report(path, new Refusal("failed", `${path}: ${reason}`));
          if (text !== undefined) await writeWhole(local, asidePath, text).catch(error => this.#work.report(asidePath, error));
        }
        if (!table && (reason || files.includes(backupPath))) {
          try {
            const backupText = await local.read(backupPath);
            if (backupText !== undefined) {
              table = Table.from(of, await this.#unwrapDevice(backupText), undefined, recovery);
              if (!reason && !empty) {
                this.#deviceUnread.set(path, "missing primary file; recovered from backup");
                this.#work.report(path, new Refusal("failed", `${path}: recovered from backup`));
              }
            } else if (files.includes(backupPath)) throw new Error("missing listed backup");
          } catch (error) {
            this.#deviceUnread.set(backupPath, "cannot read the backup");
            this.#work.report(backupPath, error);
          }
        }
        if (deviceSettings && (readFailed !== undefined || !table && (listed || files.includes(backupPath)))) this.#unavailable.add(name);
        else this.#unavailable.delete(name);
        table ??= new Table(of, undefined, recovery);
        for (const [key, answer] of table.answers) this.deviceAnswers.set(key, answer);
        this.#publish(table);
        if (table.last) this.#n = Math.max(this.#n, table.last.n);
        return;
      }
      const image = this.#images.get(name);
      let table = new Table(of, this.#order, recovery), restored = false;
      if (image && image.print === table.print) try {
        const text = image.file ? await local.read(image.file) : "";
        if (text !== undefined) {
          if (text) table.overlay(text);
          if (image.delta) table.overlay(image.delta, true);
          for (let i = 0; i < image.since.length;) {
            const ids = image.since.slice(i), tail = await this.log.findAll(new Set(ids));
            if (ids.some(id => !tail.has(id))) throw new Error("missing image tail");
            for (const id of ids) {
              const act = tail.get(id)!;
              for (const c of act.do) if (c.in === name) table.fold(stampOf(act), c, this.#order.name(id) !== id);
            }
            i += ids.length;
          }
          restored = true;
        }
      } catch (error) { this.#work.report(image.file, error); }
      if (!restored) {
        if (image?.file) this.#obsolete.add(image.file);
        this.#images.delete(name);
        table = new Table(of, this.#order, recovery);
        const acts: Act[] = this.#during = [];
        try {
          for await (const batch of this.log.all(() => this.#retry.add(name))) {
            for (const act of batch) if (act.do.some(c => c.in === name)) acts.push(act);
            await this.#work.breathe();
          }
        } finally { this.#during = undefined; }
        table.replay(acts);
        if (this.#retry.has(name)) this.#again();
      }
      this.#publish(table);
    });
  }

  /** `isHeld` is asked when the turn comes: whoever holds the records again by then found them open and won't load them. */
  unload(of: AnyCollection, isHeld = () => false): Promise<void> {
    return this.#work.do([IMAGES], "now", async () => {
      const table = this.#tables.get(of.id), prior = this.#images.get(of.id);
      if (!table || isHeld()) return;
      if (of.place !== "device" && !this.#retry.has(of.id) && (!prior || table.dirty.size || prior.since.length)) {
        const file = this.#imageName(of.id);
        this.#images.set(of.id, { print: table.print, file, since: [] });
        const text = table.toText();
        this.#tables.delete(of.id);
        try { await writeWhole(this.#host.local, file, text); }
        catch (error) { this.#images.delete(of.id); throw error; }
        if (prior) this.#obsolete.add(prior.file);
      }
      this.#tables.delete(of.id);
      this.#attach(of.id, undefined);
    });
  }

  liveIndex<C extends AnyCollection>(of: C, index: LiveIndex<C>, signal: AbortSignal, publish: (act?: Act) => void): void {
    if (this.#indexes.has(of.id)) throw new Refusal("failed", "the collection already has a live index");
    const table = this.table(of);
    index.rebuild(table.all() as Iterable<Rec<C>>);
    this.#indexes.set(of.id, { table, index, dirty: new Set(), publish });
    signal.addEventListener("abort", () => this.#indexes.delete(of.id), { once: true });
  }
  live<C extends AnyCollection>(of: C, query: Query<Rec<C>>, show: (rows: readonly Rec<C>[], act: Act | undefined, change: Difference<string>) => void, signal: AbortSignal): void {
    if (signal.aborted) return;
    const live = new Live(query, show);
    const lives = this.#lives.get(of.id) ?? new Set();
    this.#lives.set(of.id, lives.add(live));
    signal.addEventListener("abort", () => { lives.delete(live); if (!lives.size) this.#lives.delete(of.id); }, { once: true });
    const table = this.#tables.get(of.id);
    if (table) { live.attach(table); this.#show(of.id, live); }
  }

  get watched(): number { return [...this.#lives.values()].reduce((sum, lives) => sum + lives.size, 0); }

  #attach(name: string, table: Table | undefined, act?: Act): void {
    const liveIndex = this.#indexes.get(name);
    if (liveIndex && table && liveIndex.table !== table) {
      liveIndex.table = table;
      liveIndex.dirty.clear();
      liveIndex.index.rebuild(table.all());
      liveIndex.publish(act);
    }
    for (const live of this.#lives.get(name) ?? []) { live.attach(table, act); this.#show(name, live); }
  }
  refresh(only?: string): void { for (const name of only ? [only] : this.#lives.keys()) this.#attach(name, this.#tables.get(name)); }
  #touch(name: string, id: string, act: Act): void {
    this.#indexes.get(name)?.dirty.add(id);
    for (const live of this.#lives.get(name) ?? []) { live.touch(id, act); this.#show(name, live); }
  }
  #show(name: string, live: Live): void {
    this.#work.frame(live, () => {
      void Promise.resolve().then(() => this.#lives.get(name)?.has(live) && live.show()).catch(error => {
        this.#lives.get(name)?.delete(live);
        this.#work.report(name, error);
      });
    });
  }

  keep(): void {
    if (this.#unsaved) return;
    this.#unsaved = true;
    this.#work.after(300_000, "kernel:save", () => void this.#work.once("kernel:save", "idle", () => this.#save(), [IMAGES]));
  }
  #imageName(name: string): string { return `kernel/${name}.${this.#host.random(8)}.json`; }
  async #save(replace?: ReadonlySet<string>): Promise<void> {
    this.#unsaved = false;
    this.#work.forget("kernel:save");
    await this.log.settle();
    if (!replace && !this.#redacting && this.#order.erased.size) {
      await this.#rewrite();
    }
    if (!replace) await this.log.tidy();
    if (this.log.waiting || this.#late) {
      if (replace) throw new Refusal("stale", "a write is pending");
      return;
    }
    const local = this.#host.local, order = this.#order, fresh = new Map<string, string | Table>();
    for (const [name, table] of this.#tables) {
      if (table.of.place === "device" || this.#retry.has(name)) continue;
      const image = this.#images.get(name);
      if (replace || !image || table.dirty.size > DELTA) {
        if (image) this.#obsolete.add(image.file);
        const file = table.rows.size ? this.#imageName(name) : "";
        this.#images.set(name, { print: table.print, file, since: [] });
        if (file) fresh.set(file, table.rows.size > DELTA ? table : table.toText());
        table.dirty.clear();
      } else if (table.dirty.size || image.since.length) {
        this.#images.set(name, { ...image, delta: table.toText(table.dirty), since: [] });
      }
    }
    const captured = [...this.log.captured], changes = this.log.changed;
    const file = (name: string): File => {
      const one = this.log.files.get(name);
      const entry: File = [name, one?.holds.toString() ?? null, one?.length ?? 0];
      if (one?.joined !== undefined) entry.push(one.joined);
      return entry;
    };
    if (changes.size > DELTA) {
      if (this.#catalog) this.#obsolete.add(this.#catalog);
      this.#catalog = this.#imageName("files");
      fresh.set(this.#catalog, JSON.stringify([...this.log.files.keys()].map(file)));
      changes.clear();
    }
    if (this.#indexed !== this.#privateIds.size || (!this.#index && this.#personalN)) {
      if (this.#index) this.#obsolete.add(this.#index);
      this.#index = this.#imageName("private");
      fresh.set(this.#index, JSON.stringify([...this.#privateIds]));
      this.#indexed = this.#privateIds.size;
    }
    const head: Head = {
      v: 1, owner: this.person, ...(this.log.linked && { author: this.log.linked }), device: this.device, began: this.#began, origins: this.log.origins.toString(), seen: this.known, n: this.#n, ...(this.log.shared.mine && { mine: this.log.shared.mine }),
      ...(this.#index && { personal: { owner: this.person, linked: this.#linked, groups: [...this.log.groups], acts: order.personal.toString(), ids: this.#index, n: this.#personalN, ...(this.log.personal.mine && { mine: this.log.personal.mine }) } }),
      ...(order.erased.size && { erased: [...order.erased], copyWork: { device: this.device, pending: [...this.#copyWork.keys()] } }),
      ...(this.#deferred.size && { pendingEraseFiles: [...this.log.files].flatMap(([name, file]) =>
        [...this.#deferred.keys()].some(id => file.holds.has(id)) ? [name] : []) }),
      missing: [...this.#missing], ...(this.#catalog && { catalog: this.#catalog }), files: [...changes].map(file), unread: [...this.log.unread], incoming: this.#incoming,
      since: [...this.#since], keys: [...this.keys], blocked: [...order.blocked.values()], skips: [...order.skipped], names: [...order.names], first: [...order.first],
      images: [...this.#images], more: this.#more(),
    };
    const text = JSON.stringify(head);
    const images = [...fresh].map(([name, rows]) => [name, typeof rows === "string" ? rows : rows.capture()] as const);
    try {
      for (const [name, rows] of images) await writeWhole(local, name, typeof rows === "string" ? rows : await rows.text(() => this.#host.clock.frame()));
      if (text !== this.#previous) await writeWhole(local, HEAD, text);
      this.#previous = text;
    } catch (error) {
      for (const [name, img] of this.#images) if (fresh.has(img.file)) this.#images.delete(name);
      if (fresh.has(this.#index)) { this.#index = ""; this.#indexed = 0; }
      if (this.#catalog && fresh.has(this.#catalog)) {
        this.#catalog = undefined;
        for (const name of this.log.files.keys()) changes.add(name);
      }
      throw error;
    } finally {
      for (const [, rows] of images) if (typeof rows !== "string") rows.release();
    }
    if (!replace) await this.log.retire(captured);
    for (const name of this.#obsolete) if (!replace || replace.has(name)) {
      if (name) await local.remove(name);
      this.#obsolete.delete(name);
    }
  }
  async saveNow(): Promise<void> { await this.#work.do([IMAGES], "now", () => this.#save()); }

  async history(of: AnyCollection, id: string): Promise<Act[]> {
    if (this.isErased(of.id, id)) return [];
    const acts: Act[] = [];
    for await (const batch of this.log.all()) for (const act of batch) if (act.do.some(c => c.in === of.id && c.id === id)) acts.push(act);
    return [...this.#order.replay(acts)].sort(this.#order.compare);
  }
  state(): string {
    return digest([...this.#tables].sort(([a], [b]) => a < b ? -1 : 1).map(([name, table]) => JSON.stringify([name, [...table.all()]])).join());
  }
  async #unwrapDevice(text: string): Promise<string> {
    const signed = /^([\s\S]+),"sum":"([0-9a-f]{20})"\}$/.exec(text);
    if (signed) {
      const body = signed[1]! + "}";
      if ((await this.#host.hash(body)).slice(0, 20) !== signed[2]) throw new Error("checksum");
      const parsed = JSON.parse(body) as { rows?: unknown; stamps?: unknown };
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.rows) || !Array.isArray(parsed.stamps)) throw new Error("malformed");
      return body;
    }
    const parsed = JSON.parse(text) as { rows?: unknown; stamps?: unknown };
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.rows) || !Array.isArray(parsed.stamps)) throw new Error("malformed");
    return text;
  }

  async health(): Promise<Health> {
    const { unread, missing, unwritten } = await this.check();
    const aside: Health["aside"] = [...unread, ...this.#deviceUnread].flatMap(([path, reason]) => {
      const why = reason.startsWith("not-allowed:") ? "not-allowed" : reason.includes("newer") ? "newer" : reason.includes("unrecognised") ? "not-ours" : reason.includes("cut") ? "altered" : "malformed";
      const mine = path.startsWith("private/");
      const lines = /invalid lines: ([0-9, ]+)/.exec(reason)?.[1]?.split(",").map(Number) ?? [0];
      const says = mine ? { en: "A private file needs attention on this device.", zh: "这台设备上有私密文件需要检查。" } : { en: reason, zh: "记录无法读取，已单独保留。" };
      return lines.map(line => ({ path: mine ? "private/log/" : path, ...(line && { line }), why, says }));
    });
    const absent = [...new Set(missing)].map(act => {
      const waiting = this.#order.waiting.get(act);
      const child = waiting && this.#order.blocked.get(waiting.values().next().value!)?.[0];
      const mine = this.#order.personal.hasWriter(act) || this.privateAct(child?.act);
      return { act: mine ? "private" : act, device: mine ? null : child?.device ?? null, waiting: waiting?.size ?? 0, since: this.#since.get(act) ?? when(this.#host.clock.now()) };
    });
    const [damaged, heldFiles] = await Promise.all([this.log.privacy.damagedFiles(), this.log.privacy.heldFiles()]);
    return { aside: [...aside, ...damaged], missing: absent, unwritten, held: [...this.log.held(), ...heldFiles] };
  }

  #dropsFiles(change: Act["do"][number]): boolean {
    const fields = this.#privateFileCols.get(change.in)?.fields;
    return !!fields && (change.set[GONE] === true || Object.keys(change.over ?? {}).some(path => fields.has(path.split("/", 1)[0]!)));
  }

  #schedulePrivateFileSweep(): void {
    if (this.#privateFileCols.size && !this.#stop.aborted) void this.#work.once("kernel:private-files", "idle", () => this.#sweepPrivateFiles());
  }

  #hasUnloadedPrivateWork(): boolean {
    if (this.#stop.aborted || !this.ready || this.#late || this.#pendingIds.size || this.log.personal.queue.length || this.log.personal.writing || this.#order.personal.gaps().length) return true;
    if (this.log.reported.some(([path]) => path.startsWith("private/")) || [...this.#partial.keys()].some(key => this.privateRecord(key.slice(key.indexOf("/") + 1)))) return true;
    for (const act of new Set([...this.#missing, ...this.#order.waiting.keys()])) {
      const waiting = this.#order.waiting.get(act), child = waiting && this.#order.blocked.get(waiting.values().next().value!)?.[0];
      if (this.#order.personal.hasWriter(act) || this.privateAct(child?.act)) return true;
    }
    return false;
  }

  async #inspectPrivateHistory(drop: (name: string, at: number) => void): Promise<boolean> {
    const checked = new Seen(), schemas = new Map<string, Table>();
    const values = new Map<string, Set<string>>(), edits = new Map<string, number>();
    const paths = [...this.log.files.keys()].filter(path => path.startsWith("private/log/"));
    for await (const [, acts] of this.log.look(paths)) {
      for (const act of acts) {
        if (!this.privateAct(act.act) || !this.#order.seen.has(act.act)) return false;
        checked.add(...splitId(act.act));
        for (const change of act.do) {
          if (change.redacted && this.#order.erased.get(targetKey(change)) === change.redacted.by) continue;
          const of = this.#schemas.get(change.in);
          if (!of) return false;
          let table = this.#tables.get(change.in) ?? schemas.get(change.in);
          if (!table) schemas.set(change.in, table = new Table(of, this.#order));
          const fields = this.#privateFileCols.get(change.in)?.fields;
          for (const [path, value] of Object.entries(change.set)) {
            if (!table.accepts(path, value)) return false;
            if (!fields?.has(path.split("/", 1)[0]!)) continue;
            const cell = (act: string) => JSON.stringify([this.#order.name(act), change.in, change.id, path]);
            const names = new Set<string>();
            collectFieldPath(fields, path, value, names);
            if (names.size) values.set(cell(act.act), names);
            for (const id of change.over?.[path] ?? []) {
              const key = cell(id), at = Date.parse(act.at);
              if (!Number.isFinite(at)) return false;
              edits.set(key, Math.max(edits.get(key) ?? 0, at));
            }
          }
        }
      }
      await this.#work.breathe();
      if (this.#stop.aborted) return false;
    }
    if (!this.#order.personal.within(checked)) return false;
    for (const [key, at] of edits) for (const name of values.get(key) ?? []) drop(name, at);
    return true;
  }

  async #sweepPrivateFiles(): Promise<void> {
    if (!this.#privateFileCols.size || this.#stop.aborted) return;
    await this.log.settle();
    if (this.#hasUnloadedPrivateWork()) return;
    const files = await this.log.privacy.candidates();
    if (!files.length) return;
    const loaded: AnyCollection[] = [];
    try {
      const revision = this.#privateRevision;
      const current = () => revision === this.#privateRevision && !this.#stop.aborted && !this.#pendingIds.size && !this.#late;
      const keep = new Set<string>(), dropped = new Map<string, FileRemoval>();
      const drop = (name: string, at: number, trash = false) => {
        const previous = dropped.get(name);
        dropped.set(name, { at: Math.max(previous?.at ?? 0, at), trash: trash || !!previous?.trash });
      };
      if (!await this.#inspectPrivateHistory(drop)) return;
      for (const { of, fields } of this.#privateFileCols.values()) {
        if (!this.has(of)) { await this.load(of); loaded.push(of); }
        const table = this.#tables.get(of.id);
        if (!table || this.#retry.has(of.id)) return;
        for (const row of table.rows.values()) {
          const at = this.#trashedAt(table, row);
          if (at === undefined) collectRowPrivateFiles(table, row, fields, keep);
          else {
            const refs = new Set<string>();
            collectRowPrivateFiles(table, row, fields, refs);
            for (const name of refs) drop(name, at, true);
          }
        }
      }
      if (!current() || this.#hasUnloadedPrivateWork()) return;
      const foreign = [...this.log.unread.values()].some(why => why.startsWith("not-allowed:"));
      await this.log.privacy.sweepFiles(files, { keep, dropped, foreign, current });
    } finally { for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id)); }
  }

  async check(): Promise<{ unread: [string, string][]; missing: string[]; unwritten: number }> {
    await this.look(undefined, true);
    const held = this.#held(), seen = this.#order.seen;
    const lost = [...seen.runs(), ...this.log.origins.runs()].filter(run => !held.covers(...run)).map(([writer, from, to]) => `${writer}:${from}-${to}`);
    const missing = [...new Set([...seen.gaps(), ...this.#missing, ...this.#order.waiting.keys(), ...lost])];
    return { unread: this.log.reported, missing, unwritten: this.log.waiting };
  }
}
