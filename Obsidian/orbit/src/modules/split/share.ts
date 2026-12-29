import type { pagePrivacy } from "../../contracts/document.ts";
import {
  deviceRules, legacyShape, paneConfigShape, panes, places, saveLocalRules, vaultRules,
  type DeviceHistoryEntry, type FileSection, type FolderEntry, type GlobRule, type PaneConfig, type PlaceEntry,
} from "../../contracts/split.ts";
import {
  digest, Refusal, shape,
  type Act, type Change, type Context, type Difference, type Eye, type Look, type Rec, type Stamp, type Tx,
} from "../../kernel/index.ts";
import { defaultPanes } from "./panes.ts";
import { CONFLICT_MARKER, lineToGlobRule } from "./rules.ts";

export const privateRefusal = {
  code: "private-in-vault",
  says: { zh: "只有确认可共享的路径才能保存到仓库。", en: "Only paths confirmed as shared can be saved in the vault." },
} as const;

export const sharedKey = (path: string) => "split:" + digest(path);
export const isKey = (id: string) => /^split:[0-9a-z]{20}$/.test(id);

export function cleanPath(raw: string): string {
  let s = raw.replaceAll("\\", "/").trim();
  for (;;) {
    const next = s.replace(/^(?:(?:record|audit):|!+|\/+)\s*/i, "");
    if (next === s) break;
    s = next;
  }
  return s.replace(/\/+$/g, "").trim();
}

export type LegacyPattern = GlobRule & { readonly original?: string };

export interface PlaceWrite {
  readonly section?: FileSection | null;
  readonly kind?: PlaceEntry["kind"] | null;
  readonly prior?: Rec<typeof places>["prior"];
  readonly alternatives?: readonly PlaceEntry[] | null;
  readonly resolve?: readonly ("section" | "kind" | "file" | "prior" | "alternatives")[];
  readonly retire?: true;
  readonly clearLocal?: readonly ("section" | "kind")[];
}

export interface SharePlan {
  readonly places?: ReadonlyMap<string, PlaceWrite>;
  readonly replacePlaces?: boolean;
  readonly panes?: {
    readonly next: readonly PaneConfig[];
    readonly settle?: string;
    readonly alternatives?: readonly PaneConfig[];
    readonly dropAlternatives?: boolean;
  };
  readonly rules?: {
    readonly patterns?: readonly GlobRule[];
    readonly hiddenExceptions?: readonly string[];
    readonly legacy?: { readonly source: string; readonly patterns: readonly LegacyPattern[] } | null;
    readonly alternatives?: readonly (readonly GlobRule[])[] | null;
    readonly resolveRivals?: boolean;
  };
  readonly history?: { readonly zh: string; readonly en: string };
  readonly keepExistingPlaces?: boolean;
  readonly prependPatterns?: boolean;
  readonly replacePaneFolders?: boolean;
  readonly skipLocal?: boolean;
}

export interface LocalDelta {
  readonly places?: Readonly<Record<string, PlaceEntry | null>>;
  readonly keepExistingPlaces?: boolean;
  readonly patterns?: readonly GlobRule[];
  readonly prependPatterns?: boolean;
  readonly hiddenExceptions?: readonly string[];
  readonly paneFolders?: Readonly<Record<string, readonly FolderEntry[] | null>>;
  readonly replacePaneFolders?: boolean;
  readonly history?: { readonly zh: string; readonly en: string };
}

type DeviceRulesValue = Omit<Rec<typeof deviceRules>, "device" | "$">;
const emptyDeviceRules = shape(deviceRules.fields).empty;
const ruleKey = (r: GlobRule) => JSON.stringify([r.pattern, r.target, r.negated, r.foldersOnly]);
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function mergeFolders(existing: readonly FolderEntry[], incoming: readonly FolderEntry[]): FolderEntry[] {
  const seen = new Set(existing.map(f => f.path.toLowerCase()));
  return [...existing, ...incoming.filter(f => !seen.has(f.path.toLowerCase()))];
}

export function mergePatterns(existing: readonly GlobRule[], incoming: readonly GlobRule[], prepend = false): GlobRule[] {
  const seen = new Set(existing.map(ruleKey));
  const added = incoming.filter(r => {
    const k = ruleKey(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return prepend ? [...added, ...existing] : [...existing, ...added];
}

export function mergeLines(existing: readonly string[], incoming: readonly string[]): string[] {
  const seen = new Set(existing);
  return [...existing, ...incoming.filter(line => !seen.has(line))];
}

function applyDeltaToValue(base: DeviceRulesValue, delta: LocalDelta): DeviceRulesValue {
  let nextPlaces = base.places;
  if (delta.places) {
    const copy: Record<string, PlaceEntry> = { ...base.places };
    for (const [path, entry] of Object.entries(delta.places)) {
      if (entry === null) delete copy[path];
      else if (delta.keepExistingPlaces && copy[path]) {
        copy[path] = { ...entry, ...copy[path] };
      } else copy[path] = entry;
    }
    nextPlaces = copy;
  }
  const nextPatterns = delta.patterns?.length ? mergePatterns(base.patterns, delta.patterns, delta.prependPatterns) : base.patterns;
  const nextHidden = delta.hiddenExceptions?.length ? mergeLines(base.hiddenExceptions, delta.hiddenExceptions) : base.hiddenExceptions;
  let nextPaneFolders = base.paneFolders;
  if (delta.paneFolders) {
    const copy: Record<string, readonly FolderEntry[]> = delta.replacePaneFolders ? {} : { ...base.paneFolders };
    if (delta.replacePaneFolders) {
      for (const [id, list] of Object.entries(delta.paneFolders)) {
        if (list?.length) copy[id] = list;
      }
    } else {
      for (const [id, list] of Object.entries(delta.paneFolders)) {
        if (list === null) delete copy[id];
        else if (list.length) copy[id] = mergeFolders(copy[id] ?? [], list);
      }
    }
    nextPaneFolders = copy;
  }
  return {
    places: nextPlaces,
    patterns: nextPatterns,
    hiddenExceptions: nextHidden,
    paneFolders: nextPaneFolders,
    history: base.history,
  };
}

function hasEffectiveDelta(base: DeviceRulesValue, delta: LocalDelta): boolean {
  const after = applyDeltaToValue(base, delta);
  return !sameJson(base.places, after.places)
    || !sameJson(base.patterns, after.patterns)
    || !sameJson(base.hiddenExceptions, after.hiddenExceptions)
    || !sameJson(base.paneFolders, after.paneFolders);
}

interface StagedLocal {
  readonly id: number;
  readonly keysByCol: ReadonlyMap<string, ReadonlySet<string>>;
  readonly beforeAct: ReadonlyMap<string, string | undefined>;
  readonly fingerprint: string;
  readonly delta: LocalDelta;
}

export class ShareGate {
  readonly team: boolean;
  readonly #context: Context;
  readonly #privacy: typeof pagePrivacy;
  readonly #pushHistory: (tx: Tx, summary: { readonly zh: string; readonly en: string }, before: DeviceRulesValue) => readonly DeviceHistoryEntry[];
  readonly #onLocalPending: () => void;
  readonly #staged: StagedLocal[] = [];
  readonly #pending: { readonly id: number; readonly delta: LocalDelta }[] = [];
  #seq = 0;

  constructor(
    context: Context,
    privacy: typeof pagePrivacy,
    pushHistory: (tx: Tx, summary: { readonly zh: string; readonly en: string }, before: DeviceRulesValue) => readonly DeviceHistoryEntry[],
    onLocalPending: () => void,
  ) {
    this.#context = context;
    this.#privacy = privacy;
    this.#pushHistory = pushHistory;
    this.#onLocalPending = onLocalPending;
    this.team = context.workspace?.kind !== "solo";
  }

  isShared(raw: string): boolean {
    if (!this.team) return true;
    const workspace = this.#context.workspace;
    if (!workspace) return false;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#") || CONFLICT_MARKER.test(trimmed)) return false;
    const clean = cleanPath(trimmed);
    if (!clean) return false;
    return this.#privacy(workspace, clean) === "shared"
      && this.#privacy(workspace, clean + "/_") === "shared";
  }

  isSharedHidden(line: string): boolean {
    if (!this.team) return true;
    const parsed = lineToGlobRule(line);
    return parsed.ok && this.isShared(line) && this.isShared(parsed.rule.pattern);
  }

  key(path: string): string {
    return sharedKey(path);
  }

  #paneHasPrivate(value: unknown): boolean {
    const parsed = paneConfigShape.check(value);
    return !parsed.ok || parsed.value.folders.some(f => !this.isShared(f.path));
  }

  #panesHavePrivate(value: unknown): boolean {
    return !Array.isArray(value) || value.some(p => this.#paneHasPrivate(p));
  }

  #rulesHavePrivate(value: unknown): boolean {
    return !Array.isArray(value) || value.some(r => !r || typeof r !== "object" || typeof (r as GlobRule).pattern !== "string" || !this.isShared((r as GlobRule).pattern));
  }

  #legacyHasPrivate(value: unknown): boolean {
    const parsed = legacyShape.check(value);
    if (!parsed.ok) return true;
    return parsed.value.patterns.some(r => !this.isShared(r.pattern) || (r.original !== undefined && !this.isShared(r.original)));
  }

  #alternativesHavePrivate(value: unknown): boolean {
    return !Array.isArray(value) || value.some(group => this.#rulesHavePrivate(group));
  }

  #recordHasPrivate(colId: string, row: Record<string, unknown>): boolean {
    if (colId === places.id) {
      const id = String(row.path ?? "");
      const file = row.file as string | undefined;
      const live = Boolean(file || row.section || row.kind || row.prior || row.alternatives);
      if (!live) return false;
      if (!isKey(id)) return true;
      const prior = row.prior as { origin?: string } | undefined;
      if (prior?.origin && !isKey(prior.origin) && !this.isShared(prior.origin)) return true;
      return typeof file !== "string" || !this.isShared(file) || sharedKey(file) !== id;
    }
    if (colId === panes.id) {
      return this.#panesHavePrivate(row.panes)
        || (row.alternatives !== undefined && this.#panesHavePrivate(row.alternatives));
    }
    if (colId === vaultRules.id) {
      const hidden = (row.hiddenExceptions as readonly string[] | undefined) ?? [];
      return this.#rulesHavePrivate(row.patterns ?? [])
        || hidden.some(line => !this.isSharedHidden(line))
        || (row.legacy !== undefined && this.#legacyHasPrivate(row.legacy))
        || (row.alternatives !== undefined && this.#alternativesHavePrivate(row.alternatives));
    }
    return false;
  }

  needsReconcile(look: Look): boolean {
    if (!this.team) return false;
    for (const row of look.all(places)) {
      const live = row.file != null || row.section != null || row.kind != null || row.prior != null || row.alternatives != null || row.$.open.length > 0;
      if (!live) continue;
      if (!isKey(row.path)) return true;
      if (row.file && !this.isShared(row.file)) return true;
      if (row.prior?.origin && (!isKey(row.prior.origin) || (() => { const f = look.get(places, row.prior!.origin!)?.file; return f != null && !this.isShared(f); })())) return true;
      if (row.$.open.some(o => o.is === "other-value" && o.field === "file" && typeof o.value === "string" && !this.isShared(o.value))) return true;
    }
    const paneRow = look.get(panes, "default");
    if (paneRow) {
      if (this.#recordHasPrivate(panes.id, paneRow as unknown as Record<string, unknown>)) return true;
      if (paneRow.$.open.some(o => o.is === "other-value" && (o.field.startsWith("panes/") ? this.#paneHasPrivate(o.value) : o.field === "alternatives" && this.#panesHavePrivate(o.value)))) return true;
    }
    const ruleRow = look.get(vaultRules, "default");
    if (ruleRow) {
      if (this.#recordHasPrivate(vaultRules.id, ruleRow as unknown as Record<string, unknown>)) return true;
      if (ruleRow.$.open.some(o => o.is === "other-value" && (
        o.field === "patterns" && this.#rulesHavePrivate(o.value)
        || o.field === "legacy" && this.#legacyHasPrivate(o.value)
        || o.field === "alternatives" && this.#alternativesHavePrivate(o.value)
        || o.field.startsWith("hiddenExceptions/") && (typeof o.value !== "string" || !this.isSharedHidden(o.value))
      ))) return true;
    }
    return false;
  }

  partitionDeviceRules(dRec: DeviceRulesValue) {
    const sharedPlaces: Record<string, PlaceEntry> = {}, keptPlaces: Record<string, PlaceEntry> = {};
    for (const [path, entry] of Object.entries(dRec.places)) {
      if (this.isShared(path)) sharedPlaces[path] = entry;
      else keptPlaces[path] = entry;
    }
    const sharedPatterns = dRec.patterns.filter(r => this.isShared(r.pattern));
    const keptPatterns = dRec.patterns.filter(r => !this.isShared(r.pattern));
    const sharedHidden = dRec.hiddenExceptions.filter(l => this.isSharedHidden(l));
    const keptHidden = dRec.hiddenExceptions.filter(l => !this.isSharedHidden(l));
    const sharedPaneFolders: Record<string, FolderEntry[]> = {}, keptPaneFolders: Record<string, FolderEntry[]> = {};
    for (const [paneId, folders] of Object.entries(dRec.paneFolders)) {
      const s = folders.filter(f => this.isShared(f.path));
      const k = folders.filter(f => !this.isShared(f.path));
      if (s.length) sharedPaneFolders[paneId] = s;
      if (k.length) keptPaneFolders[paneId] = k;
    }
    return {
      shared: { places: sharedPlaces, patterns: sharedPatterns, hiddenExceptions: sharedHidden, paneFolders: sharedPaneFolders },
      kept: { places: keptPlaces, patterns: keptPatterns, hiddenExceptions: keptHidden, paneFolders: keptPaneFolders },
    };
  }

  overlay(base: DeviceRulesValue): DeviceRulesValue {
    let cur = base;
    for (const item of this.#pending) cur = applyDeltaToValue(cur, item.delta);
    return cur;
  }

  applyLocal(tx: Tx, delta: LocalDelta): void {
    const device = this.#context.device;
    const existing = tx.get(deviceRules, device);
    const base: DeviceRulesValue = existing ?? emptyDeviceRules;
    const next = applyDeltaToValue(base, delta);
    if (!hasEffectiveDelta(base, delta)) return;
    if (!existing) tx.create(deviceRules, emptyDeviceRules, { key: device });
    const patch: Record<string, unknown> = {};
    if (!sameJson(base.places, next.places)) {
      const p: Record<string, PlaceEntry | null> = { ...next.places };
      for (const key of Object.keys(base.places)) if (!Object.hasOwn(next.places, key)) p[key] = null;
      patch.places = p;
    }
    if (!sameJson(base.patterns, next.patterns)) patch.patterns = next.patterns;
    if (!sameJson(base.hiddenExceptions, next.hiddenExceptions)) patch.hiddenExceptions = next.hiddenExceptions;
    if (!sameJson(base.paneFolders, next.paneFolders)) {
      const p: Record<string, readonly FolderEntry[] | null> = { ...next.paneFolders };
      for (const key of Object.keys(base.paneFolders)) if (!Object.hasOwn(next.paneFolders, key)) p[key] = null;
      patch.paneFolders = p;
    }
    if (delta.history) patch.history = this.#pushHistory(tx, delta.history, base);
    tx.change(deviceRules, device, patch);
  }

  drainPending(tx: Tx): void {
    if (!this.#pending.length) return;
    const items = this.#pending.splice(0);
    for (const item of items) this.applyLocal(tx, item.delta);
  }

  onSharedCommit(colId: string, change: Difference<string>, stamp: Stamp | undefined): void {
    if (!this.#staged.length || !stamp || stamp.device !== this.#context.device) return;
    const touched = "all" in change ? null : new Set([...change.came, ...change.changed, ...change.went].map(String));
    const matched: StagedLocal[] = [];
    for (let i = 0; i < this.#staged.length; ) {
      const entry = this.#staged[i]!;
      const expected = entry.keysByCol.get(colId);
      if (expected && stamp.act !== entry.beforeAct.get(colId) && (!touched || [...expected].every(id => touched.has(id)))) {
        matched.push(entry);
        this.#staged.splice(i, 1);
      } else {
        i++;
      }
    }
    if (!matched.length) return;
    for (const item of matched) this.#pending.push({ id: item.id, delta: item.delta });
    this.#onLocalPending();
    void this.#context.work.run({ keys: ["split-local"], lane: "now", from: this.#context.own }, async caller => {
      await caller.call(saveLocalRules, {});
    });
  }

  checkUndo = async (act: Act, eye: Eye): Promise<void> => {
    if (act.via === "automatic") {
      throw new Refusal("forbidden", {
        zh: "自动执行的变更不能撤销。",
        en: "Automatic changes cannot be undone.",
      });
    }
    if (!this.team) return;
    for (const change of act.do) {
      const col = change.in === places.id ? places : change.in === panes.id ? panes : change.in === vaultRules.id ? vaultRules : undefined;
      if (!col) continue;
      const parentsToCheck = new Set<string>();
      for (const parents of Object.values(change.over ?? {})) {
        if (parents.length > 1) for (const parent of parents) parentsToCheck.add(parent);
      }
      if (change.set.$gone === true) {
        for (const parent of change.seen) parentsToCheck.add(parent);
      }
      for (const parent of parentsToCheck) {
        const prior = await eye.asOf(col as never, change.id as never, parent);
        if (!prior || this.#recordHasPrivate(col.id, prior as unknown as Record<string, unknown>)) {
          throw new Refusal(privateRefusal.code, privateRefusal.says);
        }
      }
    }
  };

  blockedChange(change: Change): boolean {
    if (!this.team) return false;
    const col = change.in === places.id ? places : change.in === panes.id ? panes : change.in === vaultRules.id ? vaultRules : undefined;
    if (!col) return false;
    if (Object.hasOwn(change.set, "$gone")) {
      if (change.set.$gone === true && Object.entries(change.set).every(([k, v]) => k === "$gone" || v === null)) return false;
      if (change.set.$gone === null) {
        const live = this.#context.get(col as never, change.id as never) ?? this.#context.deleted(col as never, change.id as never);
        return !live || this.#recordHasPrivate(col.id, live as unknown as Record<string, unknown>);
      }
    } else if (Object.values(change.set).every(value => value === null)) {
      return false;
    }
    if (change.in === places.id) {
      if (!isKey(change.id)) return true;
      const prior = change.set.prior as { origin?: string } | null | undefined;
      if (prior?.origin && !isKey(prior.origin) && !this.isShared(prior.origin)) return true;
      const file = change.set.file ?? this.#context.get(places, change.id)?.file;
      return typeof file !== "string" || !this.isShared(file) || sharedKey(file) !== change.id;
    }
    for (const [field, value] of Object.entries(change.set)) {
      if (!value || field.startsWith("$")) continue;
      if (change.in === panes.id) {
        if (field.startsWith("panes/") && this.#paneHasPrivate(value)) return true;
        if (field === "alternatives" && this.#panesHavePrivate(value)) return true;
      }
      if (change.in === vaultRules.id) {
        if (field.startsWith("hiddenExceptions/") && (typeof value !== "string" || !this.isSharedHidden(value))) return true;
        if (field === "patterns" && this.#rulesHavePrivate(value)) return true;
        if (field === "legacy" && this.#legacyHasPrivate(value)) return true;
        if (field === "alternatives" && this.#alternativesHavePrivate(value)) return true;
      }
    }
    return false;
  }

  share(tx: Tx, plan: SharePlan): { readonly shared: boolean } {
    const currentDevice = this.overlay(tx.get(deviceRules, this.#context.device) ?? emptyDeviceRules);
    const sharedWrites: (() => void)[] = [];
    const keysByCol = new Map<string, Set<string>>();
    const markKey = (colId: string, id: string) => {
      let set = keysByCol.get(colId);
      if (!set) { set = new Set(); keysByCol.set(colId, set); }
      set.add(id);
    };

    const localPlaces: Record<string, PlaceEntry | null> = {};
    const localPatterns: GlobRule[] = [];
    const localHidden: string[] = [];
    let localPaneFolders: Record<string, readonly FolderEntry[] | null> | undefined;

    if (plan.places || plan.replacePlaces) {
      const liveTargets = new Set<string>(), origins = new Set<string>();
      const retireRows = new Set<string>();

      if (plan.replacePlaces) {
        for (const row of [...tx.all(places)]) {
          const logical = row.file ?? row.path;
          if (!plan.places?.has(logical) || (this.team && !isKey(row.path))) retireRows.add(row.path);
        }
      }

      for (const [rawKey, write] of plan.places ?? []) {
        if (write.retire) {
          retireRows.add(rawKey);
          continue;
        }
        const path = rawKey;
        if (this.isShared(path)) {
          const id = this.key(path);
          if (path !== id && tx.get(places, path)) retireRows.add(path);
          const old = tx.get(places, id);
          const nextSection = write.section === undefined ? (plan.replacePlaces ? undefined : old?.section) : (write.section ?? undefined);
          const nextKind = write.kind === undefined ? (plan.replacePlaces ? undefined : old?.kind) : (write.kind ?? undefined);

          let prior = write.prior === undefined ? (plan.replacePlaces ? null : old?.prior ?? null) : write.prior;
          if (this.team && prior?.origin) {
            if (isKey(prior.origin)) {
              const originFile = tx.get(places, prior.origin)?.file;
              if (originFile != null && !this.isShared(originFile)) prior = { choice: prior.choice, before: prior.before };
            } else if (this.isShared(prior.origin)) {
              prior = { choice: prior.choice, before: prior.before, origin: sharedKey(prior.origin) };
            } else {
              prior = { choice: prior.choice, before: prior.before };
            }
          }

          if (write.clearLocal?.length && currentDevice.places[path]) {
            const existingLocal = currentDevice.places[path]!;
            const nextLocalSection = write.clearLocal.includes("section") ? undefined : existingLocal.section;
            const nextLocalKind = write.clearLocal.includes("kind") ? undefined : existingLocal.kind;
            localPlaces[path] = nextLocalSection || nextLocalKind
              ? { ...(nextLocalSection ? { section: nextLocalSection } : {}), ...(nextLocalKind ? { kind: nextLocalKind } : {}) }
              : null;
          }

          if (prior?.origin) origins.add(prior.origin);
          if (!nextSection && !nextKind && !prior) {
            if (old) retireRows.add(id);
            continue;
          }

          liveTargets.add(id);
          const nextAlts = write.alternatives === undefined ? null : (write.alternatives?.length ? write.alternatives : null);

          if (!old) {
            const payload = {
              file: path,
              ...(nextSection ? { section: nextSection } : {}),
              ...(nextKind ? { kind: nextKind } : {}),
              ...(prior ? { prior } : {}),
              ...(nextAlts ? { alternatives: nextAlts } : {}),
            };
            sharedWrites.push(() => {
              const gone = tx.deleted(places, id);
              if (!gone) tx.create(places, payload, { key: id });
              else {
                tx.expect(gone.$.revision);
                tx.restore(places, id);
                tx.change(places, id, { file: path, section: nextSection ?? null, kind: nextKind ?? null, prior, alternatives: nextAlts });
              }
            });
            markKey(places.id, id);
          } else {
            const resolveFields = new Set<string>(write.resolve ?? []);
            for (const rival of old.$.open) {
              if (rival.is !== "other-value") continue;
              if (rival.field === "file" && typeof rival.value === "string" && !this.isShared(rival.value)) resolveFields.add("file");
              if (rival.field === "prior") {
                const origin = (rival.value as { origin?: string } | null)?.origin;
                if (origin && !isKey(origin) && !this.isShared(origin)) resolveFields.add("prior");
              }
            }
            const rivalsToResolve = new Set<string>();
            for (const rival of old.$.open) {
              if (rival.is === "other-value" && resolveFields.has(rival.field)) rivalsToResolve.add(rival.field);
            }
            const changed = old.file !== path
              || old.section !== nextSection
              || old.kind !== nextKind
              || !sameJson(old.prior ?? null, prior)
              || !sameJson(old.alternatives ?? null, nextAlts)
              || rivalsToResolve.size > 0;
            if (changed) {
              sharedWrites.push(() => {
                tx.expect(old.$.revision);
                for (const field of rivalsToResolve) {
                  const val = field === "file" ? path
                    : field === "section" ? (nextSection ?? null)
                    : field === "kind" ? (nextKind ?? null)
                    : field === "prior" ? prior
                    : nextAlts;
                  tx.resolve(places, id, field as never, val as never, old.$.revision);
                }
                const patch: Record<string, unknown> = {};
                if (old.file !== path) patch.file = path;
                if (old.section !== nextSection) patch.section = nextSection ?? null;
                if (old.kind !== nextKind) patch.kind = nextKind ?? null;
                if (!sameJson(old.prior ?? null, prior)) patch.prior = prior;
                if (!sameJson(old.alternatives ?? null, nextAlts)) patch.alternatives = nextAlts;
                if (Object.keys(patch).length) tx.change(places, id, patch);
              });
              markKey(places.id, id);
            }
          }
        } else {
          const existingLocal = currentDevice.places[path];
          const nextSection = write.section === undefined ? existingLocal?.section : (write.section ?? undefined);
          const nextKind = write.kind === undefined ? existingLocal?.kind : (write.kind ?? undefined);
          localPlaces[path] = nextSection || nextKind
            ? { ...(nextSection ? { section: nextSection } : {}), ...(nextKind ? { kind: nextKind } : {}) }
            : null;
          if (tx.get(places, sharedKey(path))) retireRows.add(sharedKey(path));
          if (tx.get(places, path)) retireRows.add(path);
        }
      }

      for (const rowId of retireRows) {
        if (liveTargets.has(rowId)) continue;
        const row = tx.get(places, rowId);
        if (!row) continue;
        const live = row.file != null || row.section != null || row.kind != null || row.prior != null || row.alternatives != null || row.$.open.length > 0;
        if (!live) continue;
        sharedWrites.push(() => {
          tx.expect(row.$.revision);
          const seenFields = new Set<string>();
          for (const rival of row.$.open) {
            if (rival.is === "other-value" && !seenFields.has(rival.field)) {
              seenFields.add(rival.field);
              tx.resolve(places, row.path, rival.field as never, null as never, row.$.revision);
            }
          }
          const patch: Record<string, null> = {};
          if (row.file != null) patch.file = null;
          if (row.section != null) patch.section = null;
          if (row.kind != null) patch.kind = null;
          if (row.prior && !origins.has(rowId)) patch.prior = null;
          if (row.alternatives != null) patch.alternatives = null;
          if (Object.keys(patch).length) tx.change(places, row.path, patch);
        });
        markKey(places.id, row.path);
      }
    }

    if (plan.panes) {
      const old = tx.get(panes, "default");
      const sharedPanes = plan.panes.next.map(p => ({ ...p, folders: p.folders.filter(f => this.isShared(f.path)) }));
      const paneLocal: Record<string, readonly FolderEntry[] | null> = {};
      for (const p of plan.panes.next) {
        const mine = p.folders.filter(f => !this.isShared(f.path));
        if (plan.replacePaneFolders) paneLocal[p.id] = mine.length ? mine : null;
        else if (mine.length) paneLocal[p.id] = mine;
      }
      if (plan.replacePaneFolders) {
        for (const oldId of Object.keys(currentDevice.paneFolders)) {
          if (!Object.hasOwn(paneLocal, oldId)) paneLocal[oldId] = null;
        }
      }
      if (Object.keys(paneLocal).length) localPaneFolders = paneLocal;

      const rawAlts = plan.panes.dropAlternatives
        ? []
        : (plan.panes.alternatives ?? old?.alternatives?.filter(p => plan.panes!.settle !== "all" && p.id !== plan.panes!.settle) ?? []);
      const cleanAlts = rawAlts.map(p => ({ ...p, folders: p.folders.filter(f => this.isShared(f.path)) }));

      if (!old) {
        const defaults = defaultPanes(this.#context.workspace.kind, true);
        if (!this.team || !sameJson(sharedPanes, defaults)) {
          sharedWrites.push(() => { tx.create(panes, { panes: sharedPanes }, { key: "default" }); });
          markKey(panes.id, "default");
        }
      } else {
        const resolveFields = new Set<string>();
        for (const rival of old.$.open) {
          if (rival.is !== "other-value") continue;
          if (rival.field.startsWith("panes/")) {
            const id = rival.field.slice("panes/".length);
            if (plan.panes.dropAlternatives || plan.panes.alternatives !== undefined || plan.panes.settle === "all" || id === plan.panes.settle || this.#paneHasPrivate(rival.value)) {
              resolveFields.add(rival.field);
            }
          } else if (rival.field === "alternatives") {
            if (plan.panes.dropAlternatives || plan.panes.alternatives !== undefined || plan.panes.settle === "all" || this.#panesHavePrivate(rival.value)) {
              resolveFields.add(rival.field);
            }
          }
        }
        const changed = !sameJson(old.panes, sharedPanes)
          || !sameJson(old.alternatives ?? [], cleanAlts)
          || resolveFields.size > 0;
        if (changed) {
          const remove = old.panes.filter(p => !sharedPanes.some(n => n.id === p.id));
          sharedWrites.push(() => {
            tx.expect(old.$.revision);
            for (const field of resolveFields) {
              if (field === "alternatives") {
                tx.resolve(panes, "default", "alternatives", cleanAlts.length ? cleanAlts : null, old.$.revision);
              } else {
                const id = field.slice("panes/".length);
                tx.resolve(panes, "default", field as never, (sharedPanes.find(p => p.id === id) ?? null) as never, old.$.revision);
              }
            }
            tx.change(panes, "default", {
              panes: { remove, add: sharedPanes, order: sharedPanes },
              ...((cleanAlts.length || old.alternatives) ? { alternatives: cleanAlts.length ? cleanAlts : null } : {}),
            });
          });
          markKey(panes.id, "default");
        }
      }
    }

    if (plan.rules) {
      const old = tx.get(vaultRules, "default");
      const sharedPatterns = plan.rules.patterns?.filter(r => this.isShared(r.pattern));
      if (plan.rules.patterns) localPatterns.push(...plan.rules.patterns.filter(r => !this.isShared(r.pattern)));

      const sharedHidden = plan.rules.hiddenExceptions?.filter(l => this.isSharedHidden(l));
      if (plan.rules.hiddenExceptions) localHidden.push(...plan.rules.hiddenExceptions.filter(l => !this.isSharedHidden(l)));

      let sharedLegacy: { readonly source: string; readonly patterns: readonly LegacyPattern[] } | null | undefined;
      if (plan.rules.legacy !== undefined) {
        if (plan.rules.legacy === null) {
          sharedLegacy = null;
        } else {
          const kept: LegacyPattern[] = [];
          for (const rule of plan.rules.legacy.patterns) {
            if (this.isShared(rule.pattern)) {
              if (rule.original !== undefined && !this.isShared(rule.original)) {
                kept.push({ pattern: rule.pattern, target: rule.target, negated: rule.negated, foldersOnly: rule.foldersOnly });
              } else {
                kept.push(rule);
              }
            } else {
              localPatterns.push({ pattern: rule.pattern, target: rule.target, negated: rule.negated, foldersOnly: rule.foldersOnly });
            }
          }
          if (kept.length > 0) sharedLegacy = { source: plan.rules.legacy.source, patterns: kept };
          else if (old?.legacy) sharedLegacy = { source: plan.rules.legacy.source, patterns: [] };
        }
      }

      let sharedAlts: readonly (readonly GlobRule[])[] | null | undefined;
      if (plan.rules.alternatives !== undefined) {
        if (plan.rules.alternatives === null) {
          sharedAlts = null;
        } else {
          const filtered = plan.rules.alternatives
            .map(group => group.filter(r => this.isShared(r.pattern)))
            .filter(group => group.length > 0);
          sharedAlts = filtered.length ? filtered : null;
        }
      }

      if (!old) {
        const hasAny = (sharedPatterns?.length ?? 0) > 0 || (sharedHidden?.length ?? 0) > 0 || (sharedLegacy != null);
        if (hasAny) {
          sharedWrites.push(() => {
            tx.create(vaultRules, {
              patterns: sharedPatterns ? [...sharedPatterns] : [],
              hiddenExceptions: sharedHidden ? [...sharedHidden] : [],
              ...(sharedLegacy ? { legacy: sharedLegacy } : {}),
            }, { key: "default" });
          });
          markKey(vaultRules.id, "default");
        }
      } else {
        const resolveFields = new Set<string>();
        for (const rival of old.$.open) {
          if (rival.is !== "other-value") continue;
          if (rival.field === "patterns" && (plan.rules.resolveRivals || sharedPatterns !== undefined || this.#rulesHavePrivate(rival.value))) {
            resolveFields.add("patterns");
          } else if (rival.field === "legacy" && (plan.rules.resolveRivals || sharedLegacy !== undefined || this.#legacyHasPrivate(rival.value))) {
            resolveFields.add("legacy");
          } else if (rival.field === "alternatives" && (plan.rules.resolveRivals || sharedAlts !== undefined || this.#alternativesHavePrivate(rival.value))) {
            resolveFields.add("alternatives");
          } else if (rival.field.startsWith("hiddenExceptions/") && (plan.rules.resolveRivals || sharedHidden !== undefined || typeof rival.value !== "string" || !this.isSharedHidden(rival.value))) {
            resolveFields.add(rival.field);
          }
        }
        const nextPatterns = sharedPatterns ?? old.patterns;
        const nextHidden = sharedHidden ?? old.hiddenExceptions;
        const nextLegacy = sharedLegacy === undefined ? old.legacy : (sharedLegacy ?? undefined);
        const nextAlts = sharedAlts === undefined ? old.alternatives : (sharedAlts ?? undefined);

        const patternsChanged = sharedPatterns !== undefined && !sameJson(old.patterns, sharedPatterns);
        const hiddenChanged = sharedHidden !== undefined && !sameJson(old.hiddenExceptions, sharedHidden);
        const legacyChanged = sharedLegacy !== undefined && !sameJson(old.legacy ?? null, sharedLegacy);
        const altsChanged = sharedAlts !== undefined && !sameJson(old.alternatives ?? null, sharedAlts);

        if (patternsChanged || hiddenChanged || legacyChanged || altsChanged || resolveFields.size > 0) {
          sharedWrites.push(() => {
            tx.expect(old.$.revision);
            for (const field of resolveFields) {
              if (field === "patterns") tx.resolve(vaultRules, "default", "patterns", [...nextPatterns], old.$.revision);
              else if (field === "legacy") tx.resolve(vaultRules, "default", "legacy", nextLegacy ?? null, old.$.revision);
              else if (field === "alternatives") tx.resolve(vaultRules, "default", "alternatives", nextAlts ? [...nextAlts] : null, old.$.revision);
              else if (field.startsWith("hiddenExceptions/")) {
                const keptLine = nextHidden.find(l => field === "hiddenExceptions/" + digest(l)) ?? null;
                tx.resolve(vaultRules, "default", field as never, keptLine as never, old.$.revision);
              }
            }
            const patch: Record<string, unknown> = {};
            if (patternsChanged || resolveFields.has("patterns")) patch.patterns = [...nextPatterns];
            if (hiddenChanged) patch.hiddenExceptions = { remove: old.hiddenExceptions, add: nextHidden, order: nextHidden };
            if (legacyChanged || resolveFields.has("legacy")) patch.legacy = nextLegacy ?? null;
            if (altsChanged || resolveFields.has("alternatives")) patch.alternatives = nextAlts ? [...nextAlts] : null;
            if (Object.keys(patch).length) tx.change(vaultRules, "default", patch);
          });
          markKey(vaultRules.id, "default");
        }
      }
    }

    const delta: LocalDelta = {
      ...(Object.keys(localPlaces).length ? { places: localPlaces } : {}),
      ...(plan.keepExistingPlaces ? { keepExistingPlaces: true } : {}),
      ...(localPatterns.length ? { patterns: localPatterns } : {}),
      ...(plan.prependPatterns ? { prependPatterns: true } : {}),
      ...(localHidden.length ? { hiddenExceptions: localHidden } : {}),
      ...(localPaneFolders ? { paneFolders: localPaneFolders } : {}),
      ...(plan.replacePaneFolders ? { replacePaneFolders: true } : {}),
      ...(plan.history ? { history: plan.history } : {}),
    };

    const hasLocal = !plan.skipLocal && hasEffectiveDelta(currentDevice, delta);
    const hasShared = sharedWrites.length > 0;

    const fingerprint = [...keysByCol.entries()]
      .sort(([a], [b]) => a < b ? -1 : 1)
      .map(([col, set]) => col + ":" + [...set].sort().join(","))
      .join("|");
    for (let i = this.#staged.length - 1; i >= 0; i--) {
      if (this.#staged[i]!.fingerprint === fingerprint) this.#staged.splice(i, 1);
    }

    if (hasShared) {
      const beforeAct = new Map<string, string | undefined>();
      for (const col of [places, panes, vaultRules] as const) {
        if (keysByCol.has(col.id)) beforeAct.set(col.id, this.#context.newest(col)?.act);
      }
      for (const write of sharedWrites) write();
      if (hasLocal) {
        this.#staged.push({ id: ++this.#seq, keysByCol, beforeAct, fingerprint, delta });
        if (this.#staged.length > 32) this.#staged.splice(0, this.#staged.length - 32);
      }
    } else if (hasLocal) {
      this.applyLocal(tx, delta);
    }
    return { shared: hasShared };
  }
}
