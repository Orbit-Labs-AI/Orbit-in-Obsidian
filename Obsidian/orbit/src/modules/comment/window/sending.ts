import { commentOf, createComment, draftOf, replyTo, threads, type CommentKey, type ThreadKey } from "../../../contracts/comment.ts";
import type { Json, Key, Stay } from "../../../kernel/index.ts";
import type { ComposerOptions, Picked } from "../../../ui/rich-field/index.ts";
import { reasonOf } from "./words.ts";

type Said = { readonly text: string; readonly names: readonly { readonly from: number; readonly to: number; readonly target: Json }[]; readonly comment: CommentKey };
export type Writes = Pick<ComposerOptions, "draft" | "send">;

const namesOf = (picks: readonly Picked[]) => picks.map(({ from, to, value }) => ({ from, to, target: (JSON.parse(value) as { readonly target: Json }).target }));

const carry = (stay: Stay, write: (said: Said, key: string) => Promise<unknown>): Writes["send"] => async (text, { key, picks }) => {
  const comment = commentOf(key), writing = write({ text, names: namesOf(picks), comment }, key).then(() => null, reasonOf);
  stay.leaving(async () => { await writing; });
  const refused = await writing;
  return refused ? { failed: stay.say(refused) } : { done: true, made: comment };
};

export const startOn = (stay: Stay, on: Key, started: (thread: ThreadKey) => void): Writes => ({
  draft: draftOf(stay.me, { on }),
  send: carry(stay, async (said, key) => { started((await stay.call(createComment, { on: { item: on }, ...said }, { key })).out.thread); }),
});

export const replyIn = (stay: Stay, thread: ThreadKey): Writes => ({
  draft: draftOf(stay.me, { reply: thread }),
  send: carry(stay, async (said, key) => {
    const now = stay.get(threads, thread)?.$.revision;
    await stay.call(replyTo, { thread, ...said }, { key, ...now && { expect: now } });
  }),
});
