import { itemKind, items } from "./detail.ts";
import { documentModule } from "./document.ts";
import { happened } from "./activity.ts";
import {
  attempts, checkRequests, clearCopies, copiesCleared, createComment, createIssue, facts, getAccount, getHead, getPull, getRepository, hostAddress, keepAttempt,
  mergePull, news, pulls, react, rememberCheck, requests, resolveThread, reviewPull, settleAttempt, signInWith, tellNews, updateItem, watchByItself,
} from "./forge-act.ts";
import { waiting } from "./inbox.ts";
import { checkNote, listPublished, openPublish, publications, publishNote, recordPublication } from "./forge-publish.ts";
import { clipboard, net, secrets, surroundings } from "./services.ts";
import { projects, projectModule } from "./project.ts";
import { createTask, updateTask, tasks, taskModule, ties } from "./task.ts";
import { collection, command, contract, either, give, key, moment, view, way, operation, point, signal, writes, type Gesture, type Speaker, flag, list, maybe, one, shape, text, whole, type Of } from "../kernel/index.ts";

export const number = whole(1, Number.MAX_SAFE_INTEGER);
const time = whole(0, Number.MAX_SAFE_INTEGER);
export const mode = one(["open", "copy", "refresh"]);
export const item = shape({
  number, kind: one(["issue", "pull"]), state: one(["open", "closed", "merged"]),
  title: text(1024), author: text(100), updated: text(40), labels: list(text(100), 100),
  checks: one(["none", "unknown", "pending", "success", "failure"]), body: maybe(text(65536)), facts: maybe(facts),
});
export const message = shape({
  author: text(100), body: text(65536), at: text(40), review: maybe(text(32)), id: maybe(number), edited: maybe(text(40)),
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
    zh: "按 owner/name 查看项目的仓库，指定编号可读正文和讨论。copy 只读设备副本；请留意副本时间、是否完整和错误原因。",
    en: "Read a project repository by owner/name. Give a number for the body and thread. `copy` uses only this device. Check age, completeness and any problem.",
  },
  input: shape({ repository: text(200), number: maybe(number), mode: maybe(mode) }), output: reading,
});
export const copyLimit = { lists: 16, details: 20, items: 2_000, bytes: 4_000_000 };
const snapshots = list(shape({ key: text(220), answer: reading }), copyLimit.lists + copyLimit.details);
export type Snapshots = Of<typeof snapshots>;
export const connection = collection({
  id: "forge.connection", feature: "forge.account-pinned", name: { zh: "这台设备上的 GitHub 连接", en: "GitHub connection on this device" },
  place: "device", most: 1, key: { key: key("connection") },
  fields: { revision: number, copies: maybe(snapshots), host: maybe(text(200)), login: maybe(text(100)), id: maybe(number), since: maybe(moment()) },
});
export const rotate = operation({
  id: "forge.change-account", feature: "forge.account-pinned", does: "write", silent: true, agent: "never", uses: [secrets],
  name: { zh: "更换 GitHub 连接", en: "Change GitHub connection" },
  what: { zh: "立即停用旧连接。新令牌只能在窗口里填写。", en: "End the old connection. A new token can only be entered in the window." },
  input: shape({}), output: shape({ revision: number }), writes: [writes(connection, { create: true, fields: ["revision", "copies"] })],
});
export const keepCopies = operation({
  id: "forge.keep-copies", feature: "forge.snapshots", does: "write", silent: true, agent: "may",
  name: { zh: "保存 GitHub 设备副本", en: "Save GitHub device copies" },
  what: { zh: "只在这台设备上保存当前连接读到的内容。", en: "Keep this connection’s readings on this device only." },
  input: shape({ revision: number }), writes: [writes(connection, { fields: ["copies"] })],
});
export type Account = { login: string } | { problem: Problem };
export interface Entry { change(token: string | null, caller: Speaker, press: Gesture | undefined): Promise<Account> }
export const gitHubEntry = point<Record<never, never>, Entry>({
  id: "forge.token", feature: "forge.account-pinned", name: { zh: "填写 GitHub 令牌", en: "Enter a GitHub token" },
});
/** With `repository`, only what belongs to it has changed, with `number` only that item; `reset` without either ends everything. */
export const changed = signal<{ reset: boolean; repository?: string; number?: number; problem?: Problem }>({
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
export const openGitHub = operation({
  id: "forge.open", feature: "forge.view", does: "read", agent: "may",
  name: { zh: "打开 GitHub", en: "Open GitHub" },
  what: { zh: "查看项目的拉取请求和议题。", en: "Show a project's pull requests and issues." },
  input: shape({ project: maybe(key("project")), id: maybe(key("project")), path: maybe(text(1_000)) }),
  output: shape({ shown: one(["here", "offered"]) }),
});
export const copyLink = operation({
  id: "forge.copy-link", feature: "forge.copy-open", does: "read", agent: "may", uses: [clipboard],
  name: { zh: "复制 GitHub 链接", en: "Copy GitHub link" },
  what: { zh: "复制议题或拉取请求的网址。", en: "Copy the address of this issue or pull request." },
  input: shape({ repository: text(200), number, of: maybe(either(shape({ comment: number }), shape({ review: number }), shape({ branch: text(255) }), shape({ whole: one(["repository"]) }))) }),
});
export const github = view({
  id: "forge.github", feature: "forge.view", name: { zh: "GitHub", en: "GitHub" }, icon: "github", place: "main",
  input: openGitHub.input, type: "orbit-projects", replaces: ["team/orbit-projects/view/orbit-projects", "personal/orbit-projects/view/orbit-projects-view"],
});
const on = itemKind("github");
const details = on.item({
  name: { zh: "GitHub 条目", en: "GitHub item" }, icon: "github",
  fields: { title: on.field(item.fields.title, { name: { zh: "标题", en: "Title" }, in: "title", literal: true }) },
  sentences: [{ words: { zh: "{state}", en: "{state}" } }],
  parts: {
    conversation: on.part({ name: { zh: "正文与讨论", en: "Description and thread" }, place: "centre", order: 1, as: "own" }),
    changes: on.part({ name: { zh: "文件与检查", en: "Files and checks" }, place: "centre", order: 2, as: "own" }),
    tasks: on.part({ name: { zh: "关联任务", en: "Related tasks" }, place: "folded", order: 1, as: "own" }),
  },
});
/**
 * What is declared and not there yet, by piece (library/work/design/forge.md). Whoever builds one takes its line out of here and
 * spreads it into the contract below, together with its code: nothing is offered before it works.
 */
export const toBuild = {
  connection: { operations: { clearCopies, getAccount }, settings: [hostAddress, signInWith], signals: [copiesCleared] },
} as const;
export const forgeModule = contract({
  id: "forge", name: { zh: "GitHub", en: "GitHub" },
  what: { zh: "查看项目的议题和拉取请求，把它们和任务关联起来，并把笔记发布到 GitHub。", en: "Read project issues and pull requests, link them to tasks, and publish notes to GitHub." },
  alarms: true, uses: [surroundings],
  needs: [projectModule, taskModule, documentModule], reads: [projects, tasks],
  collections: [attempts, connection, news, publications, pulls, requests], signals: [changed], settings: [tellNews, watchByItself],
  operations: {
    rotate, checkNote, checkRequests, copyLink, createComment, createIssue, getHead, getPull, getRepository,
    keepAttempt, keepCopies, linkItem, listPublished, mergePull, openGitHub, openPublish, publishNote, react,
    readGitHub, recordPublication, rememberCheck, resolveThread, reviewPull, settleAttempt, updateItem,
  }, points: [gitHubEntry],
  gives: [
    give(gitHubEntry, { id: "forge.entry", feature: "forge.account-pinned", data: {} }),
    way("menu", openGitHub, { id: "forge.folder", at: "file", only: ["folder"], group: "open", icon: "github" }),
    github,
    give(happened, { id: "forge.happened", feature: "forge.alerts", data: { tells: tellNews } }),
    give(items, { id: "forge.item", feature: "forge.item", data: details }),
    way("link", openGitHub, { id: "forge.link" }),
    command(openGitHub, { icon: "github", replaces: ["team/orbit-projects/command/open", "personal/orbit-projects/command/open-projects"] }),
    way("menu", openGitHub, { id: "forge.project", at: "project", icon: "github" }),
    way("menu", openPublish, { id: "forge.publish-here", at: "file", group: "open", icon: "upload" }),
    command(openPublish, { id: "forge.publish-note", name: { zh: "把这篇笔记发布到 GitHub", en: "Publish this note to GitHub" }, input: {}, icon: "upload", needs: "note", replaces: ["team/orbit-projects/command/publish", "personal/orbit-projects/command/publish-note"] }),
    way("ribbon", openGitHub, { id: "forge.ribbon", icon: "github" }),
    give(ties, { id: "forge.ties", feature: "forge.back-links", data: { kind: "github" } }),
    give(waiting, { id: "forge.waiting", feature: "forge.alerts", data: {} }),
  ],
});
