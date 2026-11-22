"use strict";

const { t } = require("../../orbit-core/runtime/i18n");

const LINKED_TASKS_REUSE_MS = 60 * 1000;
const MAX_LINKED_TASKS = 20;
const MAX_LINKED_NOTES = 50;
const MAX_SCANNED_NOTES = 2000;
const MAX_TASK_TITLE_LENGTH = 1024;
const ITEM_URL_PATTERN = /https?:\/\/([A-Za-z0-9.-]+(?::\d+)?)\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/(?:pull|pulls|issues)\/(\d+)(?![0-9])/gi;

const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const itemRef = (repo, number) => `${repo}#${number}`;

function addressOf(url) {
  ITEM_URL_PATTERN.lastIndex = 0;
  const match = ITEM_URL_PATTERN.exec(String(url || ""));
  ITEM_URL_PATTERN.lastIndex = 0;
  return match ? `${match[1]}/${match[2]}/${match[3]}#${match[4]}`.toLowerCase() : "";
}

function addressesIn(text) {
  const found = new Set();
  for (const match of String(text || "").matchAll(ITEM_URL_PATTERN)) found.add(`${match[1]}/${match[2]}/${match[3]}#${match[4]}`.toLowerCase());
  return found;
}

function refPattern(ref) {
  return new RegExp(`(?:^|[^A-Za-z0-9._/-])${escapeRegExp(ref)}(?![0-9])`, "i");
}

function itemKindOf(item) {
  if (item?.kind === "pull" || item?.kind === "issue") return item.kind;
  return item?.pull_request || item?.head || /\/pull\/\d+$/.test(String(item?.html_url || item?.url || "")) ? "pull" : "issue";
}

function itemUrlOf(item) {
  const url = String(item?.url || item?.html_url || "");
  return /^https:\/\//i.test(url) && addressOf(url) ? url : "";
}

function taskTitleOf(kind, ref) {
  return (kind === "pull" ? t("Review {ref}", { ref }) : t("Follow up {ref}", { ref })).slice(0, MAX_TASK_TITLE_LENGTH);
}

function taskDescriptionOf(ref, url) {
  return url ? `[${ref}](${url} "card")` : ref;
}

function recordsOf(answer) {
  if (Array.isArray(answer)) return answer;
  if (Array.isArray(answer?.records)) return answer.records;
  return [];
}

function createLinks({ plugin, now = () => Date.now() }) {
  const taskCache = new Map();
  const noteMemo = new Map();

  function identityRequest() {
    if (plugin.identityPending()) return null;
    const api = plugin.identity();
    return typeof api?.request === "function" ? api.request.bind(api) : null;
  }

  async function tasksFor(repo, number, { fresh = false } = {}) {
    const request = identityRequest();
    if (!request) return [];
    const ref = itemRef(repo, number), key = ref.toLowerCase();
    const cached = taskCache.get(key);
    if (!fresh && cached && now() - cached.at < LINKED_TASKS_REUSE_MS) return cached.tasks;
    const pattern = refPattern(ref);
    const tasks = recordsOf(await request({ operation: "workspace.query", text: ref }))
      .filter(record => pattern.test(String(record?.values?.title ?? record?.title ?? "")))
      .slice(0, MAX_LINKED_TASKS)
      .map(record => ({ id: String(record.id || ""), title: String(record.values?.title ?? record.title ?? ""), status: String(record.values?.status ?? record.status ?? ""), path: String(record.source?.path || "") }));
    taskCache.set(key, { at: now(), tasks });
    return tasks;
  }

  async function notesFor(project, item) {
    const address = addressOf(itemUrlOf(item));
    if (!address || !project?.folder) return [];
    const { TFile, TFolder, Vault } = require("obsidian");
    const folder = plugin.app.vault.getAbstractFileByPath(project.folder);
    if (!(folder instanceof TFolder)) return [];
    const files = [];
    Vault.recurseChildren(folder, file => { if (file instanceof TFile && file.extension === "md" && files.length < MAX_SCANNED_NOTES) files.push(file); });
    const seen = new Set(), found = [];
    for (const file of files) {
      seen.add(file.path);
      const stat = file.stat || {};
      let memo = noteMemo.get(file.path);
      if (!memo || memo.mtime !== stat.mtime || memo.size !== stat.size || !Number.isFinite(stat.mtime)) {
        let text = "";
        try { text = await plugin.app.vault.cachedRead(file); } catch { text = ""; }
        memo = { mtime: stat.mtime, size: stat.size, addresses: addressesIn(text) };
        noteMemo.set(file.path, memo);
      }
      if (memo.addresses.has(address) && found.length < MAX_LINKED_NOTES) found.push({ path: file.path, title: file.basename });
    }
    const prefix = `${project.folder}/`;
    for (const path of [...noteMemo.keys()]) if (path.startsWith(prefix) && !seen.has(path)) noteMemo.delete(path);
    return found;
  }

  async function createTask(project, item) {
    const request = identityRequest();
    if (!request || !plugin.canCreateTask()) throw new Error(t("Enable Orbit Identity first: it says who you are in the vault."));
    const number = Number(item?.number);
    if (!Number.isInteger(number) || number < 1) throw new Error(t("Unknown action."));
    const ref = itemRef(project.repo, number);
    const existing = await tasksFor(project.repo, number, { fresh: true });
    if (existing.length) return { created: false, task: existing[0] };
    const task = await request({ operation: "task.create", values: { title: taskTitleOf(itemKindOf(item), ref), description: taskDescriptionOf(ref, itemUrlOf(item)), project: project.name } });
    taskCache.delete(ref.toLowerCase());
    return { created: true, task };
  }

  return {
    tasksFor,
    notesFor,
    createTask,
    forget(path) { if (typeof path === "string") noteMemo.delete(path); },
    clear() { taskCache.clear(); noteMemo.clear(); },
  };
}

module.exports = {
  LINKED_TASKS_REUSE_MS,
  MAX_LINKED_TASKS,
  MAX_LINKED_NOTES,
  MAX_SCANNED_NOTES,
  itemRef,
  addressOf,
  addressesIn,
  taskTitleOf,
  taskDescriptionOf,
  createLinks,
};
