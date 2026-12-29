import type { StateEntry } from "../../contracts/logs.ts";
import type { Context, ModuleState, Moment, Name } from "../../kernel/index.ts";

const NAMED = 4;
const again: Name = { zh: "再试一次", en: "Try again" };
const nameOf = ({ of }: ModuleState): Name => of.name ?? of.words ?? { zh: of.id, en: of.id };

function stillWith(names: readonly Name[]): Name {
  if (!names.length) return { zh: "", en: "" };
  const shown = names.slice(0, NAMED), more = names.length - shown.length;
  const zh = shown.map(one => `“${one.zh}”`).join("、") + (more ? `等 ${names.length} 个模块` : "");
  const en = [...shown.map(one => one.en), ...more ? [`${more} more`] : []];
  return { zh: `${zh}也因此停着。`, en: ` ${new Intl.ListFormat("en").format(en)} ${names.length === 1 ? "stands" : "stand"} still with it.` };
}

/** The modules that could not start: each once, with those that stand still because of it. */
export function failedModules(context: Context, changed: () => void): () => readonly StateEntry[] {
  const since = new Map<string, Moment>();
  let parts: readonly ModuleState[] = [];
  context.defer(context.modules(all => {
    parts = all;
    const failed = new Set(all.filter(({ state }) => state === "failed").map(({ of }) => of.id));
    const gone = [...since.keys()].filter(id => !failed.has(id)), came = [...failed].filter(id => !since.has(id));
    for (const id of gone) since.delete(id);
    for (const id of came) since.set(id, new Date(context.now()).toISOString() as Moment);
    if (gone.length || came.length) changed();
  }));
  return () => {
    const failed = new Map(parts.filter(({ of }) => since.has(of.id)).map(part => [part.of.id, part]));
    const below = (part: ModuleState): ModuleState[] => part.takes.flatMap(id => failed.has(id) ? [failed.get(id)!, ...below(failed.get(id)!)] : []);
    const taken = new Set([...failed.values()].flatMap(below));
    return [...failed.values()].filter(part => !taken.has(part)).map(part => {
      const id = part.of.id, still = stillWith([...new Set(below(part))].map(nameOf));
      return {
        id, bucket: "blocked", module: id, title: nameOf(part), since: since.get(id)!, item: null, private: false,
        reason: { zh: `没能启动，它的功能现在用不了。${still.zh}`, en: `It could not start, so it can't be used now.${still.en}` },
        action: { label: again, kind: "retry-module", target: id },
      };
    });
  };
}
