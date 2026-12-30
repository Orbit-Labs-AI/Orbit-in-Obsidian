import { countKey, type DayCount, type MetricId, type NoteDay } from "../../contracts/metrics.ts";
import type { Day } from "../../kernel/index.ts";
import { creditedAuthor, type CreditContext } from "../../shared/record-credit.ts";
import { addDays } from "../../shared/day.ts";
import type { HereDays } from "./here.ts";
import type { writingConsent } from "./population.ts";
import type { Amounts } from "./score.ts";
import { addWords, sizeOf } from "./update.ts";

export interface Scope {
  credit: CreditContext;
  me: string;
  who: string;
  device: string;
  here?: HereDays;
  private?: boolean;
  consent?: ReturnType<typeof writingConsent>;
}

type Entry = Partial<DayCount> & { day: Day; person: string; notes: DayCount["notes"] };
type Notes = Map<string, NoteDay>;
export interface Writing {
  values: Amounts;
  notes: Notes;
  mentions: Record<string, number>;
  counted: boolean;
}

export const add = (values: Amounts, metric: MetricId, n: number) => {
  values[metric] = (values[metric] ?? 0) + n;
};

export const categories = [
  ["own", "metrics.words", "metrics.notes"],
  ["agent", "metrics.agent-words", "metrics.agent-notes"],
  ["outside", "metrics.outside-words", "metrics.outside-notes"],
  ["bulk", "metrics.bulk-words", "metrics.bulk-notes"],
] as const;

export function measure(values: Amounts, note: NoteDay, n = 1) {
  add(values, "metrics.notes", n);
  for (const [kind, words, notes] of categories) {
    const cut = note[`${kind}Cut`];
    if (note[kind] === undefined && cut === undefined) continue;
    if (note[kind]) add(values, words, note[kind]!);
    if (cut) add(values, `${words}-cut`, cut);
    if (kind === "own") values["metrics.active-days"] = 1;
    else add(values, notes, n);
  }
  if (note.is === "new") add(values, "metrics.new-notes", n);
  if (note.is === "deleted") add(values, "metrics.deleted-notes", n);
}

function entries(records: Iterable<DayCount>, { credit, me, device, who, here, consent, private: allow = true }: Scope): Entry[] {
  const out: Entry[] = [], replaced = new Set<string>();
  const consented = (person: string | null, day: Day, madeAt?: string, since?: string) => {
    if (person !== null && person === me && who === me) return true;
    const cutoff = consent?.after(person) ?? -Infinity;
    if (cutoff === -Infinity) return true;
    if (!Number.isFinite(cutoff)) return false;
    const cutDay = new Date(cutoff).toISOString().slice(0, 10) as Day;
    if (day < addDays(cutDay, -1)) return false;
    if (day > addDays(cutDay, 1)) return true;
    if (since !== undefined) {
      const time = Date.parse(since);
      return Number.isFinite(time) && time >= cutoff;
    }
    const time = madeAt ? Date.parse(madeAt) : NaN;
    return Number.isFinite(time) && time > cutoff;
  };
  for (const row of here?.pending ?? []) {
    if (row.apart && (!allow || who !== me)) continue;
    if (!consented(me, row.day, undefined, row.since ?? undefined)) continue;
    replaced.add(countKey(row.day, row.from, me, device, row.apart));
    out.push({ ...row, person: me });
  }
  for (const [day, open] of here?.open ?? []) {
    for (const apart of [false, true]) {
      if (apart && (!allow || who !== me)) continue;
      if (who !== me && (consent?.after(me) ?? -Infinity) !== -Infinity) continue;
      const notes = apart ? open.apart : open.shared;
      if (!Object.keys(notes).length) continue;
      replaced.add(countKey(day, "counted", me, device, apart));
      out.push({ day, person: me, notes, from: "counted" });
    }
  }
  for (const row of records) {
    if (!row.day || replaced.has(row.count)) continue;
    const person = creditedAuthor(row.$.made, row.$.last, { ...credit, private: row.$.private })?.person;
    if (!person && (row.from !== "old" || row.$.made.by?.person || who !== "everyone" || row.$.private)) continue;
    if (row.$.private && (!allow || person !== me || who !== me)) continue;
    if (!consented(person ?? null, row.day, row.$.made?.at ?? undefined, row.since ?? undefined)) continue;
    out.push({ ...row, person: person ?? "", day: row.day });
  }
  const reported = new Set(out.filter(row => row.from === "git").map(row => row.day + "/" + row.person));
  for (const past of here?.past ?? []) {
    if (past.person && reported.has(past.day + "/" + past.person)) continue;
    const cutoff = consent?.after(past.person) ?? -Infinity;
    if (cutoff !== -Infinity && !(past.first !== undefined && past.first > cutoff)) continue;
    if (past.person || who === "everyone") out.push({ ...past, person: past.person ?? "", from: "git" });
  }
  return out.sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0);
}

function combine(a: NoteDay | undefined, b: NoteDay): NoteDay {
  if (!a) return b;
  const result = { ...a };
  addWords(result, b);
  if (b.is) result.is = a.is && a.is !== b.is ? "passing" : b.is;
  return result;
}

function larger(a: NoteDay | undefined, b: NoteDay) {
  return a && sizeOf(a) >= sizeOf(b) ? a : b;
}

function countDay(rows: Entry[], day: Day, me: string, last: Map<string, Day>, imported: Map<string, Set<string>>) {
  const authors = new Map<string, Writing>(), git = new Map<Writing, Notes>();
  const outside = new Map<string, { owner: Writing; note: NoteDay }>(), gitFiles = new Map<Writing, number>();
  for (const row of rows) {
    let author = authors.get(row.person);
    if (!author) {
      author = { values: {}, notes: new Map(), mentions: Object.create(null), counted: false };
      authors.set(row.person, author);
    }
    const { values, notes, mentions } = author;
    if (row.from !== "git") author.counted = true;
    if (row.rest) measure(values, row.rest, row.rest.notes);
    if (row.changes) add(values, "metrics.changes", row.changes);
    if (row.attachments && row.from === "git") gitFiles.set(author, (gitFiles.get(author) ?? 0) + row.attachments);
    else if (row.attachments) add(values, "metrics.attachments", row.attachments);
    if (row.commits) add(values, "metrics.commits", row.commits);
    if (row.arrived && rows.length === 1) {
      const { notes, words, cut } = row.arrived;
      measure(values, { outside: words, outsideCut: cut }, notes);
    }
    for (const [to, n] of Object.entries(row.mentions ?? {})) {
      if (to === row.person) continue;
      mentions[to] = (mentions[to] ?? 0) + n;
      add(values, "metrics.mentions", n);
    }
    if (row.from === "old" && row.counts) {
      const known = imported.get(row.person) ?? new Set<string>();
      imported.set(row.person, known);
      for (const [id, n] of Object.entries(row.counts)) {
        known.add(id);
        add(values, id as MetricId, n);
      }
    }
    for (const [key, note] of Object.entries(row.notes)) {
      if (row.from === "git") {
        let fromGit = git.get(author);
        if (!fromGit) git.set(author, fromGit = new Map());
        fromGit.set(key, larger(fromGit.get(key), note));
        continue;
      }
      if (note.outside === undefined && note.outsideCut === undefined) {
        notes.set(key, combine(notes.get(key), note));
        continue;
      }
      const { outside: added, outsideCut, ...own } = note;
      const external: NoteDay = { ...added !== undefined && { outside: added }, ...outsideCut !== undefined && { outsideCut }, ...note.is && { is: note.is } };
      if (larger(outside.get(key)?.note, external) === external) outside.set(key, { owner: author, note: external });
      if (categories.some(([kind]) => kind !== "outside" && (own[kind] !== undefined || own[`${kind}Cut`] !== undefined))) notes.set(key, combine(notes.get(key), own));
    }
  }
  for (const [{ values }, files] of gitFiles) values["metrics.attachments"] = Math.max(values["metrics.attachments"] ?? 0, files);
  for (const [owner, notes] of git) for (const [key, note] of notes) owner.notes.set(key, larger(owner.notes.get(key), note));
  const anonymous = authors.get("");
  if (anonymous) for (const [person, attributed] of authors) {
    if (!person || person === me) continue;
    for (const key of attributed.notes.keys()) anonymous.notes.delete(key);
    for (const id of ["metrics.attachments", "metrics.commits"] as const) {
      anonymous.values[id] = Math.max(0, (anonymous.values[id] ?? 0) - (attributed.values[id] ?? 0));
    }
  }
  for (const { notes } of authors.values()) {
    for (const [key, note] of notes) {
      if (note.own !== undefined || note.ownCut !== undefined || note.agent !== undefined || note.agentCut !== undefined) last.set(key, day);
    }
  }
  if (outside.size) {
    const earliest = addDays(day, -7);
    for (const [key, { owner, note }] of outside) {
      if ((last.get(key) ?? "") < earliest) owner.notes.set(key, combine(owner.notes.get(key), note));
    }
  }
  for (const { values, notes } of authors.values()) for (const note of notes.values()) measure(values, note);
  return authors;
}

export function writingOf(records: Iterable<DayCount>, scope: Scope) {
  const days = new Map<Day, Map<string, Writing>>(), last = new Map<string, Day>(), imported = new Map<string, Set<string>>();
  const estimated = new Set<Day>(), gaps: [Day, Day][] = [];
  let from: Day | null = null, previous: Day | null = null, hasGit = false;
  for (const [day, rows] of Map.groupBy(entries(records, scope), row => row.day)) {
    const authors = countDay(rows, day, scope.me, last, imported);
    days.set(day, authors);
    if (scope.who !== "everyone" && !authors.has(scope.who)) continue;
    const ours = scope.who === "everyone" ? rows : rows.filter(row => row.person === scope.who);
    hasGit ||= ours.some(row => row.from === "git");
    from ??= day;
    if (ours.some(row => row.estimated)) estimated.add(day);
    if (previous && ours.every(row => row.since)) gaps.push([previous, day]);
    previous = day;
  }
  const covered = (day: string) => !!from && day >= from && !gaps.some(([start, end]) => start < day && day < end);
  return { days, from, covered, estimated, imported, hasGit };
}
