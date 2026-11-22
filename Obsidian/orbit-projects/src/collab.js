"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { viewSnapshot } = require("../../orbit-core/storage/view-snapshot");

const REVIEW_PROVIDER_ID = "orbit-projects:reviews";
const NEWS_PROVIDER_ID = "orbit-projects:news";
const REVIEW_POLL_INTERVAL_MS = 5 * 60 * 1000;
const REVIEW_POLL_TICK_MS = 60 * 1000;
const NEWS_SNAPSHOT_VERSION = 1;
const NEWS_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_NEWS_ROWS = 50;
const MAX_NEWS_BASELINE = 500;
const MAX_PROVIDED_TITLE_LENGTH = 300;
const NEWS_REASONS = Object.freeze({
  merged: () => t("Your pull request was merged."),
  approved: () => t("Your pull request was approved."),
  changes: () => t("Changes were requested on your pull request."),
  "checks-failed": () => t("Checks failed on your pull request."),
});
const NEWS_EVENT_REASONS = Object.freeze(["items", "cards"]);
const ITEM_KEY_PATTERN = /^([^#\s/]+\/[^#\s/]+)#(\d+)$/;

const lower = value => String(value || "").toLowerCase();
const errorCode = error => (typeof error?.code === "string" ? error.code : error?.name || "error");
const plainObject = value => (value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {});

function notifyApiOf(app) {
  const api = app?.plugins?.plugins?.["orbit-notify"]?.api;
  return api && typeof api.provide === "function" && typeof api.withdraw === "function" ? api : null;
}

function providedTitle(repo, number, title) {
  return `${repo}#${number}${title ? ` ${title}` : ""}`.slice(0, MAX_PROVIDED_TITLE_LENGTH);
}

function pullSignature(entity) {
  const checks = entity.checks && !entity.checks.stale ? entity.checks : null;
  return {
    state: entity.state,
    decision: entity.review ? entity.review.decision ?? null : undefined,
    checks: checks ? checks.state ?? null : undefined,
    sha: checks?.sha || entity.head?.sha || "",
  };
}

function nextBaseline(previous, current, at) {
  return {
    state: current.state,
    decision: current.decision !== undefined ? current.decision : previous?.decision,
    checks: current.checks !== undefined ? current.checks : previous?.checks,
    sha: current.checks !== undefined ? current.sha : previous?.sha || current.sha,
    decisionSeen: Boolean(previous?.decisionSeen || current.decision !== undefined),
    checksSeen: Boolean(previous?.checksSeen || current.checks !== undefined),
    at,
  };
}

const sameBaseline = (a, b) => a.state === b.state && a.decision === b.decision && a.checks === b.checks && a.sha === b.sha
  && a.decisionSeen === b.decisionSeen && a.checksSeen === b.checksSeen;

function pullTransitions(previous, current) {
  if (current.state === "merged") return previous.state === "merged" ? [] : ["merged"];
  const found = [];
  if (previous.decisionSeen && current.decision !== undefined && current.decision !== previous.decision) {
    if (current.decision === "approved") found.push("approved");
    if (current.decision === "changes_requested") found.push("changes");
  }
  if (previous.checksSeen && current.checks === "failure" && !(previous.checks === "failure" && previous.sha === current.sha)) found.push("checks-failed");
  return found;
}

const validNewsRow = row => Boolean(row && typeof row.id === "string" && typeof row.repo === "string" && Number.isInteger(row.number) && NEWS_REASONS[row.kind] && Number.isFinite(row.at));

function createCollab({ plugin, now = () => Date.now(), focused = () => true }) {
  const reviewListeners = new Set();
  const newsListeners = new Set();
  let providedTo = null;
  let lastPollAt = 0;
  let polling = null;
  let newsAccount = null;
  let newsSnapshot = null;
  let news = { seen: {}, rows: [] };
  let disposed = false;

  function tell(listeners) {
    for (const listener of [...listeners]) {
      try { listener(); } catch (error) { plugin.logger?.warn?.("projects.provider-failed", { code: errorCode(error) }); }
    }
  }

  const boundRepos = () => new Set(plugin.projects().map(project => lower(project.repo)));

  function reviewRows() {
    if (disposed || !plugin.active || !plugin.settings?.source) return [];
    const inbox = plugin.data.inbox();
    if (!inbox) return [];
    const bound = boundRepos();
    return inbox.rows.filter(row => bound.has(lower(row.repo))).map(row => ({
      id: row.id,
      section: "todo",
      category: "review-request",
      title: providedTitle(row.repo, row.number, row.title),
      reason: row.author ? t("@{author} asks for your review.", { author: row.author }) : t("Your review is requested."),
      ...(row.author ? { sender: lower(row.author) } : {}),
      at: Date.parse(row.updatedAt || row.createdAt || "") || now(),
      open: () => plugin.openItem(row.repo, row.number),
    }));
  }

  function syncNews() {
    const account = plugin.data.account();
    if (account === newsAccount) return Boolean(newsSnapshot);
    newsSnapshot?.dispose();
    newsAccount = account;
    newsSnapshot = account ? viewSnapshot(plugin.app, { plugin: "orbit-projects", view: "news", account, version: NEWS_SNAPSHOT_VERSION }) : null;
    const stored = newsSnapshot?.read()?.model;
    news = { seen: plainObject(stored?.seen), rows: Array.isArray(stored?.rows) ? stored.rows.filter(validNewsRow) : [] };
    return Boolean(newsSnapshot);
  }

  function pruneNews() {
    const cutoff = now() - NEWS_KEEP_MS;
    news.rows = news.rows.filter(row => row.at >= cutoff).slice(-MAX_NEWS_ROWS);
    const keys = Object.keys(news.seen);
    if (keys.length <= MAX_NEWS_BASELINE) return;
    keys.sort((a, b) => (news.seen[a]?.at || 0) - (news.seen[b]?.at || 0));
    for (const key of keys.slice(0, keys.length - MAX_NEWS_BASELINE)) delete news.seen[key];
  }

  function observe({ reason, keys = [] } = {}) {
    if (disposed) return;
    if (reason === "inbox") { tell(reviewListeners); return; }
    if (!NEWS_EVENT_REASONS.includes(reason) || !keys.length) return;
    const viewer = lower(plugin.data.viewer());
    if (!viewer || !syncNews()) return;
    let changed = false, added = false;
    for (const key of keys) {
      const match = ITEM_KEY_PATTERN.exec(key);
      if (!match) continue;
      const entity = plugin.data.item({ repo: match[1], number: Number(match[2]) });
      if (!entity || entity.kind !== "pull" || lower(entity.author) !== viewer) continue;
      const current = pullSignature(entity), previous = news.seen[key] || null;
      const baseline = nextBaseline(previous, current, now());
      if (previous && sameBaseline(previous, baseline)) continue;
      if (previous) {
        for (const kind of pullTransitions(previous, current)) {
          news.rows.push({ id: `${key}:${kind}:${baseline.at}`, key, repo: entity.repo, number: entity.number, title: entity.title, kind, at: baseline.at });
          added = true;
        }
      }
      news.seen[key] = baseline;
      changed = true;
    }
    if (!changed) return;
    pruneNews();
    newsSnapshot.write(news);
    if (added) tell(newsListeners);
  }

  function newsRows() {
    if (disposed || !plugin.active || !syncNews()) return [];
    const bound = boundRepos();
    return news.rows.filter(row => bound.has(lower(row.repo))).map(row => ({
      id: row.id,
      section: "activity",
      category: "pull-request",
      title: providedTitle(row.repo, row.number, row.title),
      reason: NEWS_REASONS[row.kind](),
      at: row.at,
      open: () => plugin.openItem(row.repo, row.number),
    }));
  }

  const subscribe = listeners => listener => {
    if (typeof listener !== "function") return () => {};
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const reviewProvider = Object.freeze({ list: reviewRows, onChange: subscribe(reviewListeners) });
  const newsProvider = Object.freeze({ list: newsRows, onChange: subscribe(newsListeners) });

  function provide() {
    if (disposed) return false;
    const api = notifyApiOf(plugin.app);
    if (!api || api === providedTo) return false;
    providedTo = api;
    try {
      api.provide(REVIEW_PROVIDER_ID, reviewProvider);
      api.provide(NEWS_PROVIDER_ID, newsProvider);
      return true;
    } catch (error) {
      plugin.logger?.warn?.("projects.provide-failed", { code: errorCode(error) });
      return false;
    }
  }

  function withdraw() {
    const api = providedTo;
    providedTo = null;
    if (!api) return;
    for (const id of [REVIEW_PROVIDER_ID, NEWS_PROVIDER_ID]) {
      try { api.withdraw(id); } catch (error) { plugin.logger?.warn?.("projects.provide-failed", { code: errorCode(error) }); }
    }
  }

  const due = () => now() - lastPollAt >= REVIEW_POLL_INTERVAL_MS;

  function poll({ force = false } = {}) {
    if (disposed || !plugin.active) return null;
    if (polling) return polling;
    if (!force && (!due() || !focused())) return null;
    if (!plugin.connected()) return null;
    const repos = [...new Set(plugin.projects().map(project => project.repo))];
    if (!repos.length) return null;
    lastPollAt = now();
    polling = plugin.data.reviewRequests({ repos }, { background: !force })
      .catch(error => { plugin.logger?.warn?.("projects.inbox-failed", { code: errorCode(error) }); return null; })
      .finally(() => { polling = null; });
    return polling;
  }

  return {
    provide,
    withdraw,
    poll,
    observe,
    reviewRows,
    newsRows,
    refreshRows() { tell(reviewListeners); tell(newsListeners); },
    dispose() {
      if (disposed) return;
      withdraw();
      disposed = true;
      reviewListeners.clear();
      newsListeners.clear();
      newsSnapshot?.dispose();
      newsSnapshot = null;
    },
  };
}

module.exports = {
  REVIEW_PROVIDER_ID,
  NEWS_PROVIDER_ID,
  REVIEW_POLL_INTERVAL_MS,
  REVIEW_POLL_TICK_MS,
  NEWS_KEEP_MS,
  MAX_NEWS_ROWS,
  MAX_NEWS_BASELINE,
  MAX_PROVIDED_TITLE_LENGTH,
  pullTransitions,
  createCollab,
};
