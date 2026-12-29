import { clock, kinds, marks, ring, theClock, waiting, type Kind, type Listed, type MarkKey, type Waiting, type WaitingSource } from "../../contracts/inbox.ts";
import { digest, Refusal, type Context, type Eye, type Item } from "../../kernel/index.ts";
import { foldText } from "../../shared/match/fold.ts";

type Source = Item<Record<never, never>, WaitingSource>;
const ranks = new Map(Object.keys(kinds).map((id, at) => [id as Kind, at]));

export const markOf = (person: string, agent: string | null, entry: string): MarkKey => `mark:${digest(JSON.stringify([person, agent, entry]))}`;

const text = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export function inOrder(a: Listed, b: Listed): number {
  return Number(b.until !== null) - Number(a.until !== null) || text(a.until ?? "", b.until ?? "")
    || ranks.get(a.kind)! - ranks.get(b.kind)! || text(a.due ?? "9", b.due ?? "9") || text(b.since ?? "", a.since ?? "")
    || text(a.title, b.title) || text(a.entry, b.entry);
}

export function searched(entries: readonly Listed[], search: string): readonly Listed[] {
  const asked = foldText(search).trim();
  return asked ? entries.filter(one => [one.title, one.line, one.where, one.from?.agent, one.from?.person].some(words => words && foldText(words).includes(asked))) : entries;
}

export class Entries {
  readonly #context: Context;
  readonly #known = Promise.withResolvers<void>();
  #sources: readonly Source[] | undefined;

  constructor(context: Context) {
    this.#context = context;
    context.signal.addEventListener("abort", () => { this.#known.resolve(); }, { once: true });
    context.items(waiting, async (sources, caller) => {
      const ids = (all: readonly Source[]) => all.map(one => one.id).join(), before = this.#sources;
      this.#sources = sources;
      this.#known.resolve();
      if (before && ids(before) !== ids(sources)) await caller.call(ring, { at: new Date(context.now()).toISOString() });
    });
  }

  /** An answer is read again only after an act on a record that it has read. For what the clock alone changes, one is made on this device when the hour has come. */
  #wake(next: number) {
    if (next === Infinity) { this.#context.work.forget("next"); return; }
    const at = new Date(next).toISOString();
    this.#context.work.at(at, "next", async caller => { await caller.call(ring, { at }); });
  }

  async read(look: Eye) {
    await this.#known.promise;
    look.get(clock, theClock);
    const missing: { source: string; why: string }[] = [], here: Listed[] = [], away: Listed[] = [], { person, agent } = look.by;
    const found = await Promise.all((this.#sources ?? []).map(async (source): Promise<readonly [string, Waiting]> => {
      try { return [source.id, await (source.code ?? await source.load()).read(look)]; }
      catch (error) {
        look.signal.throwIfAborted();
        missing.push({ source: source.id, why: error instanceof Refusal ? this.#context.say(error.says) : String(error) });
        return [source.id, { entries: [] }];
      }
    }));
    const now = this.#context.now(), ahead = (at: string | null | undefined) => { const time = at ? Date.parse(at) : now; return time > now ? time : Infinity; };
    let next = Infinity;
    for (const [source, { entries, next: change }] of found) {
      next = Math.min(next, ahead(change));
      for (const one of entries) {
        const kept = look.get(marks, markOf(person, null, one.entry)), mark = kept?.round === one.round ? kept : undefined;
        const own = agent ? look.get(marks, markOf(person, agent.id, one.entry)) : mark;
        const until = mark?.until && ahead(mark.until) < Infinity ? mark.until : null;
        next = Math.min(next, ahead(until));
        (mark?.away || until ? away : here).push({ ...one, source, read: own?.round === one.round && own.read, until });
      }
    }
    this.#wake(next);
    return { here, away, missing };
  }
}
