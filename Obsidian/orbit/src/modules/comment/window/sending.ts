import { whyNot } from "../../../contracts/agent.ts";
import { commentOf, comments, createComment, draftOf, replyTo, visibleThread, type CommentKey, type SelectionKey, type ThreadKey } from "../../../contracts/comment.ts";
import type { SelectionRow, Selections } from "../selections.ts";
import { drafts, type ComposerOptions } from "../../../contracts/editor.ts";
import { aboutOf, namesOf, recipients, type Asker, type Handle, type TermsShown } from "../../../contracts/mention.ts";
import { Refusal, type Gesture, type Json, type Key, type Name as Words, type Stay } from "../../../kernel/index.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { reasonOf } from "./words.ts";

type Said = { readonly text: string; readonly names: readonly { readonly from: number; readonly to: number; readonly target: Json }[]; readonly comment: CommentKey };
export type Writes = Pick<ComposerOptions, "draft" | "send">;

export interface Pressed { readonly press: Gesture | undefined; readonly terms: TermsShown }
export interface Asks {
  readonly asker: Pick<Asker, "send"> | null;
  fileOf(path: string): Promise<Key<"file">>;
  press(): Pressed;
  now(): number;
}
const NOBODY: Asks = { asker: null, fileOf: async () => { throw new Error("no notes here"); }, press: () => ({ press: undefined, terms: new Map() }), now: () => 0 };

const thingOf = (key: Key): Handle["on"] => key.startsWith("file:") ? { to: "file", file: key as Key<"file"> } : { to: "item", item: key };
const handle = (on: Handle["on"]): Handle => ({ on, seen: null, words: null, why: "here" });
const hereOf = (comment: CommentKey, on: readonly (Key | null)[]): readonly [Handle, ...Handle[]] =>
  [handle({ to: "item", item: comment }), ...on.flatMap(key => key === null ? [] : [handle(thingOf(key))])];

const carry = (
  stay: Stay, on: () => readonly (Key | null)[], asks: Asks,
  write: (said: Said, key: string) => Promise<ThreadKey | void>, started?: (thread: ThreadKey) => void,
): Writes["send"] => async (text, { key, picks, lapsed }) => {
  const { asker, fileOf } = asks, comment = commentOf(key), { press, terms } = asks.press(), at = new Date(asks.now()).toISOString();
  let posting: Promise<ThreadKey | void> | undefined;
  const go = async (): Promise<Words | null> => {
    const names = await namesOf(picks, fileOf);
    const post = () => posting ??= write({ text, names: names as unknown as Said["names"], comment }, key);
    if (asker) {
      if (stay.get(comments, comment)) await post();
      const leave = async () => { await post(); };
      const { to, dropped } = recipients(picks, parse(text), null, lapsed);
      const out = await asker.send({ key, asker: stay.me, words: text, names, to, dropped, about: aboutOf(hereOf(comment, on()), names), answer: "reply", source: comment, at, signal: stay.signal, press, terms, leave });
      if ("stopped" in out && out.stopped !== "sent") return whyNot(out.stopped, out);
    }
    const thread = await post();
    if (thread) started?.(thread);
    return null;
  };
  const writing = go().catch(reasonOf);
  stay.leaving(async () => { if (posting) await writing; });
  const refused = await writing;
  return refused ? { failed: stay.say(refused) } : { done: true, made: comment };
};

export function draftedOn(stay: Pick<Stay, "all" | "me">, on: Key, same: (one: Key, other: Key) => boolean): Key {
  const keys = [...stay.all(drafts)].flatMap(({ parts: [module, person, kind, id] }) =>
    module === "comment" && person === stay.me && kind === "on" && same(id as Key, on) ? [id as Key] : []);
  return keys.includes(on) ? on : keys[0] ?? on;
}

export const startOn = (stay: Stay, on: Key, started: (thread: ThreadKey) => void, asks: Asks = NOBODY): Writes => ({
  draft: draftOf(stay.me, { on }),
  send: carry(stay, () => [on], asks, async (said, key) => (await stay.call(createComment, { on: { item: on }, ...said }, { key })).out.thread, started),
});

export const startOnPassages = (stay: Stay, picks: Selections, selection: SelectionKey, started: (thread: ThreadKey) => void, asks: Asks = NOBODY): Writes => ({
  draft: draftOf(stay.me, { new: selection }),
  send: carry(stay, () => [picks.get(selection)?.file ?? null], asks, async (said, key) => (await stay.call(createComment, { on: { selection }, ...said }, { key })).out.thread, started),
});

export interface Unsent { readonly selection: SelectionKey; readonly row?: SelectionRow; readonly preview: string }

/** What this person has begun on passages of a note and not sent. */
export const unsentOn = (stay: Pick<Stay, "all" | "me">, picks: Selections, on: Key, same: (one: Key, other: Key) => boolean): readonly Unsent[] =>
  [...stay.all(drafts)].flatMap(({ parts: [module, person, kind, id], preview }) => {
    if (module !== "comment" || person !== stay.me || kind !== "new" || !id?.startsWith("selection:") || !preview.trim()) return [];
    const selection = id as SelectionKey, row = picks.get(selection);
    if (!row) return on.startsWith("file:") ? [{ selection, preview }] : [];
    return same(row.file, on) ? [{ selection, row, preview }] : [];
  });

export const replyIn = (stay: Stay, thread: ThreadKey, asks: Asks = NOBODY): Writes => ({
  draft: draftOf(stay.me, { reply: thread }),
  send: carry(stay, () => {
    const current = visibleThread(stay, thread);
    if (!current) throw new Refusal("missing", { zh: "找不到这段讨论", en: "Thread not found" });
    return [thread, current.on];
  }, asks, async (said, key) => { await stay.call(replyTo, { thread, ...said }, { key }); }),
});
