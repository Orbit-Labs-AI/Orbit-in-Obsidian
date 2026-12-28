import { createElement } from "preact";
import { state, type Example } from "../../component.ts";
import { asWritten } from "../../words.ts";
import type { Option } from "../segmented/segmented.ts";
import { Composer, type ComposerAttachment, type MentionChoice } from "./composer.ts";

const nothing = () => {};

const audienceOptions: readonly Option[] = [
  { id: "everyone", label: ["所有人", "Everyone"] },
  { id: "editors", label: ["手册编辑组", "Guide editors"] },
  { id: "yining", label: asWritten("沈以宁") },
];

const modelOptions: readonly Option[] = [
  { id: "opus", label: asWritten("Claude Opus"), note: ["适合深入分析与长文写作", "Best for deep reasoning and writing"] },
  { id: "sonnet", label: asWritten("Claude Sonnet"), note: ["日常问答与快速整理", "Fast everyday assistant"] },
];

const thinkingOptions: readonly Option[] = [
  { id: "low", label: ["快速", "Fast"] },
  { id: "high", label: ["深入思考", "High thinking"] },
  { id: "max", label: ["深度推演", "Max thinking"] },
];

const mentionChoices: readonly MentionChoice[] = [
  { id: "alphaino.linche", name: "AlphainO", kind: "agent", model: "Opus" },
  { id: "alphaino.yining", name: "AlphainO", kind: "agent", behalf: "沈以宁", remote: true },
  { id: "yining", name: "沈以宁", kind: "person" },
  { id: "marta", name: "Marta Okafor", kind: "person" },
  { id: "note-ch3", name: "手册/第三章 鸻鹬类.md", kind: "note" },
];

const audienceVal = state("everyone");
const readyAttach = state<readonly ComposerAttachment[]>([
  { id: "a1", kind: "note", label: asWritten("《数据/环志记录规范 v2.md》") },
  { id: "a2", kind: "passage", label: ["原文：体重只取秋季环志的成鸟", "Passage: Adult autumn banding weights only"] },
]);
const agentModel = state("opus");
const agentThinking = state("high");

export const examples: readonly Example[] = [
  {
    name: ["空撰写框，发送按钮不可用并标明原因", "Empty composer with disabled Send reason"],
    shows: ["empty"],
    draw: () => createElement(Composer, {
      label: ["回复讨论", "Reply to thread"],
      mentions: mentionChoices,
      onAttach: nothing,
      onSend: nothing,
    }),
  },
  {
    name: ["带发给谁与附带笔记上下文的撰写框", "Composer with audience and attached note context"],
    shows: ["ready"],
    draw: () => createElement(Composer, {
      label: ["发布消息", "Post message"],
      audience: { options: audienceOptions, value: audienceVal },
      attachments: readyAttach,
      mentions: mentionChoices,
      onAttach: nothing,
      onSend: nothing,
    }),
  },
  {
    name: ["面向 Agent：模型与思考档位安静排在一行", "Agent composer with model and thinking level in one quiet line"],
    shows: ["agent"],
    draw: () => createElement(Composer, {
      label: ["询问 AlphainO", "Ask AlphainO"],
      workspace: "personal",
      models: modelOptions,
      model: agentModel,
      thinkingLevels: thinkingOptions,
      thinking: agentThinking,
      mentions: mentionChoices,
      sendMode: "enter",
      onAttach: nothing,
      onSend: nothing,
    }),
  },
  {
    name: ["Agent 正在回答：发送位切为停止，仍可输入追问", "Streaming agent answer: Stop in Send spot while follow-ups stay writable"],
    shows: ["streaming"],
    draw: () => createElement(Composer, {
      label: ["追问 AlphainO", "Follow up with AlphainO"],
      streaming: true,
      models: modelOptions,
      model: agentModel,
      thinkingLevels: thinkingOptions,
      thinking: agentThinking,
      onStop: nothing,
      onSend: nothing,
    }),
  },
  {
    name: ["自动恢复的草稿与发送失败保留正文", "Restored draft and send failure keeping user prose"],
    shows: ["draft", "failed"],
    draw: () => createElement(Composer, {
      label: ["回复评论", "Reply to comment"],
      failed: ["未能发送：当前离线，文字已保存在本机草稿里。", "Could not send: offline. Your text stays saved in local draft."],
      onCancel: nothing,
      onSend: nothing,
    }),
  },
];
