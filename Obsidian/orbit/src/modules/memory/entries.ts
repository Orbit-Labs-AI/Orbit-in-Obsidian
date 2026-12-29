import {
  canRemoveEntry, confirmEntries, createEntry, dimensions, entries, forgotten, getEntry, holdsOn, memoryLimits as limits, keysOf, lookOf, mergeEntries, plainWords, renameSubject, replaceEntry, subjectOf, traceOf, updateEntry, type Memory, type MemoryKey, type Source,
} from "../../contracts/memory.ts";
import { digest, Refusal, type Act, type Context, type Day, type Eye, type Of, type Tx } from "../../kernel/index.ts";
import { addDays, localDay } from "../../shared/day.ts";
import { holdsSecret } from "../../shared/secret.ts";
import { checkWholeRead } from "../../shared/whole-text.ts";
import { fold, refuse, Subjects } from "./about.ts";
import type { teamEntries } from "./team.ts";
import type { CheckSources } from "./looks.ts";

type Kept = { readonly text?: string | undefined; readonly details?: string | undefined; readonly about?: readonly string[] | undefined; readonly sources?: readonly Source[] | undefined };
type SourceKept = Pick<Source, "at" | "words">;

export const missing = () => new Refusal("missing", getEntry.refuses.missing);
const sentenceOf = (text: string): string => plainWords(text) || refuse("empty");
function checkDays(since: string | null | undefined, until: string | null | undefined): void {
  if (since && until && until < since) refuse("backwards");
}
function checkSecret({ text = "", details = "", about = [], sources = [] }: Kept): void {
  if ([text, details, ...about, ...sources.flatMap(({ at, title, words }) => [at, title, words ?? ""])].some(holdsSecret)) refuse("secret");
}
/** A second version that nobody has chosen between would vanish with the next write. */
export function checkVersions({ $ }: Memory, fields?: readonly string[]): void {
  if ($.open.some(one => one.is === "other-value" && (!fields || fields.includes(one.field.split("/", 1)[0]!)))) refuse("two-versions");
}
export const tracesOf = (text: string, sources: readonly SourceKept[]): string[] => [traceOf(text), ...sources.flatMap(({ at, words }) => words ? [traceOf(words, at)] : [])];
const earliest = (days: readonly (Day | null)[]): Day | null => days.reduce((a, b) => !a || b && b < a ? b : a, null);
const latest = (days: readonly (Day | null)[]): Day | null => days.reduce((a, b) => !a || !b ? null : b > a ? b : a);

export async function checkUndo({ do: changes }: Act, eye: Eye) {
  for (const { in: of, id } of changes) if (of === entries.id && eye.fate(entries, id as MemoryKey) === "unknown") throw missing();
}

export function entryWrites(context: Context, check: CheckSources, publicSources: ReturnType<typeof teamEntries>["publicSources"]) {
  function sharedOnly(tx: Tx, sources: readonly Source[]) {
    if (sources.length !== publicSources(tx.visible, sources).length) refuse("private-source");
  }
  const subject = (one: string, shared: boolean, tx: Tx) => shared && one === "person:me" ? "person:" + tx.by.person : one;
  const today = () => localDay(context.now()) as Day;
  function seen(tx: Tx, key: MemoryKey): Memory {
    const row = tx.visible.get(entries, key) && tx.get(entries, key);
    if (!row) throw missing();
    return row;
  }
  /** The same sentence among what holds once the new one begins to matter: today, unless its days lie before or after. One that was merged stands in the entry that took it in. */
  const sameThere = (tx: Tx, words: string, isPrivate: boolean, { since, until }: { readonly since?: Day | null | undefined; readonly until?: Day | null | undefined } = {}): Memory | undefined => {
    const now = today(), day = until && until < now ? until : since && since > now ? since : now, same = fold(words);
    for (const row of tx.visible.all(entries)) {
      if (row.$.private === isPrivate && holdsOn(row, day) && [row, ...row.merged.map(key => tx.visible.deleted(entries, key))].some(one => one && fold(one.text) === same)) return row;
    }
    return undefined;
  };
  /** What an earlier answer, or the person, has taken from these very words, whatever became of the sentence: it was corrected or has ended since, and mustn't come back from an old comment. */
  const takenBefore = (tx: Tx, sources: readonly Source[]): Memory | undefined => {
    if (!tx.by.agent) return undefined;
    const { session } = tx.by.agent, from = sources.map(lookOf);
    for (const row of tx.visible.all(entries)) {
      const { by } = row.$.made, there = new Set(row.sources.map(lookOf));
      if (!(by?.agent && by.agent.session === session) && from.every(one => there.has(one))) return row;
    }
    return undefined;
  };

  /** No agent writes again what its person took back or let be forgotten, neither as a new entry nor as a correction of another one. */
  function checkTaken(tx: Tx, words: string, sources: readonly Source[]): void {
    if (!tx.by.agent) return;
    const look = tx.visible, here = [...look.all(entries)], mine = new Set(tracesOf(words, sources)), taken = new Set<string>();
    for (const { trace, lifted } of look.all(forgotten)) if (!lifted && mine.has(trace)) refuse("forgotten");
    const merged = new Set(here.flatMap(row => row.merged));
    for (const row of look.deletedOf(entries)) if (!merged.has(row.key)) for (const trace of tracesOf(row.text, row.sources)) if (mine.has(trace)) taken.add(trace);
    if (taken.size) for (const row of here) for (const trace of tracesOf(row.text, row.sources)) taken.delete(trace);
    if (taken.size) refuse("forgotten");
  }
  /** Only so many new entries of agents with one answer and in one day, whatever became of them. */
  function checkEnough(tx: Tx): void {
    if (!tx.by.agent) return;
    const now = today(), { session } = tx.by.agent;
    let day = 0, answer = 0;
    for (const { $: { made } } of [...tx.visible.all(entries), ...tx.visible.deletedOf(entries)]) if (made.by?.agent) {
      if (made.at && localDay(made.at) === now) day++;
      if (session && made.by.agent.session === session) answer++;
    }
    if (day >= limits.day || answer >= limits.each) refuse("enough");
  }
  /** Once the person himself has written it down again, his agents may as well. */
  function lift(tx: Tx, words: string, sources: readonly Source[], isPrivate: boolean): void {
    if (tx.by.agent) return;
    const mine = new Set(tracesOf(words, sources));
    for (const row of tx.visible.all(forgotten)) if (!row.lifted && row.$.private === isPrivate && mine.has(row.trace)) tx.change(forgotten, row.key, { lifted: true });
  }

  return {
    createEntry(tx: Tx, { text, details, about = [], since, until, sources = [], always = false, shared = false }: Of<typeof createEntry.input>) {
      const words = sentenceOf(text);
      checkDays(since, until);
      checkSecret({ text: words, details, about, sources });
      if (shared && tx.by.agent) refuse("own-act");
      if (shared && context.workspace.kind === "solo") refuse("alone");
      if (shared) sharedOnly(tx, sources);
      const there = sameThere(tx, words, !shared, { since, until }) ?? takenBefore(tx, sources);
      if (there) return { entry: there.key, already: true };
      checkTaken(tx, words, sources);
      checkEnough(tx);
      lift(tx, words, sources, !shared);
      const subjects = about.length ? new Subjects(tx.visible, tx.by.person) : null;
      return {
        entry: tx.create(entries, {
          text: words, about: about.map(one => subject(subjects!.resolve(one), shared, tx)), sources, always, lent: false,
          ...(details !== undefined && { details }), ...(since && { since }), ...(until && { until }),
        }, { private: !shared }), already: false,
      };
    },

    updateEntry(tx: Tx, { entry, set, detailsDigest }: Of<typeof updateEntry.input>) {
      const row = seen(tx, entry), { text, details, about, since = row.since, until = row.until, sources } = set;
      checkVersions(row, Object.keys(set));
      if (!row.$.private && sources?.add) sharedOnly(tx, sources.add);
      const words = text === undefined ? undefined : sentenceOf(text);
      if (set.since !== undefined || set.until !== undefined) checkDays(since, until);
      checkSecret({ text: words, details, about: about?.add, sources: sources?.add });
      if (words !== undefined && words !== row.text || sources?.add?.length) checkTaken(tx, words ?? row.text, sources?.add ?? []);
      if (details !== undefined && digest(details) !== row.details.digest) {
        const read = checkWholeRead(row.details.length, row.details.digest, 0, detailsDigest);
        if (read !== "ok") refuse(read === "unread" ? "unread" : "details-changed");
      }
      const subjects = about && new Subjects(tx.visible, tx.by.person), resolved = (all?: readonly string[]) => all?.map(one => subject(subjects!.resolve(one), !row.$.private, tx));
      const { add, remove, order } = about ?? {};
      tx.change(entries, entry, {
        ...set, ...(words !== undefined && { text: words }),
        ...(about && { about: { ...(add && { add: resolved(add)! }), ...(remove && { remove: resolved(remove)! }), ...(order && { order: resolved(order)! }) } }),
      });
    },

    replaceEntry(tx: Tx, { entry, text, details, about, since = today(), until, sources = [] }: Of<typeof replaceEntry.input>) {
      const row = seen(tx, entry), words = sentenceOf(text), last = addDays(since, -1) as Day;
      checkVersions(row);
      if (until && until < since) refuse("backwards");
      if (row.since && row.since > last) refuse("not-before");
      checkSecret({ text: words, details, about, sources });
      const isPrivate = row.$.private, subjects = about && new Subjects(tx.visible, tx.by.person), resolved = about?.map(one => subject(subjects!.resolve(one), !isPrivate, tx));
      if (!isPrivate) sharedOnly(tx, sources);
      // An entry that says so already can take in where it comes from, but no other details and no other end.
      const there = details === undefined && until === undefined ? sameThere(tx, words, isPrivate, { since }) : undefined;
      if (!row.until || row.until > last) tx.change(entries, entry, { until: last });
      if (there && there.key !== entry) {
        tx.change(entries, there.key, { replaces: { add: [entry] }, sources: { add: sources }, ...(resolved && { about: { add: resolved.filter(one => !there.about.includes(one)) } }) });
        return { entry: there.key };
      }
      checkTaken(tx, words, sources);
      checkEnough(tx);
      lift(tx, words, sources, isPrivate);
      return {
        entry: tx.create(entries, {
          text: words, about: resolved ?? row.about, since, sources, replaces: [entry], always: row.always, lent: false,
          ...(details !== undefined && { details }), ...(until && { until }),
        }, { private: isPrivate }),
      };
    },

    confirmEntries: {
      checkUndo,
      async look({ entries: which }: Of<typeof confirmEntries.input>, eye: Eye) {
        const rows = [...new Set(which)].map(key => {
          const row = eye.get(entries, key);
          if (!row) throw missing();
          checkVersions(row, ["sources"]);
          return row;
        });
        const checked = await check(eye, rows, "confirm"), updated = new Map<string, Source>();
        for (const row of rows) for (const one of row.sources) {
          const { replacement } = checked(one);
          if (replacement) updated.set(lookOf(one), replacement);
        }
        return updated;
      },
      do(tx: Tx, { entries: which }: Of<typeof confirmEntries.input>, updated: ReadonlyMap<string, Source>) {
        for (const key of new Set(which)) {
          const row = seen(tx, key);
          checkVersions(row, ["sources"]);
          const remove = row.sources.filter(one => updated.has(lookOf(one)));
          if (!remove.length) continue;
          const order = new Map<string, Source>();
          for (const one of row.sources) {
            const next = updated.get(lookOf(one)) ?? one;
            order.set(lookOf(next), next);
          }
          const add = [...new Map(remove.map(one => {
            const next = updated.get(lookOf(one))!;
            return [lookOf(next), next];
          })).values()];
          if (!row.$.private) sharedOnly(tx, add.filter(one => !one.gone));
          checkSecret({ sources: add });
          checkTaken(tx, row.text, add);
          tx.change(entries, key, { sources: { remove, add, order: [...order.values()] } });
        }
      },
    },

    mergeEntries: {
      checkUndo,
      async look({ entries: which, details }: Of<typeof mergeEntries.input>, eye: Eye) {
        return details === undefined ? eye.texts(entries, which.filter(key => eye.get(entries, key)?.details.length), "details") : new Map<MemoryKey, string>();
      },
      do(tx: Tx, { entries: which, text, details, detailsDigests = [] }: Of<typeof mergeEntries.input>, read: ReadonlyMap<MemoryKey, string>) {
        const rows = [...new Set(which)].map(key => seen(tx, key)), [first, ...rest] = rows, words = sentenceOf(text);
        if (!first || !rest.length || rows.some(row => row.$.private !== first.$.private)) return refuse("not-several");
        if (rows.some(row => !canRemoveEntry(row, tx.by))) refuse("not-author");
        for (const row of rows) checkVersions(row);
        checkSecret({ text: words, details });
        if (!rows.some(row => row.text === words)) checkTaken(tx, words, []);
        const known = rows.filter(row => row.details.length);
        if (details === undefined) { if (known.some(row => digest(read.get(row.key) ?? "") !== row.details.digest)) refuse("details-changed"); }
        else if (known.some(row => !detailsDigests.includes(row.details.digest)))
          refuse(detailsDigests.some(one => !known.some(row => row.details.digest === one)) ? "details-changed" : "unread");
        const all = details ?? [...new Set(known.map(row => read.get(row.key)!))].join("\n\n");
        // A summary may become one with what it was made from: then nothing in it points to itself.
        const own = new Set<string>(rows.flatMap(keysOf)), merged = [...own].filter(key => key !== first.key) as MemoryKey[];
        const about = [...new Set(rows.flatMap(row => row.about))], replaces = [...new Set(rows.flatMap(row => row.replaces))].filter(key => !own.has(key));
        const sources = [...new Map(rows.flatMap(row => row.sources).filter(one => !own.has(one.at)).map(one => [lookOf(one), one])).values()];
        if (all.length > limits.details || about.length > limits.about || replaces.length > limits.sources || sources.length > limits.sources || merged.length > limits.atOnce) refuse("too-much");
        tx.change(entries, first.key, {
          text: words, ...(digest(all) !== first.details.digest && { details: all }), about: { add: about.slice(first.about.length), order: about },
          sources: { add: sources, remove: first.sources.filter(one => own.has(one.at)), order: sources },
          since: earliest(rows.map(row => row.since)), until: latest(rows.map(row => row.until)), always: rows.some(row => row.always),
          merged: { add: merged }, replaces: { add: replaces, remove: first.replaces.filter(key => own.has(key)) },
          ...(first.lent && !rows.every(row => row.lent) && { lent: false }),
        });
        for (const row of rest) tx.delete(entries, row.key);
        return { entry: first.key };
      },
    },

    renameSubject(tx: Tx, { from, to }: Of<typeof renameSubject.input>) {
      const subjects = new Subjects(tx.visible, tx.by.person), old = subjects.resolve(from), { in: dimension, name, key } = subjectOf(old);
      if (key) refuse("own-page");
      if (name === null && dimension in dimensions) refuse("own-name");
      checkSecret({ about: [to] });
      // The same name in other capitals isn't there already: it is how the person wants it written.
      const typed = subjectOf(to), there = subjects.resolve(to), isWhole = name === null, isRespelt = there === old;
      const target = !isRespelt ? there : isWhole ? typed.in : `${dimension}/${typed.name ?? typed.in}`, inside = subjectOf(target);
      const moved = (about: string): string => {
        if (about === old) return target;
        const one = subjectOf(about);
        if (!isWhole || one.key || one.in !== dimension) return about;
        if (inside.key || inside.name !== null) return refuse("names-inside");
        return isRespelt ? `${target}/${one.name}` : subjects.resolve(`${target}/${one.name}`);
      };
      let changed = 0;
      for (const row of [...tx.visible.all(entries)]) {
        const next = [...new Set(row.about.map(moved))], remove = row.about.filter(about => !next.includes(about));
        if (!remove.length) continue;
        tx.change(entries, row.key, { about: { remove, add: next.filter(about => !row.about.includes(about)), order: next } });
        changed++;
      }
      return { entries: changed };
    },
  };
}
