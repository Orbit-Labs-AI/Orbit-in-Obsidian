import type { Act, Change } from "./store/act.ts";
import { collection, contract, operation, writes, type Collection } from "./declare.ts";
import type { Doing } from "./gate.ts";
import { looking } from "./gate.ts";
import { flag, json, list, maybe, named, one, Refusal, shape, text, whole, type Json, type Of } from "./store/schema.ts";
import type { Store } from "./store/store.ts";
import { APART, GONE } from "./store/table.ts";

const fields = { values: named(json(2_000_000), 10_000) }, key = { id: text(300) };
export const settings = collection({ id: "config.settings", feature: "config.unified-settings", key, fields });
export const deviceSettings = collection({ id: "config.device-settings", feature: "config.unified-settings", key, fields, place: "device" });
const layers = one("team", "person", "device");
const config = [settings, deviceSettings].map(of => writes(of, { create: true, fields: ["values"] }));
const undoName = { en: "Undo", zh: "撤销" };
export const undo = operation({
  id: "ops.undo", feature: "ops.undo", does: "write", name: undoName, what: undoName, agent: "may", writes: [],
  input: shape({ act: text(100) }), output: shape({ undone: whole(0, 1_000_000), kept: list(text(1000), 1_000_000) }),
  says: ({ act }, language) => language === "en" ? `Undo the change ${act}.` : `撤销修改 ${act}。`,
});
const choice = shape({ of: text(160), key: text(300), field: maybe(text(300)), member: maybe(text(300)), take: text(100) });
const chooseName = { en: "Resolve a conflict", zh: "解决冲突" };
export const resolveConflict = operation({
  id: "ops.resolve-conflict", feature: "sync.conflict-card", does: "write", agent: "may", writes: [],
  name: chooseName, what: chooseName, input: choice,
  says: (input, language) => `${chooseName[language]}: ${JSON.stringify(input)}`,
});
const settingName = { en: "Change settings", zh: "修改设置" };
export const updateSettings = operation({
  id: "config.update", feature: "config.unified-settings", does: "write", agent: "may", writes: config,
  name: settingName, what: settingName, input: shape({ set: fields.values, for: layers }),
  says: (input, language) => `${settingName[language]}: ${JSON.stringify(input)}`,
});
const switchName = { en: "Switch a module on or off", zh: "开启或关闭模块" };
export const switchModule = operation({
  id: "runtime.switch-module", feature: "runtime.switch-modules", does: "write", agent: "never", writes: config,
  name: switchName, what: switchName, input: shape({ module: text(80), on: flag(), for: layers }),
  says: (input, language) => `${switchName[language]}: ${JSON.stringify(input)}`,
});
export const own = contract({
  id: "orbit", fixed: true, words: { en: "Orbit", zh: "Orbit" },
  collections: [settings, deviceSettings], operations: { undo, resolveConflict, updateSettings, switchModule },
});

export async function previous(store: Store, change: Change, path: string): Promise<unknown> {
  const over = change.over && Object.hasOwn(change.over, path) ? change.over[path]! : [];
  const acts = (await Promise.all(over.map(id => store.log.find(id)))).filter(act => act !== undefined).sort((a, b) => b.n - a.n || (a.act < b.act ? 1 : -1));
  for (const act of acts) for (const one of act.do) if (one.in === change.in && one.id === change.id && Object.hasOwn(one.set, path)) return one.set[path];
  return null;
}

export function doings(store: Store, find: (name: string) => Collection<any> | undefined, check: (module: string, name: string, value: Json) => Json): Map<string, Doing> {
  const put = (tx: Parameters<Doing["do"]>[0], layer: string, module: string, name: string, value: Json): void => {
    const table = layer === "device" ? deviceSettings : settings, id = layer === "person" ? `${module}@${tx.by.person}` : module;
    const values = { [name]: value };
    if (tx.get(table, id)) tx.change(table, id, { values }); else if (value !== null) tx.create(table, { values }, { key: id });
  };
  type Step = { readonly change: Change; readonly path: string; readonly before: unknown };
  return new Map<string, Doing>([
    [undo.id, looking<{ act: string }, { undone: number; kept: readonly string[] }, never, { act: Act; steps: Step[] }>({
      async look({ act: id }) {
        const act = await store.log.find(id);
        if (!act) throw new Refusal("missing", "this act is not here", { act: id });
        const steps = await Promise.all(act.do.map(async change => {
          const of = find(change.in);
          if (of && !store.has(of)) await store.load(of);
          if (change.made || change.off?.includes(GONE)) return [{ change, path: GONE, before: null }];
          return Promise.all(Object.keys(change.set).map(async path => ({ change, path, before: await previous(store, change, path) })));
        }));
        return { act, steps: steps.flat() };
      },
      do(tx, _, { act, steps }) {
        let undone = 0;
        const kept: string[] = [];
        for (const { change, path, before } of steps) {
          const of = find(change.in), row = of && store.has(of) ? store.table(of).rows.get(change.id) : undefined;
          const target = `${change.in}/${change.id}/${path}`;
          if (!of || !row) { kept.push(target); continue; }
          if (change.made || change.off?.includes(GONE)) {
            const later = [...row.heads.values()].some(heads => heads.some(head => head.stamp.act !== act.act && !change.seen?.includes(head.stamp.act)));
            if (row.last.act !== act.act || row.gone?.size || later || !tx.get(of, change.id)) { kept.push(target); continue; }
            tx.remove(of, change.id);
          } else {
            if (path === GONE ? !row.gone?.has(act.act) : !tx.get(of, change.id) || !row.heads.get(path)?.some(head => head.stamp.act === act.act)) { kept.push(target); continue; }
            tx.restore(of, change.id, path, before ?? null, act.act);
          }
          undone++;
        }
        if (!undone) throw new Refusal("stale", "everything this act changed has been changed again since");
        return { undone, kept };
      },
    })],
    [resolveConflict.id, looking({
      async look(input: Of<typeof choice>) {
        const of = find(input.of);
        if (!of) throw new Refusal("unknown", "unknown collection");
        await store.load(of);
        const table = store.table(of), path = input.field ? input.field + (input.member ? "/" + input.member : "") : GONE;
        const revision = table.revision(input.key);
        if (path === GONE && table.rows.get(input.key)?.gone?.size && ["delete", "keep"].includes(input.take)) return { of, path, revision, value: null };
        const heads = table.heads(input.key, path);
        const head = input.take === "shown" ? heads[0] : heads.find(h => h.stamp.act === input.take);
        if (!head || !table.get(input.key)) throw new Refusal("changed", "that alternative is no longer present");
        const value = head.value !== APART ? head.value : (await store.log.find(head.stamp.act))?.do.find(c => c.in === input.of && c.id === input.key)?.set[path];
        if (value === undefined) throw new Refusal("on-its-way", "the original is not here");
        return { of, path, revision, value };
      },
      do(tx, input, { of, path, revision, value }) {
        if (path === GONE && input.take === "delete") tx.remove(of, input.key);
        else tx.resolve(of, input.key, path, value, revision);
      },
    })],
    [updateSettings.id, { do(tx, input: Of<typeof updateSettings.input>) {
      for (const [id, value] of Object.entries(input.set)) {
        const module = id.split(".")[0]!;
        put(tx, input.for, module, id, check(module, id, value));
      }
    } }],
    [switchModule.id, { do: (tx, { module, on, for: layer }) => put(tx, layer, "orbit", `on.${module}`, on) }],
  ]);
}
