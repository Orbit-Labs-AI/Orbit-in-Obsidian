import { watchItems, watchPoint } from "../../shared/points.ts";
import { announced, dated, limits, listDated, ring, type Dated, type DatedSource, type Listed, type Missing, type Span } from "../../contracts/calendar.ts";
import { identityChanged, identityReads } from "../../contracts/identity.ts";
import { Refusal, type Context, type Day, type Eye, type Item, type Key } from "../../kernel/index.ts";
import { daysBetween, localDay } from "../../shared/day.ts";

export type Source = Item<Record<never, never>, DatedSource>;
export interface Asked { readonly from: Day; readonly to: Day; readonly mine?: boolean | undefined; readonly project?: Key<"project"> | undefined; readonly undated?: boolean | undefined; readonly visibility?: "shared" | undefined }

const text = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0, last = "~";
/** By day; in a day what is still open comes first, then what has an hour. */
export const inOrder = (a: Listed, b: Listed): number =>
  text(a.day ?? last, b.day ?? last) || Number(a.over) - Number(b.over) || text(a.time ?? last, b.time ?? last) || text(a.title, b.title) || text(a.entry, b.entry);

export const theRing = "speaker:calendar" satisfies Key<"speaker">;

const short = (words: string) => words.length > limits.title ? words.slice(0, limits.title - 1) + "…" : words;
const fit = (source: string, one: Dated): Listed => ({
  ...one, entry: one.sort + "/" + one.item, source, title: short(one.title), under: one.under && short(one.under),
  revision: one.revision && one.revision.length <= 1_600 ? one.revision : null,
});

export class Dates {
  readonly #context: Context;
  readonly #sources;

  constructor(context: Context) {
    this.#context = context;
    this.#sources = watchItems<Source>(context.signal, tell => context.items(dated, tell));
    let ready = false;
    const again = () => {
      if (!ready) return;
      context.work.once("calendar.identity", "now", async from => {
        await from.call(ring, { at: new Date(context.now()).toISOString() });
      }, context.own);
    };
    if (context.workspace.kind === "team") {
      const watch = watchPoint(context, identityReads, again);
      ready = true;
      context.defer(watch.dispose);
      context.hear(identityChanged, again);
    }
  }

  get today(): Day { return localDay(this.#context.now()) as Day; }

  source(id: string) { return this.#sources.now.find(source => source.id === id)?.code; }

  /** `today`: as it would be on another day. */
  async read(look: Eye, { from, to, mine, project, undated = false, visibility }: Asked, today: Day = this.today) {
    look.get(announced, theRing);
    if (to < from || daysBetween(from, to) > limits.days) throw new Refusal("span", listDated.refuses!["span"]!);
    await this.#sources.ready;
    const span: Span = { from, to, today, late: from <= today && today <= to, undated, visibility }, missing: Missing[number][] = [];
    const found = (await Promise.all(this.#sources.now.map(async source => {
      try {
        const all = await (source.code ?? await source.load()).read(look, span);
        return all.filter(one => (!mine || one.mine) && (!project || one.project === project)).map(one => fit(source.id, one));
      } catch (error) {
        look.signal.throwIfAborted();
        missing.push({ source: source.id, why: error instanceof Refusal ? this.#context.say(error.says) : String(error) });
        return [];
      }
    }))).flat();
    const entries = [...found.filter(one => one.day).sort(inOrder), ...found.filter(one => !one.day).slice(0, limits.undated)];
    return { today, entries: entries.slice(0, limits.entries), all: found.length, missing };
  }
}
