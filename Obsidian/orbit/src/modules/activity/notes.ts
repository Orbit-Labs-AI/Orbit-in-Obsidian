import { limits, noteChanged, noteDays, type Ask, type Found, type Happened, type HappenedSource, type Origin as Way } from "../../contracts/activity.ts";
import { vaultHistory } from "../../contracts/services.ts";
import { digest, files, filesChanged, leaving, type Context, type Eye, type FileChange, type Look, type Of, type Origin, type Rec, type Tx } from "../../kernel/index.ts";
import { addDays, localDay, type Day } from "../../shared/day.ts";
import { inOrder } from "./merge.ts";
import { isNote, noteLine, type Things } from "./things.ts";

type Change = Of<typeof noteChanged.input>["changes"][number];
type Row = Rec<typeof noteDays>;
type Note = Row["notes"][string];
type Hand = Pick<Change, "from" | "agent">;

/** An edit is written down once the writing has paused for so long. */
const PAUSE = 30_000, ALARM = "activity.notes";
/** Each hand on each note stands for itself: the person’s, each agent’s, and what came from elsewhere. */
const keyOf = ({ from, agent }: { readonly from: Change["from"]; readonly agent?: string | undefined }, path: string): string => `${from}${agent ? `/${encodeURIComponent(agent)}` : ""} ${path}`;
/** A second slash separates a private import ID from a live hand; agent IDs are URI-encoded. */
const imported = (key: string) => key.startsWith("here//") || key.startsWith("outside//");
const liveDay = (row: Row) => Boolean(row.noted || row.began || Object.keys(row.notes).some(key => !imported(key)));
const pathOf = (key: string): string => key.slice(key.indexOf(" ") + 1), wayOf = (key: string): Way => key.slice(0, key.indexOf(" ")).split("/", 1)[0] as Way;
const agentOf = (key: string): string | null => { const id = key.slice(0, key.indexOf(" ")).split("/", 2)[1]; return id ? decodeURIComponent(id) : null; };
const startOf = (day: Day): string => new Date(`${day}T00:00:00`).toISOString();

/** What is left of a note that has changed again: one that was made today stays new, and one that was made and deleted by the same hand on one day never was. */
function again(before: Change["is"] | undefined, now: Change["is"]): Change["is"] | null {
  if (!before) return now;
  if (now === "deleted") return before === "created" || before === "attached" ? null : "deleted";
  if (before === "deleted") return "changed";
  return before === "moved" ? now : before;
}

/** From when and up to when everything is noted. Where the first days are forgotten, the record is complete from the oldest one that is kept. */
export function span(look: { all(of: typeof noteDays): Iterable<Row> }): { readonly began: string | null; readonly upTo: string | null } {
  let began: string | null = null, upTo: string | null = null, first: Day | null = null;
  for (const row of look.all(noteDays)) {
    if (row.began && (!began || row.began < began)) began = row.began;
    if (row.noted && (!upTo || row.noted > upTo)) upTo = row.noted;
    if (row.date && (!first || row.date < first) && liveDay(row)) first = row.date;
  }
  return { began: began ?? (first && startOf(first)), upTo };
}

/** Hears of every file that changes, waits until the writing pauses, and keeps on this device which note it was, when, and where the change came from. Never a word of it. */
export class NoteLog {
  readonly #context: Context;
  readonly #things: Things;
  readonly #open = new Map<string, Change & { readonly began: number; readonly last: number }>();
  #armed = false;

  constructor(context: Context, things: Things) {
    this.#context = context;
    this.#things = things;
    context.hear(filesChanged, change => { this.#hear(change); });
    context.hear(leaving, () => this.#write(true));
    context.defer(() => { context.work.forget(ALARM); });
  }

  /** Once, when the module begins: what has changed since the last note of it is found by the times that the file index knows already. No file is read. */
  async catchUp(): Promise<void> {
    const { own } = this.#context, now = this.#context.now(), { upTo } = span(own), changes: Change[] = [], tells = this.#things.tellsOfEach();
    if (upTo) for (const { path, folder, changed } of this.#context.use(files).all()) {
      if (!folder && Math.floor(changed) > Date.parse(upTo) && isNote(path) && tells(path)) changes.push({ path, is: "changed", from: "outside", at: new Date(Math.min(changed, now)).toISOString() });
    }
    changes.sort((a, b) => a.at < b.at ? 1 : -1);
    await own.call(noteChanged, { changes: changes.slice(0, limits.notes), noted: new Date(now).toISOString() });
  }

  #way(origin: Origin): Hand {
    if (origin.is === "typed") return { from: "here" };
    if (origin.is === "orbit") return { from: "here", ...origin.by.agent && { agent: origin.by.agent.id } };
    return { from: origin.is === "other" ? "outside" : this.#context.workspace.kind === "solo" ? "mine" : "away" };
  }
  #hear({ files: changed, moved, at: observed }: FileChange): void {
    const now = this.#context.now(), at = new Date(observed ?? now).toISOString(), tells = this.#things.tellsOfEach(), open = moved.length ? Map.groupBy(this.#open, ([, one]) => one.path) : null;
    for (const { path, is, origin } of changed) {
      if ((isNote(path) || is === "created") && tells(path)) this.#put({ path, is: isNote(path) ? is : "attached", at, ...this.#way(origin) }, now);
    }
    for (const { from, to, folder: whole, origin } of moved) {
      const pairs = whole ? [...this.#context.use(files).all()].filter(one => !one.folder && one.path.startsWith(`${to}/`)).map(one => [from + one.path.slice(to.length), one.path] as const) : [[from, to] as const];
      for (const [was, path] of pairs) if (isNote(path) && tells(path)) {
        for (const [key, one] of open?.get(was) ?? []) { this.#open.delete(key); this.#open.set(keyOf(one, path), { ...one, path, was: one.was ?? was }); }
        this.#put({ path, is: "moved", at, was, ...this.#way(origin) }, now);
      }
    }
    if (this.#open.size) this.#arm(PAUSE);
  }
  #put(change: Change, now: number): void {
    const key = keyOf(change, change.path), before = this.#open.get(key), is = again(before?.is, change.is);
    if (is === null) { this.#open.delete(key); return; }
    const was = before?.was ?? change.was;
    this.#open.set(key, { ...change, is, ...was && { was }, began: before?.began ?? now, last: now });
  }
  /** One alarm, and none while nothing changes. */
  #arm(ms: number): void {
    if (this.#armed) return;
    this.#armed = true;
    this.#context.work.after(ms, ALARM, async () => { this.#armed = false; await this.#write(false); });
  }
  async #write(all: boolean): Promise<void> {
    const now = this.#context.now(), ready = [...this.#open].filter(([, one]) => all || now - one.last >= PAUSE).slice(0, limits.notes);
    for (const [key] of ready) this.#open.delete(key);
    const waiting = [...this.#open.values()];
    if (waiting.length) this.#arm(Math.max(1, PAUSE - (now - Math.min(...waiting.map(one => one.last)))));
    if (!ready.length) return;
    await this.#context.own.call(noteChanged, {
      changes: ready.map(([, { began: _, last: __, ...change }]) => change), noted: new Date(Math.min(now, ...waiting.map(one => one.began - 1))).toISOString(),
    });
  }
}

/** Imported days can be created after a newer live day. Reuse expired rows by date before the store ever has to evict by creation order. */
export function noteSlots(tx: Tx) {
  const byDate = new Map<Day, Row>(), spare: Row[] = [];
  for (const row of tx.all(noteDays)) {
    if (row.date) byDate.set(row.date, row);
    else spare.push(row);
  }
  let size = byDate.size + spare.length;
  const empty = (row: Row) => Object.fromEntries(Object.keys(row.notes).map(key => [key, null]));
  return {
    byDate, spare,
    add(date: NonNullable<Row["date"]>, notes: Record<string, Note>, began?: string | null, noted?: string | null) {
      const slot = size >= limits.days && spare.pop();
      if (slot) {
        tx.change(noteDays, slot.day, { date, began: began ?? null, noted: noted ?? null, notes: { ...empty(slot), ...notes } });
      } else {
        const key = `day:${date}` as const;
        tx.create(noteDays, { date, notes, ...began && { began }, ...noted && { noted } }, tx.get(noteDays, key) ? {} : { key });
        size++;
      }
    },
    clear() {
      for (const row of spare) if (row.date) tx.change(noteDays, row.day, { date: null, began: null, noted: null, notes: empty(row) });
    },
  };
}

/**
 * Lays changes over the days on which they were made, and says in the same write from when and up to when everything is noted: a crash between the two would tell them twice.
 * A note that was moved keeps what stood under its old path, also on the days before. What is older than the days that are kept is left out, or a long record from before would push out the days of this device.
 * Beyond so many entries in all the oldest days are forgotten, because each write costs as much as the whole record is long.
 */
export function noteDown(tx: Tx, { changes, noted, began }: Of<typeof noteChanged.input>, now: string): void {
  type Set = { date?: Row["date"]; began?: string | null; noted?: string | null };
  const slots = noteSlots(tx), kept = [...slots.byDate.values()], live = kept.filter(liveDay);
  const first = live.map(row => row.date!).sort()[0], today = addDays(localDay(now), 1 - limits.days);
  const days = new Map<Day, { readonly row: Row | undefined; readonly notes: Map<string, Note | null>; readonly set: Set }>();
  // Where the beginning is forgotten, nothing is laid before the first day that is left: the record would claim to be complete from there.
  const oldest = first && first > today && !live.some(row => row.began) && !began ? first : today;
  const dayOf = (day: Day) => { let found = days.get(day); if (!found) { const row = slots.byDate.get(day); days.set(day, found = { row, notes: new Map(), set: row?.date ? {} : { date: day as NonNullable<Row["date"]> } }); } return found; };
  const moved = new Map(changes.flatMap(one => one.was ? [[one.was, one.path] as const] : []));
  if (moved.size) for (const { date, notes: before } of kept) for (const [key, note] of Object.entries(before)) {
    if (imported(key)) continue;
    const path = moved.get(pathOf(key));
    if (path === undefined) continue;
    const { notes } = dayOf(date!);
    notes.set(key, null);
    notes.set(key.slice(0, key.indexOf(" ") + 1) + path, { ...note, was: note.was ?? pathOf(key) });
  }
  for (const { path, is, from, at, was, agent } of changes) {
    if (localDay(at) < oldest) continue;
    const { row, notes } = dayOf(localDay(at)), key = keyOf({ from, agent }, path), note = notes.has(key) ? notes.get(key) ?? undefined : row?.notes[key], left = again(note?.is, is), before = note?.was ?? was;
    const since = note && (note.first ?? note.last), times = (note?.times ?? Number(Boolean(note))) + 1;
    notes.set(key, left && { is: left, last: note && note.last > at ? note.last : at, arrived: now, ...times > 1 && { times, first: since && since < at ? since : at }, ...before && { was: before } });
  }
  const start = began ? localDay(began) < oldest ? startOf(oldest) : began : live.length ? null : noted;
  if (start) {
    for (const row of kept) if (row.began) dayOf(row.date!).set.began = null;
    dayOf(localDay(start)).set.began = start;
  }
  if (localDay(noted) >= oldest) dayOf(localDay(noted)).set.noted = noted;

  const after = new Map(kept.map(row => [row.date! as Day, Object.keys(row.notes).length]));
  for (const [day, { row, notes }] of days) {
    const all = Object.entries({ ...row?.notes, ...Object.fromEntries(notes) }).filter((one): one is [string, Note] => one[1] !== null);
    if (all.length > limits.notes) for (const [key] of all.sort(([, a], [, b]) => a.last < b.last ? -1 : 1).slice(0, all.length - limits.notes)) notes.set(key, null);
    after.set(day, Math.min(all.length, limits.notes));
  }
  let entries = 0;
  for (const [n, [day, many]] of [...after].sort(([a], [b]) => a < b ? 1 : -1).entries()) {
    entries += many;
    if (n < limits.days && entries <= limits.entries) continue;
    const row = dayOf(day).row;
    if (row) slots.spare.push(row);
    days.delete(day);
  }
  for (const { row, notes, set } of days.values()) {
    if (row) tx.change(noteDays, row.day, { ...set, notes: Object.fromEntries(notes) });
    else if (set.date) slots.add(set.date, Object.fromEntries([...notes].filter((one): one is [string, Note] => one[1] !== null)), set.began, set.noted);
  }
  slots.clear();
}

/** What the days say of each note as a whole: which ones the person made himself, and when something came in that wasn’t done here. */
export function ofNotes(look: Pick<Look, "all">): { readonly made: ReadonlySet<string>; readonly came: ReadonlyMap<string, readonly Note[]> } {
  const made = new Set<string>(), came = new Map<string, Note[]>();
  for (const { notes } of look.all(noteDays)) for (const [key, note] of Object.entries(notes)) {
    if (imported(key)) continue;
    const way = wayOf(key), path = pathOf(key);
    if (note.is === "created" && way === "here" && !agentOf(key)) made.add(path);
    if (way !== "here") came.set(path, [...came.get(path) ?? [], note]);
  }
  return { made, came };
}

/** What the days hold, newest first, from a given place back. `takes` chooses by the way in which something came, `only` one note. */
export function inDays(things: Things, look: Eye, { before, until, visit, most }: Ask, takes: (way: Way) => boolean, only: string | null): Found {
  const rows = [...look.all(noteDays)].sort((a, b) => (a.date ?? "") < (b.date ?? "") ? 1 : -1), { made } = ofNotes(look), lines: Happened[] = [];
  const last = until && localDay(until), first = before && localDay(before.at);
  let read = 0;
  for (const { date, notes } of rows) {
    if (last && date && date < last || lines.length > most) break;
    read++;
    if (first && date && date > first) continue;
    for (const [key, { is, last: at, first: began, times = 1, arrived }] of Object.entries(notes)) {
      const path = pathOf(key), from = wayOf(key), agent = agentOf(key), line = `note/${date}/${digest(key)}`;
      if (!takes(from) || only !== null && path !== only || until && at < until || before && inOrder(before, { at, line }) >= 0) continue;
      const scope = imported(key) ? "private" : things.scope(path, look);
      if (look.by.agent && scope !== "shared") continue;
      lines.push(noteLine(path, is, {
        line, at, from, by: elsewhere(from) ? null : { person: look.by.person, agent }, times, first: began ?? null, private: scope === "private",
        concerns: (agent !== null || from === "away") && made.has(path), fresh: !imported(key) && Boolean(visit && arrived > visit.at) && !(from === "here" && !agent),
      }));
    }
  }
  const some = lines.sort(inOrder).slice(0, most), end = read === rows.length && some.length === lines.length, deepest = some.at(-1);
  return { lines: some, end, since: null, ...!end && deepest && { reached: { at: deepest.at, line: deepest.line } } };
}

/** In a team Git knows who made a change that came in from elsewhere; what it can’t explain is told there too, so that nothing stands twice. */
export const elsewhere = (way: Way): boolean => way === "away" || way === "outside";
/** The notes that have changed, from what this device has written down. */
export const notesSource = (context: Context, things: Things): HappenedSource => ({
  read(look, ask) {
    const only = ask.record && things.pathOf(ask.record, look), byGit = ask.git && context.has(vaultHistory), team = context.workspace.kind === "team";
    if (ask.record && !only) return { lines: [], end: true, since: null };
    return { ...inDays(things, look, ask, way => !(byGit && team && elsewhere(way)), only), since: byGit ? null : span(look).began };
  },
});
