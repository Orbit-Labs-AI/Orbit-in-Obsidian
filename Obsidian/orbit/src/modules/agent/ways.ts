import type { KeptAnswer } from "../../contracts/answer.ts";
import { commentOf, createComment, replyTo, type CommentKey } from "../../contracts/comment.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { undo, type Gesture, type Key, type Operation, type Speaker } from "../../kernel/index.ts";
import { isNote, noteWay } from "./note.ts";

export type Fate = { readonly is: "written"; readonly answer: Key | null } | { readonly is: "never" } | { readonly is: "unclear" };

export type Undo = (caller: Speaker, how: { readonly dry: true } | { readonly press: Gesture | undefined }) => PromiseLike<unknown>;
export interface Placed { readonly answer: Key | null; readonly undo: Undo | null }

export interface Way {
  readonly allows: readonly Operation[];
  became(run: Speaker): Promise<Fate>;
  put(run: Speaker): Promise<Placed>;
}

const replyKey = (request: RequestKey): string => `${request}/reply`;

function saying<I>(operation: Operation<I, { readonly comment: CommentKey }>, input: I, key: string): Way {
  return {
    allows: [createComment, replyTo],
    async became(run) {
      const past = await run.became(operation, key);
      return past.is === "done" ? { is: "written", answer: past.out.comment } : { is: past.is === "never" ? "never" : "unclear" };
    },
    async put(run) {
      const { out, act } = await run.call(operation, input, { key });
      return { answer: out.comment, undo: act ? (caller, how) => caller.call(undo, { act }, how) : null };
    },
  };
}

export function wayTo(request: RequestKey, { to, text }: Pick<KeptAnswer, "to" | "text">): Way | null {
  const key = replyKey(request), comment = commentOf(key);
  if (!to) return null;
  if (isNote(to)) return noteWay(to, text, key);
  if (to.how === "reply") return saying(replyTo, { thread: to.thread, ...(to.after !== null && { after: to.after }), text, comment }, key);
  return saying(createComment, { on: to.on, text, comment }, key);
}
