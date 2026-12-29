import type { NotePlacement, Placement } from "../../contracts/answer.ts";
import { getBlocks, keepIntent, patchNote, type NoteEdit, type NoteRefused } from "../../contracts/docmodel.ts";
import type { Handle } from "../../contracts/mention.ts";
import { Refusal, type Key, type Speaker, type Words } from "../../kernel/index.ts";
import type { Way } from "./ways.ts";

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
        const { version: since, back: edits } = (await run.call(patchNote, input)).out;
        return { answer, undo: (caller, how) => caller.call(patchNote, { file, since, edits, ..."dry" in how ? { dryRun: true } : { key: `${key}/undo` } }) };
      } catch (error) {
        const says = error instanceof Refusal && (patchNote.refuses as Readonly<Record<string, Words>>)[error.code];
        throw says ? new Refusal((error as Refusal).code, says) : error;
      }
    },
  };
}
