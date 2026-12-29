import { limits, type Ask, type Found, type Happened, type HappenedSource, type listActivity, type Listed } from "../../contracts/activity.ts";
import { Refusal, type Event, type Eye, type Look, type Of } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";

export type Answer = Of<typeof listActivity.output>;
export type Spot = Pick<Happened, "at" | "line">;
export interface Source { readonly id: string; readonly code: HappenedSource | undefined; load(): Promise<HappenedSource> }

const text = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
/** Newest first; what has the same moment stands by its key, from z to a. */
export const inOrder = (a: Spot, b: Spot): number => text(b.at, a.at) || text(b.line, a.line);
const after = (spot: Spot | null, one: Spot): boolean => !spot || inOrder(spot, one) < 0;
const later = (a: string | null, b: string | null): string | null => a === null || b !== null && b > a ? b : a;

export const written = ({ at, line }: Spot): string => `${at} ${line}`;
export function spotOf(words: string): Spot {
  const [at, line] = [words.slice(0, 24), words.slice(25)];
  if (!line || words[24] !== " " || Number.isNaN(Date.parse(at)) || new Date(at).toISOString() !== at) throw new Refusal("wrong-place", { zh: "`before` 要用上一次答案的 `next`。", en: "`before` takes the `next` of an answer." });
  return { at, line };
}

/** One source while it is read: what it has given and nobody has taken yet, and how far down it is known. */
class Stream {
  readonly #source: Source;
  readonly #waiting: Happened[] = [];
  reached: Spot | null;
  end = false;
  since: string | null = null;

  constructor(source: Source, before: Spot | null) { this.#source = source; this.reached = before; }

  get id(): string { return this.#source.id; }
  get head(): Happened | undefined { return this.#waiting[0]; }
  take(): void { this.#waiting.shift(); }
  async more(look: Eye, ask: Omit<Ask, "before">): Promise<void> {
    const code = this.#source.code ?? await this.#source.load(), from = this.reached;
    const { lines, end, reached, since }: Found = await code.read(look, { ...ask, before: from });
    const next = lines.filter(line => after(from, line)).sort(inOrder), deepest = [...next.slice(-1), ...reached && after(from, reached) ? [reached] : []].sort(inOrder).at(-1);
    this.#waiting.push(...next);
    this.reached = deepest ?? from;
    this.end = end || !deepest;
    this.since = later(this.since, since);
  }
}

export interface Reading {
  readonly before: Spot | null;
  readonly ask: Omit<Ask, "before" | "most">;
  /** How many lines are wanted, and which of them count. */
  readonly limit: number;
  fits(line: Listed): boolean;
  /** Every line that was read, also those that don’t fit. */
  met(line: Listed): void;
  /** The time for reading on when little fits is over. */
  spent(): boolean;
  /** Resolves when no slow source is waited for any more, which is then said in these words. */
  readonly late: Promise<unknown>;
  readonly slow: string;
  why(error: unknown): string;
}
export type Read = Pick<Answer, "next" | "since" | "missing"> & { readonly lines: readonly Listed[] };

/**
 * Several sources, one order. A line is given once nobody can still have a newer one, so the next page begins exactly where this one ends.
 * A source that fails or is late is named and left out; the others go on without it.
 */
export async function read(sources: readonly Source[], look: Eye, { before, ask, limit, fits, met, spent, late, slow, why }: Reading): Promise<Read> {
  const lines: Listed[] = [], missing: Answer["missing"][number][] = [], most = Math.max(100, Math.min(limits.most, limit));
  let streams = sources.map(source => new Stream(source, before)), at = before, end = false;
  while (!end) {
    const asked = streams.filter(one => !one.head && !one.end), failed = new Set<Stream>();
    await Promise.all(asked.map(async one => {
      const told = await Promise.race([
        one.more(look, { ...ask, most }).then(() => null, (error: unknown) => { look.signal.throwIfAborted(); return { source: one.id, why: why(error), late: false }; }),
        late.then(() => ({ source: one.id, why: slow, late: true })),
      ]);
      if (told) { failed.add(one); missing.push(told); }
    }));
    if (failed.size) streams = streams.filter(one => !failed.has(one));
    for (;;) {
      const heads = streams.flatMap(one => one.head ? [{ one, line: one.head }] : []).sort((a, b) => inOrder(a.line, b.line)), first = heads[0];
      const known = streams.filter(one => !one.head && !one.end).map(one => one.reached!).sort(inOrder)[0];
      if (!first || known && inOrder(known, first.line) < 0) {
        if (known) at = known; else end = true;
        break;
      }
      first.one.take();
      if (at && !after(at, first.line)) continue;
      const line: Listed = { ...first.line, source: first.one.id };
      at = { at: line.at, line: line.line };
      met(line);
      if (fits(line)) lines.push(line);
      if (lines.length === limit) { end = streams.every(one => !one.head && one.end); return { lines, next: end ? null : written(at), since: sinceOf(streams), missing }; }
    }
    if (!end && spent()) break;
  }
  return { lines, next: end || !at ? null : written(at), since: sinceOf(streams), missing };
}
const sinceOf = (streams: readonly Stream[]) => streams.reduce<string | null>((since, one) => later(since, one.since), null);

// Several that make one line

/** So many that somebody has changed in one go make one line. */
const BULK = 5, PAUSE = 600_000;
/** `key` stays the same while more of the same comes, so what somebody has opened stays open. */
export interface Together extends Listed { readonly key: string; readonly parts: readonly Listed[] }
export const whoOf = ({ by, from }: Pick<Happened, "by" | "from">): string => by ? by.agent ? `${by.person}/${by.agent}` : by.person : from;

function joined(key: string, parts: readonly Listed[], name: Listed, more: Partial<Listed> = {}): Together {
  const first = parts.reduce((least, one) => (one.first ?? one.at) < least ? one.first ?? one.at : least, parts[0]!.first ?? parts[0]!.at);
  return {
    ...parts[0]!, key, event: name.event, says: name.says, ...more, times: parts.reduce((sum, one) => sum + one.times, 0), first,
    concerns: parts.some(one => one.concerns), fresh: parts.some(one => one.fresh), private: parts.some(one => one.private), parts,
  };
}
const alone = (line: Listed): Together => ({ ...line, key: line.line, parts: [] });
const shared = <T>(all: readonly T[]): T | null => all.every(one => one === all[0]) ? all[0]! : null;
/** The deepest folder in which all of them lie. */
export function folderOf(paths: readonly string[]): string {
  const [first = [], ...others] = paths.map(path => path.split("/").slice(0, -1));
  const apart = first.findIndex((part, at) => others.some(one => one[at] !== part));
  return (apart < 0 ? first : first.slice(0, apart)).join("/");
}

/**
 * What one person or agent did to one item on one day is one line, named after what says the most of it. So are five and more items to which he did the same in one go.
 * The lines come newest first, and so does the answer.
 */
export function gathered(lines: readonly Listed[], weight: (line: Listed) => number = () => 0): Together[] {
  const same = Map.groupBy(lines, one => one.item || one.path ? `${localDay(one.at)} ${whoOf(one)} ${one.item ?? one.path}` : written(one));
  const single = [...same].map(([key, parts]) => {
    if (parts.length === 1) return alone(parts[0]!);
    const name = parts.reduce((best, one) => weight(one) > weight(best) ? one : best);
    return joined(key, parts, name);
  });
  const runs: Together[][] = [], open = new Map<string, Together[]>();
  for (const one of single) {
    const key = `${localDay(one.at)} ${whoOf(one)} ${one.event}`, run = open.get(key);
    if (run && Date.parse(run.at(-1)!.at) - Date.parse(one.at) <= PAUSE) run.push(one);
    else { const begun = [one]; open.set(key, begun); runs.push(begun); }
  }
  return runs.flatMap(run => {
    if (run.length < BULK) return run;
    const paths = run.map(one => one.path), place = shared(run.map(one => one.place));
    const folder = paths.every(path => path !== null) ? folderOf(paths) : null;
    return [{ ...joined(`go ${run.at(-1)!.key}`, run, run[0]!, { item: null, part: null, path: folder, place: folder ?? place, under: folder || (place && run[0]!.under) || null }), times: run.length, parts: run }];
  }).sort(inOrder);
}

/** How much an event says about its item. A state that was reached says the most, as long as it holds; that somebody changed something says the least. */
export const weigh = (events: ReadonlyMap<string, Event<any>>, look: Pick<Look, "get">) => ({ event: id, item }: Pick<Happened, "event" | "item">): number => {
  const event = events.get(id);
  if (!event) return 1;
  if (event.to) {
    const row = item ? look.get(event.of, item as never) as Readonly<Record<string, unknown>> | undefined : undefined;
    return row && Object.entries(event.to).every(([field, values]) => (values as readonly unknown[]).includes(row[field])) ? 3 : 1;
  }
  return event.is === "changed" ? event.fields ? 1 : 0 : 2;
};

// The list of somebody who reads on

/**
 * All that a page has read, from the top down to where somebody has scrolled. The top is asked again by itself after each act; what stands below it is then read once more,
 * because work that arrives late belongs further down. What stands there stays until it is known anew, so nothing jumps, is there twice or gets lost.
 */
export class Reel {
  readonly #ask: (before: string) => Promise<Answer>;
  readonly #rest: () => Promise<unknown>;
  readonly #show: () => void;
  readonly #lines = new Map<string, Listed>();
  /** How far down somebody has read: undefined before the first answer, null when nothing is older. */
  #depth: Spot | null | undefined;
  /** How far down it is known since the last change. */
  #known: Spot | null | undefined;
  #turn = 0;
  #wanted = false;
  #reading = false;
  #ended = false;
  #sorted: readonly Listed[] | undefined;
  answer: Answer | undefined;
  since: string | null = null;
  failed: unknown = null;

  constructor(ask: (before: string) => Promise<Answer>, show: () => void, rest: () => Promise<unknown>) { this.#ask = ask; this.#show = show; this.#rest = rest; }

  get lines(): readonly Listed[] { return this.#sorted ??= [...this.#lines.values()].sort(inOrder); }
  /** Whether there may be older ones. */
  get more(): boolean { return this.#depth !== null; }
  get reading(): boolean { return this.#wanted; }

  top(answer: Answer): void {
    this.answer = answer;
    this.since = answer.since;
    this.failed = null;
    this.#turn++;
    this.#take(answer, null);
    if (this.#depth === undefined) this.#depth = this.#known;
    this.#show();
    void this.#go();
  }
  older(): void {
    if (this.#wanted || !this.#depth) return;
    this.#wanted = true;
    this.failed = null;
    this.#show();
    void this.#go();
  }
  end(): void { this.#ended = true; }

  #take(answer: Answer, before: Spot | null): void {
    const next = answer.next === null ? null : spotOf(answer.next), missing = new Set(answer.missing.map(one => one.source));
    for (const [key, line] of this.#lines) if (after(before, line) && (!next || !after(next, line)) && !missing.has(line.source)) this.#lines.delete(key);
    for (const line of answer.lines) this.#lines.set(line.line, line);
    this.since = later(this.since, answer.since);
    this.#sorted = undefined;
    this.#known = next;
  }
  /** Whether everything down to where somebody has read is known anew. */
  get #whole(): boolean { return !this.#known || this.#depth !== null && this.#depth !== undefined && inOrder(this.#known, this.#depth) >= 0; }

  async #go(): Promise<void> {
    if (this.#reading) return;
    this.#reading = true;
    try {
      while (!this.#ended && this.#known && (!this.#whole || this.#wanted)) {
        const deeper = this.#whole, turn = this.#turn;
        if (!deeper && !this.#wanted) { await this.#rest(); if (turn !== this.#turn) continue; }
        const before = this.#known, answer = await this.#ask(written(before));
        if (this.#ended) return;
        if (turn !== this.#turn) continue;
        this.#take(answer, before);
        if (deeper) { this.#wanted = false; this.#depth = this.#known; }
        this.#show();
      }
      if (this.#whole) this.#depth = this.#known ?? null;
    } catch (error) {
      this.failed = error;
    } finally {
      this.#wanted = this.#wanted && this.failed === null && this.#depth !== null;
      this.#reading = false;
      if (!this.#ended) this.#show();
    }
  }
}
