import { accessReads, localRights } from "../../contracts/access.ts";
import type { pagePrivacy } from "../../contracts/document.ts";
import { guardModule, transferGuard, type Guard } from "../../contracts/guard.ts";
import { refusals } from "../../contracts/split-moves.ts";
import {
  deviceRules, legacyShape, paneConfigShape, panes, places, applyLocalRules, vaultRules,
  type FileSection, type FolderEntry, type GlobRule, type PaneConfig, type PlaceEntry,
} from "../../contracts/split.ts";
import { digest, Refusal, type Act, type By, type Change, type Difference, type Eye, type Rec, type Speaker, type Stamp, type Tx } from "../../kernel/index.ts";
import type { SplitEngine } from "./engine.ts";
import { defaultPanes } from "./panes.ts";
import { CONFLICT_MARKER, lineToGlobRule } from "./rules.ts";

export const maintainerRefusal = {
  code: "forbidden",
  says: {
    zh: "只有维护者可以更改团队共用的分栏和规则。",
    en: "Only maintainers can change shared panes and rules.",
  },
} as const;
export const privateRefusal = {
  code: "private-in-vault",
  says: { zh: "只有确认可共享的路径才能保存到仓库。", en: "Only paths confirmed as shared can be saved in the vault." },
} as const;
export const sharedKey = (path: string) => "split:" + digest(path);
export const isKey = (id: string) => /^split:[0-9a-z]{20}$/.test(id);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const collections = [places, panes, vaultRules] as const;
type Shared = typeof collections[number];
type Place = Rec<typeof places>;
type Legacy = NonNullable<Rec<typeof vaultRules>["legacy"]>;
type Rules = Omit<Rec<typeof deviceRules>, "device" | "$">;
type Local = Pick<Rules, "patterns" | "hiddenExceptions" | "places" | "paneFolders">;
type Update = (base: Rules, saving?: Tx) => Rules;
type Staged = { keys: Set<string>; before: string | undefined; update: Update };
export interface PlaceWrite {
  section?: FileSection | null;
  kind?: PlaceEntry["kind"] | null;
  prior?: Place["prior"];
  alternatives?: Place["alternatives"];
  resolve?: readonly string[];
  retire?: true;
  clearLocal?: "kind" | "section";
}
export interface SharePlan {
  places?: ReadonlyMap<string, PlaceWrite>;
  panes?: { next: readonly PaneConfig[]; settle?: string; alternatives?: readonly PaneConfig[] };
  rules?: { patterns?: readonly GlobRule[]; hiddenExceptions?: readonly string[]; legacy?: Legacy; alternatives?: Rec<typeof vaultRules>["alternatives"] };
  history?: { zh: string; en: string };
  replacePlaces?: boolean;
  replacePaneFolders?: boolean;
  following?: boolean;
  skipLocal?: boolean;
  device?: boolean;
}

export function replaceMap<T>(old: Readonly<Record<string, T>>, next: Readonly<Record<string, T>>) {
  const patch: Record<string, T | null> = { ...next };
  for (const path of Object.keys(old)) if (!Object.hasOwn(next, path)) patch[path] = null;
  return patch;
}
export function mergePatterns(base: readonly GlobRule[], added: readonly GlobRule[], first = false) {
  const key = (r: GlobRule) => JSON.stringify([r.pattern, r.target, r.negated, r.foldersOnly]);
  const unique = new Map(added.map(r => [key(r), r]));
  for (const rule of base) unique.delete(key(rule));
  return first ? [...unique.values(), ...base] : [...base, ...unique.values()];
}
export const mergeLines = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])];
function split<T>(items: readonly T[], allows: (item: T) => boolean): [T[], T[]] {
  const shared: T[] = [], mine: T[] = [];
  for (const item of items) (allows(item) ? shared : mine).push(item);
  return [shared, mine];
}
function without(entry: PlaceEntry, field: "section" | "kind") {
  const left = { ...entry };
  delete left[field];
  return left.section || left.kind ? left : null;
}

export class ShareGate {
  readonly team: boolean;
  #accessReady = false;
  #guard: Guard | undefined;
  readonly #engine: SplitEngine;
  readonly #privacy: typeof pagePrivacy;
  readonly #staged = new Map<string, Staged>();
  readonly #pending: Update[] = [];
  #saving: Promise<unknown> | undefined;

  constructor(engine: SplitEngine, privacy: typeof pagePrivacy) {
    this.#engine = engine;
    this.#privacy = privacy;
    this.team = engine.context.workspace.kind !== "solo";
    if (this.team) {
      engine.context.defer(engine.context.items(accessReads, items => { this.#accessReady = items.some(item => item.module === "access" && !!item.code); }));
      engine.context.defer(engine.context.items(transferGuard, items => { this.#guard = items.find(item => item.module === guardModule.id)?.code; }));
    }
  }

  get waitingForRights(): boolean { return this.team && (!this.#accessReady || !this.#guard); }

  checkPath(target: string, source?: string, caller?: Speaker) {
    if (!this.team) return;
    const guard = this.#guard;
    const unknown = () => new Refusal("rights-unknown", refusals["rights-unknown"]);
    if (!guard || !this.#accessReady) throw unknown();
    const personal = (path: string) => {
      const file = guard.privacy(path), folder = guard.privacy(path + "/_");
      if (file === "unknown" || folder === "unknown") throw unknown();
      return file === "private" || folder === "private";
    };
    const to = personal(target), from = source !== undefined && personal(source);
    if (from && !to || (from || to) && caller?.by.agent && !this.#engine.context.look(caller).readPrivate()) {
      throw new Refusal("not-allowed-here", refusals["not-allowed-here"]);
    }
    if (!source && caller) {
      const may = guard.mayCreate?.(target, caller.by);
      if (!may) throw unknown();
      if (!may.yes) throw new Refusal(may.code, may.says);
    }
  }

  canManage(by: By): boolean {
    return !this.team || localRights(this.#engine.context, by).maintains;
  }

  requireMaintainer(by: By) {
    if (!this.canManage(by)) throw new Refusal(maintainerRefusal.code, maintainerRefusal.says);
  }

  isShared(raw: string, requireKnown = false): boolean {
    if (!this.team) return true;
    const path = raw.replaceAll("\\", "/").trim().replace(/^(?:(?:(?:record|audit):|!|\/)\s*)+/i, "").replace(/\/+$/, "").trim();
    if (!path || path.startsWith("#") || CONFLICT_MARKER.test(path)) return false;
    const workspace = this.#engine.context.workspace;
    const file = this.#privacy(workspace, path, this.#guard), folder = this.#privacy(workspace, path + "/_", this.#guard);
    if (file === "shared" && folder === "shared") return true;
    if (file === "private" || folder === "private") return false;
    if (requireKnown) throw new Refusal("privacy-unknown", {
      zh: "尚未确认共享范围，分栏和规则保持不变。",
      en: "Sharing rules are not known yet. Panes and rules have not changed.",
    });
    return false;
  }

  #line = (line: string, requireKnown = false) => {
    if (!this.team) return true;
    const parsed = lineToGlobRule(line);
    return parsed.ok && this.isShared(line, requireKnown) && this.isShared(parsed.rule.pattern, requireKnown);
  };
  #rule = (r: GlobRule) => this.isShared(r.pattern);
  #folder = (f: FolderEntry) => this.isShared(f.path);

  partitionDeviceRules(value: Local) {
    const assignments = split(Object.entries(value.places), ([p]) => this.isShared(p));
    const patterns = split(value.patterns, this.#rule), hidden = split(value.hiddenExceptions, this.#line);
    const folders = Object.entries(value.paneFolders).map(([key, items]) => [key, split(items, this.#folder)] as const);
    const part = (i: 0 | 1): Local => ({
      places: Object.fromEntries(assignments[i]), patterns: patterns[i], hiddenExceptions: hidden[i],
      paneFolders: Object.fromEntries(folders.flatMap(([id, p]) => p[i].length ? [[id, p[i]]] : [])),
    });
    return { shared: part(0), kept: part(1) };
  }

  #blocked(col: string, field: string, value: unknown): boolean {
    if (value == null) return false;
    const pane = (v: unknown) => {
      const parsed = paneConfigShape.check(v);
      return !parsed.ok || !parsed.value.folders.every(this.#folder);
    };
    const rules = (v: unknown) => !Array.isArray(v) || v.some(r => typeof r?.pattern !== "string" || !this.#rule(r));
    if (col === places.id) {
      if (field === "file") return typeof value !== "string" || !this.isShared(value);
      const origin = field === "prior" && (value as Place["prior"])?.origin;
      return !!origin && !isKey(origin);
    }
    if (col === panes.id) return field.startsWith("panes/") ? pane(value)
      : (field === "panes" || field === "alternatives") && (!Array.isArray(value) || value.some(pane));
    if (field === "patterns") return rules(value);
    if (field === "alternatives") return !Array.isArray(value) || value.some(rules);
    if (field === "legacy") {
      const parsed = legacyShape.check(value);
      return !parsed.ok || parsed.value.patterns.some(r => !this.#rule(r) || !!r.original && !this.isShared(r.original));
    }
    if (field === "hiddenExceptions") return !Array.isArray(value) || !value.every(line => this.#line(line));
    return field.startsWith("hiddenExceptions/") && (typeof value !== "string" || !this.#line(value));
  }

  #unsafeRecord(col: Shared, id: string, row: object | undefined) {
    if (!row) return true;
    if (col === places) {
      const { file } = row as Place;
      if (!file || id !== sharedKey(file)) return true;
    }
    return Object.entries(row).some(([key, value]) => this.#blocked(col.id, key, value));
  }

  readonly review = {
    look: async () => { await this.#saving; },
    checkUndo: async (act: Act, eye: Eye) => {
      if (act.via === "automatic") throw new Refusal("forbidden", { zh: "自动执行的变更不能撤销。", en: "Automatic changes cannot be undone." });
      if (!this.team) return;
      for (const change of act.do) {
        const col = collections.find(c => c.id === change.in);
        if (!col) continue;
        const parents = Object.values(change.over ?? {}).flatMap(ids => ids.length > 1 ? ids : []);
        if (change.set.$gone === true) parents.push(...change.seen);
        for (const parent of new Set(parents)) {
          if (this.#unsafeRecord(col, change.id, await eye.asOf(col, change.id, parent)))
            throw new Refusal(privateRefusal.code, privateRefusal.says);
        }
      }
    },
  };

  blockedRecord(col: Shared, id: string, row: object | undefined): boolean {
    return this.#unsafeRecord(col, id, row);
  }

  blockedField(col: Shared, id: string, before: object, field: string, value: unknown): boolean {
    if (value == null) return false;
    if (col === places) {
      if (field === "file") {
        if (typeof value !== "string" || !this.isShared(value) || sharedKey(value) !== id) return true;
      } else {
        const current = (before as Place).file;
        if (current != null && (typeof current !== "string" || !this.isShared(current) || sharedKey(current) !== id)) return true;
      }
    }
    return this.#blocked(col.id, field, value);
  }

  overlay(base: Rules) { return this.#pending.reduce((value, apply) => apply(value), base); }
  #save(tx: Tx, update: Update) {
    const before = this.#engine.ensureDeviceRules(tx), next = update(before, tx);
    tx.change(deviceRules, this.#engine.context.device, {
      places: replaceMap(before.places, next.places), paneFolders: replaceMap(before.paneFolders, next.paneFolders),
      patterns: next.patterns, hiddenExceptions: next.hiddenExceptions, history: next.history,
    });
  }
  drainPending(tx: Tx) {
    for (const update of this.#pending.splice(0)) this.#save(tx, update);
  }
  onSharedCommit(col: string, diff: Difference<string>, stamp: Stamp | undefined) {
    const ctx = this.#engine.context;
    if (!this.#staged.size || !stamp || stamp.device !== ctx.device) return;
    const touched = "all" in diff ? null : new Set([...diff.came, ...diff.changed, ...diff.went]);
    let added = false;
    for (const [key, entry] of this.#staged) {
      if (!key.startsWith(col + ":") || stamp.act === entry.before || touched && ![...entry.keys].every(id => touched.has(id))) continue;
      this.#staged.delete(key);
      this.#pending.push(entry.update);
      added = true;
    }
    if (!added) return;
    this.#engine.markDirty();
    this.#engine.notify("rules");
    this.#saving = ctx.work.run({ keys: ["split-local"], lane: "now", from: ctx.own }, async caller => { await caller.call(applyLocalRules, {}); });
  }

  share(tx: Tx, plan: SharePlan) {
    const base = this.#engine.readDeviceRules(tx), local: Record<string, PlaceEntry | null> = {};
    const pins: Record<string, FolderEntry[]> = {}, patterns: GlobRule[] = [], hidden: string[] = [];
    let witness: Shared | undefined;
    const keys = new Set<string>();
    const shareable = (path: string) => this.isShared(path, plan.following);
    const wrote = (of: Shared, id: string) => {
      if (!witness) this.requireMaintainer(tx.by);
      witness ??= of;
      if (of === witness) keys.add(id);
    };
    const revive = (of: Shared, id: string) => {
      const gone = tx.deleted(of, id);
      if (!gone) return false;
      tx.expect(gone.$.revision);
      tx.restore(of, id);
      return true;
    };
    const retire = new Set<string>(), live = new Set<string>(), origins = new Set<string>();
    if (plan.replacePlaces) for (const row of tx.all(places)) retire.add(row.path);
    for (const [path, write] of plan.places ?? []) {
      if (write.retire) { retire.add(path); continue; }
      const id = sharedKey(path), old = tx.get(places, id);
      if (!plan.device && tx.get(places, path)) retire.add(path);
      const own = base.places[path];
      if (plan.device || !shareable(path)) {
        const section = write.section === undefined ? own?.section : write.section;
        const kind = write.kind === undefined ? own?.kind : write.kind;
        local[path] = section || kind ? { ...(section && { section }), ...(kind && { kind }) } : null;
        if (old && !plan.device) retire.add(id);
        continue;
      }
      if (write.clearLocal && own) local[path] = without(own, write.clearLocal);
      const previous = plan.replacePlaces ? undefined : old;
      const section = write.section === undefined ? previous?.section ?? null : write.section;
      const kind = write.kind === undefined ? previous?.kind ?? null : write.kind;
      let prior = write.prior === undefined ? previous?.prior ?? null : write.prior;
      if (prior?.origin) {
        const { origin, choice, before } = prior;
        const file = isKey(origin) ? tx.get(places, origin)?.file : origin;
        prior = file && !shareable(file) ? { choice, before } : { choice, before, origin: isKey(origin) ? origin : sharedKey(origin) };
        if (prior.origin) origins.add(prior.origin);
      }
      if (!section && !kind && !prior) { retire.add(id); continue; }
      live.add(id);
      const alternatives = write.alternatives?.length ? write.alternatives : null;
      const patch = { section, kind, prior, alternatives, file: path };
      const rivals = old?.$.open.flatMap(r => r.is === "other-value" &&
        (write.resolve?.includes(r.field) || this.#blocked(places.id, r.field, r.value)) ? [r.field] : []) ?? [];
      if (old && !rivals.length && Object.entries(patch).every(([field, v]) => same(v, old[field as keyof Place]))) continue;
      if (!old && !revive(places, id)) {
        tx.create(places, { file: path, ...(section && { section }), ...(kind && { kind }), ...(prior && { prior }),
          ...(alternatives && { alternatives }) }, { key: id });
      } else {
        if (old) tx.expect(old.$.revision);
        for (const field of new Set(rivals)) tx.resolve(places, id, field, patch[field as keyof typeof patch], old!.$.revision);
        tx.change(places, id, patch);
      }
      wrote(places, id);
    }
    for (const id of retire) {
      const row = tx.get(places, id);
      if (!row || live.has(id)) continue;
      if (row.file) this.isShared(row.file, true);
      const keep = origins.has(id);
      if (!row.file && !row.kind && !row.section && !row.alternatives && (!row.prior || keep) && !row.$.open.length) continue;
      tx.expect(row.$.revision);
      for (const r of row.$.open) if (r.is === "other-value") tx.resolve(places, id, r.field, null, row.$.revision);
      tx.change(places, id, { file: null, section: null, kind: null, alternatives: null, ...(!keep && { prior: null }) });
      wrote(places, id);
    }

    const pin = (p: PaneConfig) => {
      const [folders, privatePins] = split(p.folders, f => shareable(f.path));
      if (privatePins.length) (pins[p.id] ??= []).push(...privatePins);
      return { ...p, folders };
    };
    const publicPanes = plan.panes?.next.map(pin);
    if (plan.panes && publicPanes) {
      const old = tx.get(panes, "default"), { settle, alternatives } = plan.panes;
      const other = (alternatives ?? old?.alternatives?.filter(p => settle !== "all" && p.id !== settle) ?? []).map(pin);
      const kept = other.length ? other : null;
      const rivals = old?.$.open.flatMap(r => r.is === "other-value" && (alternatives || settle === "all" ||
        r.field === "panes/" + settle || this.#blocked(panes.id, r.field, r.value)) ? [r.field] : []) ?? [];
      if (rivals.length || !same(old?.alternatives, kept) || !same(publicPanes, old?.panes ?? defaultPanes(this.#engine.context.workspace.kind, true))) {
        if (!old && !revive(panes, "default")) tx.create(panes, { panes: publicPanes, ...(kept && { alternatives: kept }) }, { key: "default" });
        else {
          if (old) tx.expect(old.$.revision);
          for (const field of new Set(rivals)) tx.resolve(panes, "default", field, field === "alternatives" ? kept
            : publicPanes.find(p => field === "panes/" + p.id) ?? null, old!.$.revision);
          tx.change(panes, "default", { panes: { remove: old?.panes ?? tx.deleted(panes, "default")!.panes, add: publicPanes, order: publicPanes }, alternatives: kept });
        }
        wrote(panes, "default");
      }
    }

    if (plan.rules) {
      const old = tx.get(vaultRules, "default"), rules = plan.rules;
      const select = (list: readonly GlobRule[]) => {
        const [shared, mine] = split(list, rule => shareable(rule.pattern));
        patterns.push(...mine);
        return shared;
      };
      const next = select(rules.patterns ?? old?.patterns ?? []);
      const [lines, mine] = split(rules.hiddenExceptions ?? old?.hiddenExceptions ?? [], line => this.#line(line, plan.following));
      hidden.push(...mine);
      const source = rules.legacy ?? old?.legacy;
      const kept = source?.patterns.flatMap(({ original, ...r }) => {
        if (!shareable(r.pattern)) { patterns.push(r); return []; }
        return [original && shareable(original) ? { ...r, original } : r];
      });
      const legacy = source && (kept?.length || old?.legacy) ? { source: source.source, patterns: kept ?? [] } : null;
      const groups = (rules.alternatives === undefined ? old?.alternatives : rules.alternatives)?.map(select).filter(g => g.length);
      const alternatives = groups?.length ? groups : null;
      const rivals = old?.$.open.flatMap(r => r.is === "other-value" ? [r.field] : []) ?? [];
      const fields = { patterns: next, legacy, alternatives };
      const changed = !same(old?.patterns ?? [], next) || !same(old?.legacy, legacy) || !same(old?.alternatives, alternatives);
      if (changed || !same(old?.hiddenExceptions ?? [], lines) || rivals.length) {
        if (!old && !revive(vaultRules, "default")) tx.create(vaultRules, { patterns: next, hiddenExceptions: lines,
          ...(legacy && { legacy }), ...(alternatives && { alternatives }) }, { key: "default" });
        else {
          if (old) tx.expect(old.$.revision);
          for (const field of new Set(rivals)) tx.resolve(vaultRules, "default", field, field.startsWith("hiddenExceptions/")
            ? lines.find(line => field === "hiddenExceptions/" + digest(line)) ?? null : fields[field as keyof typeof fields], old!.$.revision);
          tx.change(vaultRules, "default", { ...fields, hiddenExceptions: {
            remove: old?.hiddenExceptions ?? tx.deleted(vaultRules, "default")!.hiddenExceptions, add: lines, order: lines,
          } });
        }
        wrote(vaultRules, "default");
      }
    }

    const update: Update = (before, saving) => {
      const assignments = { ...before.places }, paneFolders = plan.replacePaneFolders ? {} as Record<string, readonly FolderEntry[]> : { ...before.paneFolders };
      for (const [path, entry] of Object.entries(local)) {
        if (entry) assignments[path] = plan.following ? { ...entry, ...assignments[path] } : entry;
        else delete assignments[path];
      }
      for (const [id, entries] of Object.entries(pins)) {
        const list = [...paneFolders[id] ?? [], ...entries];
        paneFolders[id] = [...new Map(list.map(f => [f.path.toLowerCase(), f])).values()];
      }
      return {
        places: assignments, paneFolders, patterns: mergePatterns(before.patterns, patterns, plan.following || !!plan.rules?.legacy),
        hiddenExceptions: mergeLines(before.hiddenExceptions, hidden),
        history: saving && plan.history ? this.#engine.pushDeviceHistory(saving, plan.history, before) : before.history,
      };
    };
    const key = witness && witness.id + ":" + [...keys].sort().join(",");
    if (key) this.#staged.delete(key);
    if (!plan.skipLocal && (Object.keys(local).length || patterns.length || hidden.length || Object.keys(pins).length || plan.replacePaneFolders)) {
      const next = update(base);
      if (!same(base.places, next.places) || !same(base.patterns, next.patterns) || !same(base.hiddenExceptions, next.hiddenExceptions) || !same(base.paneFolders, next.paneFolders)) {
        if (key && witness) this.#staged.set(key, { keys, before: this.#engine.context.newest(witness)?.act, update });
        else this.#save(tx, update);
      }
    }
    return { shared: !tx.device, publicPanes };
  }
}
