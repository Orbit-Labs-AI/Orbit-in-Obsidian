import type { Inverse, KeptAnswer } from "../../contracts/answer.ts";
import { commentOf, comments, createComment, replyTo, type CommentKey } from "../../contracts/comment.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { Refusal, undo, type Gesture, type Key, type Operation, type Speaker } from "../../kernel/index.ts";
import { isNote, noteWay } from "./note.ts";

export type Undo = (caller: Speaker) => Promise<Inverse>;
export interface Written { readonly is: "written"; readonly answer: Key | null; readonly undo?: Undo }
export type Fate = Written | { readonly is: "never" | "unclear" | "gone" };
export interface Way {
  readonly allows: readonly Operation[];
  became(run: Speaker): Promise<Fate>;
  put(run: Speaker, press?: Gesture): Promise<Written>;
}

function threadWay<I, O extends { readonly comment: CommentKey } | { readonly undone: number }>(operation: Operation<I, O>, input: I, key: string, seal?: string): Way {
  return {
    allows: [operation],
    async became(run) {
      const past = await run.became(operation, key);
      return past.is === "done" ? { is: "written", answer: "comment" in past.out ? past.out.comment : null } : { is: past.is === "never" ? "never" : "unclear" };
    },
    async put(run, press) {
      const { out, act } = await run.call(operation, input, { key, ...seal && { plan: seal, press } });
      if (!("comment" in out)) return { is: "written", answer: null };
      return { is: "written", answer: out.comment, ...act && { undo: async (caller: Speaker) => {
        const { plan, would } = await caller.call(undo, { act }, { key: key + "/undo", dry: true });
        if (!plan || !would?.some(c => c.in === comments.id && c.id === out.comment)) throw new Refusal("changed", { zh: "原评论已变，无法撤销", en: "The comment changed and cannot be taken back" });
        return { act, plan: plan.seal };
      } } };
    },
  };
}

export function wayTo(request: RequestKey, { to, text, press, inverse }: Pick<KeptAnswer, "to" | "text"> & Partial<Pick<KeptAnswer, "press" | "inverse">>): Way | null {
  const key = `${request}/reply`, comment = commentOf(key);
  if (inverse && "act" in inverse) return threadWay(undo, { act: inverse.act }, key + "/undo", inverse.plan);
  if (inverse) return noteWay(inverse, text, key + "/undo");
  if (!to) return null;
  if (isNote(to)) return noteWay(to, text, press ? `${key}/${press}` : key);
  if (to.how === "reply") return threadWay(replyTo, { thread: to.thread, ...(to.after !== null && { after: to.after }), text, comment }, key);
  return threadWay(createComment, { on: "at" in to.on ? { passages: [to.on] } : to.on, text, comment }, key);
}
