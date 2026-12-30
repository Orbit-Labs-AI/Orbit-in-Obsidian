import type { Feature } from "../../shared/registry.ts";

export const features = [
  {
    id: "logs.acts",
    zh: "查看日志与撤销",
    en: "Browse the log and undo",
    what: "Lists what I did, what my agents did on my behalf and why, what came from sync or members, and what failed, loaded one day at a time by day, person or agent, item or kind, with links to items and Undo where still possible.",
    solo: "changed: show only my devices and my agents, with no mention of other members",
    platforms: "all",
  },
  {
    id: "logs.agent-read", code: "src/modules/logs/read.ts#journal",
    zh: "供 Agent 查阅日志与状态",
    en: "Let agents read logs and state",
    what: "Gives agents bounded, paginated read operations for log entries, run details and live workspace state while enforcing owner-only privacy.",
    platforms: "all",
  },
  {
    id: "logs.incidents",
    zh: "记录错误与拒绝",
    en: "Record local errors and refusals",
    what: "Keeps a bounded device-local log of module errors, refused operations, failed jobs and sync failures that no other module keeps, written safely at once with fixed age and size limits and no note text or secrets.",
    level: "advanced",
    platforms: "all",
  },
  {
    id: "logs.report",
    zh: "复制问题报告",
    en: "Copy a report",
    what: "Copies a chosen slice of log entries, agent runs and current state for a report, omitting names, paths, titles and contents unless the person ticks them in.",
    platforms: { mobile: "another way: the options open in a sheet from below, and the text can be selected if the clipboard is not available" },
    platformsZh: {"mobile":"选项从底部抽屉打开；剪贴板不可用时可以直接选中文本"},
  },
  {
    id: "logs.runs",
    zh: "查看 Agent 运行经过",
    en: "Inspect an agent run",
    what: "Shows one agent run with its question, what it read, what it changed, how long it took, what it cost and how it ended by joining live request, answer and usage records with bounded device-local run traces.",
    platforms: "all",
  },
  {
    id: "logs.state",
    zh: "查看当前状态",
    en: "See current state",
    what: "Shows what is running, waiting, syncing or unable to proceed right now, with the reason and the one action to take for each item. If a source fails, its private log entry omits the error text.",
    platforms: "all",
  },
] as const satisfies readonly Feature<"logs">[];
