import type { Daily, GitChange, GitCommit, NoteDay, PastDay, Writer } from "../../contracts/metrics.ts";
import type { Day } from "../../kernel/index.ts";
import type { Detail } from "./words.ts";

export interface Measured extends GitChange {
  readonly kind?: Writer;
  readonly plus?: number;
  readonly minus?: number;
  readonly terms?: ReadonlySet<string>;
}
export interface Recorded extends Omit<GitCommit, "changes"> { readonly changes: readonly Measured[] }
interface Event {
  readonly commit: Recorded;
  readonly file: Measured;
  readonly added: boolean;
  passing?: boolean;
}

const dayMs = 86_400_000;

function copies(commits: readonly Recorded[]) {
  const groups = new Map<string, Event[]>(), flags = new Map<Measured, "move" | "copy">();
  for (const commit of commits) for (const file of commit.changes) {
    if (file.attachment || file.was || !!file.before === !!file.after || !file.plus && !file.minus) continue;
    const id = (file.before ?? file.after)!;
    const events = groups.get(id) ?? [];
    events.push({ commit, file, added: !file.before });
    groups.set(id, events);
  }
  for (const events of groups.values()) {
    if (events.length < 2) continue;
    const opened = new Map<string, Event>();
    for (const event of events) {
      const { commit, file, added } = event;
      const key = commit.author + "/" + file.note;
      if (added) { opened.set(key, event); continue; }
      const first = opened.get(key);
      if (!first) continue;
      if (first.commit.day === commit.day || Math.abs(first.commit.at - commit.at) <= dayMs) {
        event.passing = first.passing = true;
        flags.set(file, "move");
        flags.set(first.file, "move");
      }
      opened.delete(key);
    }
    const others = events.filter(entry => !entry.passing);
    const added = others.filter(event => event.added), gone = others.filter(event => !event.added);
    let first: Event | undefined;
    for (const event of others) {
      const { file, commit, added: came } = event;
      const matches = (came ? gone : added).some(other => {
        const diff = came ? commit.at - other.commit.at : other.commit.at - commit.at;
        return diff >= 0 && diff <= 7 * dayMs || other.file.note !== file.note && (commit.day === other.commit.day || diff < 0 && -diff <= dayMs);
      });
      if (matches) flags.set(file, "move");
      else if (came && first && commit.at - first.commit.at <= 7 * dayMs) flags.set(file, "copy");
      if (came) first = event;
    }
  }
  return flags;
}

interface Group {
  day: Day;
  first: number;
  person: string | null;
  apart: boolean;
  commits: number;
  attachments: number;
  details: Map<string, Detail>;
}
export interface Rhythm { day: Day; hours: number[]; details: Detail[] }
export interface Totals {
  rows: Daily[];
  others: PastDay[];
  rhythm: Map<Day, Rhythm>;
}

export function summarize(newest: readonly Recorded[], me: string): Totals {
  const events = [...newest].reverse(), flags = copies(events), groups = new Map<string, Group>();
  const rhythm = new Map<Day, Rhythm>();
  for (const commit of events) {
    const { day, hour, person } = commit;
    const own = person === me;
    const group = (apart: boolean): Group => {
      const id = JSON.stringify([day, person, apart]);
      let value = groups.get(id);
      if (!value) {
        value = { day, first: commit.at, person, apart, commits: 0, attachments: 0, details: new Map() };
        groups.set(id, value);
      }
      value.first = Math.min(value.first, commit.at);
      return value;
    };
    let shared = false, personal = false;
    for (const file of commit.changes) {
      if (!own && file.apart) continue;
      const one = group(file.apart);
      if (file.attachment) { one.attachments++; continue; }
      if (file.was) {
        const prior = one.details.get(file.was);
        if (prior) {
          one.details.delete(file.was);
          one.details.set(file.note, { ...prior, title: file.title, note: file.note });
        }
      }
      if (!file.kind || flags.get(file) === "move") continue;
      if (file.apart) personal = true;
      else shared = true;
      const prior = one.details.get(file.note);
      const numbers: NoteDay = { ...prior?.numbers };
      const is = !file.before && !file.was ? "new" : !file.after ? "deleted" : undefined;
      if (is) numbers.is = numbers.is && numbers.is !== is ? "passing" : is;
      if (flags.get(file) !== "copy") {
        const kind = file.kind, cut = `${kind}Cut` as const;
        if (file.plus || !file.minus) numbers[kind] = (numbers[kind] ?? 0) + (file.plus ?? 0);
        if (file.minus) numbers[cut] = (numbers[cut] ?? 0) + file.minus;
      }
      const terms = new Set(prior?.terms);
      for (const word of file.terms ?? []) terms.add(word);
      one.details.set(file.note, { note: file.note, title: file.kind === "own" ? file.title : "", numbers, terms });
    }
    if (!shared && !personal) continue;
    group(!shared).commits++;
    if (own) {
      const clock = rhythm.get(day) ?? { day, hours: Array<number>(24).fill(0), details: [] };
      clock.hours[hour] = clock.hours[hour]! + 1;
      rhythm.set(day, clock);
    }
  }
  const rows: Daily[] = [], others: PastDay[] = [];
  for (const { day, first, person, apart, commits, attachments, details } of groups.values()) {
    if (!details.size && !commits && !attachments) continue;
    const notes = Object.fromEntries([...details].map(([key, detail]) => [key, detail.numbers]));
    if (person === me) {
      rows.push({ day, notes, commits, from: "git", apart, ...attachments && { attachments } });
      for (const detail of details.values()) rhythm.get(day)?.details.push(detail);
    } else others.push({ day, first, person, commits, notes, attachments });
  }
  return { rows, others, rhythm };
}
