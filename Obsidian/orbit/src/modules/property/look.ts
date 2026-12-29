import { HEAD, listChanges, MOST } from "../../contracts/property.ts";
import type { Choice, Look, NoteRow, Step } from "../../contracts/property.ts";
import { digest, files, Refusal } from "../../kernel/index.ts";
import type { Caller, Eye, Files, Implementation, Item, Look as Reader } from "../../kernel/index.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { getBlocks } from "../../contracts/docmodel.ts";
import type { propertyModule } from "../../contracts/property.ts";
import { tagsInQuery, tagsNamed } from "../../shared/markdown/tags.ts";
import { FileText } from "../../shared/markdown/text.ts";
import { editYaml } from "../../shared/markdown/yaml.ts";
import { tagKey } from "./names.ts";
import type { Desk, NoteAt, Plan } from "./parts.ts";

export interface Progress { readonly done: number; readonly of: number }
type Removals = Pick<Choice, "removeTags" | "removeProperties">;
/** One note with properties as it was read. `note.text` ends with the head, unless more dashes follow it: they would become the head if this one went. */
interface Seen { readonly note: NoteAt; readonly below: string; readonly isBare: boolean; readonly plan: Plan }
/** What was read once, for every choice that is made from it. */
interface Reading {
  readonly id: string;
  readonly folder: string | undefined;
  readonly looked: number;
  readonly seen: readonly Seen[];
  readonly locked: readonly string[];
  readonly paths: readonly string[];
  readonly tags: Look["tags"];
  readonly properties: Look["properties"];
  readonly shown: Map<string, Shown>;
}
/** One reading with one choice, and exactly what comes of it. */
export interface Shown { readonly choice: Choice; readonly reading: Reading; readonly steps: readonly Step[]; readonly rows: readonly NoteRow[] }

const TOGETHER = 16, EXAMPLES = 3, READINGS = 3, CHOICES = 12, KINDS = 5_000, NAME = 200;
const NOTHING = { tags: new Set<string>(), properties: new Set<string>() };
const isNote = (path: string) => /\.md$/i.test(path);
const most = (a: { readonly notes: number }, b: { readonly notes: number }) => b.notes - a.notes;
const folderOf = (folder: string | undefined) => folder?.replace(/^\/+|\/+$/g, "").normalize("NFC") || undefined;
export const lookAgain = () => new Refusal("look-again", listChanges.refuses["look-again"]);

/** `sea/north` is found by whoever asks for `sea`, so it is missed as well. */
const isMissed = (key: string, named: ReadonlySet<string>) => key.split("/").some((_, at, parts) => named.has(parts.slice(0, at + 1).join("/")));

export type MayRead = (path: string) => boolean;

export async function readVisibleFile(source: Pick<Files, "read">, path: string, mayRead: MayRead): Promise<string | null> {
  if (!mayRead(path)) return null;
  const raw = await source.read(path).catch(() => null);
  return raw !== null && mayRead(path) ? new FileText(raw).text : null;
}

export function lookingAt(desk: Desk) {
  const { context, rules } = desk, readings: Reading[] = [];
  let serial = 0;
  let first: Item<Record<string, never>, FileRegister> | undefined;
  const ready = Promise.withResolvers<void>();
  context.defer(context.items(fileRegister, items => { first = items[0]; ready.resolve(); }));
  async function visible(eye: Reader, allowed: MayRead): Promise<MayRead> {
    if (!eye.by.agent) return () => true;
    await ready.promise;
    const register = first?.code ?? await first?.load();
    return path => {
      if (!allowed(path)) return false;
      const privacy = register?.privacy(path, eye);
      return privacy === "shared" || privacy === "private" && eye.readPrivate();
    };
  }
  const forReader = (eye: Eye) => {
    const allowed = eye.may(getBlocks).yes;
    return visible(eye, () => allowed);
  };
  const forCaller = (turn: Caller) => visible(context.look(turn), file => turn.may(getBlocks, { file }).yes);

  async function* read(folder: string | undefined, signal: AbortSignal, mayRead: MayRead): AsyncGenerator<Progress, Reading> {
    const vault = context.use(files), all = [...vault.all()].filter(one => !one.folder && /\.(?:md|base)$/i.test(one.path) && mayRead(one.path)).sort((a, b) => a.path < b.path ? -1 : 1);
    const isMeant = (path: string) => isNote(path) && (folder === undefined || path.startsWith(folder + "/")) && !desk.isLeftAlone(path) && desk.schemeOf(path) !== "none";
    const seen: Seen[] = [], locked: string[] = [], named = new Set<string>(), tags = new Map<string, { tag: string; notes: number; isSaid: boolean }>(), own = new Map<string, { notes: number; examples: string[] }>();
    let looked = 0;

    const take = (path: string, text: string | null) => {
      const meant = isMeant(path);
      if (meant) looked += 1;
      if (text === null) { if (meant && vault.get(path)) locked.push(path); return; }
      if (!isNote(path)) { for (const tag of tagsInQuery(text)) named.add(tagKey(tag)); return; }
      const scheme = meant ? desk.schemeOf(path) : "none", plan = rules.tidy({ path, text, scheme }, NOTHING), below = text.slice(plan.before.length);
      for (const tag of tagsNamed(below)) named.add(tagKey(tag));
      if (!meant || plan.refused === "drawing" || plan.refused === null && !plan.before && !plan.after) return;
      seen.push({ note: { path, scheme, text: /^---[ \t]*(?:\n|$)/.test(below) ? text : plan.before }, below: digest(below), isBare: !below.trim(), plan });
      if (plan.tags.length) {
        const written = editYaml(plan.after, []), about = written.ok ? rules.read({ path, scheme }, written.values) : null, place = { path, types: about?.types ?? [], agents: about?.agents ?? [] };
        for (const [key, tag] of new Map(plan.tags.map(tag => [tagKey(tag), tag]))) {
          const use = tags.get(key) ?? { tag, notes: 0, isSaid: true };
          tags.set(key, { ...use, notes: use.notes + 1, isSaid: use.isSaid && rules.isSaid(tag, place) });
        }
      }
      for (const { name, value } of plan.own) {
        const use = own.get(name) ?? { notes: 0, examples: [] }, example = value.slice(0, NAME);
        if (example && use.examples.length < EXAMPLES && !use.examples.includes(example)) use.examples.push(example);
        own.set(name, { ...use, notes: use.notes + 1 });
      }
    };

    for (let at = 0; at < all.length; at += TOGETHER) {
      signal.throwIfAborted();
      const some = all.slice(at, at + TOGETHER), texts = await Promise.all(some.map(({ path }) => readVisibleFile(vault, path, mayRead)));
      for (const [i, { path }] of some.entries()) { take(path, texts[i]!); await context.work.breathe(); }
      yield { done: at + some.length, of: all.length };
    }
    const fits = (name: string) => name.length <= NAME;
    const reading: Reading = {
      id: `${context.now()}.${serial += 1}`, folder, looked, seen, locked, paths: all.map(({ path }) => path), shown: new Map(),
      tags: [...tags].filter(([, { tag }]) => fits(tag)).map(([key, { tag, notes, isSaid }]) => ({ tag, notes, suggested: isSaid && !isMissed(key, named) })).sort((a, b) => Number(b.suggested) - Number(a.suggested) || most(a, b)).slice(0, KINDS),
      properties: [...own].filter(([name]) => fits(name)).map(([name, use]) => ({ name, ...use })).sort(most).slice(0, KINDS),
    };
    readings.push(reading);
    if (readings.length > READINGS) readings.shift();
    return reading;
  }

  /** Only what the notes have goes into the choice, in their spelling: it is what the sentence of the tidying names. */
  async function show(reading: Reading, wanted: Removals): Promise<Shown> {
    const keys = new Set(wanted.removeTags.map(tagKey)), names = new Set(wanted.removeProperties);
    const removeTags = reading.tags.filter(({ tag }) => keys.has(tagKey(tag))).map(({ tag }) => tag).slice(0, MOST), removeProperties = reading.properties.filter(({ name }) => names.has(name)).map(({ name }) => name).slice(0, MOST);
    const sum = JSON.stringify([removeTags, removeProperties]), known = reading.shown.get(sum);
    if (known) return known;
    const goes = { tags: new Set(removeTags.map(tagKey)), properties: new Set(removeProperties) }, steps: Step[] = [], changed: NoteRow[] = [], stays: NoteRow[] = [];
    for (const { note, below, isBare, plan: plain } of reading.seen) {
      const plan = plain.tags.some(tag => goes.tags.has(tagKey(tag))) || plain.own.some(({ name }) => goes.properties.has(name)) ? rules.tidy(note, goes) : plain;
      const { path } = note, { before, after } = plan, refused = refusedIn(plan, isBare), row = rowOf(path, plan, refused);
      if (refused === null && before !== after) { steps.push({ path, before, after, below, scheme: note.scheme }); changed.push(row); }
      else if (refused !== null || row.kept.length) stays.push(row);
      await context.work.breathe();
    }
    for (const path of reading.locked) stays.push({ path, changes: [], kept: [], missing: [], refused: "locked" });
    const { folder } = reading, shown: Shown = {
      reading, steps, rows: [...changed, ...stays],
      choice: { look: digest(JSON.stringify([context.device, reading.id, sum])), notes: steps.length, ...folder !== undefined && { folder }, removeTags, removeProperties },
    };
    reading.shown.set(sum, shown);
    if (reading.shown.size > CHOICES) reading.shown.delete(reading.shown.keys().next().value!);
    return shown;
  }

  const find = (look: string) => readings.flatMap(({ shown }) => [...shown.values()]).find(({ choice }) => choice.look === look);
  return {
    /** The look that this choice stands for, while the settings still are what they were when it was shown. */
    forReader, forCaller,
    of(choice: Choice, mayRead: MayRead): Shown | null {
      const shown = find(choice.look);
      const isSame = shown && [shown.choice, choice].map(({ look, notes, folder = null, removeTags, removeProperties }) => JSON.stringify([look, notes, folder, removeTags, removeProperties])).every((one, _, [first]) => one === first);
      return isSame && shown.reading.paths.every(mayRead) && shown.reading.seen.every(({ note: { path, scheme } }) => desk.schemeOf(path) === scheme && !desk.isLeftAlone(path)) ? shown : null;
    },
    async *listChanges({ folder: asked, look, removeTags, removeProperties, after = 0 }, eye) {
      const from = look === undefined ? undefined : find(look), folder = folderOf(asked);
      if (look !== undefined && (!from || asked !== undefined && folder !== from.reading.folder)) throw lookAgain();
      const mayRead = await forReader(eye);
      const reading = from?.reading ?? (yield* read(folder, eye.signal, mayRead));
      const { choice, rows } = await show(reading, {
        removeTags: removeTags ?? from?.choice.removeTags ?? reading.tags.filter(({ suggested }) => suggested).map(({ tag }) => tag),
        removeProperties: removeProperties ?? from?.choice.removeProperties ?? [],
      });
      if (!reading.paths.every(mayRead)) throw lookAgain();
      const { looked: notes, tags, properties } = reading, next = after + MOST;
      return { choice, notes, tags, properties, rows: rows.slice(after, next), next: next < rows.length ? next : null };
    },
  } satisfies { forReader: typeof forReader; forCaller: typeof forCaller; of(choice: Choice, mayRead: MayRead): Shown | null; listChanges: Implementation<typeof propertyModule>["operations"]["listChanges"] };
}

/** Why this plan isn't carried out. A note of which nothing would be left can't be told from any other empty one, so nobody could give it back. */
export function refusedIn({ refused, before, after }: Plan, isBare: boolean): NoteRow["refused"] {
  if (refused !== null) return refused === "drawing" ? "unclear" : refused;
  if (before === after) return null;
  return isBare && !after.trim() ? "empty" : Math.max(before.length, after.length) > HEAD ? "unclear" : null;
}
export function rowOf(path: string, { changes, kept, missing, stands }: Plan, refused: NoteRow["refused"]): NoteRow {
  const short = (names: readonly string[]) => names.slice(0, MOST).map(name => name.slice(0, NAME));
  const { says: { zh, en }, line } = stands ?? { says: { zh: "", en: "" }, line: null };
  return { path, refused, kept: short(kept), missing: short(missing), ...stands && { stands: { says: { zh: zh.slice(0, 500), en: en.slice(0, 500) }, line } }, changes: refused === null ? changes.slice(0, MOST).map(({ what, name, to }) => ({ what, name: name.slice(0, NAME), ...to !== undefined && { to: to.slice(0, NAME) } })) : [] };
}
