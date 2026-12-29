import type { NotePlacement, Placement } from "../../contracts/answer.ts";
import { getBlocks, keepIntent, patchNote, type NoteEdit, type NoteRefused, type NoteWritten } from "../../contracts/docmodel.ts";
import { Refusal, type Key, type Speaker, type Words } from "../../kernel/index.ts";
import type { Undo, Way } from "./ways.ts";

const MOST = 200_000;
const MOVED: ReadonlySet<string> = new Set(["changed", "unsure", "gone", "stale"]);
const NOTHING_THERE: ReadonlySet<string> = new Set(["unsure", "gone", "no-note", "stale"]);
const UNKNOWN: ReadonlySet<string> = new Set(["conflict", "reused", "no-note", "busy", "uncertain"]);

const SAVES = 5;

export type Passage = Pick<NotePlacement, "version" | "parts">;
export const isNote = (to: Placement | null | undefined): to is NotePlacement => to?.how === "below" || to?.how === "instead";
export const wordsOf = ({ parts }: Pick<Passage, "parts">): string => parts.map(({ text }) => text).join("\n\n");
export const hasMoved = (error: unknown): boolean => error instanceof Refusal && MOVED.has(error.code);

const fileOf = (place: string): string => place.split("/", 1)[0]!;
export const isWhole = ({ place }: Pick<NotePlacement, "place">): boolean => !place.includes("/");
export const isStill = ({ was }: Pick<NotePlacement, "was">, passage: Passage): boolean => was?.trim() === wordsOf(passage).trim();

/** Only the document model proves a place, from every edit since the question or an `^id`. "changed" is a proof too: that very block, with other words. */
async function isProven(caller: Speaker, { place, since }: NotePlacement, passage: Passage): Promise<boolean> {
  try { await caller.call(patchNote, { file: fileOf(place), ...(since !== null && { since }), edits: [{ do: "replace", at: place, text: wordsOf(passage) }], dryRun: true }); return true; }
  catch (error) { if (error instanceof Refusal) return error.code === "changed"; throw error; }
}
async function standing(caller: Speaker, place: string, text: string): Promise<number> {
  const words = text.split("\n").reduce((a, b) => b.trim().length > a.length ? b.trim() : a, "").slice(0, 1_000);
  if (!words) return 0;
  const { out } = await caller.call(getBlocks, { file: fileOf(place), words, budget: MOST });
  return out.next === null ? out.blocks.reduce((sum, block) => sum + block.text.split(words).length - 1, 0) : Infinity;
}
export const standsIn = async (caller: Speaker, { place }: NotePlacement, text: string): Promise<boolean> => await standing(caller, place, text) > 0;
/** The place was found by what it looks like. That is enough only while nothing else in the note reads the same. */
async function hasNoTwin(caller: Speaker, { place }: NotePlacement, { parts }: Passage): Promise<boolean> {
  for (const { text } of parts) if (await standing(caller, place, text) === 1) return true;
  return false;
}

/** The heading over an uncertain place, or the block before it: the words alone don't tell which of two is meant. */
async function overIt(caller: Speaker, { place }: NotePlacement, { version, parts: [first] }: Passage): Promise<string | null> {
  const { out } = await caller.call(getBlocks, { file: fileOf(place), budget: MOST });
  if (out.version !== version || !first) return null;
  const itself = out.blocks.findIndex(({ at }) => at === first.at), [around, more] = out.blocks.filter(({ text }) => text.includes(first.text));
  const before = out.blocks.slice(0, itself >= 0 ? itself : around && !more ? out.blocks.indexOf(around) : 0);
  return (before.findLast(({ kind }) => kind === "heading") ?? before.at(-1))?.text ?? null;
}

async function reading(caller: Speaker, file: string, at: string, since: string | null): Promise<Passage | null> {
  const { out } = await caller.call(getBlocks, { file, at, ...(since !== null && { since }), budget: MOST });
  return !out.blocks.length || out.next !== null || out.blocks.some(({ cut }) => cut) ? null : { version: out.version, parts: out.blocks.map(({ at, text }) => ({ at, text })) };
}
const candidatesOf = ({ detail }: Refusal): { readonly version: string | null; readonly all: readonly { readonly at: string }[] } => {
  const { version = null, refused = [] } = (detail ?? {}) as unknown as Partial<NoteRefused>;
  return { version, all: refused.flatMap(({ candidates = [] }) => candidates) };
};

/** `over` is null for a certain place. Any other is only offered, and shown with what stands over it. */
export interface Found extends Passage { readonly over: string | null }
export async function passageAt(caller: Speaker, to: NotePlacement): Promise<Found | "gone" | "unsure"> {
  const file = fileOf(to.place);
  let found: Passage | null;
  try {
    if (isWhole(to)) return { version: (await caller.call(getBlocks, { file, budget: 200 })).out.version, parts: [], over: null };
    found = await reading(caller, file, to.place, to.since);
    if (found && (found.version === to.since || await isProven(caller, to, found) || await hasNoTwin(caller, to, found))) return { ...found, over: null };
  } catch (error) {
    if (!(error instanceof Refusal && NOTHING_THERE.has(error.code))) throw error;
    const { version, all: [only, more] } = candidatesOf(error);
    if (!version || !only || more) return error.code === "unsure" ? "unsure" : "gone";
    found = await reading(caller, file, only.at, version);
  }
  if (!found) return "gone";
  const over = await overIt(caller, to, found);
  return over === null ? "unsure" : { ...found, over };
}

/** Restating a block changes nothing and has the file take what stands in the open note. */
async function isSaved(run: Speaker, file: string, { version, back }: Pick<NoteWritten, "version" | "back">, text: string): Promise<boolean> {
  try {
    for (const { at } of back) if (at) {
      const { out } = await run.call(getBlocks, { file, at, since: version, budget: MOST });
      if (!out.blocks.length || out.blocks.some(block => !text.includes(block.text))) continue;
      return (await run.call(patchNote, { file, since: out.version, edits: out.blocks.map(({ at, text }): NoteEdit => ({ do: "replace", at, text })) })).out.saved;
    }
    return false;
  } catch (error) { if (error instanceof Refusal) return false; throw error; }
}

const unsaved: Words = { zh: "回答已在打开的笔记中，但还没有存入文件", en: "The answer stands in the open note, but the file doesn’t have it yet" };
const stays: Words = { zh: "回答写入之后有过修改，因此保留原样", en: "The answer was changed after it was written, so it stays as it is" };
const inWords = (error: unknown, moved?: Words): unknown => {
  if (!(error instanceof Refusal)) return error;
  const says = moved && hasMoved(error) ? moved : (patchNote.refuses as Readonly<Record<string, Words>>)[error.code];
  return says ? new Refusal(error.code, says) : error;
};

/** The same edits in the note as it is now, if each block that is no longer certain has exactly one candidate, and that one still reads as it was written. */
function sameBlocks(edits: readonly NoteEdit[], { detail }: Refusal, written: string): { readonly since: string; readonly edits: NoteEdit[] } | null {
  const { version, refused = [] } = (detail ?? {}) as unknown as Partial<NoteRefused>;
  const now = new Map(refused.flatMap(({ edit, candidates = [] }) => {
    const [only, more] = candidates.filter(({ text }) => written.includes(text));
    return only && !more ? [[edit, only.at] as const] : [];
  }));
  return version && now.size && now.size === refused.length ? { since: version, edits: edits.map((one, i) => now.has(i) ? { ...one, at: now.get(i)! } : one) } : null;
}
function undoing(file: string, since: string, edits: readonly NoteEdit[], written: string, key: string): Undo {
  return async (caller, how) => {
    const back = (since: string, edits: readonly NoteEdit[]) => caller.call(patchNote, { file, since, edits: [...edits], ..."dry" in how ? { dryRun: true } : { key } });
    try {
      try { return await back(since, edits); } catch (error) {
        const again = error instanceof Refusal && sameBlocks(edits, error, written);
        if (!again) throw error;
        return await back(again.since, again.edits);
      }
    } catch (error) { throw inWords(error, stays); }
  };
}

function editsOf({ how, parts }: NotePlacement, text: string): NoteEdit[] {
  const last = parts.at(-1);
  if (how === "instead") return parts.map(({ at }, i) => i ? { do: "remove", at } : { do: "replace", at, text });
  return [...parts.map(({ at, text }): NoteEdit => ({ do: "replace", at, text })), { do: "insert", ...(last && { at: last.at, where: "after" }), text }];
}

export function noteWay(to: NotePlacement, text: string, key: string): Way | null {
  if (!to.parts.length && (to.how === "instead" || !isWhole(to))) return null;
  const file = fileOf(to.place), input = { file, ...(to.parts.length && to.version !== null && { since: to.version }), edits: editsOf(to, text), key };
  const answer = file.startsWith("file:") ? file as Key : null;
  return {
    allows: [getBlocks, keepIntent, patchNote],
    async became(run) {
      try {
        const { out } = await run.call(patchNote, { ...input, dryRun: true });
        if (!out.already) return { is: "never" };
        return out.saved || await isSaved(run, file, out, text) ? { is: "written", answer } : { is: "unclear" };
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        if (UNKNOWN.has(error.code)) return { is: "unclear" };
        if (error.code in patchNote.refuses) return { is: "never" };
        throw error;
      }
    },
    async put(run, pause) {
      try {
        const { out } = await run.call(patchNote, input), { version, back } = out;
        for (let tries = 1; !out.saved && !await isSaved(run, file, out, text); tries++) {
          if (tries === SAVES || run.signal.aborted) throw new Refusal("uncertain", unsaved);
          await pause();
        }
        return { answer, undo: undoing(file, version, back, text, `${key}/undo`) };
      } catch (error) { throw inWords(error); }
    },
  };
}
