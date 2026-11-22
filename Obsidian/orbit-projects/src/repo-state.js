"use strict";

const { viewSnapshot } = require("../../orbit-core/storage/view-snapshot");
const { checksSummary, slimCheckRun, slimStatus, repoKey } = require("./data/entities");

const REPO_STATE_VERSION = 1;
const REPO_STATE_REUSE_MS = 2 * 60 * 1000;
const MAX_REPO_STATES = 50;
const REPO_CHECK_RUNS_PER_PAGE = 100;
const REPO_STATE_RATE_RESERVE = 50;
const REPO_PATTERN = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const SHA_PATTERN = /^[0-9a-f]{40}$/;

const plainObject = value => (value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {});
const branchPath = branch => String(branch).split("/").map(encodeURIComponent).join("/");
const stateSignature = state => JSON.stringify({ ...state, fetchedAt: 0, head: { ...state.head, checks: state.head?.checks ? { ...state.head.checks, at: 0 } : null } });
const sameState = (a, b) => stateSignature(a) === stateSignature(b);

function createRepoStates({ plugin, now = () => Date.now() }) {
  let account = null;
  let snapshot = null;
  let model = { repos: {}, validators: {} };
  const running = new Map();
  const touched = new Set();

  function sync() {
    const next = plugin.data.account();
    if (next === account) return;
    snapshot?.dispose();
    account = next;
    snapshot = next ? viewSnapshot(plugin.app, { plugin: "orbit-projects", view: "repos", account: next, version: REPO_STATE_VERSION }) : null;
    const stored = snapshot?.read()?.model;
    model = { repos: plainObject(stored?.repos), validators: plainObject(stored?.validators) };
  }

  function get(repo) {
    if (!REPO_PATTERN.test(String(repo || ""))) return null;
    sync();
    return model.repos[repoKey(repo)] || null;
  }

  function backgroundAllowed() {
    const status = plugin.data.status();
    if (status.offline) return false;
    const core = status.rate?.core;
    return !core || !Number.isFinite(core.remaining) || core.remaining > REPO_STATE_RATE_RESERVE;
  }

  async function conditional(gh, url, transform) {
    const stored = model.validators[url];
    const answer = await gh.conditional(url, { etag: stored?.etag || "" });
    if (answer.status === 304 && stored) return stored.value;
    const value = transform(answer.body);
    if (answer.etag) model.validators[url] = { etag: answer.etag, value };
    else delete model.validators[url];
    return value;
  }

  function prune() {
    const keys = Object.keys(model.repos).sort((a, b) => (model.repos[b]?.fetchedAt || 0) - (model.repos[a]?.fetchedAt || 0));
    for (const key of keys.slice(MAX_REPO_STATES)) delete model.repos[key];
    const kept = new Set(Object.keys(model.repos));
    for (const url of Object.keys(model.validators)) {
      const match = /\/repos\/([^/]+)\/([^/?]+)/.exec(url);
      if (!match || !kept.has(`${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}`.toLowerCase())) delete model.validators[url];
    }
  }

  async function fetchState(gh, repo) {
    const base = gh.repoPath(repo);
    const info = await conditional(gh, gh.url(base), body => ({
      defaultBranch: String(body?.default_branch || ""),
      private: Boolean(body?.private),
      pushedAt: String(body?.pushed_at || "") || null,
    }));
    const branch = info.defaultBranch || "main";
    const head = await conditional(gh, gh.url(`${base}/branches/${branchPath(branch)}`), body => ({
      sha: String(body?.commit?.sha || ""),
      at: String(body?.commit?.commit?.committer?.date || body?.commit?.commit?.author?.date || "") || null,
    }));
    let checks = null;
    if (SHA_PATTERN.test(head.sha)) {
      const [runs, statuses] = await Promise.all([
        conditional(gh, gh.url(`${base}/commits/${head.sha}/check-runs`, { per_page: REPO_CHECK_RUNS_PER_PAGE }), body => (Array.isArray(body?.check_runs) ? body.check_runs : []).map(slimCheckRun).filter(Boolean)),
        conditional(gh, gh.url(`${base}/commits/${head.sha}/status`), body => (Array.isArray(body?.statuses) ? body.statuses : []).map(slimStatus).filter(Boolean)),
      ]);
      checks = checksSummary([...runs, ...statuses], head.sha, now());
    }
    return { repo: String(repo), defaultBranch: branch, private: info.private, pushedAt: info.pushedAt, head: { sha: head.sha, at: head.at, checks }, fetchedAt: now() };
  }

  function load(repo, { background = false } = {}) {
    if (!REPO_PATTERN.test(String(repo || ""))) return Promise.resolve(null);
    const key = repoKey(repo);
    const existing = running.get(key);
    if (existing) return existing;
    const promise = (async () => {
      sync();
      touched.add(key);
      if (background && !backgroundAllowed()) return get(repo);
      const gh = await plugin.data.client();
      if (!gh) return get(repo);
      const loadedFor = account;
      const state = await fetchState(gh, repo);
      if (account !== loadedFor) return get(repo);
      const previous = model.repos[key];
      model.repos[key] = state;
      prune();
      snapshot?.write(model);
      if (!previous || !sameState(previous, state)) plugin.changed("repos", [key]);
      return state;
    })().finally(() => { if (running.get(key) === promise) running.delete(key); });
    running.set(key, promise);
    return promise;
  }

  function revalidate() {
    const due = [...touched].filter(key => now() - (model.repos[key]?.fetchedAt || 0) >= REPO_STATE_REUSE_MS);
    return Promise.allSettled(due.map(key => load(model.repos[key]?.repo || key, { background: true })));
  }

  return {
    get,
    load,
    revalidate,
    clear() {
      sync();
      model = { repos: {}, validators: {} };
      touched.clear();
      snapshot?.clear();
    },
    dispose() {
      snapshot?.dispose();
      snapshot = null;
    },
  };
}

module.exports = { REPO_STATE_VERSION, REPO_STATE_REUSE_MS, MAX_REPO_STATES, REPO_CHECK_RUNS_PER_PAGE, REPO_STATE_RATE_RESERVE, createRepoStates };
