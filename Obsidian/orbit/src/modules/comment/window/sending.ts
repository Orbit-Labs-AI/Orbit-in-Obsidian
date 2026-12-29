import { commentOf, createComment, draftOf, replyTo, selections, type CommentKey, type SelectionKey, type SelectionRow, type ThreadKey } from "../../../contracts/comment.ts";
import { drafts, type ComposerOptions, type PickedItem } from "../../../contracts/editor.ts";
import type { Json, Key, Stay } from "../../../kernel/index.ts";
import { reasonOf } from "./words.ts";

type Said = { readonly text: string; readonly names: readonly { readonly from: number; readonly to: number; readonly target: Json }[]; readonly comment: CommentKey };
export type Writes = Pick<ComposerOptions, "draft" | "send">;

function targetOf(value: string): Json | null {
  try {
    const { target } = JSON.parse(value) as { readonly target?: { readonly to?: Json } };
    return target && typeof target.to === "string" ? target as Json : null;
  } catch {
    return null;
  }
}
const namesOf = (picks: readonly PickedItem[]) => picks.flatMap(({ from, to, value }) => {
  const target = targetOf(value);
  return target ? [{ from, to, target }] : [];
});

const carry = (stay: Stay, write: (said: Said, key: string) => Promise<unknown>): Writes["send"] => async (text, { key, picks }) => {
  const comment = commentOf(key), writing = write({ text, names: namesOf(picks), comment }, key).then(() => null, reasonOf);
  stay.leaving(async () => { await writing; });
  const refused = await writing;
  return refused ? { failed: stay.say(refused) } : { done: true, made: comment };
};

export function draftedOn(stay: Pick<Stay, "all" | "me">, on: Key, same: (one: Key, other: Key) => boolean): Key {
  const keys = [...stay.all(drafts)].flatMap(({ parts: [module, person, kind, id] }) =>
    module === "comment" && person === stay.me && kind === "on" && same(id as Key, on) ? [id as Key] : []);
  return keys.includes(on) ? on : keys[0] ?? on;
}

export const startOn = (stay: Stay, on: Key, started: (thread: ThreadKey) => void): Writes => ({
  draft: draftOf(stay.me, { on }),
  send: carry(stay, async (said, key) => { started((await stay.call(createComment, { on: { item: on }, ...said }, { key })).out.thread); }),
});

export const startOnPassages = (stay: Stay, selection: SelectionKey, started: (thread: ThreadKey) => void): Writes => ({
  draft: draftOf(stay.me, { new: selection }),
  send: carry(stay, async (said, key) => { started((await stay.call(createComment, { on: { selection }, ...said }, { key })).out.thread); }),
});

export interface Unsent { readonly selection: SelectionKey; readonly row?: SelectionRow; readonly preview: string }

/** What this person has begun on passages of a note and not sent. */
export const unsentOn = (stay: Pick<Stay, "all" | "get" | "me">, on: Key, same: (one: Key, other: Key) => boolean): readonly Unsent[] =>
  [...stay.all(drafts)].flatMap(({ parts: [module, person, kind, id], preview }) => {
    if (module !== "comment" || person !== stay.me || kind !== "new" || !id?.startsWith("selection:") || !preview.trim()) return [];
    const selection = id as SelectionKey, row = stay.get(selections, selection);
    if (!row) return on.startsWith("file:") ? [{ selection, preview }] : [];
    return row.$.made.by?.person === stay.me && row.file && same(row.file, on) ? [{ selection, row, preview }] : [];
  });

export const replyIn = (stay: Stay, thread: ThreadKey): Writes => ({
  draft: draftOf(stay.me, { reply: thread }),
  send: carry(stay, async (said, key) => { await stay.call(replyTo, { thread, ...said }, { key }); }),
});
