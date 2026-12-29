import { here, limits, noteChanged, noteChanges, noteDays, thisDevice, type Found, type Happened, type HappenedSource } from "../../contracts/activity.ts";
import { canRegisterPath, excludedFolders, fileRegister, pagePrivacy, type FileRegister } from "../../contracts/document.ts";
import { vaultHistory } from "../../contracts/services.ts";
import { digest, files, filesChanged, leaving, type Context, type Eye, type FileChange, type Of, type Origin, type Rec, type Tx } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { inOrder } from "./merge.ts";
import { folder, noteTitle, short } from "./things.ts";

type Change = Of<typeof noteChanged.input>["changes"][number];
type Day = Rec<typeof noteDays>;
type Note = Day["notes"][string];
type By = NonNullable<Change["by"]>;

/** An edit is written down once the writing has paused for so long. */
const PAUSE = 30_000, ALARM = "activity.notes";
const isNote = (path: string) => /\.md$/i.test(path);
/** Each hand on each note stands for itself: the person’s, each agent’s, and what came from elsewhere. */
const keyOf = ({ path, from, by }: Pick<Change, "path" | "from"> & { readonly by?: By | undefined }): string => `${from}${by?.agent ? `/${by.agent}` : ""} ${path}`;
const pathOf = (key: string): string => key.slice(key.indexOf(" ") + 1);

/** What is left of a note that has changed again: one that was made today stays new, and one that was made and deleted by the same hand on one day never was. */
function again(before: Change["is"] | undefined, now: Change["is"]): Change["is"] | null {
  if (!before) return now;
  if (now === "deleted") return before === "created" || before === "attached" ? null : "deleted";
  if (before === "deleted") return "changed";
  return before === "moved" ? now : before;
}

/** Hears of every file that changes, waits until the writing pauses, and keeps on this device which note it was, when, and where the change came from. Never a word of it. */
export class NoteLog {
  readonly #context: Context;
  readonly #open = new Map<string, Change & { readonly began: number; readonly last: number }>();
  #armed = false;

  constructor(context: Context) {
    this.#context = context;
    context.hear(filesChanged, change => { this.#hear(change); });
    context.hear(leaving, () => this.#write(true));
    context.defer(() => { context.work.forget(ALARM); });
  }

  /** Once, when the module begins: what has changed since the last note of it is found by the times that the file index knows already. No file is read. */
  async catchUp(): Promise<void> {
    const { own } = this.#context, now = this.#context.now(), noted = own.get(here, thisDevice)?.noted, since = noted ? Date.parse(noted) : null, changes: Change[] = [];
    if (since !== null) for (const file of this.#context.use(files).all()) {
      if (!file.folder && file.changed > since && isNote(file.path) && this.#tells(file.path)) changes.push({ path: file.path, is: "changed", from: "outside", at: new Date(Math.min(file.changed, now)).toISOString() });
    }
    changes.sort((a, b) => a.at < b.at ? 1 : -1);
    await own.call(noteChanged, { changes: changes.slice(0, limits.notes), noted: new Date(now).toISOString() });
  }

  #tells(path: string): boolean {
    if (!canRegisterPath(path)) return false;
    const left = this.#context.setting(excludedFolders);
    return !isNote(path) || !left.some(name => path.startsWith(`${name}/`));
  }
  #way(origin: Origin): Pick<Change, "from" | "by"> {
    const alone = this.#context.workspace.kind === "solo", me = this.#context.me;
    if (origin.is === "typed") return { from: "here", by: { person: me, agent: null } };
    if (origin.is === "orbit") return { from: "here", by: { person: origin.by.person, agent: origin.by.agent?.id ?? null } };
    return origin.is === "other" ? { from: "outside" } : alone ? { from: "mine", by: { person: me, agent: null } } : { from: "away" };
  }

  #hear({ files: changed, moved }: FileChange): void {
    const now = this.#context.now(), at = new Date(now).toISOString(), open = moved.length ? Map.groupBy(this.#open, ([, one]) => one.path) : null;
    for (const { path, is, origin } of changed) {
      if (this.#tells(path) && (isNote(path) || is === "created")) this.#put({ path, is: isNote(path) ? is : "attached", at, ...this.#way(origin) }, now);
    }
    for (const { from, to, folder: whole, origin } of moved) {
      const pairs = whole ? [...this.#context.use(files).all()].filter(one => !one.folder && one.path.startsWith(`${to}/`)).map(one => [from + one.path.slice(to.length), one.path] as const) : [[from, to] as const];
      for (const [was, path] of pairs) if (isNote(path) && this.#tells(path)) {
        for (const [key, one] of open?.get(was) ?? []) { this.#open.delete(key); const there = { ...one, path, was: one.was ?? was }; this.#open.set(keyOf(there), there); }
        this.#put({ path, is: "moved", at, was, ...this.#way(origin) }, now);
      }
    }
    if (this.#open.size) this.#arm(PAUSE);
  }
  #put(change: Change, now: number): void {
    const key = keyOf(change), before = this.#open.get(key), is = again(before?.is, change.is);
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

/** Lays changes over the days on which they were made. A note that was moved keeps what stood under its old path, also on the days before. */
export function noteDown(tx: Tx, { changes, noted }: Of<typeof noteChanged.input>, now: string): void {
  const days = new Map<string, { readonly row: Day | undefined; readonly notes: Map<string, Note | null> }>();
  const dayOf = (day: string) => { let found = days.get(day); if (!found) days.set(day, found = { row: tx.get(noteDays, `day:${day}`), notes: new Map() }); return found; };
  const moved = new Map(changes.flatMap(one => one.was ? [[one.was, one.path] as const] : []));
  if (moved.size) for (const row of tx.all(noteDays)) for (const [key, note] of Object.entries(row.notes)) {
    const path = moved.get(pathOf(key));
    if (path === undefined || !row.date) continue;
    const { notes } = dayOf(row.date);
    notes.set(key, null);
    notes.set(key.slice(0, key.indexOf(" ") + 1) + path, { ...note, was: note.was ?? pathOf(key) });
  }
  for (const { path, is, from, at, was, by } of changes) {
    const { row, notes } = dayOf(localDay(at)), key = keyOf({ path, from, by }), kept = notes.has(key) ? notes.get(key) ?? undefined : row?.notes[key], left = again(kept?.is, is);
    if (left === null) { notes.set(key, null); continue; }
    const before = kept?.was ?? was;
    notes.set(key, { is: left, first: kept && kept.first < at ? kept.first : at, last: kept && kept.last > at ? kept.last : at, times: (kept?.times ?? 0) + 1, arrived: now, ...before && { was: before }, ...by && { by } });
  }
  for (const [day, { row, notes }] of days) {
    const all = Object.entries({ ...row?.notes, ...Object.fromEntries(notes) }).filter((one): one is [string, Note] => one[1] !== null);
    if (all.length > limits.notes) for (const [key] of all.sort(([, a], [, b]) => a.last < b.last ? -1 : 1).slice(0, all.length - limits.notes)) notes.set(key, null);
    if (row) tx.change(noteDays, row.day, { notes: Object.fromEntries(notes) });
    else tx.create(noteDays, { date: day as NonNullable<Day["date"]>, notes: Object.fromEntries([...notes].filter((one): one is [string, Note] => one[1] !== null)) }, { key: `day:${day}` });
  }
  const kept = tx.get(here, thisDevice), upTo = { noted, ...!kept?.began && { began: noted } };
  if (kept) tx.change(here, thisDevice, upTo);
  else tx.create(here, upTo, { key: thisDevice });
}

/** The notes that have changed, from what this device has written down. */
export const notesSource = (context: Context): HappenedSource => {
  let register: { readonly code: FileRegister | undefined; load(): Promise<FileRegister> } | undefined;
  context.items(fileRegister, all => { register = all[0]; });
  return {
    async read(look: Eye, { before, until, record, visit, most }): Promise<Found> {
      if (record) return { lines: [], end: true, since: null };
      const known = register && (register.code ?? await register.load()), lines: Happened[] = [], rows = [...look.all(noteDays)].sort((a, b) => (a.date ?? "") < (b.date ?? "") ? 1 : -1);
      const last = until && localDay(until), first = before && localDay(before.at);
      let read = 0;
      for (const { date, notes } of rows) {
        if (last && date && date < last || lines.length >= most) break;
        read++;
        if (first && date && date > first) continue;
        for (const [key, { is, last: at, first: began, times, arrived, by }] of Object.entries(notes)) {
          const path = pathOf(key), from = key.slice(0, key.indexOf(" ")).split("/", 1)[0] as Happened["from"], line = `note/${date}/${digest(key)}`;
          if (until && at < until || before && inOrder(before, { at, line }) >= 0) continue;
          const scope = known ? known.privacy(path, look) : pagePrivacy(context.workspace, path);
          if (look.by.agent && scope !== "shared") continue;
          const place = folder(path), who = by ? { person: by.person, agent: by.agent } : null;
          lines.push({
            line, at, by: who, from, event: `document.${is}`, says: noteChanges[is], item: null, part: null, path, title: short(noteTitle(path)), under: short(place) || null, place, times, first: times > 1 ? began : null,
            concerns: false, fresh: Boolean(visit && arrived > visit.at) && !(from === "here" && !who?.agent), private: scope === "private",
          });
        }
      }
      const forgotten = rows.length >= limits.days ? rows.at(-1)!.date : null, since = forgotten ? new Date(`${forgotten}T00:00:00`).toISOString() : look.get(here, thisDevice)?.began ?? null;
      return {
        lines: lines.sort(inOrder).slice(0, most), end: read === rows.length && lines.length <= most,
        since: context.has(vaultHistory) ? null : since,
      };
    },
  };
};
