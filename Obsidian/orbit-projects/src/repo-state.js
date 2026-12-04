"use strict";

const { viewSnapshot } = require("../../orbit-core/storage/view-snapshot");
const { checksSummary, slimCheckRun, slimStatus, repoKey, sameValue } = require("../../orbit-core/projects/entities");

const REPO_STATE_VERSION = 1, REPO_STATE_REUSE_MS = 2 * 60 * 1000, MAX_REPO_STATES = 50, REPO_CHECK_RUNS_PER_PAGE = 100, REPO_STATE_RATE_RESERVE = 50;
const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/, SHA_RE = /^[0-9a-f]{40}$/;
const plain = v => (v && typeof v === "object" && !Array.isArray(v) ? { ...v } : {});
const norm = s => ({ ...s, fetchedAt: 0, head: { ...s.head, checks: s.head?.checks ? { ...s.head.checks, at: 0 } : null } });

function createRepoStates({ plugin, now = () => Date.now() }) {
  let account = null, snap = null, model = { repos: {}, validators: {} };
  const running = new Map(), touched = new Map();

  function sync() {
    const next = plugin.data.account();
    if (next === account) return;
    snap?.dispose(); account = next;
    snap = next ? viewSnapshot(plugin.app, { plugin: "orbit-projects", view: "repos", account: next, version: REPO_STATE_VERSION }) : null;
    const stored = snap?.read()?.model;
    model = { repos: plain(stored?.repos), validators: plain(stored?.validators) };
  }

  const get = repo => (REPO_RE.test(String(repo || "")) ? (sync(), model.repos[repoKey(repo)] || null) : null);

  async function cond(gh, url, fn) {
    const st = model.validators[url], ans = await gh.conditional(url, { etag: st?.etag || "" });
    if (ans.status === 304 && st) return st.value;
    const val = fn(ans.body);
    if (ans.etag) model.validators[url] = { etag: ans.etag, value: val }; else delete model.validators[url];
    return val;
  }

  function load(repo, { background = false } = {}) {
    if (!REPO_RE.test(String(repo || ""))) return Promise.resolve(null);
    const key = repoKey(repo);
    if (running.has(key)) return running.get(key);
    const p = (async () => {
      sync(); touched.set(key, String(repo));
      const st = plugin.data.status(), core = st.rate?.core;
      if (background && (st.offline || (core && Number.isFinite(core.remaining) && core.remaining <= REPO_STATE_RATE_RESERVE))) return get(repo);
      const gh = await plugin.data.client();
      if (!gh) return get(repo);
      const loadedFor = account, base = gh.repoPath(repo);
      const info = await cond(gh, gh.url(base), b => ({ defaultBranch: String(b?.default_branch || ""), private: Boolean(b?.private), pushedAt: String(b?.pushed_at || "") || null }));
      const branch = info.defaultBranch || "main";
      const head = await cond(gh, gh.url(`${base}/branches/${branch.split("/").map(encodeURIComponent).join("/")}`), b => ({ sha: String(b?.commit?.sha || ""), at: String(b?.commit?.commit?.committer?.date || b?.commit?.commit?.author?.date || "") || null }));
      let checks = null;
      if (SHA_RE.test(head.sha)) {
        const [runs, statuses] = await Promise.all([
          cond(gh, gh.url(`${base}/commits/${head.sha}/check-runs`, { per_page: REPO_CHECK_RUNS_PER_PAGE }), b => (Array.isArray(b?.check_runs) ? b.check_runs : []).map(slimCheckRun).filter(Boolean)),
          cond(gh, gh.url(`${base}/commits/${head.sha}/status`), b => (Array.isArray(b?.statuses) ? b.statuses : []).map(slimStatus).filter(Boolean)),
        ]);
        checks = checksSummary([...runs, ...statuses], head.sha, now());
      }
      if (account !== loadedFor) return get(repo);
      const state = { repo: String(repo), defaultBranch: branch, private: info.private, pushedAt: info.pushedAt, head: { sha: head.sha, at: head.at, checks }, fetchedAt: now() };
      const prev = model.repos[key];
      model.repos[key] = state;
      const ks = Object.keys(model.repos).sort((a, b) => (model.repos[b]?.fetchedAt || 0) - (model.repos[a]?.fetchedAt || 0));
      for (const k of ks.slice(MAX_REPO_STATES)) delete model.repos[k];
      const kept = new Set(Object.keys(model.repos));
      for (const u of Object.keys(model.validators)) { const m = /\/repos\/([^/]+)\/([^/?]+)/.exec(u); if (!m || !kept.has(`${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`.toLowerCase())) delete model.validators[u]; }
      snap?.write(model);
      if (!prev || !sameValue(norm(prev), norm(state))) plugin.changed("repos", [key]);
      return state;
    })().finally(() => { if (running.get(key) === p) running.delete(key); });
    running.set(key, p);
    return p;
  }

  return {
    get, load,
    revalidate() {
      if (typeof plugin.hasOpenView === "function" && !plugin.hasOpenView()) return Promise.resolve([]);
      return Promise.allSettled([...touched.entries()].filter(([k]) => now() - (model.repos[k]?.fetchedAt || 0) >= REPO_STATE_REUSE_MS).map(([k, orig]) => load(model.repos[k]?.repo || orig, { background: true })));
    },
    clear() { sync(); model = { repos: {}, validators: {} }; touched.clear(); snap?.clear(); },
    dispose() { snap?.dispose(); snap = null; },
  };
}

module.exports = { REPO_STATE_VERSION, REPO_STATE_REUSE_MS, MAX_REPO_STATES, REPO_CHECK_RUNS_PER_PAGE, REPO_STATE_RATE_RESERVE, createRepoStates };
