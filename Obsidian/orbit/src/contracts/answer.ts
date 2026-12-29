import {
  collection, either, flag, give, key, list, maybe, one, operation, orNull, point, shape, text, writes, type Gesture, type Key, type Of, type Rec, type Speaker, type Stop, type Words,
} from "../kernel/index.ts";
import type { Handoff, Why } from "./agent.ts";
import type { RequestKey } from "./mention.ts";

const LONGEST = 1_000_000;
const item = text<Key>(400);
const passage = text(LONGEST);

export const placement = either(
  shape({ how: one(["reply"]), thread: key("thread"), after: orNull(key("comment")) }),
  shape({ how: one(["comment"]), on: either(shape({ item }), shape({ at: text(4_000), since: text(80) })) }),
  shape({
    how: one(["below", "instead"]),
    place: text(4_000),
    since: orNull(text(80)),
    parts: list(shape({ at: text(2_000), text: passage }), 200),
  }),
);
export type Placement = Of<typeof placement>;
export type NotePlacement = Extract<Placement, { how: "below" | "instead" }>;

export const keptWhys = {
  asks: { zh: "由你决定是否用它替换原文", en: "You decide whether it replaces the passage" },
  changed: { zh: "提问之后这段原文已有修改，回答没有写入", en: "The passage has changed since the question, so the answer was not written" },
  gone: { zh: "找不到提问时的那段原文，回答没有写入", en: "The passage of the question can’t be found, so the answer was not written" },
  refused: { zh: "这里没有接受回答，回答没有写入", en: "The answer was not accepted there and was not written" },
  stopped: { zh: "写入之前已经停止", en: "It was stopped before the answer was written" },
  broken: { zh: "回答写到一半就中断了", en: "It broke off before the answer was finished" },
  interrupted: { zh: "写入之前 Orbit 已关闭，回答没有写入", en: "Orbit closed before the answer was written" },
  unclear: { zh: "写入时中断，请先查看原处是否已有回答", en: "It broke off while it was being written; look whether the answer already stands there" },
} as const satisfies Record<string, Words>;
export type KeptWhy = keyof typeof keptWhys;

const states = { writing: { zh: "正在写入", en: "Being written" }, kept: { zh: "已保留", en: "Kept" } } as const;
const says = shape({ zh: text(4_000), en: text(4_000) });
const author = shape({ id: text(200), model: orNull(text(400)), session: orNull(text(200)) });
const content = { text: text(LONGEST), whole: flag(), state: one(states), agent: author, session: text(80) };

export const answers = collection({
  id: "agent.answers",
  feature: "agent.answer-in-note",
  name: { zh: "还没有写入的回答", en: "Answers that are not in their place" },
  place: "device",
  most: 200,
  key: { request: key("request") },
  fields: {
    ...content,
    to: maybe(placement),
    why: maybe(one(keptWhys)),
    says: maybe(says),
  },
});
export type KeptAnswer = Rec<typeof answers>;

export const answerRefusals = {
  "no-answer": { zh: "这个回答已经写入，或已不在这台设备上", en: "This answer is in its place already, or no longer on this device" },
  "being-written": { zh: "这个回答正在写入", en: "This answer is being written" },
  moved: { zh: "你看过之后原文或回答又有变化，请看过现在的内容再决定", en: "The passage or the answer has changed since you looked; look at what stands there now and decide again" },
  "no-place": { zh: "找不到可以写入的位置；你可以复制这段回答", en: "There is no certain place for it; you can copy the answer" },
  unplaced: { zh: "没有写入，回答仍为你保留", en: "It was not written; the answer is still kept for you" },
  uncertain: { zh: "无法确定是否已经写入，请先查看原处", en: "It can’t be told whether it was written; look at the place first" },
  "not-allowed": { zh: "只有 Orbit 自己可以这样记录", en: "Only Orbit itself records this" },
} as const satisfies Record<string, Words>;

const request = key("request", { zh: "哪一个请求的回答", en: "The request that it answers" });

export const viewAnswer = operation({
  id: "agent.view-answer",
  feature: "agent.answer-in-note",
  does: "read",
  agent: "asks",
  name: { zh: "查看保留的回答", en: "Look at a kept answer" },
  what: { zh: "给出保留的回答、原因，以及原处现在的文字。", en: "Gives the kept answer, why it was kept, and what stands in its place now." },
  input: shape({ request }),
  output: shape({
    text: text(LONGEST),
    whole: flag(),
    why: orNull(one(keptWhys)),
    says: orNull(says),
    how: orNull(one(["reply", "comment", "below", "instead"])),
    was: orNull(passage),
    now: orNull(passage),
    seen: orNull(text(80)),
  }),
  refuses: { "no-answer": answerRefusals["no-answer"], "being-written": answerRefusals["being-written"] },
});

export const placeAnswer = operation({
  id: "agent.place-answer",
  feature: "agent.answer-in-note",
  does: "reach",
  agent: "never",
  name: { zh: "写入回答", en: "Put the answer in its place" },
  what: { zh: "本人看过之后，把保留的回答写到原处一次；原文又有变化就不写入。", en: "Writes a kept answer into its place once, after the person has seen both; if the passage has changed again, nothing is written." },
  input: shape({ request, seen: text(80, { zh: "agent.view-answer 给出的 seen", en: "`seen` of agent.view-answer" }) }),
  output: shape({ answer: orNull(item) }),
  says: (_, language) => language === "zh" ? "把保留的回答写到原处" : "Put the kept answer in its place",
  refuses: answerRefusals,
});

export const dropAnswer = operation({
  id: "agent.drop-answer",
  feature: "agent.answer-in-note",
  does: "write",
  silent: true,
  agent: "asks",
  name: { zh: "丢弃保留的回答", en: "Throw a kept answer away" },
  what: { zh: "从这台设备上删去没有写入的回答。", en: "Takes an answer that was not written off this device." },
  input: shape({ request }),
  writes: [writes(answers, { delete: true })],
  refuses: { "being-written": answerRefusals["being-written"] },
});

export const keepAnswer = operation({
  id: "agent.keep-answer",
  feature: "agent.answer-in-note",
  does: "write",
  silent: true,
  agent: "asks",
  name: { zh: "保留回答", en: "Keep an answer" },
  what: { zh: "只由 Orbit 自己记录：写入之前先保留，没有写入就说明原因。", en: "Recorded only by Orbit itself: kept before it is written, with the reason if it was not." },
  input: shape({ request, as: shape({ ...content, to: orNull(placement), why: orNull(one(keptWhys)), says: orNull(says) }) }),
  writes: [writes(answers, { create: true, fields: ["text", "whole", "state", "why", "to", "says", "agent", "session"] })],
  refuses: { "not-allowed": answerRefusals["not-allowed"] },
});

export interface Draft {
  readonly text: string;
  say(whole: string): void;
  finish(): Promise<Why | null>;
}
export type TakeBack = (press: Gesture | undefined) => Promise<void>;
export interface Answering {
  begin(handoff: Handoff): Draft;
  follow(request: RequestKey, show: (whole: string | null) => void): Stop;
  undoing(request: RequestKey, caller: Speaker): Promise<TakeBack | null>;
}
export const answering = point<Record<never, never>, Answering>({
  id: "agent.answering", feature: "agent.answer-in-note", name: { zh: "写下 Agent 的回答", en: "Writes the answer of an agent" }, eager: true,
});

export const answerGift = give(answering, { id: "agent.answers-here", feature: "agent.answer-in-note", data: {} });
