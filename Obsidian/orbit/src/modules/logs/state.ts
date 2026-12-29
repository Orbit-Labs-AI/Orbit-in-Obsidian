import {
  logLimits, recordIncident, stateBuckets, stateChanged, stateEntry, stateSources, type getState, type StateEntry, type StateSource,
} from "../../contracts/logs.ts";
import { Refusal, type Context, type Eye, type Item, type Moment, type Name, type Of, type Signal } from "../../kernel/index.ts";
import { failedModules } from "./kernel-state.ts";
import { clip } from "./sanitize.ts";

type Answer = Of<typeof getState.output>;

const unread: Name = { zh: "暂时无法读取它的状态。", en: "Its state can't be read right now." };
const rank = new Map(Object.keys(stateBuckets).map((bucket, at) => [bucket, at]));
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const byUrgency = (a: StateEntry, b: StateEntry) =>
  rank.get(a.bucket)! - rank.get(b.bucket)! || compare(a.since ?? "9", b.since ?? "9") || compare(a.id, b.id);

export function createStateHandlers(context: Context) {
  const known = Promise.withResolvers<void>(), heard = new Set<Signal<never>>(), broken = new Set<string>();
  const changed = () => context.emit(stateChanged, null), modules = failedModules(context, changed);
  let given: readonly Item<unknown, StateSource>[] = [];
  context.defer(() => known.resolve());
  context.defer(context.items(stateSources, items => {
    const ids = (all: typeof given) => all.map(({ id }) => id).join(), before = ids(given);
    given = items;
    known.resolve();
    for (const { data } of items) for (const signal of data.changes ?? []) if (!heard.has(signal)) {
      heard.add(signal);
      context.hear(signal, changed);
    }
    if (ids(items) !== before) changed();
  }));

  const whyNot = async (source: string, error: unknown): Promise<string> => {
    if (error instanceof Refusal && error.code !== "invalid") return context.say(error.says);
    if (!broken.has(source)) {
      broken.add(source);
      await context.own.call(recordIncident, { kind: "error", where: source, code: "state-unread", message: clip(String(error), logLimits.message) });
    }
    return context.say(unread);
  };

  return {
    async getState({ bucket, module }: { readonly bucket?: StateEntry["bucket"]; readonly module?: string }, eye: Eye): Promise<Answer> {
      await known.promise;
      const missing: Answer["missing"][number][] = [];
      const found = await Promise.all([{ id: "orbit.modules", read: modules }, ...given.map(({ id, code, load }) => ({ id, read: async () => (code ?? await load()).read(eye) }))].map(async ({ id, read }) => {
        try {
          const entries = (await read()).map(one => stateEntry.check({ ...one, id: `${id}/${one.id}` }, id));
          broken.delete(id);
          return entries;
        } catch (error) {
          eye.signal.throwIfAborted();
          missing.push({ source: id, why: await whyNot(id, error) });
          return [];
        }
      }));
      const all = found.flat(), open = !all.some(one => one.private) || eye.readPrivate();
      const seen = all.filter(one => (open || !one.private) && (module === undefined || one.module === module));
      const counts = { blocked: 0, waiting: 0, syncing: 0, running: 0 };
      for (const one of seen) counts[one.bucket]++;
      return {
        at: new Date(context.now()).toISOString() as Moment, counts,
        items: seen.filter(one => bucket === undefined || one.bucket === bucket).sort(byUrgency).slice(0, logLimits.stateItems),
        missing: missing.sort((a, b) => compare(a.source, b.source)).slice(0, logLimits.sources),
      };
    },
  };
}
