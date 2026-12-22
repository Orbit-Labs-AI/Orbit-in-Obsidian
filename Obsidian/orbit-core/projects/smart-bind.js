"use strict";

const { t } = require("../runtime/i18n");
const { cacheAge } = require("../runtime/cache-age");
const { REPO_RE, itemKey } = require("./entities");
const { GITHUB_WEB, webBase, webUrl } = require("./web-origin");

const ITEM_URL_RE = /https?:\/\/([A-Za-z0-9.-]+(?::\d+)?)\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/(?:pull|pulls|issues)\/(\d{1,9})(?=$|[^0-9])/gi;
const LINK_SCAN_ATTEMPTS = 5;
const LINKED_TASKS_REUSE_MS = 60000;
const linkKey = (origin, repo, number) => `${origin}/${itemKey(repo, number)}`;
function itemAddress(match) {
  const origin = match && webUrl(match[0])?.origin;
  return origin ? { origin, repo: `${match[2]}/${match[3]}`, number: Number(match[4]) } : null;
}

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

function folderNotes(app, folder, limit = 2000, accept = () => true) {
  const clean = cleanPath(folder);
  if (!clean) return [];
  const { TFile, TFolder, Vault } = require("obsidian");
  const root = app?.vault?.getAbstractFileByPath?.(clean);
  if (root instanceof TFolder && typeof Vault?.recurseChildren === "function") {
    const out = [];
    Vault.recurseChildren(root, f => { if (f instanceof TFile && f.extension === "md" && out.length < limit && accept(f)) out.push(f); });
    return out;
  }
  return (app?.vault?.getMarkdownFiles?.() || []).filter(f => f.path.startsWith(`${clean}/`) && accept(f)).slice(0, limit);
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
  const arr = v => (Array.isArray(v) ? v : []);
  if (workspaceFile && typeof adapter?.read === "function") {
    try {
      if (typeof adapter.exists !== "function" || (await adapter.exists(workspaceFile))) {
        const ws = JSON.parse(await adapter.read(workspaceFile));
        const org = String(ws?.organization || "").trim();
        const excl = new Set([
          ...arr(ws?.excluded_repositories),
          ...arr(ws?.archived_repositories),
          ...arr(ws?.inactive_repositories),
        ].map(r => String(r).toLowerCase()));
        if (org) {
          for (const rn of new Set([...arr(ws?.default_repositories), ...arr(ws?.optional_repositories)])) {
            if (!rn || excl.has(String(rn).toLowerCase())) continue;
            const rawAlias = ws?.local_directory_aliases?.[rn];
            const extraAliases = Array.isArray(rawAlias) ? rawAlias : rawAlias ? [rawAlias] : [];
            const aliases = new Set([
              normName(rn),
              normName(ws?.local_directories?.[rn] || ""),
              ...extraAliases.map(normName),
            ].filter(Boolean));
            if (!aliases.size) continue;
            for (const f of folders) {
              const fn = normName(f.name || f.path.split("/").pop());
              if (fn && aliases.has(fn)) add(f.path, `${org}/${rn}`, "workspace", 0.95);
            }
          }
        }
      }
    } catch {}
  }
  if (Array.isArray(remoteRepos) && remoteRepos.length) {
    const byNorm = new Map();
    for (const raw of remoteRepos) {
      const r = cleanRepo(raw);
      const k = r ? normName(r.split("/")[1]) : "";
      if (k && !byNorm.has(k)) byNorm.set(k, r);
    }
    for (const f of folders) {
      const fn = normName(f.name || f.path.split("/").pop());
      const hit = fn ? byNorm.get(fn) : null;
      if (hit) add(f.path, hit, "github", 0.7);
    }
  }
  return out.sort((a, b) => b.confidence - a.confidence || a.folder.localeCompare(b.folder));
}

function createLinkIndex({ app, now = () => Date.now(), scanTtlMs = 5000 }) {
  const byPath = new Map();
  const inverted = new Map();
  let scanned = new Map();
  const detach = fp => {
    for (const ref of byPath.get(fp)?.refs || []) {
      const s = inverted.get(ref);
      s?.delete(fp);
      if (s && !s.size) inverted.delete(ref);
    }
    byPath.delete(fp);
  };
  const stampOf = file => Number.isFinite(file.stat?.mtime) ? `${file.stat.mtime}:${file.stat.size || 0}` : "";
  async function scanFolder(folder, key, scan) {
    const files = folderNotes(app, folder);
    const seen = new Set();
    for (const file of files) {
      const path = file.path;
      seen.add(path);
      const stamp = stampOf(file);
      const cur = byPath.get(path);
      if (stamp && cur?.stamp === stamp) { cur.file = file; continue; }
      let raw;
      try { raw = await app.vault.cachedRead(file); } catch { raw = null; }
      if (scanned.get(key) !== scan) return;
      if (path !== file.path || stamp !== stampOf(file)) { scanned.delete(key); return; }
      if (raw === null) continue;
      const refs = new Set();
      for (const match of String(raw).matchAll(ITEM_URL_RE)) {
        const ref = itemAddress(match);
        if (ref) refs.add(linkKey(ref.origin, ref.repo, ref.number));
      }
      detach(path);
      byPath.set(path, { stamp, refs, file });
      for (const r of refs) {
        const s = inverted.get(r) || new Set();
        s.add(path);
        inverted.set(r, s);
      }
    }
    const prefix = `${key}/`;
    for (const p of [...byPath.keys()]) if (p.toLowerCase().startsWith(prefix) && !seen.has(p)) detach(p);
    scan.at = now();
  }
  function currentScan(folder, key) {
    const current = scanned.get(key);
    if (current && (current.at === null || cacheAge(current.at, now()) < scanTtlMs)) return current;
    const scan = { at: null };
    scanned.set(key, scan);
    scan.work = scanFolder(folder, key, scan).catch(error => {
      if (scanned.get(key) === scan) scanned.delete(key);
      throw error;
    });
    return scan;
  }
  return {
    async notesFor(folder, repo, number, origin = GITHUB_WEB) {
      if (!folder || !repo || !number) return [];
      const clean = cleanPath(folder);
      const fKey = clean.toLowerCase();
      if (!fKey) return [];
      const session = scanned;
      for (let attempt = 0; attempt < LINK_SCAN_ATTEMPTS; attempt++) {
        const scan = currentScan(clean, fKey);
        await scan.work;
        if (scanned !== session) return [];
        if (scanned.get(fKey) === scan) break;
      }
      const hits = inverted.get(linkKey(origin, repo, number));
      if (!hits?.size) return [];
      const pfx = `${fKey}/`;
      const out = [];
      for (const p of hits) {
        if (!p.toLowerCase().startsWith(pfx)) continue;
        const file = byPath.get(p)?.file;
        if (file) out.push({ path: file.path, title: file.basename || file.path.split("/").pop().replace(/\.md$/i, ""), file });
      }
      return out.sort((a, b) => a.path.localeCompare(b.path));
    },
    forget(fp) {
      if (!fp) { byPath.clear(); inverted.clear(); scanned = new Map(); return; }
      detach(fp);
      const c = cleanPath(fp);
      if (!c) return;
      const cLow = c.toLowerCase();
      const pfx = `${cLow}/`;
      for (const k of [...byPath.keys()]) if (k.toLowerCase().startsWith(pfx)) detach(k);
      for (const fKey of [...scanned.keys()]) {
        if (cLow === fKey || cLow.startsWith(`${fKey}/`) || fKey.startsWith(pfx)) scanned.delete(fKey);
      }
    },
  };
}

function createLinks({ plugin, now = () => Date.now(), identityError = () => "Sign in first." }) {
  const index = createLinkIndex({ app: plugin.app, now });
  const taskCache = new Map();
  const creating = new Map();
  const taskKey = ref => JSON.stringify([plugin.sessionKey?.() ?? plugin.actor?.(), ref.toLowerCase()]);
  const taskOf = r => ({
    id: String(r.id || ""),
    title: String(r.values?.title ?? r.title ?? ""),
    status: String(r.values?.status ?? r.status ?? ""),
    path: String(r.source?.path || ""),
  });
  const idReq = () => {
    const api = !plugin.identityPending?.() ? plugin.identity?.() : null;
    return typeof api?.request === "function" ? api.request.bind(api) : null;
  };
  const addressOf = item => {
    const url = String(item?.url || item?.html_url || "");
    const match = /^https:\/\//i.test(url) && url.matchAll(ITEM_URL_RE).next().value;
    const ref = match?.index === 0 && itemAddress(match);
    return ref ? { ...ref, url } : null;
  };

  async function tasksFor(repo, number, { fresh = false } = {}) {
    const req = idReq();
    if (!req) return [];
    const ref = `${repo}#${number}`;
    const key = taskKey(ref);
    const cached = taskCache.get(key);
    if (!fresh && cached && !cached.pending && cacheAge(cached.at, now()) < LINKED_TASKS_REUSE_MS) return cached.tasks;
    const pat = new RegExp(`(?:^|[^A-Za-z0-9._/-])${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9])`, "i");
    const ans = await req({ operation: "workspace.query", text: ref });
    const rows = Array.isArray(ans) ? ans : ans?.records;
    if (key !== taskKey(ref) || !Array.isArray(rows)) throw new Error(t("Could not check for an existing task; no task was created."));
    const tasks = rows
      .filter(r => r?.nativeKind !== "mention" && r?.nativeKind !== "request" && pat.test(String(r?.values?.title ?? r?.title ?? "")))
      .slice(0, 20)
      .map(taskOf);
    const recent = taskCache.get(key);
    const at = now();
    if (!tasks.length && recent?.pending) {
      if (recent.at > at) recent.at = at;
      if (cacheAge(recent.at, at) < LINKED_TASKS_REUSE_MS) return recent.tasks;
    }
    taskCache.set(key, { at, tasks });
    return tasks;
  }

  async function findOrCreate(project, item, n, ref, key) {
    const existing = await tasksFor(project.repo, n, { fresh: true });
    const req = idReq();
    if (key !== taskKey(ref) || !req || !plugin.canCreateTask?.()) throw new Error(t("Could not check for an existing task; no task was created."));
    if (existing.length) return { created: false, task: existing[0] };
    const url = addressOf(item)?.url || "";
    const kind = item?.kind === "pull" || item?.kind === "issue" ? item.kind : (item?.pull_request || item?.head || /\/pull\/\d+$/.test(url) ? "pull" : "issue");
    const title = (kind === "pull" ? t("Review {ref}", { ref }) : t("Follow up {ref}", { ref })).slice(0, 1024);
    const task = await req({ operation: "task.create", values: { title, description: url ? `[${ref}](${url} "card")` : ref, project: project.name } });
    if (key === taskKey(ref)) {
      let pending = true;
      try { pending = plugin.identity()?.workspace?.has?.(task.id) !== true; } catch {}
      taskCache.set(key, { at: now(), tasks: [taskOf(task)], pending });
    }
    return { created: true, task };
  }

  return {
    tasksFor,
    async notesFor(project, item) {
      const ref = addressOf(item);
      const origin = plugin.settings?.apiBase ? webBase(plugin.settings.apiBase) : ref?.origin || GITHUB_WEB;
      if (ref && ref.origin !== origin) return [];
      const repo = ref?.repo || project?.repo;
      const num = ref?.number || Number(item?.number || 0);
      return project?.folder && repo && num ? (await index.notesFor(project.folder, repo, num, origin)).slice(0, 50) : [];
    },
    async createTask(project, item) {
      const req = idReq();
      if (!req || !plugin.canCreateTask?.()) throw new Error(identityError());
      const n = Number(item?.number);
      if (!Number.isInteger(n) || n < 1) throw new Error(t("Unknown action."));
      const ref = `${project.repo}#${n}`;
      const key = taskKey(ref);
      const pending = creating.get(key);
      if (pending) return { created: false, task: (await pending).task };
      const job = findOrCreate(project, item, n, ref, key);
      creating.set(key, job);
      try { return await job; } finally { creating.delete(key); }
    },
    forget(fp) { if (typeof fp === "string") index.forget(fp); },
    clear() { taskCache.clear(); index.forget(); },
  };
}

module.exports = {
  REPO_PATTERN: REPO_RE, LINKED_TASKS_REUSE_MS, cleanPath, cleanRepo, slugOf,
  folderNotes, suggestBindings, createLinkIndex, createLinks,
};
