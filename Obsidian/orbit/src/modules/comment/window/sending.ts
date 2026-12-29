import { commentOf, comments, createComment, draftOf, replyTo, visibleThread, type CommentKey, type SelectionKey, type ThreadKey } from "../../../contracts/comment.ts";
import type { SelectionRow, Selections } from "../selections.ts";
import { drafts, type ComposerOptions } from "../../../contracts/editor.ts";
import { namesOf, type AskingField, type Handle } from "../../../contracts/mention.ts";
import { Refusal, type Json, type Key, type Stay } from "../../../kernel/index.ts";
import { reasonOf } from "./words.ts";

type Said = { readonly text: string; readonly names: readonly { readonly from: number; readonly to: number; readonly target: Json }[]; readonly comment: CommentKey };
export type Writes = Pick<ComposerOptions, "draft" | "send">;
export interface Asks {
  fileOf(path: string): Promise<Key<"file">>;
  bind(field: AskingField, plain: Writes["send"]): Writes["send"];
}

const here = (key: Key): Handle => ({
  on: key.startsWith("file:") ? { to: "file", file: key as Key<"file"> } : { to: "item", item: key },
  seen: null, words: null, why: "here",
});

function carry(stay: Stay, on: () => readonly (Key | null)[], asks: Asks | undefined, write: (said: Said, key: string) => Promise<ThreadKey | void>, started?: (thread: ThreadKey) => void): Writes["send"] {
  const field: AskingField = {
    source: commentOf,
    about: () => on().flatMap(key => key ? [here(key)] : []),
    otherwise: () => null,
    write: ({ words, names, source }, key) => write({ text: words, names: names as unknown as Said["names"], comment: source as CommentKey }, key),
  };
  const plain: Writes["send"] = async (text, { key, picks }) => {
    const comment = commentOf(key);
    try {
      const names = await namesOf(picks, asks?.fileOf ?? (async () => { throw new Refusal("missing", { zh: "找不到这篇笔记", en: "Note not found" }); }));
      await field.write({ words: text, names, source: comment, about: [] }, key);
      return { done: true, made: comment };
    } catch (error) { return { failed: stay.say(reasonOf(error)) }; }
  };
  const send = asks?.bind(field, plain) ?? plain;
  return async (text, sending) => {
    const writing = send(text, sending);
    stay.leaving(async () => { await writing; });
    const result = await writing;
    if (started && "done" in result) {
      const row = stay.get(comments, commentOf(sending.key));
      if (row?.thread) started(row.thread);
    }
    return result;
  };
}

export function draftedOn(stay: Pick<Stay, "all" | "me">, on: Key, same: (one: Key, other: Key) => boolean): Key {
  const keys = [...stay.all(drafts)].flatMap(({ parts: [module, person, kind, id] }) =>
    module === "comment" && person === stay.me && kind === "on" && same(id as Key, on) ? [id as Key] : []);
  return keys.includes(on) ? on : keys[0] ?? on;
}

export const startOn = (stay: Stay, on: Key, started: (thread: ThreadKey) => void, asks?: Asks): Writes => ({
  draft: draftOf(stay.me, { on }),
  send: carry(stay, () => [on], asks, async (said, key) => (await stay.call(createComment, { on: { item: on }, ...said }, { key })).out.thread, started),
});

export const startOnPassages = (stay: Stay, picks: Selections, selection: SelectionKey, started: (thread: ThreadKey) => void, asks?: Asks): Writes => ({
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

export const replyIn = (stay: Stay, thread: ThreadKey, asks?: Asks): Writes => ({
  draft: draftOf(stay.me, { reply: thread }),
  send: carry(stay, () => {
    const current = visibleThread(stay, thread);
    if (!current) throw new Refusal("missing", { zh: "找不到这段讨论", en: "Thread not found" });
    return [thread, current.on];
  }, asks, async (said, key) => { await stay.call(replyTo, { thread, ...said }, { key }); }),
});
