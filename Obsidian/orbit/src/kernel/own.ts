import { written, type AboutPaths, type Act, type By, type Change } from "./store/act.ts";
import { collection, contract, operation, writes, type Collection } from "./declare.ts";
import type { Doing, Plan } from "./gate.ts";
import { looking } from "./gate.ts";
import { checked, either, flag, json, key as recordKey, list, maybe, named, one, orNull, privateRead, Refusal, shape, text, whole, type Json, type Of, type Solid } from "./store/schema.ts";
import type { Store } from "./store/store.ts";
import { GONE, same as equal, type Head } from "./store/table.ts";
import type { Work } from "./work.ts";

const fields = { values: named(json(2_000_000), 10_000) }, sharedFields = { ...fields, locks: named(json(2_000_000), 10_000) }, key = { id: text(300) };
export const settings = collection({ id: "config.settings", feature: "config.unified-settings", key, fields: sharedFields });
export const deviceSettings = collection({ id: "config.device-settings", feature: "config.unified-settings", key, fields, place: "device" });
const layers = one("team", "person", "device");
const config = [writes(settings, { create: true, fields: ["values", "locks"] }), writes(deviceSettings, { create: true, fields: ["values"] })];
const undoName = { en: "Undo", zh: "撤销" };
export const undo = operation({
  id: "ops.undo", feature: "ops.undo", does: "write", name: undoName, what: undoName, agent: "may", writes: [],
  input: shape({ act: text(100) }), output: shape({ undone: whole(0, 1_000_000), kept: list(text(1000), 1_000_000) }),
  says: ({ act }, language) => language === "en" ? `Undo the change ${act}.` : `撤销修改 ${act}。`,
});
const choice = shape({ of: text(160), key: text(300), field: maybe(text(300)), member: maybe(text(300)), take: text(100) });
const chooseName = { en: "Resolve a conflict", zh: "解决冲突" };
export const resolveConflict = operation({
  id: "ops.resolve-conflict", feature: "sync.conflict-card", does: "write", agent: "asks", writes: [],
  name: chooseName, what: chooseName, input: choice,
  says: (input, language) => `${chooseName[language]}: ${JSON.stringify(input)}`,
});
const settingName = { en: "Change settings", zh: "修改设置" };
export const updateSettings = operation({
  id: "config.update", feature: "config.unified-settings", does: "write", agent: "may", writes: config,
  name: settingName, what: settingName, input: shape({ set: fields.values, for: layers, lock: maybe(flag()) }),
  says: (input, language) => `${settingName[language]}: ${JSON.stringify(input)}`,
});
const switchName = { en: "Switch a module on or off", zh: "开启或关闭模块" };
export const switchModule = operation({
  id: "runtime.switch-module", feature: "runtime.switch-modules", does: "write", agent: "may", writes: config,
  name: switchName, what: switchName, input: shape({ module: text(80), on: flag(), for: layers }),
  output: shape({ along: list(text(80), 200), says: shape({ en: text(1000), zh: text(1000) }) }),
  says: (input, language) => `${switchName[language]}: ${JSON.stringify(input)}`,
});
export const expired = (at: string | number, now: number) => {
  const age = now - (typeof at === "string" ? Date.parse(at) : at);
  return !(age >= 0 && age < 3_600_000);
};
const question = recordKey("question"), agreeName = { en: "Approve selected plans", zh: "同意所选方案" };
const selected = list(question, 50);
const selection = checked({ ...selected.json, minItems: 1 }, (value, path) => {
  const keys = selected.check(value, path);
  if (!keys.length) throw new Refusal("invalid", "choose at least one question");
  return keys;
});
export const questions = collection({ id: "ops.questions", feature: "ops.dispatch", place: "device", key: { key: question },
  fields: { by: json() as Solid<By>, operation: text(200), says: shape({ en: text(20_000), zh: text(20_000) }), plan: json() as Solid<Plan>, at: text(40) } });
export const agree = operation({ id: "ops.agree", feature: "ops.dispatch", does: "write", name: agreeName, what: agreeName, agent: "never", writes: [],
  input: either(shape({ question }), shape({ questions: selection })),
  output: shape({ answers: list(shape({ question, status: one("waiting", "approved", "plan-changed", "duplicate"), act: orNull(text(100)) }), 50) }),
  says: (_, language) => agreeName[language] });
const stopName = { en: "Stop waiting for missing changes", zh: "不再等待缺失的修改" };
export const stopWaiting = operation({ id: "store.stop-waiting", feature: "store.stop-waiting", does: "write", name: stopName, what: stopName, agent: "asks", writes: [],
  input: shape({ of: text(160), key: text(200) }), output: shape({ without: list(text(100), 100_000) }),
  says: (input, language) => `${stopName[language]}: ${input.of}/${input.key}` });
export const own = contract({
  id: "orbit", fixed: true, name: { en: "Orbit", zh: "Orbit" },
  collections: [settings, deviceSettings, questions], operations: { undo, resolveConflict, updateSettings, switchModule, agree, stopWaiting },
});

async function prior(store: Store, change: Change, path: string): Promise<Head[] | undefined> {
  const heads: Head[] = [];
  for (const id of Object.hasOwn(change.over ?? {}, path) ? change.over![path]! : []) {
    const act = await store.log.find(id);
    const before = act?.do.find(c => c.in === change.in && c.id === change.id && Object.hasOwn(c.set, path));
    if (!act || !before) return;
    const fields = before.for?.[path];
    const about = fields && Object.fromEntries(Object.entries(fields).map(([name, ids]) => [name, ids.map(a => a === "this" ? act.act : a)]));
    heads.push({ stamp: act, value: before.set[path], ...(about && { about }) });
  }
  return heads;
}

export async function previous(store: Store, change: Change, path: string): Promise<unknown> {
  const heads = await prior(store, change, path);
  if (!heads) throw new Refusal("on-its-way", "the original is not here");
  return heads[0]?.value ?? null;
}

export function personSettings(module: string, solo: boolean, person: string, hidden = false): string | undefined {
  return !solo && person === "me" ? undefined : `${module}@${solo ? "me" : person}${hidden ? "/private" : ""}`;
}

export const revivalPair = (restore?: Change, edit?: Change) =>
  restore?.set[GONE] === null && edit?.in === restore.in && edit.id === restore.id && !Object.hasOwn(edit.set, GONE);

export function layerAllowed(of: { readonly for?: string }, layer: "team" | "person" | "device"): boolean {
  return of.for === "device" ? layer === "device" : of.for === "team" ? layer === "team" : true;
}

export function settingLockAllowed(of: { readonly for?: string; readonly private?: boolean; readonly locks?: readonly unknown[] }, value: unknown): boolean {
  if (value === null || value === undefined || of.for === "device" || of.private) return false;
  return of.locks === undefined || of.locks.some(allowed => equal(allowed, value));
}

type Step = {
  readonly change: Change;
  readonly revived?: boolean;
  readonly path: string;
  before: PriorHead[] | undefined;
  verifiedHead?: string;
  verifiedGoneHead?: string;
  verifiedTips?: readonly string[];
};
export interface UndoPlan { readonly act: Act; readonly keep: Set<string>; readonly steps: Step[] }

export const UNDO_CHUNK = 256;
const UNDO_FALLBACK_BATCH = 64;
const MAX_ALTERNATIVES_CHARS = 19_000;

interface PriorHead {
  readonly act: string;
  readonly value: unknown;
  readonly about?: AboutPaths;
}

type ChangeIndex = Map<string, Change | Change[]>;

function indexActChanges(changes: readonly Change[]): ChangeIndex {
  const index: ChangeIndex = new Map();
  for (const change of changes) {
    const key = change.in + "\0" + change.id;
    const existing = index.get(key);
    if (existing === undefined) index.set(key, change);
    else if (Array.isArray(existing)) existing.push(change);
    else index.set(key, [existing, change]);
  }
  return index;
}

function findActChange(index: ChangeIndex, col: string, id: string, path: string): Change | undefined {
  const entry = index.get(col + "\0" + id);
  if (!entry) return undefined;
  if (!Array.isArray(entry)) return Object.hasOwn(entry.set, path) ? entry : undefined;
  return entry.find(c => Object.hasOwn(c.set, path));
}

function priorHeadOf(priorAct: Act, before: Change, path: string): PriorHead {
  const fields = before.for?.[path];
  const about = fields && Object.fromEntries(Object.entries(fields).map(([name, ids]) => [name, ids.map(a => a === "this" ? priorAct.act : a)]));
  return { act: priorAct.act, value: before.set[path], ...(about && { about }) };
}

async function fetchActsByFile(
  store: Store,
  wanted: ReadonlySet<string>,
  signal: AbortSignal,
  breathe: () => Promise<void>,
  visit: (act: Act) => Promise<void>,
): Promise<void> {
  if (!wanted.size) return;
  const remaining = new Set(wanted);
  for (const [, file] of store.log.files) {
    if (!remaining.size) break;
    const batch = new Set<string>();
    for (const id of remaining) if (file.holds.has(id)) batch.add(id);
    if (!batch.size) continue;
    for (const id of batch) remaining.delete(id);
    const found = await store.log.findAll(batch);
    signal.throwIfAborted();
    for (const act of found.values()) {
      await visit(act);
      await breathe();
      signal.throwIfAborted();
    }
  }
  if (!remaining.size) return;
  const leftover = [...remaining];
  for (let i = 0; i < leftover.length; i += UNDO_FALLBACK_BATCH) {
    const found = await store.log.findAll(new Set(leftover.slice(i, i + UNDO_FALLBACK_BATCH)));
    signal.throwIfAborted();
    for (const act of found.values()) {
      await visit(act);
      await breathe();
      signal.throwIfAborted();
    }
  }
}

interface ChainCheck {
  readonly col: string;
  readonly id: string;
  readonly path: string;
  readonly same: (id: string) => boolean;
  readonly wantAct: boolean;
  readonly wantEmpty: boolean;
  cur: string;
  readonly visited: Set<string>;
  matched: boolean;
}

async function resolveUndoChains(
  store: Store,
  checks: readonly ChainCheck[],
  signal: AbortSignal,
  breathe: () => Promise<void>,
): Promise<void> {
  let active = [...checks];
  while (active.length) {
    const curIds = new Set<string>();
    for (const check of active) curIds.add(check.cur);
    const undoneOf = new Map<string, string>();
    await fetchActsByFile(store, curIds, signal, breathe, async curAct => {
      if (curAct.undoes) undoneOf.set(curAct.act, curAct.undoes);
    });
    const byUndone = new Map<string, ChainCheck[]>();
    for (const check of active) {
      const undoneId = undoneOf.get(check.cur);
      if (!undoneId) continue;
      let list = byUndone.get(undoneId);
      if (!list) byUndone.set(undoneId, list = []);
      list.push(check);
    }
    const nextActive: ChainCheck[] = [];
    if (byUndone.size) {
      await fetchActsByFile(store, new Set(byUndone.keys()), signal, breathe, async undoneAct => {
        const list = byUndone.get(undoneAct.act);
        if (!list) return;
        byUndone.delete(undoneAct.act);
        const index = indexActChanges(undoneAct.do);
        for (let i = 0; i < list.length; i++) {
          const check = list[i]!;
          const change = findActChange(index, check.col, check.id, check.path);
          if (change) {
            const over = Object.hasOwn(change.over ?? {}, check.path) ? change.over![check.path]! : [];
            if (!over.length) {
              if (check.wantEmpty) check.matched = true;
            } else if (over.length === 1) {
              const next = over[0]!;
              if (check.wantAct && check.same(next)) check.matched = true;
              else if (!check.visited.has(next)) {
                check.visited.add(next);
                check.cur = next;
                nextActive.push(check);
              }
            }
          }
          if (i > 0 && i % UNDO_CHUNK === 0) { await breathe(); signal.throwIfAborted(); }
        }
      });
    }
    active = nextActive;
  }
}

export function doings(
  store: Store,
  find: (name: string) => Collection<any> | undefined,
  check: (module: string, name: string, value: Json, layer: "team" | "person" | "device", lock: boolean | undefined, via: string) => Json,
  solo: boolean,
  soloOwner: (person: string) => boolean,
  privateSettings: ReadonlySet<string>,
  work: Work,
): Map<string, Doing> {
  const put = (tx: Parameters<Doing["do"]>[0], layer: "team" | "person" | "device", module: string, name: string, value: Json, lock?: boolean): void => {
    const hidden = privateSettings.has(name);
    if (hidden && (layer !== "person" || tx.by.person !== store.person)) throw new Refusal("not-allowed", { en: "Only you can change this private setting for yourself.", zh: "只有本人可以修改自己的私密设置。" });
    if (layer === "device") {
      const values = { [name]: value };
      if (tx.get(deviceSettings, module)) tx.change(deviceSettings, module, { values });
      else if (value !== null) tx.create(deviceSettings, { values }, { key: module });
      return;
    }
    const id = layer === "person" ? personSettings(module, solo, tx.by.person, hidden) : module;
    if (!id) throw new Refusal("not-allowed", "a team setting needs a named person");
    const existing = tx.get(settings, id);
    if (existing && (existing.$ ? existing.$.private : tx.private) !== hidden) throw privateRead();
    const values = { [name]: value };
    if (layer === "team") {
      const lockValue = lock === true ? value : lock === false || value === null || (existing && Object.hasOwn(existing.locks, name)) ? null : undefined;
      if (existing) tx.change(settings, id, lockValue === undefined ? { values } : { values, locks: { [name]: lockValue } });
      else if (value !== null || (lockValue !== undefined && lockValue !== null)) {
        tx.create(settings, { values, locks: lockValue !== undefined && lockValue !== null ? { [name]: lockValue } : {} }, { key: id });
      }
      return;
    }
    if (existing) tx.change(settings, id, { values });
    else if (value !== null) tx.create(settings, { values, locks: {} }, { key: id, private: hidden });
    if (!hidden && !solo && value === null && soloOwner(tx.by.person)) {
      const legacyId = `${module}@me`;
      if (legacyId !== id && tx.get(settings, legacyId)?.values[name] !== undefined) {
        tx.change(settings, legacyId, { values: { [name]: null } });
      }
    }
  };
  const breathe = () => work.breathe();
  return new Map<string, Doing>([
    [agree.id, { do(tx, input: Of<typeof agree.input>) {
      const seen = new Set<string>();
      const keys = "question" in input ? [input.question] : input.questions;
      return { answers: keys.map(question => {
        const status = seen.has(question) ? "duplicate" : tx.visible.get(questions, question) ? "waiting" : "plan-changed";
        seen.add(question);
        return { question, status, act: null };
      }) };
    } }],
    [stopWaiting.id, { do: (_, input: Of<typeof stopWaiting.input>) => ({ without: store.missing(input.of, input.key) }) }],
    [undo.id, looking<{ act: string }, Generator<void, { undone: number; kept: readonly string[] }>, never, UndoPlan>({
      async look({ act: id }, eye) {
        const act = await store.log.find(id);
        if (!act) throw privateRead();
        if (act.erase || act.do.some(c => store.isErased(c.in, c.id))) throw new Refusal("erased", "erased records cannot be restored");
        const collections = new Set<string>();
        for (let i = 0; i < act.do.length; i++) {
          collections.add(act.do[i]!.in);
          if (i > 0 && i % UNDO_CHUNK === 0) { await breathe(); eye.signal.throwIfAborted(); }
        }
        for (const name of collections) {
          const of = find(name);
          if (of && !store.has(of)) await store.load(of);
          eye.signal.throwIfAborted();
        }
        const steps: Step[] = [];
        const needed = new Map<string, { readonly step: number; readonly slot: number }[]>();
        const pendingSlots: (PriorHead | undefined)[][] = [];
        const pendingStepIndexes: number[] = [];
        const enqueue = (change: Change, path: string, revived?: boolean) => {
          const over = Object.hasOwn(change.over ?? {}, path) ? change.over![path]! : [];
          if (!over.length) {
            steps.push({ change, path, before: [], ...(revived && { revived }) });
            return;
          }
          const stepIndex = steps.length;
          const slots: (PriorHead | undefined)[] = new Array(over.length);
          steps.push({ change, path, before: undefined, ...(revived && { revived }) });
          pendingStepIndexes.push(stepIndex);
          pendingSlots.push(slots);
          for (let slot = 0; slot < over.length; slot++) {
            const priorId = over[slot]!;
            let refs = needed.get(priorId);
            if (!refs) needed.set(priorId, refs = []);
            refs.push({ step: pendingSlots.length - 1, slot });
          }
        };
        for (let i = 0; i < act.do.length; i++) {
          const change = act.do[i]!;
          if (revivalPair(act.do[i - 1], change)) continue;
          if (change.made && change.in !== settings.id && change.in !== deviceSettings.id) {
            steps.push({ change, path: GONE, before: [] });
          } else if (revivalPair(change, act.do[i + 1])) {
            enqueue(change, GONE, true);
          } else {
            for (const path of Object.keys(change.set)) enqueue(change, path);
          }
          if (i > 0 && i % UNDO_CHUNK === 0) { await breathe(); eye.signal.throwIfAborted(); }
        }
        await fetchActsByFile(store, new Set(needed.keys()), eye.signal, breathe, async priorAct => {
          const refs = needed.get(priorAct.act);
          if (!refs) return;
          needed.delete(priorAct.act);
          const index = indexActChanges(priorAct.do);
          for (let i = 0; i < refs.length; i++) {
            const ref = refs[i]!;
            const step = steps[pendingStepIndexes[ref.step]!]!;
            const before = findActChange(index, step.change.in, step.change.id, step.path);
            if (before) pendingSlots[ref.step]![ref.slot] = priorHeadOf(priorAct, before, step.path);
            if (i > 0 && i % UNDO_CHUNK === 0) { await breathe(); eye.signal.throwIfAborted(); }
          }
        });
        for (let i = 0; i < pendingSlots.length; i++) {
          const slots = pendingSlots[i]!;
          if (!slots.includes(undefined)) steps[pendingStepIndexes[i]!]!.before = slots as PriorHead[];
          if (i > 0 && i % UNDO_CHUNK === 0) { await breathe(); eye.signal.throwIfAborted(); }
        }
        const chainChecks: ChainCheck[] = [];
        const headBindings: { readonly step: Step; readonly headAct: string; readonly check: ChainCheck }[] = [];
        const goneBindings: { readonly step: Step; readonly headAct: string; readonly check: ChainCheck }[] = [];
        const tipCheckIds = new Set<string>();
        const createdBindings: {
          readonly step: Step;
          readonly tips: readonly string[];
          readonly extraTips: readonly string[];
          readonly checks: readonly ChainCheck[];
        }[] = [];
        const makeCheck = (col: string, rowId: string, path: string, cur: string, same: (a: string) => boolean, wantAct: boolean, wantEmpty: boolean): ChainCheck => {
          const check: ChainCheck = { col, id: rowId, path, same, wantAct, wantEmpty, cur, visited: new Set([cur]), matched: false };
          chainChecks.push(check);
          return check;
        };
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i]!;
          const of = find(step.change.in);
          if (of && step.before) {
            const table = store.table(of), rowId = step.change.id, same = (a: string) => table.name(a) === table.name(act.act);
            const heads = table.heads(rowId, step.path);
            if (step.path === GONE && step.change.made) {
              if (heads.length === 1) {
                const headAct = heads[0]!.stamp.act;
                goneBindings.push({ step, headAct, check: makeCheck(step.change.in, rowId, GONE, headAct, same, false, true) });
              }
              const last = table.lastChanges(rowId);
              if (last.length && !last.every(same) && !last.some(tip => tip.startsWith("?"))) {
                const row = table.rows.get(rowId);
                if (row) {
                  let ok = true;
                  const checks: ChainCheck[] = [];
                  for (const path of row.heads.keys()) {
                    if (path === GONE) continue;
                    const fieldHeads = table.heads(rowId, path);
                    if (fieldHeads.length !== 1) { ok = false; break; }
                    const fieldAct = fieldHeads[0]!.stamp.act;
                    if (!same(fieldAct)) checks.push(makeCheck(step.change.in, rowId, path, fieldAct, same, true, true));
                  }
                  if (ok) {
                    const extraTips = last.filter(tip => !same(tip));
                    for (const tip of extraTips) tipCheckIds.add(tip);
                    createdBindings.push({ step, tips: last.map(table.name), extraTips, checks });
                  }
                }
              }
            } else if (heads.length === 1 && !same(heads[0]!.stamp.act)) {
              const headAct = heads[0]!.stamp.act;
              headBindings.push({ step, headAct, check: makeCheck(step.change.in, rowId, step.path, headAct, same, true, false) });
            }
          }
          if (i > 0 && i % UNDO_CHUNK === 0) { await breathe(); eye.signal.throwIfAborted(); }
        }
        const undoTipIds = new Set<string>();
        if (tipCheckIds.size) {
          await fetchActsByFile(store, tipCheckIds, eye.signal, breathe, async tipAct => {
            if (tipAct.undoes) undoTipIds.add(tipAct.act);
          });
        }
        if (chainChecks.length) await resolveUndoChains(store, chainChecks, eye.signal, breathe);
        for (const { step, headAct, check } of headBindings) if (check.matched) step.verifiedHead = headAct;
        for (const { step, headAct, check } of goneBindings) if (check.matched) step.verifiedGoneHead = headAct;
        for (const { step, tips, extraTips, checks } of createdBindings) {
          if (extraTips.every(tip => undoTipIds.has(tip)) && checks.every(check => check.matched)) step.verifiedTips = tips;
        }
        return { act, steps, keep: new Set() };
      },
      *do(tx, _, { act, steps, keep }) {
        const created: { of: Collection<any>; id: string; target: string }[] = [];
        let undone = 0, altChars = 0;
        const kept: string[] = [], alternatives: string[] = [];
        const addAlt = (entry: string) => {
          if (altChars >= MAX_ALTERNATIVES_CHARS) return;
          alternatives.push(entry);
          altChars += entry.length + 2;
        };
        let count = 0;
        for (const step of steps) {
          if (count++ === UNDO_CHUNK) { count = 1; yield; }
          const { change, path, before, revived } = step;
          const of = find(change.in), id = change.id, target = `${change.in}/${id}/${path}`;
          const leave = () => { keep.add(change.in); kept.push(target); };
          if (!of || !before) { leave(); continue; }
          const table = store.table(of), heads = table.heads(id, path), same = (a: string) => table.name(a) === table.name(act.act);
          const headMatches = path === GONE && change.made
            ? !heads.length || (heads.length === 1 && step.verifiedGoneHead !== undefined && table.name(heads[0]!.stamp.act) === table.name(step.verifiedGoneHead))
            : heads.length === 1 && (same(heads[0]!.stamp.act) || (step.verifiedHead !== undefined && table.name(heads[0]!.stamp.act) === table.name(step.verifiedHead)));
          if (!headMatches) { leave(); continue; }
          const old = before[0];
          if (before.some(h => !equal(h.value, old?.value) || !equal(h.about, old?.about))) {
            leave();
            addAlt(target + ": " + before.map(h => h.act).join(", "));
            continue;
          }
          if (old && !table.accepts(path, old.value)) { leave(); continue; }
          if (path === GONE && change.set[GONE] !== true) {
            const last = table.lastChanges(id).map(table.name), covered = old?.about?.["*"]?.map(table.name) ?? [];
            const madeUnchanged = last.every(same) || (step.verifiedTips !== undefined && equal([...last].sort(), [...step.verifiedTips].sort()));
            const untouched = change.made ? madeUnchanged : revived ? last.length > 0 && madeUnchanged : equal(last.sort(), covered.sort());
            if (!tx.get(of, id) || !untouched || (!change.made && old?.value !== true)) {
              leave();
              if (!change.made) addAlt(target + ": keep / delete");
              continue;
            }
            if (change.made) { created.push({ of, id, target }); continue; }
            tx.delete(of, id);
          } else {
            if (path !== GONE && !tx.get(of, id)) { leave(); continue; }
            tx.restore(of, id, path, old?.value ?? null, heads[0]!.stamp.act, old?.about);
          }
          undone++;
        }
        for (const { of, id, target } of created) {
          if (count++ === UNDO_CHUNK) { count = 1; yield; }
          if (keep.has(of.id)) { kept.push(target); continue; }
          tx.delete(of, id);
          undone++;
        }
        if (!undone && !kept.length) throw new Refusal("stale", "there is nothing to take back");
        if (alternatives.length) tx.say(alternatives.join("; ").slice(0, MAX_ALTERNATIVES_CHARS));
        return { undone, kept };
      },
    })],
    [resolveConflict.id, looking({
      async look(input: Of<typeof choice>) {
        if (store.isErased(input.of, input.key)) throw new Refusal("erased", "erased records have no conflicting versions");
        const of = find(input.of);
        if (!of) throw new Refusal("unknown", "unknown collection");
        await store.load(of);
        const table = store.table(of), path = input.field ? input.field + (input.member ? "/" + input.member : "") : GONE;
        if (store.lookUp.fate(of, input.key) === "unknown") throw privateRead();
        const heads = table.heads(input.key, path);
        if (path === GONE && heads.length && ["delete", "keep"].includes(input.take)) return { of, path, value: input.take === "delete" ? true : null };
        const head = input.take === "shown" ? heads[0] : heads.find(h => h.stamp.act === input.take);
        let chosen = head?.stamp.act;
        if (!chosen && heads.length === 1) {
          const previous = await store.log.find(heads[0]!.stamp.act);
          const options = previous?.do.find(c => c.in === input.of && c.id === input.key && Object.hasOwn(c.set, path))?.over?.[path];
          if (previous?.op === resolveConflict.id && options?.includes(input.take)) chosen = input.take;
        }
        if (!chosen || !table.get(input.key)) throw new Refusal("changed", "that alternative is no longer present");
        const act = await store.log.find(chosen);
        const value = written(act, input.of, input.key, path);
        if (value === undefined) throw new Refusal("on-its-way", "the original is not here");
        return { of, path, value, source: act!.op };
      },
      do(tx, input, { of, path, value }) {
        if (path === GONE && value === true) tx.delete(of, input.key);
        else tx.restore(of, input.key, path, value);
      },
    })],
    [updateSettings.id, { do(tx, input: Of<typeof updateSettings.input>) {
      for (const [id, value] of Object.entries(input.set)) {
        const module = id.split(".")[0]!;
        put(tx, input.for, module, id, check(module, id, value, input.for, input.lock, tx.via), input.lock);
      }
    } }],
    [switchModule.id, { do: (tx, { module, on, for: layer }) => put(tx, layer, "orbit", `on.${module}`, on) }],
  ]);
}
