import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import {
  dimensions, entries, getEntry, holdsOn, keysOf, restsOn, subjectOf, type EntryShown, type listEntries, type listFitting, type listSubjects, type Memory, type MemoryKey, type Subject,
} from "../../contracts/memory.ts";
import { digest, Refusal, type Context, type Day, type Eye, type Language, type Look, type Name, type Of } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import { formatDay, formatMonthTitle } from "../../ui/index.ts";
import { begins, bringing, fold, monthOf, spanOf, Subjects } from "./about.ts";
import { ranking } from "./along.ts";
import { missing } from "./entries.ts";
import { needsLook, type Checked, type CheckSources } from "./looks.ts";
import type { teamEntries } from "./team.ts";

type Shown = EntryShown["about"][number];
type Counted = Of<typeof listSubjects.output>["subjects"][number];
/** 2026-12 as December 2026, 2026-W52 as week 52. */
function timeName(name: string): Name {
  const span = spanOf(name), [year, week] = name.split("-W");
  if (!span) return { zh: name, en: name };
  if (week) return { zh: `${year}年第${+week}周`, en: `Week ${+week}, ${year}` };
  const write = (language: Language) => name.length > 7 ? formatDay(name, language, { relative: false }) : formatMonthTitle(span[0], language);
  return { zh: write("zh"), en: write("en") };
}
/** People, projects, dimensions of one's own by name, then time with the latest first; a dimension stands before the names in it. */
const dimensionOrder = (dimension: string): number => ({ people: 0, projects: 1, time: 3 })[dimension] ?? 2;
function compareSubjects(a: Counted, b: Counted): number {
  const kind = dimensionOrder(a.in) - dimensionOrder(b.in) || a.in.localeCompare(b.in, "zh");
  if (kind) return kind;
  if (a.about === a.in || b.about === b.in) return a.about === a.in ? -1 : 1;
  return a.in === "time" ? (a.about < b.about ? 1 : -1) : b.holds - a.holds || a.name.localeCompare(b.name, "zh");
}

const order = (row: Memory): number => restsOn(row).length ? 0 : row.always ? 1 : 2;
const placeOf = (row: Memory) => [order(row), row.$.made.at ?? "", row.key] as const;
type Place = ReturnType<typeof placeOf>;
/** Summaries, then what always goes along, then the latest first. */
const compare = ([a, at, key]: Place, [b, on, other]: Place): number => a - b || (at < on ? 1 : at > on ? -1 : key < other ? -1 : key > other ? 1 : 0);
function placeAfter(more: string): Place {
  try {
    const [rank, at, key] = JSON.parse(more) as unknown[];
    if (typeof rank === "number" && typeof at === "string" && typeof key === "string") return [rank, at, key as MemoryKey];
  } catch {}
  throw new Refusal("invalid", { zh: "请从头再读一遍", en: "Read from the beginning again" });
}

export function entryReads(context: Context, check: CheckSources, publicSources: ReturnType<typeof teamEntries>["publicSources"]) {
  let identity: IdentityReads | undefined;
  context.defer(context.items(identityReads, ([first]) => {
    identity = first?.code;
    if (first && !first.code) void first.load().then(code => { if (!context.signal.aborted) identity = code; }, () => {});
  }));
  const emptyDetails = { long: true, length: 0, digest: digest("") } as const;
  const visible = (eye: Look, row: Memory): Memory => {
    if (row.$.private) return eye.readPrivate() ? row : {
      ...row, details: emptyDetails, about: [], sources: [], replaces: [], merged: [],
    };
    if (!eye.by.agent || !row.sources.length) return row;
    const sources = publicSources(eye, row.sources);
    return sources.length === row.sources.length ? row : { ...row, sources };
  };
  const rowsFor = (eye: Look) => Array.from(eye.all(entries), row => visible(eye, row));
  const rank = ranking(visible);
  const today = () => localDay(context.now()) as Day;
  const parsed = new Map<string, Subject>();
  const parse = (about: string): Subject => { let one = parsed.get(about); if (!one) parsed.set(about, one = subjectOf(about)); return one; };

  /** Kept with the row, which never changes: the calendar of a time zone is the dearest part of counting thousands. */
  const beginnings = new WeakMap<Memory, { readonly day: Day | null }>();
  const beginsOn = (row: Memory): Day | null => { let known = beginnings.get(row); if (!known) beginnings.set(row, known = { day: begins(row) }); return known.day; };

  const nameOf = (look: Look, { in: dimension, name, key }: Subject): string => {
    if (key === "person:me") return context.say({ zh: "我", en: "Me" });
    if (key) { const known = look.nameOf(key); return known === key ? context.say({ zh: "已经不在这里", en: "No longer here" }) : known; }
    if (name === null) return Object.hasOwn(dimensions, dimension) ? context.say(dimensions[dimension as keyof typeof dimensions]) : dimension;
    return dimension === "time" ? context.say(timeName(name)) : name;
  };
  const named = (look: Look, about: string): Shown => { const one = parse(about); return { about, in: one.in, name: nameOf(look, one) }; };
  const byline = ({ $: { made } }: Memory, look: Look): string | null => {
    if (!made.by) return null;
    const [zh, en] = authorLabel(nameAuthor(made, { me: context.me, workspace: context.workspace.kind, device: context.device, identity, nameOf: id => look.nameOf(id) }));
    return context.say({ zh, en }).slice(0, 80);
  };
  const show = (row: Memory, look: Look, day: Day, checked: Checked): EntryShown => ({
    entry: row.key, revision: row.$.revision, text: row.text, about: row.about.map(about => named(look, about)), since: row.since, until: row.until,
    holds: holdsOn(row, day), always: row.always, shared: !row.$.private, lent: row.lent, by: byline(row, look), agent: !!row.$.made.by?.agent, at: row.$.made.at ?? null,
    sources: row.sources.map(one => ({ at: one.at, title: one.title, words: one.words ?? null, state: checked(one).is })), look: needsLook(row, checked), more: row.details.length > 0,
  });
  /** Which of the entries that were merged stands for one that is asked for. */
  const standsFor = (look: Look, keys: readonly MemoryKey[]): MemoryKey[] => {
    const gone = keys.filter(key => !look.get(entries, key));
    if (!gone.length) return [...keys];
    const now = new Map<MemoryKey, MemoryKey>();
    for (const row of rowsFor(look)) for (const key of keysOf(row)) now.set(key, row.key);
    return [...new Set(keys.map(key => now.get(key) ?? key))];
  };

  /** The details of these entries as a search compares them. They are kept by digest, so that the next letter that is typed reads no log. */
  let folded: ReadonlyMap<string, string> = new Map();
  const detailsOf = async (look: Eye, rows: readonly Memory[]): Promise<ReadonlyMap<string, string>> => {
    const known = folded, read = await look.texts(entries, rows.flatMap(({ key, details }) => known.has(details.digest) ? [] : [key]), "details");
    return folded = new Map(rows.map(({ key, details: { digest } }) => [digest, known.get(digest) ?? fold(read.get(key) ?? "")]));
  };

  const only = {
    holds: holdsOn, ended: (row: Memory, day: Day) => !!row.until && row.until < day, coming: (row: Memory, day: Day) => !!row.since && row.since > day,
    look: () => true, agents: (row: Memory, day: Day) => !!row.$.made.by?.agent && holdsOn(row, day), all: () => true,
  } satisfies Record<NonNullable<Of<typeof listEntries.input>["only"]>, (row: Memory, day: Day) => boolean>;

  return {
    async listFitting(input: Of<typeof listFitting.input>, eye: Eye): Promise<Of<typeof listFitting.output>> {
      const day = input.on ?? today(), { page, left } = rank(eye, input, day);
      const checked = await check(eye, page, "page");
      return { entries: page.map(row => show(row, eye, day, checked)), left };
    },

    async listEntries({ search, about, scope, on = today(), only: which = "holds", limit = 50, after }: Of<typeof listEntries.input>, eye: Eye): Promise<Of<typeof listEntries.output>> {
      let rows = rowsFor(eye).filter(row => (!scope || row.$.private === (scope === "mine")) && only[which](row, on));
      if (about !== undefined) {
        const subject = new Subjects(eye, context.me).find(about);
        rows = subject === null ? [] : rows.filter(bringing(subject, parse, beginsOn));
      }
      const words = fold(search ?? "").split(" ").filter(Boolean);
      if (words.length) {
        const names = new Map<string, string>(), called = (one: string) => { let name = names.get(one); if (name === undefined) names.set(one, name = fold(`${one} ${named(eye, one).name}`)); return name; };
        const left = rows.map(row => { const there = [fold(row.text), ...row.about.map(called), ...row.sources.flatMap(({ title, words = "" }) => [fold(title), fold(words ?? "")])]; return { row, lacks: words.filter(word => !there.some(one => one.includes(word))) }; });
        const details = await detailsOf(eye, left.flatMap(({ row, lacks }) => lacks.length && row.details.length ? [row] : []));
        rows = left.flatMap(({ row, lacks }) => lacks.every(word => details.get(row.details.digest)?.includes(word)) ? [row] : []);
      }
      const inspected = which === "look" ? await check(eye, rows) : undefined;
      if (inspected) rows = rows.filter(row => needsLook(row, inspected));
      const places = rows.map(row => ({ row, place: placeOf(row) })).sort((a, b) => compare(a.place, b.place)), past = after === undefined ? null : placeAfter(after);
      const rest = past ? places.filter(({ place }) => compare(place, past) > 0) : places, page = rest.slice(0, limit);
      const checked = inspected ?? await check(eye, page.map(({ row }) => row), "page");
      return { entries: page.map(({ row }) => show(row, eye, on, checked)), more: rest.length > page.length ? JSON.stringify(page.at(-1)!.place) : null };
    },

    async listSubjects({ on = today() }: Of<typeof listSubjects.input>, eye: Eye): Promise<Of<typeof listSubjects.output>> {
      const counts = new Map<string, { holds: number; ended: number; coming: number }>(), total = { holds: 0, ended: 0, coming: 0, look: 0 };
      const rows = rowsFor(eye), checked = await check(eye, rows);
      for (const row of rows) {
        const is = only.ended(row, on) ? "ended" : only.coming(row, on) ? "coming" : "holds", subjects = new Set<string>();
        for (const about of row.about) { subjects.add(about); subjects.add(parse(about).in); }
        for (const day of [beginsOn(row), row.until]) if (day) subjects.add(monthOf(day)).add("time");
        total[is]++;
        if (needsLook(row, checked)) total.look++;
        for (const about of subjects) {
          let count = counts.get(about);
          if (!count) counts.set(about, count = { holds: 0, ended: 0, coming: 0 });
          count[is]++;
        }
      }
      return { subjects: [...counts].map(([about, count]) => ({ ...named(eye, about), ...count })).sort(compareSubjects), ...total };
    },

    async getEntry({ entry, on = today() }: Of<typeof getEntry.input>, eye: Eye): Promise<Of<typeof getEntry.output>> {
      const found = eye.get(entries, entry);
      if (!found) throw missing();
      const row = visible(eye, found), own = new Set(keysOf(row)), all = rowsFor(eye);
      const details = row.details.length ? (await eye.text(entries, entry, "details")).text : "";
      const before = standsFor(eye, row.replaces).flatMap(key => { const old = eye.get(entries, key); return old && key !== entry ? [visible(eye, old)] : []; });
      const checked = await check(eye, [row, ...before], "page");
      return {
        ...show(row, eye, on, checked), details, detailsDigest: row.details.digest,
        before: before.map(old => show(old, eye, on, checked)),
        next: all.filter(one => one.key !== entry && one.replaces.some(key => own.has(key))).map(one => one.key),
        after: all.filter(one => restsOn(one).some(key => own.has(key))).map(one => one.key),
      };
    },
  };
}
