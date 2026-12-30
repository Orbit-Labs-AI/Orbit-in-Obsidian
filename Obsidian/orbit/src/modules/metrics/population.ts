import { devices, identityModule } from "../../contracts/identity.ts";
import { byMember, limits, scores, shareWriting, type Answer, type Counted, type MetricId } from "../../contracts/metrics.ts";
import { personSettings, settings, type Context, type Day, type Eye, type Look } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import { creditedAuthor } from "../../shared/record-credit.ts";
import type { Told } from "./sources.ts";
import { activity, total, type Activity } from "./activity.ts";
import { scoreOf, scoreSeries } from "./score.ts";
import type { writingOf } from "./writing.ts";

type Writing = ReturnType<typeof writingOf>;
type Score = NonNullable<Answer["score"]>;
type Member = NonNullable<Answer["people"]>[number];

export const byMemberAllowed = (look: Look) => look.get(settings, "metrics")?.values[byMember.id] === true;

export function writingConsent(look: Look) {
  const since = new Map<string, number>();
  let latest = -Infinity;
  for (const row of look.all(settings, "shared")) {
    if (!row.id.startsWith("metrics@")) continue;
    const person = authorOf(row.$.made)?.person;
    if (!person || personSettings("metrics", false, person) !== row.id) continue;
    const stamp = look.wrote(settings, row.id, "values", shareWriting.id);
    const blocked = row.values[shareWriting.id] === false || row.$.open.some(issue => "field" in issue && issue.field === "values/" + shareWriting.id);
    const time = Date.parse((stamp ?? row.$.last).at ?? "");
    const at = blocked || !Number.isFinite(time) ? Infinity : time;
    since.set(person, at);
    latest = Math.max(latest, at);
  }
  return { since, after: (person: string | null) => person ? since.get(person) ?? -Infinity : latest };
}

export function population(context: Pick<Context, "isOn">, look: Eye, writing: Writing, { counted: facts, credit }: Told, consent: ReturnType<typeof writingConsent>) {
  const members = new Set([look.by.person]), since = new Map<string, Day>(), shared = new Set<string>(), withheld = new Set<string>();
  const seen = (person: string, day: Day) => {
    if (!person || person === "everyone") return;
    members.add(person);
    const prior = since.get(person);
    if (!prior || prior > day) since.set(person, day);
  };
  if (context.isOn(identityModule)) for (const row of look.all(devices, "shared")) {
    const person = creditedAuthor(row.$.made, row.$.last, credit)?.person;
    if (person && row.$.made.at) seen(person, localDay(row.$.made.at) as Day);
  }
  for (const [day, authors] of writing.days) for (const person of authors.keys()) {
    if (person) { seen(person, day); shared.add(person); }
  }
  const first = new Map<string, string>();
  for (const { by, at, private: apart } of facts) {
    if (apart || !by || by.agent) continue;
    const prior = first.get(by.person);
    if (!prior || at < prior) first.set(by.person, at);
  }
  for (const [person, at] of first) seen(person, localDay(at) as Day);
  // A withdrawal still excludes its subject even if the setting cannot establish membership for display.
  let coverageSize = members.size;
  for (const [person, at] of consent.since) {
    if (at !== Infinity) continue;
    if (!members.has(person)) {
      const id = personSettings("metrics", false, person), row = id && look.get(settings, id);
      if (row && creditedAuthor(row.$.made, row.$.last, credit)?.person === person) coverageSize++;
    }
    members.add(person);
    withheld.add(person);
    shared.delete(person);
  }
  return { members, since, withheld, coverage: { of: coverageSize, counted: shared.size } };
}

export function scored(team: boolean, rows: Activity[], previous: Activity[] | null, span: Activity[], since?: Day) {
  const table = team ? scores.team : scores.solo;
  const actsOnly = !!since && !span.some(row => row.covered);
  const values = (row: Activity) => since && row.day < since ? null
    : row.covered || row.values["metrics.active-days"] || actsOnly ? row.values : null;
  const known = (rows: Activity[]) => rows.map(values).filter(one => one !== null);
  const before = previous && known(previous);
  return {
    ...scoreOf(known(rows), table),
    before: before?.length ? scoreOf(before, table).total : null,
    ...scoreSeries(span.map(values), table, span.length - rows.length),
  };
}

const mean = (numbers: readonly number[]) => numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : 0;
const average = (numbers: readonly (number | null)[]) => {
  const known = numbers.filter(n => n !== null);
  return known.length ? Math.round(mean(known)) : null;
};

export function teamFigures(roster: ReturnType<typeof population>, writing: Writing, facts: readonly Counted[], span: Day[], n: number, compare: boolean, metrics: MetricId[], me: string, list: boolean) {
  const { members, since, withheld } = roster;
  const people: Member[] = [], included: Score[] = [];
  const byPerson = new Map<string, Counted[]>();
  for (const fact of facts) {
    if (fact.private) continue;
    const participants = new Set(fact.to?.includes("everyone") ? members : fact.to);
    if (fact.by) participants.add(fact.by.person);
    for (const person of participants) {
      const own = byPerson.get(person) ?? [];
      own.push(fact);
      byPerson.set(person, own);
    }
  }
  const from = span.at(-n)!, to = span.at(-1)!;
  for (const person of members) {
    if (withheld.has(person)) continue;
    const start = since.get(person), counted = !!start && start <= to;
    if (!counted && !list) continue;
    const all = activity(span, writing, byPerson.get(person) ?? [], { me, who: person, from, members });
    const rows = all.slice(-n), score = scored(true, rows, compare ? all.slice(-2 * n, -n) : null, all, start);
    if (counted) included.push(score);
    if (list) people.push({
      person, since: start ?? null, counted, score: counted ? score.total : null, before: score.before,
      figures: Object.fromEntries(metrics.map(id => [id, total(id, rows)])),
      parts: score.parts.map(({ id, points }) => ({ id, points })),
    });
  }
  people.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.person.localeCompare(b.person));
  const byDay = (key: "rolling" | "days") => Array.from({ length: n }, (_, i) => average(included.map(one => one[key][i] ?? null)));
  const score: Score = {
    total: average(included.map(one => one.total)) ?? 0, before: average(included.map(one => one.before)),
    days: byDay("days"), rolling: byDay("rolling"),
    parts: scores.team.map(({ id }, i) => {
      const value = (name: "amount" | "counted" | "week" | "points") => mean(included.map(one => one.parts[i]![name]));
      return { id, amount: value("amount"), counted: value("counted"), week: value("week"), points: value("points") };
    }),
  };
  return { score, people: people.slice(0, limits.people) };
}
