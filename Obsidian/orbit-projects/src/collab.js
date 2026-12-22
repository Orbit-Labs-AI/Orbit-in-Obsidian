"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { cacheAge } = require("../../orbit-core/runtime/cache-age");
const { viewSnapshot } = require("../../orbit-core/storage/view-snapshot");

const REVIEW_PROVIDER_ID = "orbit-projects:reviews";
const NEWS_PROVIDER_ID = "orbit-projects:news";
const REVIEW_POLL_INTERVAL_MS = 300000;
const REVIEW_POLL_TICK_MS = 60000;
const NEWS_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_NEWS_ROWS = 50;
const MAX_NEWS_BASELINE = 500;
const MAX_PROVIDED_TITLE_LENGTH = 300;
const NEWS_REASONS = {
  merged: () => t("Your pull request was merged."),
  approved: () => t("Your pull request was approved."),
  changes: () => t("Changes were requested on your pull request."),
  "checks-failed": () => t("Checks failed on your pull request."),
};
const KEY_RE = /^([^#\s/]+\/[^#\s/]+)#(\d+)$/;
const lower = v => String(v || "").toLowerCase();
const errCode = e => (typeof e?.code === "string" ? e.code : e?.name || "error");
const QUIET_FAILURES = Object.freeze(new Set(["not-connected", "offline"]));
const pTitle = (repo, n, title) => `${repo}#${n}${title ? ` ${title}` : ""}`.slice(0, MAX_PROVIDED_TITLE_LENGTH);
const validRow = r => Boolean(r && typeof r.id === "string" && typeof r.repo === "string" && Number.isInteger(r.number) && NEWS_REASONS[r.kind] && Number.isFinite(r.at));

function pullTransitions(prev, cur) {
  if (cur.state === "merged") return prev.state === "merged" ? [] : ["merged"];
  const out = [];
  if (prev.decisionSeen && cur.decision !== undefined && cur.decision !== prev.decision) {
    if (cur.decision === "approved") out.push("approved");
    if (cur.decision === "changes_requested") out.push("changes");
  }
  if (prev.checksSeen && cur.checks === "failure" && !(prev.checks === "failure" && prev.sha === cur.sha)) out.push("checks-failed");
  return out;
}

function createCollab({ plugin, now = () => Date.now(), focused = () => true }) {
  const subs = { rev: new Set(), news: new Set() };
  let providedTo = null;
  let lastPoll = null;
  let polling = null;
  let newsAccount = null;
  let newsSnap = null;
  let disposed = false;
  let news = { seen: {}, rows: [] };

  const tell = set => {
    for (const fn of [...set]) {
      try { fn(); }
      catch (e) { plugin.logger?.warn?.("projects.provider-failed", { code: errCode(e) }); }
    }
  };
  const bound = () => new Set(plugin.projects().map(p => lower(p.repo)));

  function recent(rows) {
    const cutoff = now() - NEWS_KEEP_MS;
    return rows.filter(r => validRow(r) && r.at >= cutoff).slice(-MAX_NEWS_ROWS);
  }

  function syncNews() {
    const acct = plugin.data.account();
    if (acct === newsAccount) return Boolean(newsSnap);
    newsSnap?.dispose();
    newsAccount = acct;
    newsSnap = acct ? viewSnapshot(plugin.app, { plugin: "orbit-projects", view: "news", account: acct, version: 1 }) : null;
    const stored = newsSnap?.read()?.model;
    news = {
      seen: stored?.seen && typeof stored.seen === "object" && !Array.isArray(stored.seen) ? { ...stored.seen } : {},
      rows: Array.isArray(stored?.rows) ? recent(stored.rows) : [],
    };
    return Boolean(newsSnap);
  }

  function reviewRows() {
    const inbox = !disposed && plugin.active && plugin.settings?.source && plugin.connected() ? plugin.data.inbox() : null;
    if (!inbox) return [];
    const set = bound();
    return inbox.rows.filter(r => set.has(lower(r.repo))).map(r => ({
      id: r.id,
      section: "todo",
      category: "review-request",
      title: pTitle(r.repo, r.number, r.title),
      reason: r.author ? t("@{author} asks for your review.", { author: r.author }) : t("Your review is requested."),
      ...(r.author ? { sender: lower(r.author) } : {}),
      at: Date.parse(r.updatedAt || r.createdAt || "") || now(),
      open: () => plugin.openItem(r.repo, r.number),
    }));
  }

  function newsRows() {
    if (disposed || !plugin.active || !syncNews()) return [];
    const set = bound();
    news.rows = recent(news.rows);
    return news.rows.filter(r => set.has(lower(r.repo))).map(r => ({
      id: r.id,
      section: "activity",
      category: "pull-request",
      title: pTitle(r.repo, r.number, r.title),
      reason: NEWS_REASONS[r.kind](),
      at: r.at,
      open: () => plugin.openItem(r.repo, r.number),
    }));
  }

  const sub = set => fn => (typeof fn !== "function" ? () => {} : (set.add(fn), () => set.delete(fn)));
  const provs = [
    [REVIEW_PROVIDER_ID, Object.freeze({ list: reviewRows, onChange: sub(subs.rev) })],
    [NEWS_PROVIDER_ID, Object.freeze({ list: newsRows, onChange: sub(subs.news) })],
  ];

  function withdraw() {
    const api = providedTo;
    providedTo = null;
    if (!api) return;
    for (const [id] of provs) {
      try { api.withdraw(id); }
      catch (e) { plugin.logger?.warn?.("projects.provide-failed", { code: errCode(e) }); }
    }
  }

  return {
    reviewRows,
    newsRows,
    withdraw,
    provide() {
      if (disposed) return false;
      const api = plugin.app?.plugins?.plugins?.["orbit-notify"]?.api;
      if (!api || typeof api.provide !== "function" || typeof api.withdraw !== "function" || api === providedTo) return false;
      providedTo = api;
      try {
        for (const [id, prov] of provs) api.provide(id, prov);
        return true;
      } catch (e) {
        plugin.logger?.warn?.("projects.provide-failed", { code: errCode(e) });
        return false;
      }
    },
    poll({ force = false } = {}) {
      if (disposed || !plugin.active || polling || (!force && !focused()) || !plugin.connected()) return polling;
      const repos = [...bound()].sort();
      if (!repos.length) return null;
      const key = JSON.stringify([plugin.data.account(), repos]);
      const at = now();
      const previous = lastPoll?.key === key ? lastPoll : null;
      if (!force && cacheAge(previous?.at, at) < REVIEW_POLL_INTERVAL_MS) return null;
      const attempt = { key, at };
      lastPoll = attempt;
      const run = plugin.data.reviewRequests({ repos }, { background: !force })
        .catch(e => {
          const code = errCode(e);
          if (!disposed && lastPoll === attempt && previous?.code !== code && !QUIET_FAILURES.has(code)) plugin.logger?.warn?.("projects.inbox-failed", { code });
          attempt.code = code;
          if (code === "offline" && lastPoll === attempt) lastPoll = previous;
          return null;
        })
        .finally(() => { if (polling === run) polling = null; });
      polling = run;
      return run;
    },
    observe({ reason, keys = [] } = {}) {
      if (disposed) return;
      if (reason === "inbox") { tell(subs.rev); return; }
      if (reason === "lists") {
        if (!syncNews() || typeof plugin.data.pullStates !== "function") return;
        for (const lk of keys) {
          const [rk, kind, st] = String(lk || "").split("|");
          if (kind !== "pulls" || st !== "open" || !rk) continue;
          const items = plugin.data.list?.({ repo: rk, kind: "pulls", state: "open" })?.items;
          if (!items) continue;
          const openNums = new Set(items.map(i => i.number));
          const missing = Object.entries(news.seen)
            .map(([k, prev]) => (prev?.state === "open" ? KEY_RE.exec(k) : null))
            .filter(m => m && lower(m[1]) === rk && !openNums.has(+m[2]))
            .map(m => +m[2]);
          if (missing.length) void plugin.data.pullStates({ repo: rk, numbers: missing }, { background: true }).catch(() => null);
        }
        return;
      }
      if ((reason !== "items" && reason !== "cards") || !keys.length) return;
      const viewer = lower(plugin.data.viewer());
      if (!viewer || !syncNews()) return;
      let changed = false;
      let added = false;
      for (const key of keys) {
        const m = KEY_RE.exec(key);
        const e = m ? plugin.data.item({ repo: m[1], number: +m[2] }) : null;
        if (!e || e.kind !== "pull" || lower(e.author) !== viewer) continue;
        const chk = e.checks && !e.checks.stale ? e.checks : null;
        const cur = {
          state: e.state,
          decision: e.review ? e.review.decision ?? null : undefined,
          checks: chk ? chk.state ?? null : undefined,
          sha: chk?.sha || e.head?.sha || "",
        };
        const prev = news.seen[key] || null;
        const next = {
          state: cur.state,
          decision: cur.decision !== undefined ? cur.decision : prev?.decision,
          checks: cur.checks !== undefined ? cur.checks : prev?.checks,
          sha: cur.checks !== undefined ? cur.sha : prev?.sha || cur.sha,
          decisionSeen: Boolean(prev?.decisionSeen || cur.decision !== undefined),
          checksSeen: Boolean(prev?.checksSeen || cur.checks !== undefined),
          at: now(),
        };
        if (prev && ["state", "decision", "checks", "sha", "decisionSeen", "checksSeen"].every(k => prev[k] === next[k])) continue;
        if (prev) {
          for (const kind of pullTransitions(prev, cur)) {
            news.rows.push({ id: `${key}:${kind}:${next.at}`, key, repo: e.repo, number: e.number, title: e.title, kind, at: next.at });
            added = true;
          }
        }
        news.seen[key] = next;
        changed = true;
      }
      if (!changed) return;
      news.rows = recent(news.rows);
      const ks = Object.keys(news.seen);
      if (ks.length > MAX_NEWS_BASELINE) {
        ks.sort((a, b) => (news.seen[a]?.at || 0) - (news.seen[b]?.at || 0));
        for (const k of ks.slice(0, ks.length - MAX_NEWS_BASELINE)) delete news.seen[k];
      }
      newsSnap.write(news);
      if (added) tell(subs.news);
    },
    reset() {
      polling = null;
      lastPoll = null;
      newsSnap?.dispose();
      newsSnap = null;
      newsAccount = null;
      news = { seen: {}, rows: [] };
      tell(subs.rev);
      tell(subs.news);
    },
    refreshRows() { tell(subs.rev); tell(subs.news); },
    dispose() {
      if (disposed) return;
      withdraw();
      disposed = true;
      subs.rev.clear();
      subs.news.clear();
      newsSnap?.dispose();
      newsSnap = null;
    },
  };
}

module.exports = {
  REVIEW_PROVIDER_ID, NEWS_PROVIDER_ID, REVIEW_POLL_INTERVAL_MS, REVIEW_POLL_TICK_MS,
  NEWS_KEEP_MS, MAX_NEWS_ROWS, MAX_NEWS_BASELINE, MAX_PROVIDED_TITLE_LENGTH, pullTransitions, createCollab,
};
