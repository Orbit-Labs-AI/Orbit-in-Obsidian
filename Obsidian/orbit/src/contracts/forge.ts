import { net, secrets } from "./services.ts";
import { contract, operation, flag, list, maybe, one, shape, text, whole, type Of } from "../kernel/index.ts";

export const number = whole(1, Number.MAX_SAFE_INTEGER);
const time = whole(0, Number.MAX_SAFE_INTEGER);
export const mode = one(["open", "copy", "refresh"]);
export const item = shape({
  number, kind: one(["issue", "pull"]), state: one(["open", "closed", "merged"]),
  title: text(1024), author: text(100), updated: text(40), labels: list(text(100), 100),
  checks: one(["none", "unknown", "pending", "success", "failure"]), body: maybe(text(65536)),
});
export const message = shape({
  author: text(100), body: text(65536), at: text(40), review: maybe(text(32)),
});
export const problem = one(["offline", "denied", "missing", "gone", "moved", "signed-out", "rejected", "failed", "limited", "storage"]);
export const reading = shape({
  source: one(["live", "copy", "none"]), checked: time, partial: flag(),
  problem: maybe(problem), until: maybe(time), items: list(item, 500), conversation: list(message, 200),
});
export type Item = Of<typeof item>;
export type Message = Of<typeof message>;
export type Problem = Of<typeof problem>;
export type Reading = Of<typeof reading>;
export type Mode = Of<typeof mode>;

export const readGitHub = operation({
  id: "forge.read", feature: "forge.lists", does: "read", agent: "may", uses: [net, secrets],
  name: { zh: "查看 GitHub 议题和拉取请求", en: "Read GitHub issues and pull requests" },
  what: {
    zh: "按 owner/name 查看项目的仓库，指定编号可读正文和对话。copy 只读设备副本；请留意副本时间、是否完整和错误原因。",
    en: "Read a project repository by owner/name. Give a number for the body and conversation. Copy uses only this device. Check age, completeness and any problem.",
  },
  input: shape({ repository: text(200), number: maybe(number), mode: maybe(mode) }), output: reading,
});
export const forgeModule = contract({
  id: "forge", name: { zh: "GitHub", en: "GitHub" },
  what: { zh: "查看项目的议题和拉取请求，把它们和任务关联起来。", en: "Read project issues and pull requests and link them to tasks." },
  operations: { readGitHub },
});
