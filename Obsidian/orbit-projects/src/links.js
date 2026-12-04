"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { createLinkIndex } = require("../../orbit-core/projects/smart-bind");

const LINKED_TASKS_REUSE_MS = 60 * 1000, MAX_LINKED_TASKS = 20, MAX_LINKED_NOTES = 50, MAX_SCANNED_NOTES = 2000;
const ITEM_URL_RE = /https?:\/\/([A-Za-z0-9.-]+(?::\d+)?)\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/(?:pull|pulls|issues)\/(\d+)(?![0-9])/gi;
const escRe = v => String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const itemRef = (repo, n) => `${repo}#${n}`;
const addressOf = url => { ITEM_URL_RE.lastIndex = 0; const m = ITEM_URL_RE.exec(String(url || "")); ITEM_URL_RE.lastIndex = 0; return m ? `${m[1]}/${m[2]}/${m[3]}#${m[4]}`.toLowerCase() : ""; };
const addressesIn = text => new Set([...String(text || "").matchAll(ITEM_URL_RE)].map(m => `${m[1]}/${m[2]}/${m[3]}#${m[4]}`.toLowerCase()));
const itemUrlOf = item => { const u = String(item?.url || item?.html_url || ""); return /^https:\/\//i.test(u) && addressOf(u) ? u : ""; };
const taskTitleOf = (kind, ref) => (kind === "pull" ? t("Review {ref}", { ref }) : t("Follow up {ref}", { ref })).slice(0, 1024);
const taskDescriptionOf = (ref, url) => (url ? `[${ref}](${url} "card")` : ref);

function createLinks({ plugin, now = () => Date.now() }) {
  const index = createLinkIndex({ app: plugin.app }), taskCache = new Map();
  const idReq = () => { if (plugin.identityPending?.()) return null; const api = plugin.identity?.(); return typeof api?.request === "function" ? api.request.bind(api) : null; };

  async function tasksFor(repo, number, { fresh = false } = {}) {
    const req = idReq();
    if (!req) return [];
    const ref = itemRef(repo, number), key = ref.toLowerCase(), cached = taskCache.get(key);
    if (!fresh && cached && now() - cached.at < LINKED_TASKS_REUSE_MS) return cached.tasks;
    const pat = new RegExp(`(?:^|[^A-Za-z0-9._/-])${escRe(ref)}(?![0-9])`, "i");
    const ans = await req({ operation: "workspace.query", text: ref });
    const rows = Array.isArray(ans) ? ans : Array.isArray(ans?.records) ? ans.records : [];
    const tasks = rows.filter(r => pat.test(String(r?.values?.title ?? r?.title ?? ""))).slice(0, MAX_LINKED_TASKS)
      .map(r => ({ id: String(r.id || ""), title: String(r.values?.title ?? r.title ?? ""), status: String(r.values?.status ?? r.status ?? ""), path: String(r.source?.path || "") }));
    taskCache.set(key, { at: now(), tasks });
    return tasks;
  }

  return {
    tasksFor,
    async notesFor(project, item) {
      const m = /\/([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100})\/(?:pull|pulls|issues)\/(\d+)/i.exec(itemUrlOf(item));
      const repo = m ? m[1] : project?.repo, num = m ? Number(m[2]) : Number(item?.number || 0);
      return project?.folder && repo && num ? (await index.notesFor(project.folder, repo, num)).slice(0, MAX_LINKED_NOTES) : [];
    },
    async createTask(project, item) {
      const req = idReq();
      if (!req || !plugin.canCreateTask?.()) throw new Error(t("Enable Orbit Identity first: it says who you are in the vault."));
      const n = Number(item?.number);
      if (!Number.isInteger(n) || n < 1) throw new Error(t("Unknown action."));
      const ref = itemRef(project.repo, n), existing = await tasksFor(project.repo, n, { fresh: true });
      if (existing.length) return { created: false, task: existing[0] };
      const kind = item?.kind === "pull" || item?.kind === "issue" ? item.kind : (item?.pull_request || item?.head || /\/pull\/\d+$/.test(String(item?.html_url || item?.url || "")) ? "pull" : "issue");
      const task = await req({ operation: "task.create", values: { title: taskTitleOf(kind, ref), description: taskDescriptionOf(ref, itemUrlOf(item)), project: project.name } });
      taskCache.delete(ref.toLowerCase());
      return { created: true, task };
    },
    forget(fp) { if (typeof fp === "string") index.forget(fp); },
    clear() { taskCache.clear(); index.forget(); },
  };
}

module.exports = { LINKED_TASKS_REUSE_MS, MAX_LINKED_TASKS, MAX_LINKED_NOTES, MAX_SCANNED_NOTES, itemRef, addressOf, addressesIn, taskTitleOf, taskDescriptionOf, createLinks };
