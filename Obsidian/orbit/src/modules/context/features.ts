import type { Feature } from "../../shared/registry.ts";

export const features = [
  {
    id: "context.budget",
    zh: "按字数限额优先裁剪上下文",
    en: "Bound context packet by one character limit",
    what: "Keeps the request and primary passage first, adds nearest context in whole units within one caller-supplied character limit, and names what did not fit without cutting mid-sentence.",
  },
  {
    id: "context.freshness",
    zh: "核对来源版本变化与缺失",
    en: "Detect changed and missing context sources",
    what: "Gives each source a checkable revision, delivers sources changed since seen in their current state marked changed, and reports deleted or ambiguous targets as omitted.",
  },
  {
    id: "context.pack",
    zh: "组装本地请求上下文包",
    en: "Pack context for one local request",
    what: "Builds a typed, citable list of sources from notes, passages, tables, comment threads, tasks and projects for one local Ask.",
  },
  {
    id: "context.privacy",
    zh: "标记私密来源并保护可见范围",
    en: "Mark private sources and enforce visibility",
    what: "Labels private notes and records so a later writer never copies them into a shared place, and omits disallowed sources without disclosing their title or content.",
  },
] as const satisfies readonly Feature<"context">[];
