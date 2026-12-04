'use strict';

const { lang } = require('../strings');
const { cleanText, formatCount, formatTime, renderLinkCard, renderLinkLoading, renderLinkStatus } = require('../render');

const DATA = 1;
const HOUR = 3600e3;
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const RESERVED = new Set([
  'about', 'account', 'apps', 'codespaces', 'collections', 'customer-stories', 'dashboard', 'enterprise',
  'events', 'explore', 'features', 'issues', 'login', 'logout', 'marketplace', 'new', 'notifications',
  'orgs', 'organizations', 'pricing', 'pulls', 'search', 'security', 'settings', 'signup', 'site',
  'sponsors', 'stars', 'team', 'topics', 'trending', 'users',
]);
const STATES = { open: 'ghOpen', closed: 'ghClosed', merged: 'ghMerged', draft: 'ghDraft' };
const KINDS = { issue: 'ghIssue', pr: 'ghPull', commit: 'ghCommit', repo: 'ghRepo' };
const limits = new WeakMap();

const attempt = (fn) => {
  try { return fn(); } catch { return null; }
};

function limitFor(ctx) {
  const key = ctx?.store || ctx?.app;
  if (!key || typeof key !== 'object') return { until: 0 };
  let state = limits.get(key);
  if (!state) limits.set(key, state = { until: 0 });
  return state;
}

function target(href) {
  let u;
  try { u = new URL(href); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.port || !/^(www\.)?github\.com$/i.test(u.hostname)) return null;
  const [owner, rawRepo, kind, ref, ...rest] = u.pathname.split('/').filter(Boolean);
  const repo = String(rawRepo || '').replace(/\.git$/i, '');
  if (!NAME.test(owner || '') || !NAME.test(repo) || RESERVED.has(owner.toLowerCase())) return null;
  if (!kind) return { kind: 'repo', owner, repo };
  if ((kind === 'issues' || kind === 'pull') && /^\d{1,9}$/.test(ref) && (kind === 'pull' || !rest.length)) {
    return { kind: kind === 'pull' ? 'pr' : 'issue', owner, repo, number: Number(ref) };
  }
  if (kind === 'commit' && /^[0-9a-f]{7,40}$/i.test(ref) && !rest.length) {
    return { kind: 'commit', owner, repo, sha: ref.toLowerCase() };
  }
  return null;
}

function match(url) {
  const t = target(url);
  if (!t) return null;
  const base = `${t.owner}/${t.repo}`.toLowerCase();
  return t.kind === 'repo' ? `repo:${base}` : t.kind === 'commit' ? `commit:${base}@${t.sha}` : `${t.kind}:${base}#${t.number}`;
}

function shortText(_key, url) {
  const t = target(url);
  if (!t) return '';
  const base = `${t.owner}/${t.repo}`;
  return t.kind === 'repo' ? base : t.kind === 'commit' ? `${base}@${t.sha.slice(0, 7)}` : `${base}#${t.number}`;
}

function projects(app) {
  const api = app?.plugins?.plugins?.['orbit-projects']?.api;
  const usable = api && typeof api.lookup === 'function' && typeof api.fetchCard === 'function' ? api : null;
  return { enabled: Boolean(usable) || app?.plugins?.enabledPlugins?.has?.('orbit-projects') === true, api: usable };
}

function buildItem(t, src, fromApi) {
  const fallbackRepo = `${t.owner}/${t.repo}`;
  const repo = cleanText((fromApi ? src.full_name : src.repo) || fallbackRepo, 140);
  const kind = fromApi
    ? (t.kind === 'pr' || src.pull_request ? 'pr' : t.kind)
    : (src.kind === 'repo' || src.kind === 'commit' ? src.kind : /pull|pr/i.test(String(src.kind)) ? 'pr' : t.kind);
  if (kind === 'repo') {
    return {
      v: DATA, kind, repo,
      title: cleanText((fromApi ? src.full_name : src.title) || repo, 200),
      text: cleanText(fromApi ? src.description : src.text, 400),
      stars: Number(fromApi ? src.stargazers_count : src.stars) || 0,
      language: cleanText(src.language, 40),
    };
  }
  if (kind === 'commit') {
    return {
      v: DATA, kind, repo,
      sha: String(src.sha || t.sha).slice(0, 40),
      title: cleanText(fromApi ? String(src.commit?.message || '').split('\n')[0] : src.title, 200),
      author: cleanText(fromApi ? (src.author?.login || src.commit?.author?.name) : src.author, 60),
      updated: String((fromApi ? src.commit?.author?.date : (src.updated || src.updatedAt)) || ''),
    };
  }
  const rawState = String(src.state || '').toLowerCase();
  const state = (fromApi ? Boolean(src.merged_at) : (src.merged === true || rawState === 'merged'))
    ? 'merged'
    : (src.draft && rawState === 'open' ? 'draft' : rawState);
  return {
    v: DATA, kind, repo,
    number: fromApi ? t.number : (Number(src.number) || t.number || null),
    title: cleanText(src.title, 200),
    state,
    author: cleanText(fromApi ? src.user?.login : src.author, 60),
    updated: String((fromApi ? src.updated_at : (src.updated || src.updatedAt)) || ''),
  };
}

async function publicFetch(t, prev, ctx, suggest) {
  const lim = limitFor(ctx);
  if (Date.now() < lim.until) {
    if (suggest) return { state: 'connect' };
    throw new Error('rate-limited');
  }
  const { fixedHostRequest, jsonOf, headersOf } = require('../fetch');
  const sub = { repo: '', issue: `/issues/${t.number}`, pr: `/pulls/${t.number}`, commit: `/commits/${t.sha}` }[t.kind];
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (prev?.etag) headers['If-None-Match'] = prev.etag;
  const res = await fixedHostRequest(
    `https://api.github.com/repos/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.repo)}${sub}`,
    { headers },
  );
  const head = headersOf(res);
  if (res.status === 304 && prev) return { state: 'same' };
  if (res.status === 404 || res.status === 410) return suggest ? { state: 'connect' } : { state: 'gone' };
  if ((res.status === 403 || res.status === 429) && (head['x-ratelimit-remaining'] === '0' || head['retry-after'])) {
    const reset = Number(head['x-ratelimit-reset']) * 1000;
    const wait = Number(head['retry-after']) * 1000;
    lim.until = reset > Date.now() ? reset : Date.now() + (wait > 0 ? wait : 60e3);
    if (suggest && res.status === 403) return { state: 'connect' };
    throw new Error('rate-limited');
  }
  if (res.status === 403 && suggest) return { state: 'connect' };
  const json = res.status === 200 ? jsonOf(res) : null;
  if (!json || typeof json !== 'object') throw new Error(`HTTP ${res.status}`);
  return { state: 'ok', data: buildItem(t, json, true), etag: head.etag || undefined };
}

const ttl = (key) => (key.startsWith('commit:') ? 365 * 24 * HOUR : key.startsWith('repo:') ? 24 * HOUR : HOUR);

function local(ref, app) {
  const { enabled, api } = projects(app);
  const hit = enabled && api && attempt(() => api.lookup(ref.url));
  if (!hit || typeof hit !== 'object') return null;
  const fetchedAt = Number.isFinite(hit.fetchedAt) ? hit.fetchedAt : Number.isFinite(hit.checkedAt) ? hit.checkedAt : null;
  const stale = Boolean(hit.stale) || (fetchedAt !== null && Date.now() - fetchedAt > ttl(ref.key));
  return { state: 'ok', data: buildItem(target(ref.url), hit, false), stale, ...(fetchedAt !== null ? { fetchedAt } : {}) };
}

async function fetchCard(ref, ctx = {}) {
  const t = target(ref.url);
  const { enabled, api } = projects(ctx.app);
  const connected = Boolean(api && attempt(() => api.connected?.()) === true);
  if (!enabled || !connected) return publicFetch(t, ctx.previous, ctx, enabled && !connected);
  const hit = !ctx.force ? attempt(() => api.lookup(ref.url)) : null;
  if (hit && typeof hit === 'object' && !hit.stale) return { state: 'ok', data: buildItem(t, hit, false) };
  let answer;
  try {
    answer = await api.fetchCard(ref.url, ctx.force ? { force: true, status: true } : { status: true });
  } catch (err) {
    if (err && (err.status === 404 || err.status === 410)) return { state: 'gone' };
    throw err instanceof Error ? err : new Error('projects-miss');
  }
  if (answer && typeof answer === 'object') {
    if (answer.state === 'gone' || answer.status === 404 || answer.status === 410) return { state: 'gone' };
    if (answer.state === 'mismatch') return publicFetch(t, ctx.previous, ctx, false);
    if (typeof answer.repo === 'string' || typeof answer.title === 'string') {
      return { state: 'ok', data: buildItem(t, answer, false) };
    }
  }
  throw new Error('projects-miss');
}

function frame(ref) {
  const short = shortText(ref.key, ref.url);
  return { provider: 'github', icon: 'github', site: `GitHub · ${short.replace(/[#@].*$/, '')}`, title: short, url: ref.url };
}

function render(host, data, _settings, ref) {
  const T = lang.T;
  const date = formatTime(data.updated, true);
  const meta = data.kind === 'repo'
    ? [T.ghRepo, data.language, data.stars ? T.ghStars(formatCount(data.stars)) : '']
    : data.kind === 'commit'
      ? [T.ghCommit, String(data.sha || '').slice(0, 7), data.author, date]
      : [`${T[KINDS[data.kind]]} #${data.number}`, data.author ? `@${data.author}` : '', date];
  renderLinkCard(host, {
    ...frame(ref),
    site: `GitHub · ${data.repo}`,
    title: data.title || shortText(ref.key, ref.url),
    text: data.text,
    state: STATES[data.state] ? { kind: data.state, label: T[STATES[data.state]] } : null,
    meta,
  });
}

const provider = {
  id: 'github',
  minWidth: 240,
  match,
  valid: (data) => data?.v === DATA,
  ttl,
  local,
  fetch: fetchCard,
  render,
  renderLoading: (host, ref) => renderLinkLoading(host, frame(ref)),
  renderStatus: (host, state, ref, retry) => renderLinkStatus(host, state, frame(ref), retry),
  shortText,
};

module.exports = { provider };
