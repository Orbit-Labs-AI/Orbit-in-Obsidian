import type { Feature } from "../../shared/registry.ts";

export const features = [
  {
    id: "context.budget", code: "src/modules/context/budget.ts#Packet.finish",
    zh: "按字数限额优先裁剪上下文",
    en: "Bound context packet by one character limit",
    what: "Counts the entire packet, including sources displaced by the omission summary, and takes whole units nearest the chosen passage before more distant context.",
    platforms: "all",
  },
  {
    id: "context.freshness",
    zh: "核对来源版本变化与缺失",
    en: "Detect changed and missing context sources",
    what: "Checks live notes, records and threads for changes, including unsaved edits. File moves, deletions and changed privacy decisions invalidate the packet even while the answer is being written.",
    platforms: "all",
  },
  {
    id: "context.pack",
    zh: "组装本地请求上下文包",
    en: "Pack context for one local request",
    what: "Reads notes, passages, tables, the addressed message, visible comments and threads with the words they stand on, tasks and projects as the caller and gives each source a citation for one local Ask. A private chat can cite the current memories chosen for that question. Replies never name a hidden parent.",
    platforms: "all",
  },
  {
    id: "context.privacy",
    zh: "标记私密来源并保护可见范围",
    en: "Mark private sources and enforce visibility",
    what: "Checks access to each record, including each passage, and the sharing scope of its file. Only the owner asking their own agent can include private sources.",
    platforms: "all",
  },
] as const satisfies readonly Feature<"context">[];
