"use strict";

const { t } = require("../runtime/i18n");
const { REPO_RE } = require("./entities");

const ITEM_URL_RE = /https?:\/\/([A-Za-z0-9.-]+(?::\d+)?)\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/(?:pull|pulls|issues)\/(\d{1,9})(?=$|[^0-9])/gi;
const LINKED_TASKS_REUSE_MS = 60000;

const cleanPath = v => {
  const raw = String(v || "").replace(/\\/g, "/").trim().replace(/^\/+|\/+$/g, "");
  return raw && !/[\x00-\x1f]/.test(raw) && raw.split("/").every(p => p && p !== "." && p !== ".." && !p.startsWith(".")) ? raw : "";
};
const cleanRepo = v => {
  const r = String(v || "").trim().replace(/^https?:\/\/[^/]+\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
  return REPO_RE.test(r) ? r : "";
};
const slugOf = v => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "project";
const normName = v => String(v || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
const isForbidden = (f, list = []) => list.some(r => { const c = cleanPath(r).toLowerCase(); return c && (f.toLowerCase() === c || f.toLowerCase().startsWith(`${c}/`)); });

function folderNotes(app, folder, limit = 2000) {
  const clean = cleanPath(folder);
  if (!clean) return [];
  const { TFile, TFolder, Vault } = require("obsidian");
  const root = app?.vault?.getAbstractFileByPath?.(clean);
  if (root instanceof TFolder && typeof Vault?.recurseChildren === "function") {
    const out = [];
    Vault.recurseChildren(root, f => { if (f instanceof TFile && f.extension === "md" && out.length < limit) out.push(f); });
    return out;
  }
  return (app?.vault?.getMarkdownFiles?.() || []).filter(f => f.path.startsWith(`${clean}/`)).slice(0, limit);
}

async function suggestBindings({ app, existing = {}, forbidden = [], workspaceFile = "", remoteRepos = [] } = {}) {
  const out = [];
  const seen = new Set();
  const boundF = new Set(Object.values(existing || {}).map(p => cleanPath(p?.folder).toLowerCase()).filter(Boolean));
  const add = (folder, repo, source, confidence) => {
    const f = cleanPath(folder);
    const r = cleanRepo(repo);
    const fk = f.toLowerCase();
    const k = `${fk}->${r.toLowerCase()}`;
    if (!f || !r || isForbidden(f, forbidden) || boundF.has(fk) || seen.has(k)) return;
    seen.add(k);
    out.push({ id: slugOf(r.split("/")[1]), name: f.split("/").pop(), folder: f, repo: r, source, confidence });
  };
  const folders = (app?.vault?.getAllLoadedFiles?.() || []).filter(f => Array.isArray(f?.children) && f.path && !isForbidden(f.path, forbidden));
  const adapter = app?.vault?.adapter;
  if (workspaceFile && typeof adapter?.read === "function") {
    try {
      if (typeof adapter.exists !== "function" || (await adapter.exists(workspaceFile))) {
        const ws = JSON.parse(await adapter.read(workspaceFile));
        const org = String(ws?.organization || "").trim();
        const excl = new Set([...(ws?.excluded_repositories || []), ...(ws?.archived_repositories || [])].map(r => String(r).toLowerCase()));
        if (org) {
          for (const rn of new Set([...(ws?.default_repositories || []), ...(ws?.optional_repositories || [])])) {
            if (!rn || excl.has(String(rn).toLowerCase())) continue;
            const aliases = new Set([normName(rn), normName(ws?.local_directories?.[rn] || "")].filter(Boolean));
            for (const f of folders) if (aliases.has(normName(f.name || f.path.split("/").pop()))) add(f.path, `${org}/${rn}`, "workspace", 0.95);
          }
        }
      }
    } catch {}
  }
  if (Array.isArray(remoteRepos) && remoteRepos.length) {
    const byNorm = new Map(remoteRepos.map(cleanRepo).filter(Boolean).map(r => [normName(r.split("/")[1]), r]));
    for (const f of folders) {
      const hit = byNorm.get(normName(f.name || f.path.split("/").pop()));
      if (hit) add(f.path, hit, "github", 0.7);
    }
  }
  return out.sort((a, b) => b.confidence - a.confidence || a.folder.localeCompare(b.folder));
}

function createLinkIndex({ app }) {
  const byPath = new Map();
  const inverted = new Map();
  const detach = fp => {
    for (const ref of byPath.get(fp)?.refs || []) {
      const s = inverted.get(ref);
      s?.delete(fp);
      if (s && !s.size) inverted.delete(ref);
    }
    byPath.delete(fp);
  };
  return {
    async notesFor(folder, repo, number) {
      if (!folder || !repo || !number) return [];
      const files = folderNotes(app, folder);
      const seen = new Set();
      for (const file of files) {
        seen.add(file.path);
        const st = file.stat || {};
        const stamp = Number.isFinite(st.mtime) ? `${st.mtime}:${st.size || 0}` : "";
        if (stamp && byPath.get(file.path)?.stamp === stamp) continue;
        let raw = "";
        try { raw = await app.vault.cachedRead(file); } catch { continue; }
        const refs = new Set([...String(raw).matchAll(ITEM_URL_RE)].map(m => `${m[2].toLowerCase()}/${m[3].toLowerCase()}#${Number(m[4])}`));
        detach(file.path);
        byPath.set(file.path, { stamp, refs });
        for (const r of refs) {
          const s = inverted.get(r) || new Set();
          s.add(file.path);
          inverted.set(r, s);
        }
      }
      const pfx = `${cleanPath(folder)}/`;
      for (const p of [...byPath.keys()]) if (p.startsWith(pfx) && !seen.has(p)) detach(p);
      const hits = inverted.get(`${String(repo).toLowerCase()}#${number}`);
      if (!hits?.size) return [];
      const byFile = new Map(files.map(f => [f.path, f]));
      return [...hits].map(p => byFile.get(p)).filter(Boolean)
        .map(f => ({ path: f.path, title: f.basename || f.path.split("/").pop().replace(/\.md$/i, ""), file: f }))
        .sort((a, b) => a.path.localeCompare(b.path));
    },
    forget(fp) { if (fp) detach(fp); else { byPath.clear(); inverted.clear(); } },
  };
}

function createLinks({ plugin, now = () => Date.now(), identityError = () => "Sign in first." }) {
  const index = createLinkIndex({ app: plugin.app });
  const taskCache = new Map();
  const idReq = () => {
    const api = !plugin.identityPending?.() ? plugin.identity?.() : null;
    return typeof api?.request === "function" ? api.request.bind(api) : null;
  };
  const urlOf = item => {
    const u = String(item?.url || item?.html_url || "");
    ITEM_URL_RE.lastIndex = 0;
    const ok = /^https:\/\//i.test(u) && ITEM_URL_RE.test(u);
    ITEM_URL_RE.lastIndex = 0;
    return ok ? u : "";
  };

  async function tasksFor(repo, number, { fresh = false } = {}) {
    const req = idReq();
    if (!req) return [];
    const ref = `${repo}#${number}`;
    const key = ref.toLowerCase();
    const cached = taskCache.get(key);
    if (!fresh && cached && now() - cached.at < LINKED_TASKS_REUSE_MS) return cached.tasks;
    const pat = new RegExp(`(?:^|[^A-Za-z0-9._/-])${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9])`, "i");
    const ans = await req({ operation: "workspace.query", text: ref });
    const rows = Array.isArray(ans) ? ans : Array.isArray(ans?.records) ? ans.records : [];
    const tasks = rows
      .filter(r => pat.test(String(r?.values?.title ?? r?.title ?? "")))
      .slice(0, 20)
      .map(r => ({
        id: String(r.id || ""),
        title: String(r.values?.title ?? r.title ?? ""),
        status: String(r.values?.status ?? r.status ?? ""),
        path: String(r.source?.path || ""),
      }));
    taskCache.set(key, { at: now(), tasks });
    return tasks;
  }

  return {
    tasksFor,
    async notesFor(project, item) {
      const m = /\/([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100})\/(?:pull|pulls|issues)\/(\d+)/i.exec(urlOf(item));
      const repo = m ? m[1] : project?.repo;
      const num = m ? Number(m[2]) : Number(item?.number || 0);
      return project?.folder && repo && num ? (await index.notesFor(project.folder, repo, num)).slice(0, 50) : [];
    },
    async createTask(project, item) {
      const req = idReq();
      if (!req || !plugin.canCreateTask?.()) throw new Error(identityError());
      const n = Number(item?.number);
      if (!Number.isInteger(n) || n < 1) throw new Error(t("Unknown action."));
      const ref = `${project.repo}#${n}`;
      const existing = await tasksFor(project.repo, n, { fresh: true });
      if (existing.length) return { created: false, task: existing[0] };
      const url = urlOf(item);
      const kind = item?.kind === "pull" || item?.kind === "issue" ? item.kind : (item?.pull_request || item?.head || /\/pull\/\d+$/.test(url) ? "pull" : "issue");
      const title = (kind === "pull" ? t("Review {ref}", { ref }) : t("Follow up {ref}", { ref })).slice(0, 1024);
      const task = await req({ operation: "task.create", values: { title, description: url ? `[${ref}](${url} "card")` : ref, project: project.name } });
      taskCache.delete(ref.toLowerCase());
      return { created: true, task };
    },
    forget(fp) { if (typeof fp === "string") index.forget(fp); },
    clear() { taskCache.clear(); index.forget(); },
  };
}

module.exports = {
  REPO_PATTERN: REPO_RE, LINKED_TASKS_REUSE_MS, cleanPath, cleanRepo, slugOf,
  folderNotes, suggestBindings, createLinkIndex, createLinks,
};
