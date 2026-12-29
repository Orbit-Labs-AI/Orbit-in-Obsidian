import type { Inverse, KeptAnswer } from "../../contracts/answer.ts";
import { commentOf, comments, createComment, replyTo, type CommentKey } from "../../contracts/comment.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { Refusal, undo, type Gesture, type Key, type Operation, type Speaker } from "../../kernel/index.ts";
import { isNote, noteWay } from "./note.ts";

export type Undo = (caller: Speaker) => Promise<Inverse>;
export interface Written { readonly is: "written"; readonly answer: Key | null; readonly undo?: Undo }
export type Fate = Written | { readonly is: "never" | "unclear" };
export interface Way {
  readonly allows: readonly Operation[];
  became(run: Speaker): Promise<Fate>;
  put(run: Speaker, pause: () => Promise<void>, press?: Gesture): Promise<Written>;
}

function saying<I>(operation: Operation<I, { readonly comment: CommentKey }>, input: I, key: string): Way {
  return {
    allows: [createComment, replyTo],
    async became(run) {
      const past = await run.became(operation, key);
      return past.is === "done" ? { is: "written", answer: past.out.comment } : { is: past.is === "never" ? "never" : "unclear" };
    },
    async put(run) {
      const { out, act } = await run.call(operation, input, { key });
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
  if (inverse && "act" in inverse) return {
    allows: [],
    async became(run) {
      const past = await run.became(undo, key + "/undo");
      return past.is === "done" ? { is: "written", answer: null } : { is: past.is === "never" ? "never" : "unclear" };
    },
    async put(run, _, press) { await run.call(undo, { act: inverse.act }, { key: key + "/undo", plan: inverse.plan, press }); return { is: "written", answer: null }; },
  };
  if (inverse) return noteWay(inverse, "", key + "/undo");
  if (!to) return null;
  if (isNote(to)) return noteWay(to, text, press ? `${key}/${press}` : key);
  if (to.how === "reply") return saying(replyTo, { thread: to.thread, ...(to.after !== null && { after: to.after }), text, comment }, key);
  return saying(createComment, { on: to.on, text, comment }, key);
}
