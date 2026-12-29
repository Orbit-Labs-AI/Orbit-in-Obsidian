import { authModule } from "./auth.ts";
import { itemKind, items } from "./detail.ts";
import { documentModule } from "./document.ts";
import {
  accountMatch, attempts, autoConnect, checkRequests, clearCopies, copiesCleared, createComment, createIssue, connection, disconnectGitHub,
  identityGate, item, memberScope, message, openConnect, problem, reading, retryConnection, getAccount, getHead, getPull, getRepository,
  hostAddress, keepAttempt, mergePull, news, pulls, react, requests, resolveThread, reviewPull, settleAttempt, signInWith, tellNews,
  updateItem, watchByItself, type ConnectedAccount,
} from "./forge-act.ts";
import { checkNote, listPublished, openPublish, publications, publishNote, recordPublication } from "./forge-publish.ts";
export {
  accountMatch, autoConnect, connection, copyLimit, disconnectGitHub, identityGate, item, memberScope, message, openConnect, problem, reading,
  retryConnection, type ConnectedAccount, type Snapshots,
} from "./forge-act.ts";
import { identityModule } from "./identity.ts";
import { clipboard, net, processes, secrets, surroundings } from "./services.ts";
import { projects, projectModule } from "./project.ts";
import { createTask, updateTask, tasks, taskModule, ties } from "./task.ts";
import { command, contract, dialog, either, give, key, settingsPart, view, way, operation, point, signal, writes, type Gesture, type Speaker, flag, maybe, one, shape, text, whole, type Of } from "../kernel/index.ts";

export const number = whole(1, Number.MAX_SAFE_INTEGER);
export const mode = one(["open", "copy", "refresh"]);
export type Item = Of<typeof item>;
export type Message = Of<typeof message>;
export type Problem = Of<typeof problem>;
export type Reading = Of<typeof reading>;
export type Mode = Of<typeof mode>;

export const readGitHub = operation({
  id: "forge.read", feature: "forge.lists", does: "read", agent: "may", uses: [net],
  name: { zh: "查看 GitHub 议题和拉取请求", en: "Read GitHub issues and pull requests" },
  what: {
    zh: "按 owner/name 查看项目的仓库，指定编号可读正文和讨论。copy 只读设备副本；请留意副本时间、是否完整和错误原因。",
    en: "Read a project repository by owner/name. Give a number for the body and thread. Copy uses only this device. Check age, completeness and any problem.",
  },
  input: shape({ repository: text(200), number: maybe(number), mode: maybe(mode) }), output: reading,
});
export const rotate = operation({
  id: "forge.change-account", feature: "forge.account-pinned", does: "write", silent: true, agent: "never",
  name: { zh: "更换 GitHub 连接", en: "Change GitHub connection" },
  what: { zh: "立即停用旧连接。新令牌只能在窗口里填写。", en: "End the old connection. A new token can only be entered in the window." },
  input: shape({ old: maybe(flag()) }), output: shape({ revision: number }),
  writes: [writes(connection, { create: true, fields: ["revision", "copies", "active", "blocked", "old"] })],
});
export const keepCopies = operation({
  id: "forge.keep-copies", feature: "forge.snapshots", does: "write", silent: true, agent: "may",
  name: { zh: "保存 GitHub 本机副本", en: "Save GitHub device copies" },
  what: { zh: "只在这台设备上保存当前连接读到的内容。", en: "Keep this connection’s readings on this device only." },
  input: shape({ revision: number }), writes: [writes(connection, { create: true, fields: ["copies", "host", "active", "blocked"], only: { revision: [1] } })],
});
export type Account = { login: string } | { problem: Problem } | { problem: "denied"; ticket: number; name: string };
export interface Entry {
  change(token: string | null | { old: true } | { accept: number } | { discover: true }, caller: Speaker, press: Gesture | undefined, base?: string): Promise<Account>;
  opened(): Promise<Account>;
}
export const connectGitHub = dialog({
  id: "forge.connect", feature: "auth.github-connect", name: { zh: "连接 GitHub", en: "Connect GitHub" }, size: "small", icon: "github",
});
export const accountPart = settingsPart({
  id: "forge.account", feature: "forge.settings", name: { zh: "GitHub 账号", en: "GitHub account" }, icon: "github",
});
export const clearPart = settingsPart({
  id: "forge.maintenance", feature: "forge.clear-cache", name: { zh: "GitHub 本机副本", en: "GitHub device copies" }, icon: "github",
});
export interface GitHubConsumers {
  account(): ConnectedAccount | null;
  ready(): boolean;
  fetchCard(path: string, signal: AbortSignal): Promise<{ readonly ok: true; readonly status: number; readonly data: unknown } | { readonly ok: false; readonly problem: Problem }>;
  remoteHead(repository: string, branch: string, signal: AbortSignal): Promise<{ readonly sha: string } | { readonly problem: Problem }>;
  watch(listener: () => void): () => void;
}
export const gitHubConsumers = point<Record<never, never>, GitHubConsumers>({
  id: "forge.consumers", feature: "auth.github-consumers", name: { zh: "复用已连接的 GitHub 账号", en: "Reuse the connected GitHub account" }, eager: true,
});
export const gitHubEntry = point<Record<never, never>, Entry>({
  id: "forge.token", feature: "auth.github-secret", name: { zh: "填写 GitHub 令牌", en: "Enter a GitHub token" },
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
  input: shape({ project: maybe(key("project")), id: maybe(key("project")) }),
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
    tasks: on.part({ name: { zh: "关联任务", en: "Related tasks" }, place: "folded", order: 1, as: "own" }),
  },
});
/**
 * What is declared and not there yet, by piece (library/work/design/forge.md). Whoever builds one takes its line out of here and
 * spreads it into the contract below, together with its code: nothing is offered before it works.
 */
export const toBuild = {
  changes: { operations: { getPull } },
  list: { operations: { getRepository } },
  words: { operations: { createComment, createIssue, reviewPull } },
  state: { operations: { mergePull, react, resolveThread, updateItem } },
  others: { alarms: true, collections: [news, pulls, requests], operations: { checkRequests, getHead }, settings: [tellNews, watchByItself] },
  publish: { needs: [documentModule], collections: [publications], operations: { checkNote, listPublished, publishNote, recordPublication } },
  window: {
    operations: { openPublish },
    gives: [
      command(openPublish, { id: "forge.publish-note", name: { zh: "把这篇笔记发布到 GitHub", en: "Publish this note to GitHub" }, input: {}, icon: "upload", needs: "note", replaces: ["team/orbit-projects/command/publish", "personal/orbit-projects/command/publish-note"] }),
      way("menu", openPublish, { id: "forge.publish-here", at: "file", group: "open", icon: "upload" }),
    ],
  },
} as const;
export const forgeModule = contract({
  id: "forge", name: { zh: "GitHub", en: "GitHub" },
  what: { zh: "查看项目的议题和拉取请求，把它们和任务关联起来。", en: "Read project issues and pull requests and link them to tasks." },
  needs: [authModule, identityModule, projectModule, taskModule], reads: [projects, tasks], collections: [attempts, connection], signals: [changed, copiesCleared],
  settings: [hostAddress, signInWith], uses: [processes, secrets, surroundings],
  operations: {
    accountMatch, autoConnect, rotate, clearCopies, copyLink, disconnectGitHub, getAccount, identityGate, keepAttempt, keepCopies,
    linkItem, memberScope, openGitHub, openConnect, readGitHub, retryConnection, settleAttempt,
  },
  points: [gitHubConsumers, gitHubEntry],
  gives: [
    accountPart, connectGitHub,
    give(gitHubConsumers, { id: "forge.consumer-hub", feature: "auth.github-consumers", data: {} }),
    give(gitHubEntry, { id: "forge.entry", feature: "auth.github-secret", data: {} }),
    github,
    give(items, { id: "forge.item", feature: "forge.item", data: details }),
    way("link", openGitHub, { id: "forge.link" }),
    clearPart,
    command(openGitHub, { icon: "github", replaces: ["team/orbit-projects/command/open", "personal/orbit-projects/command/open-projects"] }),
    command(openConnect, { icon: "github" }),
    way("menu", openGitHub, { id: "forge.project", at: "project", icon: "github" }),
    give(ties, { id: "forge.ties", feature: "forge.back-links", data: { kind: "github" } }),
  ],
});
