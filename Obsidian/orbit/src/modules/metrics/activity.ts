import { bonds, limits, type Answer, type Bond, type Counted, type MetricId, type NoteDay } from "../../contracts/metrics.ts";
import type { Day } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import type { Amounts } from "./score.ts";
import { add, categories, type writingOf } from "./writing.ts";

export interface Activity {
  day: Day;
  values: Amounts;
  agents: Amounts;
  notes: Map<MetricId, Set<string>>;
  covered: boolean;
  estimated: boolean;
  gitOnly: boolean;
}

type Pair = NonNullable<Answer["pairs"]>[number];
type Folder = NonNullable<Answer["folders"]>[number];
type FolderCount = Omit<Folder, "notes"> & { notes: Set<string> };

function connect(keys: Iterable<string>, link: (a: string, b: string) => void) {
  const before: string[] = [];
  for (const key of keys) {
    for (const other of before) link(other, key);
    before.push(key);
  }
}

export class Related {
  readonly pairs = new Map<string, Pair>();
  readonly folders = new Map<string, FolderCount>();
  readonly names: ReadonlyMap<string, string>;
  readonly team: boolean;

  constructor(team: boolean, names: ReadonlyMap<string, string>) {
    this.team = team;
    this.names = names;
  }

  link(a: string, b: string, kind: Bond, n = 1) {
    if (!a || !b || a === b) return;
    if (a > b) [a, b] = [b, a];
    const key = JSON.stringify([a, b]), pair = this.pairs.get(key);
    const by = { ...pair?.by, [kind]: (pair?.by[kind] ?? 0) + n };
    this.pairs.set(key, { a, b, weight: (pair?.weight ?? 0) + bonds[kind].weight * n, by });
  }

  day(notes: Map<string, Set<string>>, top: Set<string>) {
    if (!this.team) return connect(top, (a, b) => this.link(a, b, "together"));
    const ties = new Map<string, number>();
    for (const people of notes.values()) connect(people, (a, b) => {
      const key = JSON.stringify(a < b ? [a, b] : [b, a]), n = ties.get(key) ?? 0;
      if (n < 5) this.link(a, b, "together");
      ties.set(key, n + 1);
    });
  }

  folder(key: string, note: NoteDay, top: Set<string>) {
    const folder = this.names.get(key);
    if (folder === undefined) return;
    const first = folder.split("/")[0];
    if (first) top.add(first);
    const entry = this.folders.get(folder) ?? { folder, notes: new Set<string>(), own: 0, agent: 0, outside: 0, bulk: 0 };
    entry.notes.add(key);
    for (const [kind] of categories) entry[kind] += note[kind] ?? 0;
    this.folders.set(folder, entry);
  }

  rankedFolders() {
    return [...this.folders.values()].map(row => ({ ...row, notes: row.notes.size }))
      .sort((a, b) => b.notes - a.notes || a.folder.localeCompare(b.folder)).slice(0, limits.folders);
  }

  rankedPairs() {
    return [...this.pairs.values()].sort((a, b) => b.weight - a.weight || a.a.localeCompare(b.a) || a.b.localeCompare(b.b)).slice(0, limits.pairs);
  }
}

function distinct(row: Activity, metric: MetricId, key: string) {
  let notes = row.notes.get(metric);
  if (!notes) row.notes.set(metric, notes = new Set());
  if (notes.has(key)) add(row.values, metric, -1);
  notes.add(key);
}

function request(row: Activity, person: string, who: string, count: number, agent: boolean) {
  if (who !== "everyone" && person !== who) return;
  add(row.values, "metrics.requests", count);
  if (agent) add(row.agents, "metrics.requests", count);
}

interface Options {
  who: string;
  me: string;
  from: Day;
  members: ReadonlySet<string>;
  related?: Related;
}

export function activity(span: readonly Day[], writing: ReturnType<typeof writingOf>, facts: readonly Counted[], { who, me, from, members, related }: Options) {
  const all = new Map<Day, Activity>(), everyone = who === "everyone";
  for (const day of span) {
    const counted = writing.days.get(day);
    const row: Activity = { day, values: {}, agents: {}, notes: new Map(), covered: writing.covered(day), estimated: writing.estimated.has(day), gitOnly: false };
    all.set(day, row);
    if (!counted) continue;
    const top = new Set<string>(), together = new Map<string, Set<string>>();
    let hasDevice = false, hasGit = false;
    for (const [person, author] of counted) {
      const included = everyone || who === person;
      for (const [to, n] of Object.entries(author.mentions)) {
        for (const other of to === "everyone" ? members : [to]) {
          if (other === person) continue;
          request(row, other, who, n, false);
          if (day >= from && (included || who === other)) related?.link(person, other, "mention", n);
        }
      }
      if (!included) continue;
      if (author.counted) hasDevice = true;
      else hasGit = true;
      for (const [id, n] of Object.entries(author.values)) if (n !== undefined) add(row.values, id as MetricId, n);
      for (const [key, note] of author.notes) {
        distinct(row, "metrics.notes", key);
        for (const [kind, , metric] of categories) {
          if (kind !== "own" && (note[kind] !== undefined || note[`${kind}Cut`] !== undefined)) distinct(row, metric, key);
        }
        if (day < from || !related) continue;
        related.folder(key, note, top);
        if (related.team && person && (note.own !== undefined || note.ownCut !== undefined)) {
          const people = together.get(key) ?? new Set();
          people.add(person);
          together.set(key, people);
        }
      }
    }
    row.gitOnly = hasGit && !hasDevice;
    if (row.values["metrics.active-days"]) row.values["metrics.active-days"] = 1;
    if (day >= from) related?.day(together, top);
  }

  const dates = new Map<string, Day>();
  for (const fact of facts) {
    const { metric, at, by } = fact, person = by?.person;
    if (fact.private && (who !== me || person !== me)) continue;
    if (fact.old && person && writing.imported.get(person)?.has(metric)) continue;
    let day = dates.get(at);
    if (!day) dates.set(at, day = localDay(at) as Day);
    const row = all.get(day);
    if (!row) continue;
    if (everyone || person === who) {
      add(row.values, metric, 1);
      if (by?.agent) add(row.agents, metric, 1);
      else if (person) row.values["metrics.active-days"] = 1;
    }
    if (!fact.to) continue;
    for (const other of fact.to.includes("everyone") ? members : fact.to) {
      if (other === person && !by?.agent) continue;
      request(row, other, who, 1, !!by?.agent);
      if (fact.bond && !by?.agent && day >= from && person && (everyone || person === who || other === who)) related?.link(person, other, fact.bond);
    }
  }
  return [...all.values()];
}

function known(id: MetricId, row: Activity) {
  if (!id.startsWith("metrics.") || id === "metrics.requests" || id === "metrics.active-days" || id === "metrics.mentions") return true;
  if (row.estimated) return id === "metrics.notes";
  if (row.gitOnly && id === "metrics.changes") return false;
  return row.covered;
}

export const onDay = (id: MetricId, row: Activity) => known(id, row) ? row.values[id] ?? 0 : null;

export function total(id: MetricId, rows: readonly Activity[]) {
  let sum: number | null = null;
  const seen = new Set<string>();
  for (const row of rows) {
    const n = onDay(id, row);
    if (n === null) continue;
    sum = (sum ?? 0) + n;
    const notes = row.notes.get(id);
    if (notes) for (const key of notes) {
      if (seen.has(key)) sum--;
      else seen.add(key);
    }
  }
  return sum;
}
