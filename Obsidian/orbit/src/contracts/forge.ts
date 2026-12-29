import { net, secrets } from "./services.ts";
import { projects, projectModule } from "./project.ts";
import { createTask, updateTask, tasks, taskModule, ties } from "./task.ts";
import { collection, contract, give, key, operation, point, signal, writes, type Gesture, type Speaker, flag, list, maybe, one, shape, text, whole, type Of } from "../kernel/index.ts";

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
export const connection = collection({
  id: "forge.connection", feature: "forge.account-pinned", name: { zh: "这台设备上的 GitHub 连接", en: "GitHub connection on this device" },
  place: "device", most: 1, key: { key: key("connection") }, fields: { revision: number },
});
export const rotate = operation({
  id: "forge.change-account", feature: "forge.account-pinned", does: "write", silent: true, agent: "never", uses: [secrets],
  name: { zh: "更换 GitHub 连接", en: "Change GitHub connection" },
  what: { zh: "立即停用旧连接。新令牌只能在窗口里填写。", en: "End the old connection. A new token can only be entered in the window." },
  input: shape({}), output: shape({ revision: number }), writes: [writes(connection, { create: true, fields: ["revision"] })],
});
export type Account = { login: string } | { problem: Problem };
export interface Entry { change(token: string | null, caller: Speaker, press: Gesture | undefined): Promise<Account> }
export const gitHubEntry = point<Record<never, never>, Entry>({
  id: "forge.token", feature: "forge.account-pinned", name: { zh: "填写 GitHub 令牌", en: "Enter a GitHub token" },
});
export const changed = signal<{ reset: boolean }>({
  id: "forge.changed", feature: "forge.api", name: { zh: "GitHub 副本已更新", en: "GitHub copy changed" },
});
export const linkItem = operation({
  id: "forge.link-task", feature: "forge.create-task", does: "write", agent: "may", with: [createTask, updateTask], writes: [],
  name: { zh: "关联 GitHub 条目和任务", en: "Connect a GitHub item to a task" },
  what: {
    zh: "指定任务，或按仓库和编号查找已有任务；没有时新建。等待的任务要到条目关闭或合并才能开始。",
    en: "Give a task, or find one by repository and number and create it if absent. A waiting task needs the item closed or merged.",
  },
  input: shape({ repository: text(200), number, project: key("project"), task: maybe(key("task")), wait: maybe(flag()) }),
  output: shape({ task: key("task") }),
  says: ({ repository, number }, language) => (language === "zh" ? "关联 " : "Link ") + repository + "#" + number,
});
export const forgeModule = contract({
  id: "forge", name: { zh: "GitHub", en: "GitHub" },
  what: { zh: "查看项目的议题和拉取请求，把它们和任务关联起来。", en: "Read project issues and pull requests and link them to tasks." },
  needs: [projectModule, taskModule], reads: [projects, tasks], collections: [connection], signals: [changed],
  operations: { rotate, linkItem, readGitHub },
  gives: [
    give(gitHubEntry, { id: "forge.entry", feature: "forge.account-pinned", data: {} }),
    give(ties, { id: "forge.ties", feature: "forge.back-links", data: { kind: "github" } }),
  ],
});
