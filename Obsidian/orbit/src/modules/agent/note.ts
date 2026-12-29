import type { Inverse, NotePlacement, Placement } from "../../contracts/answer.ts";
import { getBlocks, keepIntent, patchNote, type NoteEdit, type NoteRefused, type NoteWritten } from "../../contracts/docmodel.ts";
import { digest, Refusal, type Key, type Speaker, type Words } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Undo, Way } from "./ways.ts";

const MOST = 200_000;
const MOVED: ReadonlySet<string> = new Set(["changed", "unsure", "gone", "stale"]);
const NOTHING_THERE: ReadonlySet<string> = new Set(["unsure", "gone", "no-note", "stale"]);
const UNKNOWN: ReadonlySet<string> = new Set(["conflict", "reused", "busy", "uncertain"]);

export type Passage = Pick<NotePlacement, "version" | "parts">;
export const isNote = (to: Placement | null | undefined): to is NotePlacement => to?.how === "below" || to?.how === "instead";
export const wordsOf = ({ parts }: Pick<Passage, "parts">): string => parts.map(({ text }) => text).join("\n\n");
export const hasMoved = (error: unknown): boolean => error instanceof Refusal && MOVED.has(error.code);

export const fileOf = (place: string): string => place.split("/", 1)[0]!;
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
async function hasNoTwin(caller: Speaker, { place }: NotePlacement, { parts }: Passage): Promise<boolean> {
  for (const { text } of parts) if (await standing(caller, place, text) === 1) return true;
  return false;
}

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

const unsaved: Words = { zh: "还不能确认文件中是否已保存这次更改", en: "It is not clear whether the file saved this change" };
const stays: Words = { zh: "回答写入之后，它或前后的段落有过修改，因此保留原样", en: "The answer, or the text around it, was changed after it was written, so it stays as it is" };
const inWords = (error: unknown, moved?: Words): unknown => {
  if (!(error instanceof Refusal)) return error;
  const says = moved && hasMoved(error) ? moved : (patchNote.refuses as Readonly<Record<string, Words>>)[error.code];
  return says ? new Refusal(error.code, says) : error;
};

type Block = Passage["parts"][number];
function uniqueRun(blocks: readonly Block[], texts: readonly string[]): number | undefined {
  const own = new Set(texts), first = blocks.findIndex(block => own.has(block.text));
  if (first < 0 || blocks.slice(first + texts.length).some(block => own.has(block.text))) return;
  return texts.every((text, i) => blocks[first + i]?.text === text) ? first : undefined;
}
function edges(blocks: readonly Block[], at: number | undefined, count: number) {
  if (at === undefined) return null;
  const words = blocks.map(block => block.text), last = at + count;
  return { left: at ? digest(JSON.stringify(words.slice(0, at))) : null, right: last < words.length ? digest(JSON.stringify(words.slice(last))) : null };
}

async function undoing(run: Speaker, file: string, { version: since, back }: NoteWritten): Promise<Undo> {
  const full = async (caller: Speaker) => {
    const { out: { version, blocks, next } } = await caller.call(getBlocks, { file, budget: MOST });
    return { version, blocks: next === null && !blocks.some(block => block.cut) ? blocks : [] };
  };
  const [only, more] = back, own = only?.at && !more && await reading(run, file, only.at, since), original = await full(run);
  const texts = own && own.version === since ? own.parts.map(part => part.text) : [];
  const first = original.version === since ? uniqueRun(original.blocks, texts) : undefined;
  const was = edges(original.blocks, first, texts.length);
  return async caller => {
    const check = async (since: string, edits: NoteEdit[]) => {
      await caller.call(patchNote, { file, since, edits, dryRun: true });
      return { file, since, edits };
    };
    try { return await check(since, [...back]); }
    catch (error) { if (!(error instanceof Refusal && error.code === "unsure")) throw inWords(error, stays); }
    const { version, blocks } = await full(caller), at = uniqueRun(blocks, texts), now = edges(blocks, at, texts.length);
    if (!was || !now || at === undefined || !((was.left && was.left === now.left) || (was.right && was.right === now.right))) throw new Refusal("changed", stays);
    return check(version, blocks.slice(at, at + texts.length).map(({ at }, i) => i || only!.do === "remove" ? { do: "remove", at } : { ...only!, at }));
  };
}

function editsOf({ how, parts }: NotePlacement, text: string): NoteEdit[] {
  const last = parts.at(-1);
  if (how === "instead") return parts.map(({ at }, i) => i ? { do: "remove", at } : { do: "replace", at, text });
  return [...parts.map(({ at, text }): NoteEdit => ({ do: "replace", at, text })), { do: "insert", ...(last && { at: last.at, where: "after" }), text }];
}

function copies(blocks: readonly Block[], text: string): number {
  const tree = parse(text), pieces = tree.roots.map(root => tree.source(root));
  if (!pieces.length) return 0;
  const encoded = (words: readonly string[]) => words.map(word => JSON.stringify(word)).join("\n");
  return encoded(blocks.map(block => block.text)).split(encoded(pieces)).length - 1;
}

export async function withPrior(run: Speaker, to: NotePlacement, text: string): Promise<NotePlacement> {
  const { out } = await run.call(getBlocks, { file: fileOf(to.place), budget: MOST });
  if (out.version !== to.version || out.next !== null || out.blocks.some(block => block.cut)) return to;
  return { ...to, prior: copies(out.blocks, text) };
}

export function noteWay(to: NotePlacement | Extract<Inverse, { file: string }>, text: string, key: string): Way | null {
  const undo = "edits" in to, file = undo ? to.file : fileOf(to.place);
  if (!undo && !to.parts.length && (to.how === "instead" || !isWhole(to))) return null;
  const input = undo ? { file, since: to.since, edits: [...to.edits], key } : { file, ...(to.parts.length && to.version !== null && { since: to.version }), edits: editsOf(to, text), key };
  const answer = file.startsWith("file:") ? file as Key : null;
  const effect = async (run: Speaker, saved?: string): Promise<boolean | null> => {
    const { out } = await run.call(getBlocks, { file, budget: MOST });
    if (saved && saved !== out.version || out.next !== null || out.blocks.some(part => part.cut)) return null;
    if (out.version === (undo ? to.since : to.version)) return false;
    const count = copies(out.blocks, text);
    if (undo) return count === 0 ? true : count === 1 ? false : null;
    if (count === 0) return false;
    if (to.prior === undefined) return null;
    return count === to.prior ? false : count === to.prior + 1 ? true : null;
  };
  return {
    allows: [getBlocks, keepIntent, patchNote],
    async became(run) {
      try {
        const { out } = await run.call(patchNote, { ...input, dryRun: true });
        if (!out.already || !out.kept) return { is: "never" };
        if (out.saved) return { is: "written", answer };
        return { is: out.wrote !== out.version && await effect(run) === false ? "never" : "unclear" };
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        if (error.code === "no-note") return { is: "gone" };
        if (error.code === "conflict" && await effect(run) === false) return { is: "never" };
        if (UNKNOWN.has(error.code)) return { is: "unclear" };
        if (error.code in patchNote.refuses) return { is: "never" };
        throw error;
      }
    },
    async put(run) {
      try {
        const { out } = await run.call(patchNote, input);
        if (!out.saved) {
          const { out: fileNow } = await run.call(patchNote, { file, edits: [] });
          if (!fileNow.saved || fileNow.version !== out.version && !await effect(run, fileNow.version)) throw new Refusal("uncertain", unsaved);
        }
        return { is: "written", answer, ...!undo && out.back.length && { undo: await undoing(run, file, out) } };
      } catch (error) { throw inWords(error, undo ? stays : undefined); }
    },
  };
}
