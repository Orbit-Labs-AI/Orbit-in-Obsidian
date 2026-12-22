"use strict";

const { cacheAge } = require("../runtime/cache-age");
const { viewSnapshot } = require("../storage/view-snapshot");
const entities = require("./entities");
const { conditional, incomplete, readPages } = require("./pages");

const { REPO_RE, repoKey, sameValue } = entities;
const PAGE_SIZE = 100;
const REPO_STATE_REUSE_MS = 120000;
const SHA_RE = /^[0-9a-f]{40}$/;

const dedupe = (m, k, fn) => {
  if (m.has(k)) return m.get(k);
  const p = Promise.resolve().then(() => fn(() => m.get(k) === p)).finally(() => {
    if (m.get(k) === p) m.delete(k);
  });
  m.set(k, p);
  return p;
};

async function readChecks(gh, repo, sha, { previous, fresh } = {}) {
  const base = `${gh.repoPath(repo)}/commits/${sha}`;
  const read = async (path, field, slim) => {
    const answer = await readPages(gh.conditional, gh.url(`${base}/${path}`, { per_page: PAGE_SIZE }), {
      maxPages: 10, field, slim, previous, fresh,
    });
    if (answer.total !== null && answer.total !== answer.rows.length) throw incomplete();
    return answer;
  };
  const [runs, statuses] = await Promise.all([
    read("check-runs", "check_runs", entities.slimCheckRun),
    read("status", "statuses", entities.slimStatus),
  ]);
  return { runs: [...runs.rows, ...statuses.rows], pages: [...runs.pages, ...statuses.pages] };
}

function createRepoStates({ plugin, now = () => Date.now() }) {
  let account = null;
  let snap = null;
  let model = { repos: {}, validators: {} };
  const running = new Map();
  const touched = new Map();
  const objOf = v => (v && typeof v === "object" && !Array.isArray(v) ? { ...v } : {});
  const norm = s => ({ ...s, fetchedAt: 0, head: { ...s.head, checks: s.head?.checks ? { ...s.head.checks, at: 0 } : null } });

  function sync() {
    const next = plugin.data.account();
    if (next === account) return;
    snap?.dispose();
    account = next;
    snap = next ? viewSnapshot(plugin.app, { plugin: "orbit-projects", view: "repos", account: next, version: 1 }) : null;
    const stored = snap?.read()?.model;
    model = { repos: objOf(stored?.repos), validators: objOf(stored?.validators) };
  }

  const get = repo => (REPO_RE.test(String(repo || "")) ? (sync(), model.repos[repoKey(repo)] || null) : null);

  async function cond(gh, url, fn) {
    const st = model.validators[url];
    const ans = await conditional(gh.conditional, url, st?.value ? st : null);
    if (ans.status === 304) return st.value;
    const val = fn(ans.body);
    if (ans.etag) model.validators[url] = { etag: ans.etag, value: val };
    else delete model.validators[url];
    return val;
  }

  const load = (repo, { background = false } = {}) => (!REPO_RE.test(String(repo || "")) ? Promise.resolve(null) : dedupe(running, repoKey(repo), async () => {
    const key = repoKey(repo);
    sync();
    touched.set(key, String(repo));
    const gh = await plugin.data.client({ background, group: `branch:${repo}` });
    if (!gh) return get(repo);
    const loadedFor = account;
    const base = gh.repoPath(repo);
    const info = await cond(gh, gh.url(base), b => ({
      defaultBranch: String(b?.default_branch || ""),
      private: Boolean(b?.private),
      pushedAt: String(b?.pushed_at || "") || null,
    }));
    const branch = info.defaultBranch || "main";
    const head = await cond(gh, gh.url(`${base}/branches/${branch.split("/").map(encodeURIComponent).join("/")}`), b => ({
      sha: String(b?.commit?.sha || ""),
      at: String(b?.commit?.commit?.committer?.date || b?.commit?.commit?.author?.date || "") || null,
    }));
    let checks = null, pages = [];
    if (SHA_RE.test(head.sha)) {
      try {
        const answer = await readChecks(gh, repo, head.sha, { previous: url => model.validators[url] });
        checks = entities.checksSummary(answer.runs, head.sha, now());
        pages = answer.pages;
      } catch (error) {
        if (error?.code !== "incomplete") throw error;
        checks = { ...entities.checksSummary([], head.sha, now()), incomplete: true };
      }
    }
    if (account !== loadedFor) return get(repo);
    for (const page of pages) model.validators[page.url] = { ...page, repo: key };
    const state = { repo: String(repo), defaultBranch: branch, private: info.private, pushedAt: info.pushedAt, head: { ...head, checks }, fetchedAt: now() };
    const prev = model.repos[key];
    model.repos[key] = state;
    const ks = Object.keys(model.repos).sort((a, b) => (model.repos[b]?.fetchedAt || 0) - (model.repos[a]?.fetchedAt || 0));
    for (const k of ks.slice(50)) delete model.repos[k];
    const kept = new Set(Object.keys(model.repos));
    for (const u of Object.keys(model.validators)) {
      const m = /\/repos\/([^/]+)\/([^/?]+)/.exec(u);
      const rk = model.validators[u]?.repo || (m ? `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`.toLowerCase() : "");
      const cm = /\/commits\/([0-9a-f]{40})\//i.exec(u);
      if (!rk || !kept.has(rk) || (cm && cm[1].toLowerCase() !== String(model.repos[rk]?.head?.sha || "").toLowerCase())) {
        delete model.validators[u];
      }
    }
    snap?.write(model);
    if (!prev || !sameValue(norm(prev), norm(state))) plugin.changed("repos", [key]);
    return state;
  }));

  return {
    get,
    load,
    revalidate: repo => (typeof plugin.hasOpenView === "function" && !plugin.hasOpenView()
      ? Promise.resolve([])
      : Promise.allSettled(
        [...touched]
          .filter(([k]) => (!repo || k === repoKey(repo)) && cacheAge(model.repos[k]?.fetchedAt, now()) >= REPO_STATE_REUSE_MS)
          .map(([k, orig]) => load(model.repos[k]?.repo || orig, { background: true }))
      )),
    clear() {
      sync();
      model = { repos: {}, validators: {} };
      touched.clear();
      snap?.clear();
    },
    dispose() {
      snap?.dispose();
      snap = null;
    },
  };
}

module.exports = { PAGE_SIZE, REPO_STATE_REUSE_MS, SHA_RE, createRepoStates, dedupe, readChecks };
