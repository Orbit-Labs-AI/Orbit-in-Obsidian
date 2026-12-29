import type { NotePlacement, Placement } from "../../contracts/answer.ts";
import { getBlocks, keepIntent, patchNote, type NoteEdit, type NoteRefused } from "../../contracts/docmodel.ts";
import type { Handle } from "../../contracts/mention.ts";
import { Refusal, type Key, type Speaker, type Words } from "../../kernel/index.ts";
import type { Undo, Way } from "./ways.ts";

const MOST = 200_000;
const MOVED: ReadonlySet<string> = new Set(["changed", "unsure", "gone", "stale"]);
const NOTHING_THERE: ReadonlySet<string> = new Set(["unsure", "gone", "no-note", "stale"]);
const UNKNOWN: ReadonlySet<string> = new Set(["conflict", "reused", "no-note", "busy", "uncertain"]);

export type Passage = Pick<NotePlacement, "since" | "parts">;
export const isNote = (to: Placement | null | undefined): to is NotePlacement => to?.how === "below" || to?.how === "instead";
export const wordsOf = ({ parts }: Pick<Passage, "parts">): string => parts.map(({ text }) => text).join("\n\n");
export const hasMoved = (error: unknown): boolean => error instanceof Refusal && MOVED.has(error.code);

const fileOf = (place: string): string => place.split("/", 1)[0]!;
const isWhole = ({ place }: Pick<NotePlacement, "place">): boolean => !place.includes("/");

function onlyCandidate({ detail }: Refusal, words: string): Passage | null {
  const { version, refused = [] } = (detail ?? {}) as unknown as Partial<NoteRefused>, all = refused.flatMap(({ candidates = [] }) => candidates);
  const same = all.filter(({ text }) => text === words), [only, more] = same.length ? same : all;
  return version && only && !more ? { since: version, parts: [only] } : null;
}

export async function passageAt(caller: Speaker, { place, since, parts = [] }: Pick<NotePlacement, "place"> & Partial<Passage>): Promise<Passage | null> {
  if (isWhole({ place })) return { since: null, parts: [] };
  try {
    const { out } = await caller.call(getBlocks, { file: fileOf(place), at: place, ...(since && { since }), budget: MOST });
    if (!out.blocks.length || out.next !== null || out.blocks.some(({ cut }) => cut)) return null;
    return { since: out.version, parts: out.blocks.map(({ at, text }) => ({ at, text })) };
  } catch (error) {
    if (error instanceof Refusal && NOTHING_THERE.has(error.code)) return onlyCandidate(error, wordsOf({ parts }));
    throw error;
  }
}

export const isAsAsked = ({ seen, words }: Handle, passage: Passage): boolean =>
  !passage.parts.length || words === null || passage.since === seen || wordsOf(passage).trim() === words.trim();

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
  const file = fileOf(to.place), input = { file, ...(to.since !== null && { since: to.since }), edits: editsOf(to, text), key };
  const answer = file.startsWith("file:") ? file as Key : null;
  return {
    allows: [patchNote, keepIntent],
    async became(run) {
      try { return (await run.call(patchNote, { ...input, dryRun: true })).out.already ? { is: "written", answer } : { is: "never" }; }
      catch (error) {
        if (!(error instanceof Refusal)) throw error;
        if (UNKNOWN.has(error.code)) return { is: "unclear" };
        if (error.code in patchNote.refuses) return { is: "never" };
        throw error;
      }
    },
    async put(run) {
      try {
        const { version, back } = (await run.call(patchNote, input)).out;
        return { answer, undo: undoing(file, version, back, text, `${key}/undo`) };
      } catch (error) { throw inWords(error); }
    },
  };
}
