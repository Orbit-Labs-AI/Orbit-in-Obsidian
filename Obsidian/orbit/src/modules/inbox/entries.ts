import { watchItems } from "../../shared/points.ts";
import {
  clock, kinds, limits, progress, readMarkState, ring, saveSnapshot, SNAPSHOT_VERSION, snapshotOf, snapshots, updateEntries, waiting,
  type Kind, type Listed, type listWaiting, type SettledEntry, type Waiting, type WaitingSource,
} from "../../contracts/inbox.ts";
import { leaving, Refusal, type Context, type Eye, type Item, type Key, type Of, type Speaker, type Stay } from "../../kernel/index.ts";
import { foldText } from "../../shared/match/fold.ts";
import { nextSettledEntries } from "./held.ts";
import type { MarkChange } from "./marks.ts";

type Source = Item<Record<never, never>, WaitingSource>;
export type Answer = Of<typeof listWaiting.output>;
export type InboxTab = "waiting" | "progress" | "away";
export type { MarkChange };
export const theClock = "clock:inbox" satisfies Key<"clock">;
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

export function inProgressOrder(a: Listed, b: Listed): number {
  return text(b.since ?? "", a.since ?? "")
    || text(a.title, b.title)
    || text(a.entry, b.entry);
}

export function searched(entries: readonly Listed[], search: string): readonly Listed[] {
  const asked = foldText(search).trim();
  return asked ? entries.filter(one => [one.title, one.line, one.passage, one.where, one.from?.agent, one.from?.person].some(words => words && foldText(words).includes(asked))) : entries;
}

export function readCachedSnapshot(stay: Pick<Stay, "get" | "me" | "workspace">, of: InboxTab): Answer | null {
  const workspace = stay.workspace.kind, person = workspace === "solo" ? "" : stay.me;
  const cached = stay.get(snapshots, snapshotOf(workspace, stay.me, of));
  if (!cached || cached.version !== SNAPSHOT_VERSION || cached.workspace !== workspace || cached.person !== person) return null;
  const recent = of === "away" ? readSettledSnapshots(stay) : undefined;
  return { entries: cached.entries, all: cached.all, counts: cached.counts, missing: [], ...(recent?.length ? { settled: recent } : {}) };
}

export function readSettledSnapshots(stay: Pick<Eye, "get" | "by"> | Pick<Stay, "get" | "me" | "workspace">, workspaceKind?: "solo" | "team"): readonly SettledEntry[] {
  const workspace = workspaceKind ?? ("workspace" in stay ? stay.workspace.kind : "solo");
  const rawPerson = "me" in stay ? stay.me : stay.by.person;
  const person = workspace === "solo" ? "" : rawPerson;
  const record = stay.get(snapshots, snapshotOf(workspace, rawPerson, "waiting"));
  if (!record || record.version !== SNAPSHOT_VERSION || record.workspace !== workspace || record.person !== person) return [];
  return record.settled ?? [];
}

function snapshotSignature(data: Pick<Answer, "entries" | "all" | "counts">): string {
  const { counts, all, entries } = data;
  return `${all}|${counts.waiting},${counts.unread},${counts.away}|${entries.map(one =>
    `${one.entry}:${one.round}:${one.kind}:${Number(one.read)}:${one.until ?? ""}:${one.due ?? ""}:${one.hold ?? ""}:${one.title}`).join("\u001f")}`;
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

type LeavingStay = Pick<Stay, "call" | "get" | "me" | "workspace" | "leaving"> & Partial<Pick<Stay, "on">>;

export class LeavingFlush {
  readonly #stay: LeavingStay;
  readonly #pending = new Set<Promise<unknown>>();
  readonly #saved = new Map<InboxTab, string>();

  constructor(stay: LeavingStay) {
    this.#stay = stay;
    stay.leaving(() => this.flush());
    if (typeof stay.on === "function") stay.on(leaving, () => this.flush());
  }

  track<T>(work: PromiseLike<T>): Promise<T> {
    const promise = Promise.resolve(work);
    this.#pending.add(promise);
    const over = () => { this.#pending.delete(promise); };
    void promise.then(over, over);
    return promise;
  }

  saveSnapshot(of: InboxTab, answer: Answer, now = Date.now()): void {
    if (answer.missing.length > 0) return;
    const entries = answer.entries.slice(0, limits.page);
    const sig = snapshotSignature({ entries, all: answer.all, counts: answer.counts });
    if (this.#saved.get(of) === sig) return;
    const current = readCachedSnapshot(this.#stay, of);
    if (current && snapshotSignature(current) === sig) { this.#saved.set(of, sig); return; }
    let nextSettled: SettledEntry[] | undefined;
    if (of === "waiting" && current) {
      const cachedAway = readCachedSnapshot(this.#stay, "away")?.entries ?? [];
      const existingSettled = readSettledSnapshots(this.#stay);
      nextSettled = nextSettledEntries(current.entries, entries, cachedAway, existingSettled, now);
    }
    this.#saved.set(of, sig);
    void this.track(this.#stay.call(saveSnapshot, {
      of, entries, all: answer.all, counts: answer.counts,
      ...(nextSettled ? { settled: nextSettled } : {}),
    }).then(
      () => undefined,
      () => { if (this.#saved.get(of) === sig) this.#saved.delete(of); },
    ));
  }

  async flush(): Promise<void> {
    if (this.#pending.size > 0) await Promise.allSettled([...this.#pending]);
  }
}

export const createLeavingFlush = (stay: LeavingStay): LeavingFlush => new LeavingFlush(stay);

export class Entries {
  readonly #context: Context;
  readonly #sources;
  readonly #progressSources;

  constructor(context: Context) {
    this.#context = context;
    const watch = (pt: typeof waiting | typeof progress, key: string) => watchItems<Source, Speaker>(
      context.signal,
      tell => context.items(pt, tell),
      (sources, before, caller) => {
        const ids = (all: readonly Source[]) => all.map(one => one.id).join();
        if (ids(before) !== ids(sources)) {
          context.work.once(key, "now", async from => {
            await from.call(ring, { at: new Date(context.now()).toISOString() });
          }, caller);
        }
      },
    );
    this.#sources = watch(waiting, "inbox.sources");
    this.#progressSources = watch(progress, "inbox.progress-sources");
  }

  #wake(next: number) {
    if (next === Infinity) { this.#context.work.forget("next"); return; }
    const at = new Date(next).toISOString();
    this.#context.work.at(at, "next", async caller => { await caller.call(ring, { at }); });
  }

  async read(look: Eye) {
    await this.#sources.ready;
    look.get(clock, theClock);
    const missing: { source: string; why: string }[] = [], here: Listed[] = [], away: Listed[] = [], alone = this.#context.workspace.kind === "solo";
    const found = await Promise.all(this.#sources.now.map(async (source): Promise<readonly [string, Waiting]> => {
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

  async readProgress(look: Eye) {
    await this.#progressSources.ready;
    look.get(clock, theClock);
    const missing: { source: string; why: string }[] = [], rows: Listed[] = [], alone = this.#context.workspace.kind === "solo";
    const found = await Promise.all(this.#progressSources.now.map(async (source): Promise<readonly [string, Waiting]> => {
      try { return [source.id, await (source.code ?? await source.load()).read(look)]; }
      catch (error) {
        look.signal.throwIfAborted();
        missing.push({ source: source.id, why: error instanceof Refusal ? this.#context.say(error.says) : String(error) });
        return [source.id, { entries: [] }];
      }
    }));
    for (const [source, { entries }] of found) {
      for (const one of entries) {
        const isPrivate = one.private !== false;
        const state = readMarkState(look, one.entry, one.round, look.by, alone, isPrivate);
        if (state.away) continue;
        rows.push({ ...one, private: isPrivate, source, read: state.read, until: null });
      }
    }
    return { entries: rows, missing };
  }
}
