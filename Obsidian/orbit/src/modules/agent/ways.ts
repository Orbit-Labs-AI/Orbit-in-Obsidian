import type { Inverse, KeptAnswer } from "../../contracts/answer.ts";
import { addAnswer, isTeamTurn, turns, type TurnKey } from "../../contracts/alphaino.ts";
import { commentOf, comments, createComment, replyTo, type CommentKey } from "../../contracts/comment.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { Refusal, undo, type Gesture, type Key, type Operation, type Speaker } from "../../kernel/index.ts";
import { isNote, noteWay } from "./note.ts";

export type Undo = (caller: Speaker) => Promise<Inverse>;
export interface Written { readonly is: "written"; readonly answer: Key | null; readonly undo?: Undo }
export type Fate = Written | { readonly is: "never" | "unclear" | "gone" };
export interface Way {
  readonly chat?: "team" | "private";
  readonly allows: readonly Operation[];
  became(run: Speaker): Promise<Fate>;
  put(run: Speaker, press?: Gesture): Promise<Fate>;
}

type Recorded = { readonly comment: CommentKey } | { readonly turn: TurnKey } | { readonly undone: number };
const answerOf = (out: Recorded) => "comment" in out ? out.comment : "turn" in out ? out.turn : null;

function recordWay<I, O extends Recorded>(operation: Operation<I, O>, input: I, key: string, seal?: string): Way {
  return {
    allows: [operation],
    async became(run) {
      const past = await run.became(operation, key);
      return past.is === "done" ? { is: "written", answer: answerOf(past.out) } : { is: past.is === "never" ? "never" : "unclear" };
    },
    async put(run, press) {
      const { out, act } = await run.call(operation, input, { key, ...seal && { plan: seal, press } });
      const answer = answerOf(out);
      if (!answer) return { is: "written", answer: null };
      return { is: "written", answer, ...act && { undo: async (caller: Speaker) => {
        const { plan, would } = await caller.call(undo, { act }, { key: key + "/undo", dry: true });
        if (!plan || !would?.some(c => c.in === ("turn" in out ? turns.id : comments.id) && c.id === answer)) throw new Refusal("changed", { zh: "原回答已变，无法撤销。", en: "The answer changed and cannot be taken back." });
        return { act, plan: plan.seal };
      } } };
    },
  };
}

export function wayTo(request: RequestKey, { to, text, press, inverse, whole = true }: Pick<KeptAnswer, "to" | "text"> & Partial<Pick<KeptAnswer, "press" | "inverse" | "whole">>): Way | null {
  const key = `${request}/reply`, comment = commentOf(key);
  if (inverse && "act" in inverse) return recordWay(undo, { act: inverse.act }, key + "/undo", inverse.plan);
  if (inverse) return noteWay(inverse, text, key + "/undo");
  if (!to) return null;
  if (to.how === "turn") return { ...recordWay(addAnswer, { request, words: text, whole }, key), chat: isTeamTurn(to.turn) ? "team" : "private" };
  if (isNote(to)) return noteWay(to, text, press ? `${key}/${press}` : key);
  if (to.how === "reply") return recordWay(replyTo, { thread: to.thread, ...(to.after !== null && { after: to.after }), text, comment }, key);
  return recordWay(createComment, { on: "at" in to.on ? { passages: [to.on] } : to.on, text, comment }, key);
}
