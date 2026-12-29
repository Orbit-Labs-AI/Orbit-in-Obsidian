import { ANSWER_LIMIT, type Inverse, type KeptAnswer, type NotePlacement, type Placement } from "../../contracts/answer.ts";
import { closing } from "../../shared/markdown/close.ts";
import { getBlocks, keepIntent, patchNote, type NoteEdit, type NoteRefused, type NoteWritten } from "../../contracts/docmodel.ts";
import { digest, Refusal, type Key, type Speaker, type Words } from "../../kernel/index.ts";
import type { Fate, Undo, Way } from "./ways.ts";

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

const stays: Words = { zh: "无法确认哪些段落仍是当时写入的回答，笔记保持原样。", en: "Orbit can no longer identify the exact answer. The note was not changed." };
const tooMany: Words = { zh: "撤销需要一次改动太多段落，笔记保持原样。", en: "Undo would change too many paragraphs at once. The note was not changed." };
const inWords = (error: unknown, moved?: Words): unknown => {
  if (!(error instanceof Refusal)) return error;
  const says = moved && hasMoved(error) ? moved : (patchNote.refuses as Readonly<Record<string, Words>>)[error.code];
  return says ? new Refusal(error.code, says) : error;
};

type Block = Passage["parts"][number] & { readonly kind: string };
function uniqueRun(blocks: readonly Block[], texts: readonly string[]): number | undefined {
  const own = new Set(texts), first = blocks.findIndex(block => own.has(block.text));
  if (first < 0 || blocks.slice(first + texts.length).some(block => own.has(block.text))) return;
  return texts.every((text, i) => blocks[first + i]?.text === text) ? first : undefined;
}
function edges(blocks: readonly Block[], at: number | undefined, count: number, passage: string | undefined) {
  if (at === undefined) return null;
  const words = blocks.map(block => block.text), last = at + count;
  const anchored = last === blocks.length && passage && words[at - 1] === passage && words.indexOf(passage) === at - 1 && blocks[at - 1]!.kind !== "heading";
  return {
    left: at ? digest(JSON.stringify(words.slice(0, at))) : null,
    right: last < words.length ? digest(JSON.stringify(words.slice(last))) : null,
    body: anchored ? digest(JSON.stringify(blocks.map(({ kind, text }) => kind === "heading" ? null : [kind, text]))) : null,
  };
}

async function undoing(run: Speaker, file: string, { version: since, back }: NoteWritten, passage?: string): Promise<Undo> {
  const full = async (caller: Speaker) => {
    const { out: { version, blocks, next } } = await caller.call(getBlocks, { file, budget: MOST });
    return { version, blocks: next === null && !blocks.some(block => block.cut) ? blocks : [] };
  };
  const [only, more] = back, own = only?.at && !more && await reading(run, file, only.at, since), original = await full(run);
  const texts = own && own.version === since ? own.parts.map(part => part.text) : [];
  const first = original.version === since ? uniqueRun(original.blocks, texts) : undefined;
  const was = edges(original.blocks, first, texts.length, passage);
  return async caller => {
    const check = async (since: string, edits: NoteEdit[]) => {
      await caller.call(patchNote, { file, since, edits, dryRun: true });
      return { file, since, edits };
    };
    if (back.length > 200) throw new Refusal("changed", tooMany);
    let samePlaceAt: string | null = null;
    try { return await check(since, [...back]); }
    catch (error) {
      if (!(error instanceof Refusal && error.code === "unsure")) throw inWords(error, stays);
      const { version, all: [candidate, other] } = candidatesOf(error);
      if (!other && candidate && only?.do === "remove" && candidate.at === only.at) samePlaceAt = version;
    }
    const { version, blocks } = await full(caller), at = uniqueRun(blocks, texts), now = edges(blocks, at, texts.length, passage);
    if (was?.body && was.body === now?.body && version === samePlaceAt) return check(version, [...back]);
    if (!was || !now || at === undefined || !((was.left && was.left === now.left) || (was.right && was.right === now.right))) throw new Refusal("changed", stays);
    if (texts.length > 200) throw new Refusal("changed", tooMany);
    return check(version, blocks.slice(at, at + texts.length).map(({ at }, i) => i || only!.do === "remove" ? { do: "remove", at } : { ...only!, at }));
  };
}

function editsOf({ how, parts }: NotePlacement, text: string): NoteEdit[] {
  const last = parts.at(-1);
  if (how === "instead") return parts.map(({ at }, i) => i ? { do: "remove", at } : { do: "replace", at, text });
  return [...parts.map(({ at, text }): NoteEdit => ({ do: "replace", at, text })), { do: "insert", ...(last && { at: last.at, where: "after" }), text }];
}

export function noteTarget({ how, place, since, was, version, parts, closing }: NotePlacement): NotePlacement {
  return { how, place, since, was, version, parts, ...closing && { closing } };
}

const patch = (to: NotePlacement, text: string) => ({
  file: fileOf(to.place), ...(to.parts.length && to.version !== null && { since: to.version }), edits: editsOf(to, text + (to.closing ?? "")),
});

export async function previewNote(caller: Speaker, target: NotePlacement, text: string): Promise<NotePlacement | null> {
  const end = closing(text);
  if (end === null || text.length + end.length > ANSWER_LIMIT) return null;
  const to = noteTarget({ ...target, closing: end });
  try { await caller.call(patchNote, { ...patch(to, text), dryRun: true }); }
  catch (error) {
    if (error instanceof Refusal && ["broken", "spills", "invalid"].includes(error.code)) return null;
    throw error;
  }
  return to;
}

export async function checkNote(caller: Speaker, row: KeptAnswer) {
  const to = row.to;
  if (!isNote(to) || row.why !== "unclear") throw new Refusal("moved", stays);
  const file = fileOf(to.place), { out } = await caller.call(getBlocks, { file, budget: MOST });
  const { blocks, path, version } = out, target = to.parts.at(-1)?.at;
  const at = target ? blocks.findIndex(block => block.at === target) : isWhole(to) ? blocks.length - 1 : -1;
  const start = Math.max(0, at - 1), end = start + 8;
  return {
    path, seen: digest(JSON.stringify([row.$.revision, file, path, version])),
    text: blocks.slice(start, end).map(block => block.text).join("\n\n"),
    partial: at < 0 || start > 0 || end < blocks.length || out.next !== null || blocks.some(block => block.cut),
  };
}

export function noteWay(to: NotePlacement | Extract<Inverse, { file: string }>, text: string, key: string): Way | null {
  const undo = "edits" in to, file = undo ? to.file : fileOf(to.place);
  if (!undo && !to.parts.length && (to.how === "instead" || !isWhole(to))) return null;
  const input = undo ? { file, since: to.since, edits: [...to.edits], key } : { ...patch(to, text), key };
  const answer = file.startsWith("file:") ? file as Key : null;
  const receipt = async (run: Speaker): Promise<Fate> => {
    try {
      const { out } = await run.call(patchNote, { ...input, dryRun: true });
      if (!out.already) return { is: "never" };
      return out.saved ? { is: "written", answer } : { is: "unclear" };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      if (error.code === "no-note") return { is: "gone" };
      if (UNKNOWN.has(error.code)) return { is: "unclear" };
      if (error.code in patchNote.refuses) return { is: "never" };
      throw error;
    }
  };
  return {
    allows: [getBlocks, keepIntent, patchNote],
    became: receipt,
    async put(run) {
      try {
        const { out } = await run.call(patchNote, input);
        if (!out.saved) {
          await run.call(patchNote, { file, edits: [] });
          const saved = await receipt(run);
          if (saved.is !== "written") return saved;
        }
        return { is: "written", answer, ...!undo && out.back.length && { undo: await undoing(run, file, out, to.how === "below" ? to.parts.at(-1)?.text : undefined) } };
      } catch (error) { throw inWords(error, undo ? stays : undefined); }
    },
  };
}
