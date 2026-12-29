import type { KeptAnswer } from "../../contracts/answer.ts";
import { commentOf, createComment, replyTo, type CommentKey } from "../../contracts/comment.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import type { Key, Operation, Speaker } from "../../kernel/index.ts";
import { isNote, noteWay } from "./note.ts";

export type Fate = { readonly is: "written"; readonly answer: Key | null } | { readonly is: "never" } | { readonly is: "unclear" };

export interface Way {
  readonly allows: readonly Operation[];
  became(run: Speaker): Promise<Fate>;
  put(run: Speaker, pause: () => Promise<void>): Promise<Key | null>;
}

function saying<I>(operation: Operation<I, { readonly comment: CommentKey }>, input: I, key: string): Way {
  return {
    allows: [createComment, replyTo],
    async became(run) {
      const past = await run.became(operation, key);
      return past.is === "done" ? { is: "written", answer: past.out.comment } : { is: past.is === "never" ? "never" : "unclear" };
    },
    async put(run) { return (await run.call(operation, input, { key })).out.comment; },
  };
}

/** In a note each press is a piece of work of its own, so that a doubtful one doesn’t block the next; a comment has one key for ever. */
export function wayTo(request: RequestKey, { to, text, press }: Pick<KeptAnswer, "to" | "text"> & Partial<Pick<KeptAnswer, "press">>): Way | null {
  const key = `${request}/reply`, comment = commentOf(key);
  if (!to) return null;
  if (isNote(to)) return noteWay(to, text, press ? `${key}/${press}` : key);
  if (to.how === "reply") return saying(replyTo, { thread: to.thread, ...(to.after !== null && { after: to.after }), text, comment }, key);
  return saying(createComment, { on: to.on, text, comment }, key);
}
