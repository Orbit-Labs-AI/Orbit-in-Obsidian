import { counted, written, type Counted, type CountedSource, type Metric, type Standing } from "../../contracts/metrics.ts";
import { Refusal, type Context, type Day, type Eye, type Item } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";

export type Source = Item<{ readonly metrics: readonly Metric[] }, CountedSource>;
export interface Told { readonly unavailable?: readonly string[]; readonly counted: readonly Counted[]; readonly now: readonly Standing[]; readonly missing: readonly { readonly source: string; readonly why: string }[] }

/** The metrics that can be counted now. On the page of one person nothing speaks of members, also in a team. */
export const metricsOf = (sources: readonly Pick<Source, "data">[], workspace: "solo" | "team", own = workspace === "solo"): readonly Metric[] =>
  [...written, ...sources.flatMap(({ data }) => data.metrics)].filter(one => !one.when || one.when === workspace)
    .map(one => own && one.alone ? { ...one, name: one.alone.name ?? one.name, how: one.alone.how ?? one.how } : one);

/** What the modules of this workspace can count. A module that is switched off takes its metrics along. */
export class Sources {
  readonly #context: Context;
  readonly #known = Promise.withResolvers<void>();
  #sources: readonly Source[] = [];

  constructor(context: Context) {
    this.#context = context;
    context.defer(() => { this.#known.resolve(); });
    context.items(counted, sources => { this.#sources = sources; this.#known.resolve(); });
  }

  /** In the words of this workspace: alone nothing speaks of members. */
  async metrics(): Promise<readonly Metric[]> {
    await this.#known.promise;
    return metricsOf(this.#sources, this.#context.workspace.kind);
  }

  async definitions() {
    return (await this.metrics()).map(({ id, name, unit, how, now = false }) => ({ metric: id, name, unit: { zh: unit.zh, en: unit.en }, how, now }));
  }

  /** All that was done, and how things stand. A source that can't be read is named, and the others stay. */
  async read(look: Eye): Promise<Told> {
    await this.#known.promise;
    const unavailable: string[] = [];
    const today = localDay(this.#context.now()) as Day, missing: Told["missing"][number][] = [];
    const told = await Promise.all(this.#sources.map(async source => {
      try {
        const code = source.code ?? await source.load();
        return { counted: await code.read(look), now: code.now?.(look, today) ?? [] };
      } catch (error) {
        look.signal.throwIfAborted();
        unavailable.push(...source.data.metrics.map(metric => metric.id));
        missing.push({ source: source.id, why: error instanceof Refusal ? this.#context.say(error.says) : String(error) });
        return { counted: [], now: [] };
      }
    }));
    const facts: Counted[] = [];
    for (const source of told) for (const fact of source.counted) facts.push(fact);
    return { counted: facts, now: told.flatMap(one => one.now), missing, unavailable };
  }
}
