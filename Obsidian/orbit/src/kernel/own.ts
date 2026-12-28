import type { Act, Change } from "./store/act.ts";
import { collection, contract, operation, type Collection } from "./declare.ts";
import type { Doing } from "./gate.ts";
import { looking } from "./gate.ts";
import { flag, json, map, maybe, one, Refusal, shape, text } from "./store/schema.ts";
import type { Store } from "./store/store.ts";
import { GONE } from "./store/table.ts";

export const settings = collection("settings", { values: map(json()) });

export const undo = operation({
  name: "orbit.undo", does: "write", words: { en: "Undo", zh: "撤销" },
  input: shape({ act: text(80) }), output: shape({ undone: whole(), kept: whole() }),
});
export const setSetting = operation({
  name: "orbit.set", does: "write", words: { en: "Change a setting", zh: "更改设置" },
  input: shape({ module: text(60), name: text(60), value: json(), for: one("me", "all") }),
});
export const switchModule = operation({
  name: "orbit.switch", does: "write", who: "person", words: { en: "Switch a part on or off", zh: "开启或关闭模块" },
  input: shape({ module: text(60), on: flag(), for: one("me", "all") }),
});
function whole() { return maybe(json()); }

export const own = contract({
  id: "orbit", fixed: true, words: { en: "Orbit", zh: "Orbit" },
  collections: [settings], operations: { undo, setSetting, switchModule },
});

export async function previous(store: Store, change: Change, path: string): Promise<unknown> {
  const over = change.over && Object.hasOwn(change.over, path) ? change.over[path]! : [];
  const acts = (await Promise.all(over.map(id => store.log.find(id)))).filter(act => act !== undefined).sort((a, b) => b.n - a.n || (a.act < b.act ? 1 : -1));
  for (const act of acts) for (const one of act.do) if (one.in === change.in && one.id === change.id && Object.hasOwn(one.set, path)) return one.set[path];
  return null;
}

export function doings(store: Store, find: (name: string) => Collection<any> | undefined, check: (module: string, name: string, value: unknown) => unknown): Map<string, Doing> {
  const put = (tx: Parameters<Doing["do"]>[0], id: string, name: string, value: unknown): void => {
    const had = tx.get(settings, id);
    const values = { ...had?.values, [name]: value };
    if (had) tx.put(settings, id, { values }); else tx.add(settings, { values }, id);
  };
  type Step = { readonly change: Change; readonly path: string; readonly before: unknown };
  return new Map<string, Doing>([
    [undo.id, looking<{ act: string }, { undone: number; kept: number }, never, { act: Act; steps: Step[] }>({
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
        let undone = 0, kept = 0;
        for (const { change, path, before } of steps) {
          const of = find(change.in), row = of && store.has(of) ? store.table(of).rows.get(change.id) : undefined;
          if (!of || !row) { kept++; continue; }
          if (change.made || change.off?.includes(GONE)) {
            const later = [...row.heads.values()].some(heads => heads.some(head => head.stamp.act !== act.act && !change.seen?.includes(head.stamp.act)));
            if (row.last.act !== act.act || row.gone?.size || later || !tx.get(of, change.id)) { kept++; continue; }
            tx.remove(of, change.id);
          } else {
            if (path === GONE ? !row.gone?.has(act.act) : !tx.get(of, change.id) || !row.heads.get(path)?.some(head => head.stamp.act === act.act)) { kept++; continue; }
            tx.restore(of, change.id, path, before ?? null, act.act);
          }
          undone++;
        }
        if (!undone) throw new Refusal("stale", "everything this act changed has been changed again since");
        return { undone, kept };
      },
    })],
    [setSetting.id, { do: (tx, { module, name, value, for: whose }) => put(tx, whose === "me" ? `${module}@${tx.by.person}` : module, name, check(module, name, value)) }],
    [switchModule.id, { do: (tx, { module, on, for: whose }) => put(tx, whose === "me" ? `orbit@${tx.by.person}` : "orbit", `on.${module}`, on) }],
  ]);
}
