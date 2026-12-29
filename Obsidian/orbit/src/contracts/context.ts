import { comments, threads } from "./comment.ts";
import { registeredFiles } from "./document.ts";
import { asked, isWhole, type Ask, type Handle, type Reference, type RequestKey } from "./mention.ts";
import { projects } from "./project.ts";
import { tasks } from "./task.ts";
import {
  contract, flag, key, list, one, operation, orNull, point, shape, text, whole,
  type Key, type Of, type Words,
} from "../kernel/index.ts";

export type { Ask, Handle, Reference, RequestKey };
export { isWhole };

export const sourceKinds = [
  "passage",
  "table",
  "headings",
  "around",
  "note",
  "thread",
  "task",
  "project",
] as const;
export type ContextSourceKind = typeof sourceKinds[number];

export const inclusionReasons = ["here", "chosen", "parent", "around"] as const;
export type InclusionReason = typeof inclusionReasons[number];

export const omissionReasons = ["gone", "changed", "too-long", "not-allowed"] as const;
export type OmissionReason = typeof omissionReasons[number];

export type Visibility = "shared" | "private" | "unknown";

export interface PrivacyClassifier {
  classify(target: Key, path?: string): Visibility | Promise<Visibility>;
}

export const privacy = point<Record<never, never>, PrivacyClassifier>({
  id: "context.privacy",
  feature: "context.privacy",
  name: { zh: "上下文私密来源判断", en: "Context privacy classifier" },
});

export const contextLimits = {
  minBudget: 1,
  maxBudget: 2_000_000,
  maxSources: 1_000,
  maxOmitted: 1_000,
  maxAddress: 4_000,
  maxRevision: 1_600,
  maxTitle: 400,
  maxDetail: 400,
} as const;

export const contextRefusals = {
  invalid: { zh: "请求无效或与摘要不符", en: "The request is invalid or does not match its digest" },
  "too-long": { zh: "请求文字超过字数限额", en: "The request words exceed the character limit" },
} as const satisfies Record<string, Words>;

export const contextSource = shape({
  id: text(20),
  kind: one(sourceKinds),
  address: text(contextLimits.maxAddress),
  revision: text(contextLimits.maxRevision),
  seen: orNull(text(contextLimits.maxRevision)),
  changed: flag(),
  private: flag(),
  why: one(inclusionReasons),
  title: text(contextLimits.maxTitle),
  text: text(contextLimits.maxBudget),
  chars: whole(0, contextLimits.maxBudget),
});
export type ContextSource = Of<typeof contextSource>;

export const contextOmitted = shape({
  kind: one([...sourceKinds, "unknown"] as const),
  address: text(contextLimits.maxAddress),
  title: orNull(text(contextLimits.maxTitle)),
  why: one(omissionReasons),
  seen: orNull(text(contextLimits.maxRevision)),
  private: flag(),
  detail: text(contextLimits.maxDetail),
});
export type ContextOmitted = Of<typeof contextOmitted>;

export const contextPacket = shape({
  request: key("request"),
  words: text(contextLimits.maxBudget),
  limit: whole(contextLimits.minBudget, contextLimits.maxBudget),
  used: whole(0, contextLimits.maxBudget),
  hasPrivate: flag(),
  sources: list(contextSource, contextLimits.maxSources),
  omitted: list(contextOmitted, contextLimits.maxOmitted),
});
export type ContextPacket = Of<typeof contextPacket>;

export const packContext = operation({
  id: "context.pack",
  feature: "context.pack",
  does: "read",
  agent: "may",
  name: { zh: "打包请求上下文", en: "Pack request context" },
  what: {
    zh: "为一个本地请求备齐引用的段落、标题、邻近正文、评论讨论和任务材料，按总字数限额裁剪并列出遗漏原因。",
    en: "Assembles the cited passages, headings, surrounding text, comment threads and task records for one local request within one character limit, naming anything left out.",
  },
  input: shape({
    ask: asked,
    limit: whole(contextLimits.minBudget, contextLimits.maxBudget, {
      zh: "整个上下文包的总字数限额",
      en: "Total character limit for the whole context packet",
    }),
  }),
  output: contextPacket,
  refuses: contextRefusals,
});

export const contextModule = contract({
  id: "context",
  name: { zh: "上下文", en: "Context" },
  what: {
    zh: "为笔记、段落、评论或任务中的本地请求组装可引用、可核对版本的上下文包。",
    en: "Builds a citable, revision-checked context packet for a local request from a note, passage, comment or task.",
  },
  reads: [comments, projects, registeredFiles, tasks, threads],
  operations: { packContext },
  points: [privacy],
  skill: {
    zh: "用 context.pack 为一次本地请求读取相关上下文，按来源 id 引用，并在写入前核对各来源的 revision 和 private 标记；含私密来源时不得写入共享位置。",
    en: "Use context.pack to gather context for one local request, cite sources by their id, and check each source revision and private flag before writing; never copy private sources into a shared place.",
  },
});
