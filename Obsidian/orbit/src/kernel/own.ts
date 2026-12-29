import type { Act, By, Change } from "./store/act.ts";
import { collection, contract, operation, writes, type Collection } from "./declare.ts";
import type { Doing, Plan } from "./gate.ts";
import { looking } from "./gate.ts";
import { flag, json, key as recordKey, list, maybe, named, one, privateRead, Refusal, shape, text, whole, type Json, type Of, type Solid } from "./store/schema.ts";
import type { Store } from "./store/store.ts";
import { GONE, same as equal, type Head } from "./store/table.ts";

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
const question = recordKey("question"), agreeName = { en: "Approve this plan", zh: "同意此方案" };
export const questions = collection({ id: "ops.questions", feature: "ops.dispatch", place: "device", key: { key: question },
  fields: { by: json() as Solid<By>, operation: text(200), says: shape({ en: text(20_000), zh: text(20_000) }), plan: json() as Solid<Plan>, at: text(40) } });
export const agree = operation({ id: "ops.agree", feature: "ops.dispatch", does: "write", name: agreeName, what: agreeName, agent: "never", writes: [],
  input: shape({ question }), says: (_, language) => agreeName[language] });
const stopName = { en: "Stop waiting for missing changes", zh: "不再等待缺失的修改" };
export const stopWaiting = operation({ id: "store.stop-waiting", feature: "store.stop-waiting", does: "write", name: stopName, what: stopName, agent: "asks", writes: [],
  input: shape({ of: text(160), key: text(200) }), output: shape({ without: list(text(100), 100_000) }),
  says: (input, language) => `${stopName[language]}: ${input.of}/${input.key}` });
export const own = contract({
  id: "orbit", fixed: true, words: { en: "Orbit", zh: "Orbit" },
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

export function personSettings(module: string, solo: boolean, person: string): string | undefined {
  return solo ? `${module}@me` : person === "me" ? undefined : `${module}@${person}`;
}

export function layerAllowed(of: { readonly for?: string }, layer: "team" | "person" | "device"): boolean {
  return of.for === "device" ? layer === "device" : of.for === "team" ? layer === "team" : true;
}

export function settingLockAllowed(of: { readonly for?: string; readonly locks?: readonly unknown[] }, value: unknown): boolean {
  if (value === null || value === undefined || of.for === "device") return false;
  return of.locks === undefined || of.locks.some(allowed => equal(allowed, value));
}

export interface UndoPlan { readonly act: Act; readonly keep: Set<string> }

export function doings(
  store: Store,
  find: (name: string) => Collection<any> | undefined,
  check: (module: string, name: string, value: Json, layer: "team" | "person" | "device", lock: boolean | undefined, via: string) => Json,
  solo: boolean,
  soloOwner: (person: string) => boolean = () => false,
): Map<string, Doing> {
  const put = (tx: Parameters<Doing["do"]>[0], layer: "team" | "person" | "device", module: string, name: string, value: Json, lock?: boolean): void => {
    if (layer === "device") {
      const values = { [name]: value };
      if (tx.get(deviceSettings, module)) tx.change(deviceSettings, module, { values });
      else if (value !== null) tx.create(deviceSettings, { values }, { key: module });
      return;
    }
    const id = layer === "person" ? personSettings(module, solo, tx.by.person) : module;
    if (!id) throw new Refusal("not-allowed", "a team setting needs a named person");
    const existing = tx.get(settings, id);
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
    else if (value !== null) tx.create(settings, { values, locks: {} }, { key: id });
    if (!solo && value === null && soloOwner(tx.by.person)) {
      const legacyId = `${module}@me`;
      if (legacyId !== id && tx.get(settings, legacyId)?.values[name] !== undefined) {
        tx.change(settings, legacyId, { values: { [name]: null } });
      }
    }
  };
  type Step = { readonly change: Change; readonly path: string; readonly before: Head[] | undefined };
  return new Map<string, Doing>([
    [agree.id, { do(tx, input: Of<typeof agree.input>) {
      const row = tx.need(questions, input.question);
      if (row.by.person !== tx.by.person || expired(row.at, Date.parse(tx.now))) throw new Refusal("not-allowed", "this plan cannot be approved");
      tx.say(row.plan.seal);
    } }],
    [stopWaiting.id, { do: (_, input: Of<typeof stopWaiting.input>) => ({ without: store.missing(input.of, input.key) }) }],
    [undo.id, looking<{ act: string }, { undone: number; kept: readonly string[] }, never, UndoPlan & { steps: Step[] }>({
      async look({ act: id }) {
        const act = await store.log.find(id);
        if (!act) throw privateRead();
        const steps = await Promise.all(act.do.map(async change => {
          const of = find(change.in);
          if (of && !store.has(of)) await store.load(of);
          if (change.made && change.in !== settings.id && change.in !== deviceSettings.id) return [{ change, path: GONE, before: [] as Head[] }];
          return Promise.all(Object.keys(change.set).map(async path => ({ change, path, before: await prior(store, change, path) })));
        }));
        return { act, steps: steps.flat(), keep: new Set() };
      },
      do(tx, _, { act, steps, keep }) {
        const created: { of: Collection<any>; id: string; target: string }[] = [];
        let undone = 0;
        const kept: string[] = [], alternatives: string[] = [];
        for (const { change, path, before } of steps) {
          const of = find(change.in), id = change.id, target = `${change.in}/${id}/${path}`;
          const leave = () => { keep.add(change.in); kept.push(target); };
          if (!of || !before) { leave(); continue; }
          const table = store.table(of), heads = table.heads(id, path), same = (a: string) => table.name(a) === table.name(act.act);
          if (path === GONE && change.made ? heads.length : heads.length !== 1 || !same(heads[0]!.stamp.act)) { leave(); continue; }
          const old = before[0];
          if (before.some(h => !equal(h.value, old?.value) || !equal(h.about, old?.about))) {
            leave();
            alternatives.push(target + ": " + before.map(h => h.stamp.act).join(", "));
            continue;
          }
          if (old && !table.accepts(path, old.value)) { leave(); continue; }
          if (path === GONE && change.set[GONE] !== true) {
            const last = table.lastChanges(id).map(table.name), covered = old?.about?.["*"]?.map(table.name) ?? [];
            if (!tx.get(of, id) || (change.made ? !last.every(same) : old?.value !== true || !equal(last.sort(), covered.sort()))) {
              leave();
              if (!change.made) alternatives.push(target + ": keep / delete");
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
          if (keep.has(of.id)) { kept.push(target); continue; }
          tx.delete(of, id);
          undone++;
        }
        if (!undone && !kept.length) throw new Refusal("stale", "there is nothing to take back");
        if (alternatives.length) tx.say(alternatives.join("; ").slice(0, 19_000));
        return { undone, kept };
      },
    })],
    [resolveConflict.id, looking({
      async look(input: Of<typeof choice>) {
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
          const options = previous?.do.find(c => c.in === input.of && c.id === input.key)?.over?.[path];
          if (previous?.op === resolveConflict.id && options?.includes(input.take)) chosen = input.take;
        }
        if (!chosen || !table.get(input.key)) throw new Refusal("changed", "that alternative is no longer present");
        const act = await store.log.find(chosen);
        const value = act?.do.find(c => c.in === input.of && c.id === input.key)?.set[path];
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
