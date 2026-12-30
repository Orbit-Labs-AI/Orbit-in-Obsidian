import { passages } from "./anchor.ts";
import { comments, mostPassages, threads } from "./comment.ts";
import { privacy } from "./context-privacy.ts";
import { registeredFiles } from "./document.ts";
import { isWhole, type Ask, type Handle, type Reference, type RequestKey } from "./ask.ts";
import { messages, type MessageKey } from "./message-records.ts";
import { projects } from "./project.ts";
import { tasks } from "./task.ts";
import {
  contract, flag, give, key, list, one, operation, orNull, point, shape, text, whole,
  type Eye, type Key, type Look, type Of, type Speaker, type Words,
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
  "message",
  "task",
  "project",
  "memory",
] as const;
export type ContextSourceKind = typeof sourceKinds[number];

export const inclusionReasons = ["here", "chosen", "parent", "beside", "around"] as const;
export type InclusionReason = typeof inclusionReasons[number];

export const omissionReasons = ["gone", "changed", "too-long", "not-allowed", "unsupported", "unavailable"] as const;
export type OmissionReason = typeof omissionReasons[number];

export { privacy, type PrivacyClassifier, type Visibility } from "./context-privacy.ts";

export const contextLimits = {
  minBudget: 1,
  maxBudget: 2_000_000,
  maxSources: 1_000,
  maxOmitted: 1_000,
  maxAddress: 4_000,
  maxRevision: 4_000,
  maxTitle: 1_000,
  maxDetail: 400,
} as const;

export const contextRefusals = {
  invalid: { zh: "请求无效或与摘要不符", en: "The request is invalid or does not match its digest" },
  "too-long": { zh: "请求及上下文包所需的字数超过限额", en: "The request and its packet cannot fit the character limit" },
  changed: { zh: "要读取的内容一直在变化，没有读完", en: "What was to be read kept changing, so it could not be read as a whole" },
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

/** What gives this is asked at the beginning of each reading, the function about every line of a discussion that the caller may read; a line that it refuses is left out as if it weren't there. */
export type Takes = () => (line: Discussion["lines"][number]) => boolean;
/** Somebody who reads: what he may do, and at once what he sees at this moment. */
export type Reader = Speaker & Pick<Look, "get"> & {
  readonly speaker?: Speaker;
  unposted?(message: MessageKey): boolean;
};
export const sourceStates = {
  same: { zh: "没有变化", en: "Unchanged" },
  changed: { zh: "读过之后改过", en: "Changed since it was read" },
  gone: { zh: "已经不在了", en: "No longer there" },
  "not-here": { zh: "还没有同步到这台设备", en: "Not on this device yet" },
  "not-allowed": { zh: "你现在不能查看", en: "You may not see it now" },
} as const;
export type SourceState = keyof typeof sourceStates;

const sourceCheck = shape({
  address: text(contextLimits.maxAddress),
  revision: text(contextLimits.maxRevision),
});
export type SourceCheck = Of<typeof sourceCheck>;

const sourceStanding = shape({
  title: orNull(text(contextLimits.maxTitle)),
  state: one(sourceStates),
});
export type SourceStanding = Of<typeof sourceStanding>;

export const checkSources = operation({
  id: "context.check-sources",
  feature: "context.freshness",
  does: "read",
  agent: "may",
  name: { zh: "核对来源的现状", en: "Check how sources stand now" },
  what: {
    zh: "按调用者的权限检查各来源现在的标题和是否变化；无权查看的来源不返回标题。",
    en: "Checks each source as the caller and returns its current title and state; a source that the caller may not see comes without a title.",
  },
  input: shape({ sources: list(sourceCheck, contextLimits.maxSources) }),
  output: shape({ sources: list(sourceStanding, contextLimits.maxSources) }),
  example: { input: { sources: [{ address: "file:k7m2q9xd4p", revision: "a1b2c3d4e5" }] } },
});

export interface Beside {
  find(as: Reader, ask: Ask, near: readonly string[], chosen?: readonly Key<"memory">[]): Promise<{
    readonly sources: readonly Omit<ContextSource, "id" | "chars">[];
    readonly left: number;
    readonly blocked?: boolean;
    current(): boolean;
  }>;
}
export const beside = point<Record<never, never>, Beside>({
  id: "context.beside", feature: "context.pack",
  name: { zh: "与问题相关的内容", en: "What fits the question" },
});
export interface Packer {
  /** All of a packet stood at one moment: what changes while it is composed is read again. */
  pack(as: Reader, ask: Ask, limit: number, takes?: Takes): Promise<ContextPacket>;
  /** Whether the reader of this packet may still read everything that it was made of, sees it, and it stands as it was read. Answers at once, from the store and not from a notification. */
  isCurrent(packet: ContextPacket, phase?: "publishing"): boolean;
  check?(as: Eye, sources: readonly SourceCheck[]): Promise<readonly SourceStanding[]>;
}

export const packer = point<Record<never, never>, Packer>({
  id: "context.packer", feature: "context.pack",
  name: { zh: "以请求者的权限打包上下文", en: "Pack context as the caller" },
});

const record = key(["task", "project", "file"]);
export const recordPrivacy = operation({
  id: "context.record-privacy", feature: "context.privacy", does: "read", agent: "may",
  name: { zh: "核对来源的私密标记", en: "Check source privacy" },
  what: { zh: "按编号顺序返回私密标记。找不到或看不到的记录一律返回空值。", en: "Returns privacy flags in key order, with null for both missing and hidden records." },
  input: shape({ keys: list(record, 100, { zh: "要核对的记录", en: "Records to check" }) }),
  output: list(orNull(flag()), 100),
});

const discussion = shape({
  key: key(["comment", "thread"]), on: orNull(text<Key>(400)), anchors: list(key("anchor"), mostPassages), resolved: flag(),
  revision: text(80), current: list(text(80), 2), private: flag(),
  lines: list(shape({ key: key("comment"), text: text(21_000), private: flag() }), 10_000),
});
export type Discussion = Of<typeof discussion>;
export const readDiscussion = operation({
  id: "context.discussion", feature: "context.pack", does: "read", agent: "may",
  name: { zh: "读取请求所引用的讨论", en: "Read a thread for a request" },
  what: { zh: "按评论、讨论或任务编号读取当前调用者可见的讨论和回复。", en: "Reads the threads and replies visible to this caller by comment, thread or task key." },
  input: shape({ on: key(["comment", "thread", "task"], { zh: "评论、讨论或任务", en: "Comment, thread or task" }) }),
  output: list(discussion, 10_000),
});

export const contextModule = contract({
  id: "context",
  name: { zh: "上下文", en: "Context" },
  what: {
    zh: "为笔记、段落、评论或任务中的请求组装可引用、可核对版本的上下文包。再次核对文件位置和共享范围，不把私密原文放进同事的请求。",
    en: "Builds a citable, revision-checked packet for a request from a note, passage, comment or task. Rechecks each file’s location and sharing scope and keeps private passages out of colleagues’ requests.",
  },
  reads: [comments, messages, passages, projects, registeredFiles, tasks, threads],
  operations: { checkSources, readDiscussion, recordPrivacy },
  points: [privacy, packer, beside],
  gives: [give(packer, { id: "context.pack", feature: "context.pack", data: {} })],
  skill: {
    zh: "以本次请求的权限读取相关上下文，按来源 id 引用，并在写入前核对各来源的 revision 和 private 标记；含私密来源时不得写入共享位置。",
    en: "Gather context with the caller’s permissions, cite sources by their id, and check each source revision and private flag before writing; never copy private sources into a shared place.",
  },
});
