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

const stays: Words = { zh: "回答写入之后，它或前后的段落有过修改，因此保留原样", en: "The answer, or the text around it, was changed after it was written, so it stays as it is" };
const inWords = (error: unknown, moved?: Words): unknown => {
  if (!(error instanceof Refusal)) return error;
  const says = moved && hasMoved(error) ? moved : (patchNote.refuses as Readonly<Record<string, Words>>)[error.code];
  return says ? new Refusal(error.code, says) : error;
};

/** The answer as it was written: the text of each of its blocks, and of the blocks around it. */
interface Stood { readonly texts: readonly string[]; readonly before: string | null; readonly after: string | null }
type Block = Passage["parts"][number];
const around = (blocks: readonly Block[], from: number, count: number): Pick<Stood, "before" | "after"> => ({ before: blocks[from - 1]?.text ?? null, after: blocks[from + count]?.text ?? null });
async function wholeOf(caller: Speaker, file: string): Promise<{ readonly version: string; readonly blocks: readonly Block[] }> {
  const { out: { version, blocks, next } } = await caller.call(getBlocks, { file, budget: MOST });
  return { version, blocks: next === null && !blocks.some(({ cut }) => cut) ? blocks : [] };
}
async function stoodAs(caller: Speaker, file: string, since: string, back: readonly NoteEdit[]): Promise<Stood | null> {
  const [only, more] = back;
  if (!only?.at || more) return null;
  try {
    const { version, blocks } = await wholeOf(caller, file), own = await passageAt(caller, { place: file + only.at, since });
    const from = own ? blocks.findIndex(({ at }) => at === own.parts[0]!.at) : -1;
    return version === since && from >= 0 ? { texts: own!.parts.map(({ text }) => text), ...around(blocks, from, own!.parts.length) } : null;
  } catch (error) { if (error instanceof Refusal) return null; throw error; }
}
/** Its blocks in a note that has changed: each whole as it was written, together nowhere else, and still beside a block that stood beside them. */
function foundAgain({ texts, before, after }: Stood, blocks: readonly Block[]): readonly Block[] | null {
  const [from, more] = blocks.flatMap((_, at) => texts.every((text, i) => blocks[at + i]?.text === text) ? [at] : []);
  if (from === undefined || more !== undefined) return null;
  const now = around(blocks, from, texts.length);
  return now.before === before || now.after === after ? blocks.slice(from, from + texts.length) : null;
}
function undoing(file: string, since: string, back: readonly NoteEdit[], stood: Stood | null, key: string): Undo {
  return async (caller, how) => {
    const patch = (since: string, edits: readonly NoteEdit[]) => caller.call(patchNote, { file, since, edits: [...edits], ..."dry" in how ? { dryRun: true } : { key } });
    try {
      const { version, blocks } = await wholeOf(caller, file);
      if (version === since) return await patch(since, back);
      const own = stood && foundAgain(stood, blocks);
      if (!own) throw new Refusal("changed", stays);
      return await patch(version, own.map(({ at }, i) => i || back[0]!.do === "remove" ? { do: "remove", at } : { ...back[0]!, at }));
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
    allows: [patchNote, keepIntent, getBlocks],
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
        return { answer, undo: undoing(file, version, back, await stoodAs(run, file, version, back), `${key}/undo`) };
      } catch (error) { throw inWords(error); }
    },
  };
}
