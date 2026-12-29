import {
  collection, either, flag, give, key, list, maybe, one, operation, orNull, point, shape, text, writes, type Gesture, type Key, type Of, type Rec, type Speaker, type Stop, type Words,
} from "../kernel/index.ts";
import type { Handoff, Why } from "./agent.ts";
import type { ContextPacket } from "./context.ts";
import { noteEdit } from "./docmodel.ts";
import type { RequestKey } from "./ask.ts";

export const ANSWER_LIMIT = 1_000_000;
const item = text<Key>(400);
const passage = text(ANSWER_LIMIT);

export const placement = either(
  shape({ how: one(["turn"]), turn: key("turn") }),
  shape({ how: one(["reply"]), thread: key("thread"), after: orNull(key("comment")) }),
  shape({ how: one(["comment"]), on: either(shape({ item }), shape({ at: text(4_000), since: text(80) })) }),
  shape({
    how: one(["below", "instead"]),
    place: text(4_000),
    since: orNull(text(80)),
    was: orNull(passage),
    closing: maybe(passage),
    version: orNull(text(80)),
    parts: list(shape({ at: text(2_000), text: passage }), 200),
  }),
);
export type Placement = Of<typeof placement>;
export type NotePlacement = Extract<Placement, { how: "below" | "instead" }>;

export const keptWhys = {
  close: { zh: "末尾已补上结束行。请先核对将写入笔记的文字。", en: "Orbit added the closing line shown below. Review the text before inserting it." },
  unsafe: { zh: "无法安全地补全这段文字。请复制回答后手动编辑。", en: "Orbit can’t safely complete this text. Copy the answer and edit it by hand." },
  asks: { zh: "由你决定是否用它替换原文", en: "You decide whether it replaces the passage" },
  changed: { zh: "提问之后这段原文已有修改，回答没有写入", en: "The passage has changed since the question, so the answer was not written" },
  unsure: { zh: "无法确定现在哪一段是提问时的原文，回答没有写入", en: "It is not certain any more which passage the question was about, so the answer was not written" },
  gone: { zh: "找不到提问时的那段原文，回答没有写入", en: "The passage of the question can’t be found, so the answer was not written" },
  private: { zh: "回答用到了私密内容，这里别人可能看到，所以没有自动写入；是否写入由你决定", en: "It draws on something private, and others may be able to read this place, so it was not written by itself; you decide" },
  refused: { zh: "这里没有接受回答，回答没有写入", en: "The answer was not accepted there and was not written" },
  stopped: { zh: "写入之前已经停止", en: "It was stopped before the answer was written" },
  broken: { zh: "回答写到一半就中断了", en: "It broke off before the answer was finished" },
  removed: { zh: "回答引用的内容已删除或不再可见。请先核对回答，再决定是否写入。", en: "A source of this answer is no longer visible. Check the answer before deciding whether to post it." },
  checked: { zh: "你已确认原处没有这份回答，回答保留在这里。", en: "You confirmed the answer is not there. It is kept here." },
  interrupted: { zh: "写入之前 Orbit 已关闭，回答没有写入", en: "Orbit closed before the answer was written" },
  unclear: { zh: "写入时中断，请先查看原处是否已有回答", en: "It broke off while it was being written; look whether the answer already stands there" },
} as const satisfies Record<string, Words>;
export type KeptWhy = keyof typeof keptWhys;
export const drawsOnPrivate: Words = { zh: "回答用到了私密内容，写入后别人可能看到", en: "It draws on something private, and others may be able to read it there" };

export const answerStates = {
  writing: { zh: "正在写入", en: "Being written" },
  undoing: { zh: "正在撤销", en: "Being taken back" },
  kept: { zh: "已保留", en: "Kept" },
  placed: { zh: "已写入", en: "In its place" },
  dropped: { zh: "已丢弃", en: "Thrown away" },
  undone: { zh: "已撤销", en: "Taken back" },
} as const;
const says = shape({ zh: text(4_000), en: text(4_000) });
const author = shape({ id: text(200), model: orNull(text(400)), session: orNull(text(200)) });
const inverse = either(shape({ act: text(400), plan: text(400) }), shape({ file: text(1_100), since: text(80), edits: list(noteEdit, 200), original: maybe(list(passage, 200)) }));
export type Inverse = Of<typeof inverse>;
const source = key(["comment", "thread", "task"]);
export type AnswerSource = Of<typeof source>;
const content = { sources: maybe(list(source, 100_000)), inverse: maybe(orNull(inverse)), text: passage, whole: flag(), state: one(answerStates), agent: author, session: text(80), drew: flag() };

export const answers = collection({
  id: "agent.answers",
  feature: "agent.answer-in-note",
  name: { zh: "回答写到了哪里", en: "What became of the answers" },
  place: "device",
  key: { request: key("request") },
  fields: {
    ...content,
    to: maybe(placement),
    why: maybe(one(keptWhys)),
    says: maybe(says),
    press: maybe(text(80)),
    answer: maybe(item),
  },
});
export type KeptAnswer = Rec<typeof answers>;

export const answerRefusals = {
  "no-answer": { zh: "这个回答已经写入，或已不在这台设备上", en: "This answer is in its place already, or no longer on this device" },
  "being-written": { zh: "这个回答正在写入", en: "This answer is being written" },
  "being-undone": { zh: "这个回答正在撤销", en: "This answer is being taken back" },
  "undo-uncertain": { zh: "回答可能仍在笔记中。请查看原处再确认，也可以复制回答。", en: "The answer may still be in the note. Check the original place or copy the answer." },
  moved: { zh: "你看过之后原文或回答又有变化，请看过现在的内容再决定", en: "The passage or the answer has changed since you looked; look at what stands there now and decide again" },
  "no-place": { zh: "找不到可以写入的位置；你可以复制这段回答", en: "There is no certain place for it; you can copy the answer" },
  unplaced: { zh: "没有写入，回答仍为你保留", en: "It was not written; the answer is still kept for you" },
  uncertain: { zh: "回答可能已在原处。请查看后再确认，也可以复制回答。", en: "The answer may already be there. Check the original place or copy the answer." },
  "not-allowed": { zh: "只有 Orbit 自己可以这样记录", en: "Only Orbit itself records this" },
} as const satisfies Record<string, Words>;

const request = key("request", { zh: "哪一个请求的回答", en: "The request that it answers" });

export const viewAnswer = operation({
  id: "agent.view-answer",
  feature: "agent.answer-in-note",
  does: "read",
  agent: "may",
  name: { zh: "查看保留的回答", en: "Look at a kept answer" },
  what: { zh: "给出保留的回答、原因，以及原处现在的文字。", en: "Gives the kept answer, why it was kept, and what stands in its place now." },
  input: shape({ request }),
  output: shape({
    text: passage,
    whole: flag(),
    why: orNull(one(keptWhys)),
    says: orNull(says),
    how: orNull(one(["reply", "comment", "below", "instead", "turn"])),
    was: orNull(passage),
    now: orNull(passage),
    over: orNull(passage),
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

export const confirmAnswer = operation({
  id: "agent.confirm-answer",
  feature: "agent.answer-in-note",
  does: "reach",
  agent: "never",
  name: { zh: "确认回答是否在笔记里", en: "Confirm whether the answer is in the note" },
  what: { zh: "只有本人查看笔记后才能确认写入或撤销的结果。不会改动笔记。", en: "Only the person who checked the note can settle an uncertain write or removal. This does not edit the note." },
  input: shape({ request, seen: text(80, { zh: "查看时的回答和笔记版本", en: "The answer and note versions that were checked" }), present: flag({ zh: "回答是否在笔记里", en: "Is the answer in the note?" }) }),
  says: ({ present }, language) => language === "zh" ? present ? "确认回答已在笔记里" : "确认笔记里没有回答" : present ? "Confirm the answer is there" : "Confirm the answer is absent",
  refuses: answerRefusals,
});

export const dropAnswer = operation({
  id: "agent.drop-answer",
  feature: "agent.answer-in-note",
  does: "write",
  silent: true,
  agent: "asks",
  name: { zh: "丢弃保留的回答", en: "Throw a kept answer away" },
  what: { zh: "从这台设备上删去没有写入的回答，只记下它已丢弃。", en: "Takes an answer that was not written off this device; only that it was thrown away stays." },
  input: shape({ request }),
  writes: [writes(answers, { fields: ["text", "state", "why", "to", "says", "press", "sources"] })],
  refuses: answerRefusals,
});

export const keepAnswer = operation({
  id: "agent.keep-answer",
  feature: "agent.answer-in-note",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "保留回答", en: "Keep an answer" },
  what: { zh: "只由 Orbit 自己记录：写入之前先保留，没有写入就说明原因，写入之后只留下结果。", en: "Recorded only by Orbit itself: kept before it is written, with the reason if it was not; once it stands in its place, only that stays." },
  input: shape({ request, as: shape({ ...content, to: orNull(placement), why: orNull(one(keptWhys)), says: orNull(says), press: orNull(text(80)), answer: orNull(item) }) }),
  writes: [writes(answers, { create: true, fields: ["text", "whole", "state", "why", "to", "says", "agent", "session", "drew", "press", "answer", "inverse", "sources"] })],
  refuses: { "not-allowed": answerRefusals["not-allowed"], "no-answer": answerRefusals["no-answer"] },
});

export interface Draft {
  readonly text: string;
  read(packet: ContextPacket): void;
  say(whole: string): void;
  finish(stillShared?: () => boolean): Promise<Why | null>;
}
const temporary = new Set(["busy", "no-note", "off", "not-saved", "not-allowed", "stale", "failed", "cancelled", "being-undone"]);
export const canRetryUndo = (code: string): boolean => temporary.has(code);
export type TakeBack = (press: Gesture | undefined) => Promise<void>;
export interface Answering {
  begin(handoff: Handoff, packet?: ContextPacket): Draft;
  follow(request: RequestKey, show: (whole: string | null) => void): Stop;
  undoing(request: RequestKey, caller: Speaker, when?: "press"): Promise<TakeBack | null>;
}
export const answering = point<Record<never, never>, Answering>({
  id: "agent.answering", feature: "agent.answer-in-note", name: { zh: "写下 Agent 的回答", en: "Writes the answer of an agent" }, eager: true,
});

export const answerGift = give(answering, { id: "agent.answers-here", feature: "agent.answer-in-note", data: {} });
