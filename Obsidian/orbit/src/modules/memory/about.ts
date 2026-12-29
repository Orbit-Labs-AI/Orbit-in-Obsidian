import { dimensions, entries, memoryRefusals, plainWords, subjectOf, type Memory, type Subject } from "../../contracts/memory.ts";
import { projects } from "../../contracts/project.ts";
import { Refusal, type Day, type Look } from "../../kernel/index.ts";
import { addDays, addMonths, daysBetween, isDay, localDay, weekday } from "../../shared/day.ts";
import { foldText } from "../../shared/match/index.ts";

export const refuse = (code: keyof typeof memoryRefusals): never => { throw new Refusal(code, memoryRefusals[code]); };
/** The same words for a reader, whatever their capitals, spaces, width or script. */
export const fold = (words: string): string => foldText(plainWords(words));

export type Span = readonly [first: string, last: string];
/** The first and the last day of 2026-12-29, 2026-W53 or 2026-12. */
export function spanOf(name: string): Span | null {
  if (isDay(name)) return [name, name];
  const [, year, week, month] = /^(\d{4})-(?:W(\d\d)|(\d\d))$/.exec(name) ?? [], first = `${year}-${month}-01`;
  if (month) return isDay(first) ? [first, addDays(addMonths(first, 1), -1)] : null;
  if (!week || +week < 1) return null;
  // A week belongs to the year of its Thursday, so 4 January always lies in the first one.
  const fourth = `${year}-01-04`, monday = addDays(fourth, 1 - weekday(fourth) + 7 * (+week - 1));
  return addDays(monday, 3).startsWith(year!) ? [monday, addDays(monday, 6)] : null;
}
const isIn = ([first, last]: Span, day: string | null): boolean => day !== null && first <= day && day <= last;
/** A day in its week or month, a week in the month of its Thursday. */
const isPart = (part: Span, whole: Span): boolean => daysBetween(...part) <= daysBetween(...whole) && isIn(whole, addDays(part[0], Math.floor(daysBetween(...part) / 2)));
export const monthOf = (day: string): string => `time/${day.slice(0, 7)}`;

type Dated = Pick<Memory, "about" | "since" | "until" | "$">;
/** Since when it is known to hold: from its first day or, where nobody has named one, from the day it was written down. */
export const begins = ({ since, $ }: Pick<Dated, "since" | "$">): Day | null => since ?? ($.made.at ? localDay($.made.at) as Day : null);

/** Which entries a subject brings: its own, for a dimension those of every name in it, for a stretch of time also what began or ended then. */
export function bringing<Row extends Dated>(subject: string, parse: (about: string) => Subject, beginsOn: (row: Row) => Day | null): (row: Row) => boolean {
  const { in: dimension, name, key } = parse(subject), isTime = dimension === "time" && !key, span = isTime && name ? spanOf(name) : null;
  const isOwn = (about: string): boolean => {
    if (about === subject) return true;
    const one = parse(about);
    if (one.in !== dimension || key || name !== null && !span) return false;
    const part = span && one.name ? spanOf(one.name) : null;
    return !span || !!part && isPart(part, span);
  };
  const isThen = (day: string | null): boolean => span ? isIn(span, day) : name === null && day !== null;
  return isTime ? row => row.about.some(isOwn) || isThen(beginsOn(row)) || isThen(row.until) : row => row.about.some(isOwn);
}

/** What entries are about, as one caller sees it. Every spelling leads to the subject that is there already. */
export class Subjects {
  readonly #look: Look;
  readonly #me: string;
  readonly #dimensions = new Map<string, string>();
  readonly #names = new Map<string, Map<string, string>>();
  readonly #keys = new Set<string>();

  constructor(look: Look, me: string) {
    this.#look = look;
    this.#me = me;
    for (const [id, { zh, en }] of Object.entries(dimensions)) for (const one of [id, zh, en]) this.#dimensions.set(fold(one), id);
    const there = new Set<string>();
    for (const row of look.all(entries)) for (const about of row.about) there.add(about);
    for (const about of there) {
      const { in: dimension, name, key } = subjectOf(about);
      if (key) { this.#keys.add(key); continue; }
      const own = fold(dimension);
      if (!this.#dimensions.has(own)) this.#dimensions.set(own, dimension);
      if (name !== null) this.#under(fold(name)).set(this.#dimensions.get(own)!, about);
    }
  }
  #under(name: string): Map<string, string> {
    let found = this.#names.get(name);
    if (!found) this.#names.set(name, found = new Map());
    return found;
  }

  /** The subject for a reader, or null where nothing can be about it. */
  find(about: string): string | null {
    try { return this.resolve(about); } catch (error) { if (error instanceof Refusal) return null; throw error; }
  }
  resolve(about: string): string {
    const { in: given, name, key } = subjectOf(about);
    if (key) return this.#known(key);
    if (!given) return refuse("no-name");
    const dimension = this.#dimensions.get(fold(given));
    if (name === null) return dimension ?? this.#project(given) ?? (spanOf(given.toUpperCase()) ? `time/${given.toUpperCase()}` : undefined) ?? this.#only(given) ?? given;
    if (dimension === "projects") return this.#project(name) ?? refuse("no-project");
    if (dimension === "time") return spanOf(name.toUpperCase()) ? `time/${name.toUpperCase()}` : refuse("no-time");
    if (dimension === "people" && ["me", "我", this.#look.nameOf(this.#me)].some(one => fold(one) === fold(name))) return "person:me";
    return this.#names.get(fold(name))?.get(dimension ?? given) ?? `${dimension ?? given}/${name}`;
  }
  #known(key: string): string {
    if (key === "person:me" || key === `person:${this.#me}`) return "person:me";
    if (this.#keys.has(key) || key.startsWith("project:") && this.#look.get(projects, key as never)) return key;
    return refuse(key.startsWith("person:") ? "no-person" : "no-project");
  }
  #project(name: string): string | undefined {
    const value = fold(name), all = [...this.#look.all(projects)], now = all.filter(row => fold(row.name) === value);
    const found = now.length ? now : all.filter(row => row.formerNames.some(old => fold(old) === value));
    return found.length === 1 ? found[0]!.key : undefined;
  }
  #only(name: string): string | undefined {
    const found = this.#names.get(fold(name));
    return found?.size === 1 ? [...found.values()][0] : undefined;
  }
}
