import {
  clock, kinds, limits, readMarkState, ring, saveSnapshot, SNAPSHOT_VERSION, snapshotOf, snapshots, theClock, updateEntries, waiting,
  type Kind, type Listed, type listWaiting, type Waiting, type WaitingSource,
} from "../../contracts/inbox.ts";
import { leaving, Refusal, type Context, type Eye, type Item, type Of, type Speaker, type Stay } from "../../kernel/index.ts";
import { foldText } from "../../shared/match/fold.ts";

type Source = Item<Record<never, never>, WaitingSource>;
export type Answer = Of<typeof listWaiting.output>;
export type InboxTab = "waiting" | "away";
export type MarkChange = Of<typeof updateEntries.input>["set"];
const ranks = new Map(Object.keys(kinds).map((id, at) => [id as Kind, at]));

const text = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export function inOrder(a: Listed, b: Listed): number {
  return Number(b.until !== null) - Number(a.until !== null)
    || text(a.until ?? "", b.until ?? "")
    || Number(a.due === null) - Number(b.due === null)
    || text(a.due ?? "9", b.due ?? "9")
    || text(a.since ?? "9", b.since ?? "9")
    || ranks.get(a.kind)! - ranks.get(b.kind)!
    || text(a.title, b.title)
    || text(a.entry, b.entry);
}

export function searched(entries: readonly Listed[], search: string): readonly Listed[] {
  const asked = foldText(search).trim();
  return asked ? entries.filter(one => [one.title, one.line, one.where, one.from?.agent, one.from?.person].some(words => words && foldText(words).includes(asked))) : entries;
}

export function readCachedSnapshot(stay: Pick<Stay, "get" | "me" | "workspace">, of: InboxTab): Answer | null {
  const workspace = stay.workspace.kind, person = workspace === "solo" ? "" : stay.me;
  const cached = stay.get(snapshots, snapshotOf(workspace, stay.me, of));
  if (!cached || cached.version !== SNAPSHOT_VERSION || cached.workspace !== workspace || cached.person !== person) return null;
  return { entries: cached.entries, all: cached.all, counts: cached.counts, missing: [] };
}

export function snapshotSignature(data: Pick<Answer, "entries" | "all" | "counts">): string {
  const { counts, all, entries } = data;
  return `${all}|${counts.waiting},${counts.unread},${counts.away}|${entries.map(one =>
    `${one.entry}:${one.round}:${one.kind}:${Number(one.read)}:${one.until ?? ""}:${one.due ?? ""}:${one.title}`).join("\u001f")}`;
}

export async function markEntries(speaker: Pick<Speaker, "call">, which: readonly Listed[], change: MarkChange): Promise<void> {
  for (const isPrivate of [false, true]) {
    const part = which.filter(one => Boolean(one.private) === isPrivate);
    for (let at = 0; at < part.length; at += limits.atOnce) {
      await speaker.call(updateEntries, {
        entries: part.slice(at, at + limits.atOnce).map(({ entry, round }) => ({ entry, round })),
        set: change,
        ...(isPrivate && { private: true }),
      });
    }
  }
}

export async function markShownRead(speaker: Pick<Speaker, "call">, shown: readonly Listed[]): Promise<void> {
  const unread = shown.filter(one => !one.read);
  if (!unread.length) return;
  await markEntries(speaker, unread, { read: true });
}

export interface LeavingFlush {
  track<T>(work: PromiseLike<T>): Promise<T>;
  saveSnapshot(of: InboxTab, answer: Answer): void;
  flush(caller?: Pick<Speaker, "call">): Promise<void>;
}

export function createLeavingFlush(stay: Pick<Stay, "call" | "get" | "me" | "workspace" | "leaving"> & Partial<Pick<Stay, "on">>): LeavingFlush {
  const pending = new Set<Promise<unknown>>();
  const saved = new Map<InboxTab, string>();
  let queued: { readonly of: InboxTab; readonly answer: Answer; readonly sig: string } | null = null;

  const track = <T>(work: PromiseLike<T>): Promise<T> => {
    const promise = Promise.resolve(work);
    pending.add(promise);
    void promise.finally(() => { pending.delete(promise); });
    return promise;
  };

  const writeSnapshot = (speaker: Pick<Speaker, "call">, of: InboxTab, answer: Answer, sig: string): Promise<unknown> => {
    saved.set(of, sig);
    const entries = answer.entries.slice(0, limits.page);
    return track(speaker.call(saveSnapshot, { of, entries, all: answer.all, counts: answer.counts }).then(
      () => undefined,
      () => { if (saved.get(of) === sig) saved.delete(of); },
    ));
  };

  const save = (of: InboxTab, answer: Answer) => {
    if (answer.missing.length > 0) return;
    const entries = answer.entries.slice(0, limits.page);
    const sig = snapshotSignature({ entries, all: answer.all, counts: answer.counts });
    if (saved.get(of) === sig) return;
    const current = readCachedSnapshot(stay, of);
    if (current && snapshotSignature(current) === sig) { saved.set(of, sig); return; }
    queued = { of, answer: { ...answer, entries }, sig };
    const next = queued;
    queued = null;
    void writeSnapshot(stay, next.of, next.answer, next.sig);
  };

  const flush = async (caller?: Pick<Speaker, "call">): Promise<void> => {
    if (queued) {
      const next = queued;
      queued = null;
      void writeSnapshot(caller ?? stay, next.of, next.answer, next.sig);
    }
    if (pending.size > 0) await Promise.allSettled([...pending]);
  };

  stay.leaving(() => flush());
  if (typeof stay.on === "function") stay.on(leaving, (_value, caller) => flush(caller));

  return { track, saveSnapshot: save, flush };
}

export class Entries {
  readonly #context: Context;
  readonly #known = Promise.withResolvers<void>();
  #sources: readonly Source[] | undefined;

  constructor(context: Context) {
    this.#context = context;
    context.defer(() => { this.#known.resolve(); });
    context.items(waiting, (sources, caller) => {
      const ids = (all: readonly Source[]) => all.map(one => one.id).join(), before = this.#sources;
      this.#sources = sources;
      this.#known.resolve();
      if (before && ids(before) !== ids(sources)) {
        context.work.once("inbox.sources", "now", async from => {
          await from.call(ring, { at: new Date(context.now()).toISOString() });
        }, caller);
      }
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
    const missing: { source: string; why: string }[] = [], here: Listed[] = [], away: Listed[] = [], alone = this.#context.workspace.kind === "solo";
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
        const isPrivate = one.private !== false;
        const state = readMarkState(look, one.entry, one.round, look.by, alone, isPrivate);
        const until = state.until && ahead(state.until) < Infinity ? state.until : null;
        next = Math.min(next, ahead(until));
        (state.away || until ? away : here).push({ ...one, private: isPrivate, source, read: state.read, until });
      }
    }
    this.#wake(next);
    return { here, away, missing };
  }
}
