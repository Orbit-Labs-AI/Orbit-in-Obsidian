"use strict";

const REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const GITHUB_ITEM_URL = /https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/(?:pull|issues)\/(\d{1,9})(?=$|[^0-9])/gi;
const MAX_SCAN_NOTES = 2000;

const cleanPath = v => {
  const raw = String(v || "").replace(/\\/g, "/").trim().replace(/^\/+|\/+$/g, "");
  return raw && !/[\x00-\x1f]/.test(raw) && raw.split("/").every(p => p && p !== "." && p !== ".." && !p.startsWith(".")) ? raw : "";
};
const cleanRepo = v => { const r = String(v || "").trim().replace(/^https?:\/\/[^/]+\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, ""); return REPO_PATTERN.test(r) ? r : ""; };
const slugOf = v => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "project";
const normName = v => String(v || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
const isForbidden = (folder, list = []) => { const l = folder.toLowerCase(); return list.some(r => { const c = cleanPath(r).toLowerCase(); return c && (l === c || l.startsWith(`${c}/`)); }); };

function projectOf(projects, vaultPath) {
  const clean = cleanPath(vaultPath);
  if (!clean) return null;
  const low = clean.toLowerCase();
  let best = null, bestLen = -1;
  const list = Array.isArray(projects) ? projects : Object.entries(projects || {}).map(([id, v]) => ({ id, ...v }));
  for (const p of list) {
    const f = cleanPath(p?.folder).toLowerCase();
    if (f && (low === f || low.startsWith(`${f}/`)) && f.length > bestLen) { best = p; bestLen = f.length; }
  }
  return best;
}

async function suggestBindings({ app, existing = {}, forbidden = [], workspaceFile = "Tools/workspace.json", remoteRepos = [] } = {}) {
  const out = [], seen = new Set();
  const boundF = new Set(Object.values(existing || {}).map(p => cleanPath(p?.folder).toLowerCase()).filter(Boolean));
  const add = (folder, repo, source, confidence) => {
    const f = cleanPath(folder), r = cleanRepo(repo), fk = f.toLowerCase(), rk = r.toLowerCase();
    if (!f || !r || isForbidden(f, forbidden) || boundF.has(fk) || seen.has(`${fk}->${rk}`)) return;
    seen.add(`${fk}->${rk}`);
    out.push({ id: slugOf(r.split("/")[1]), name: f.split("/").pop(), folder: f, repo: r, source, confidence });
  };
  const folders = (app?.vault?.getAllLoadedFiles?.() || []).filter(f => f && Array.isArray(f.children) && f.path && !isForbidden(f.path, forbidden));
  const adapter = app?.vault?.adapter;
  if (workspaceFile && typeof adapter?.read === "function") {
    try {
      if (typeof adapter.exists !== "function" || (await adapter.exists(workspaceFile))) {
        const ws = JSON.parse(await adapter.read(workspaceFile)), org = String(ws?.organization || "").trim();
        const excl = new Set([...(ws?.excluded_repositories || []), ...(ws?.archived_repositories || [])].map(r => String(r).toLowerCase()));
        if (org) {
          for (const repoName of [...new Set([...(ws?.default_repositories || []), ...(ws?.optional_repositories || [])])]) {
            if (!repoName || excl.has(String(repoName).toLowerCase())) continue;
            const aliases = new Set([normName(repoName), normName(ws?.local_directories?.[repoName] || "")].filter(Boolean));
            for (const f of folders) if (aliases.has(normName(f.name || f.path.split("/").pop()))) add(f.path, `${org}/${repoName}`, "workspace", 0.95);
          }
        }
      }
    } catch {}
  }
  if (Array.isArray(remoteRepos) && remoteRepos.length) {
    const byNorm = new Map(remoteRepos.map(cleanRepo).filter(Boolean).map(r => [normName(r.split("/")[1]), r]));
    for (const f of folders) { const hit = byNorm.get(normName(f.name || f.path.split("/").pop())); if (hit) add(f.path, hit, "github", 0.7); }
  }
  return out.sort((a, b) => b.confidence - a.confidence || a.folder.localeCompare(b.folder));
}

function createLinkIndex({ app }) {
  const byPath = new Map(), inverted = new Map();
  const detach = fp => {
    const prev = byPath.get(fp);
    if (!prev) return;
    for (const ref of prev.refs) { const s = inverted.get(ref); if (s) { s.delete(fp); if (!s.size) inverted.delete(ref); } }
    byPath.delete(fp);
  };
  const folderNotes = folder => {
    const clean = cleanPath(folder);
    if (!clean) return [];
    const { TFile, TFolder, Vault } = require("obsidian"), root = app?.vault?.getAbstractFileByPath?.(clean);
    if (root instanceof TFolder && typeof Vault?.recurseChildren === "function") {
      const out = [];
      Vault.recurseChildren(root, f => { if (f instanceof TFile && f.extension === "md" && out.length < MAX_SCAN_NOTES) out.push(f); });
      return out;
    }
    return (app?.vault?.getMarkdownFiles?.() || []).filter(f => f.path.startsWith(`${clean}/`)).slice(0, MAX_SCAN_NOTES);
  };
  return {
    async notesFor(folder, repo, number) {
      if (!folder || !repo || !number) return [];
      const files = folderNotes(folder), seen = new Set();
      for (const file of files) {
        seen.add(file.path);
        const st = file.stat || {}, stamp = Number.isFinite(st.mtime) ? `${st.mtime}:${st.size || 0}` : "", cur = byPath.get(file.path);
        if (stamp && cur && cur.stamp === stamp) continue;
        let raw = "";
        try { raw = await app.vault.cachedRead(file); } catch { continue; }
        const refs = new Set();
        for (const m of String(raw).matchAll(GITHUB_ITEM_URL)) refs.add(`${m[1].toLowerCase()}/${m[2].toLowerCase()}#${Number(m[3])}`);
        detach(file.path);
        byPath.set(file.path, { stamp, refs });
        for (const r of refs) (inverted.get(r) || (inverted.set(r, new Set()), inverted.get(r))).add(file.path);
      }
      const prefix = `${cleanPath(folder)}/`;
      for (const p of [...byPath.keys()]) if (p.startsWith(prefix) && !seen.has(p)) detach(p);
      const hits = inverted.get(`${String(repo).toLowerCase()}#${number}`);
      if (!hits?.size) return [];
      const byFile = new Map(files.map(f => [f.path, f]));
      return [...hits].map(p => byFile.get(p)).filter(Boolean).map(f => ({ path: f.path, title: f.basename || f.path.split("/").pop().replace(/\.md$/i, ""), file: f })).sort((a, b) => a.path.localeCompare(b.path));
    },
    forget(fp) { if (fp) detach(fp); else { byPath.clear(); inverted.clear(); } },
  };
}

module.exports = { REPO_PATTERN, cleanPath, cleanRepo, slugOf, projectOf, suggestBindings, createLinkIndex };
