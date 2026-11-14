'use strict';

// GitHub issues, pull requests, repositories and commits. With Orbit Projects enabled, its API answers (`lookup` from
// its device cache, then `fetchCard`, one authenticated request), so only that plugin holds a token; while it is not
// loaded or not connected the card shows the short text and asks to connect, and nothing is cached. Without Orbit
// Projects the public API answers without a token (public repositories, 60 requests an hour per address); at the rate
// limit the provider pauses until GitHub's reset time.

const { lang } = require('../strings');
const { request, jsonOf, headersOf } = require('../fetch');
const { cleanText, formatCount, formatTime, renderLinkCard, renderLinkLoading, renderLinkStatus } = require('../render');

const PROJECTS = 'orbit-projects';
const API = 'https://api.github.com';
const DATA = 1;                    // bump when the cached shape changes
const HOUR = 3600e3;
// First path segments that are GitHub's own pages, not owners.
const RESERVED = new Set(['about', 'account', 'apps', 'codespaces', 'collections', 'customer-stories', 'dashboard', 'enterprise',
  'events', 'explore', 'features', 'issues', 'login', 'logout', 'marketplace', 'new', 'notifications', 'orgs', 'organizations',
  'pricing', 'pulls', 'search', 'security', 'settings', 'signup', 'site', 'sponsors', 'stars', 'team', 'topics', 'trending', 'users']);
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
// The public API's rate limit: no request before this time.
const limit = { until: 0 };

// { kind: repo | issue | pr | commit, owner, repo, number, sha } as written in the URL, or null for other pages
// (files, wikis), which a "card" link shows through the web provider.
function target(href) {
  let url;
  try { url = new URL(href); } catch (_) { return null; }
  if (!/^https?:$/.test(url.protocol) || url.port || !/^(www\.)?github\.com$/i.test(url.hostname)) return null;
  const [owner, name, kind, ref, ...rest] = url.pathname.split('/').filter(Boolean);
  const repo = String(name || '').replace(/\.git$/i, '');
  if (!NAME.test(owner || '') || !NAME.test(repo) || RESERVED.has(owner.toLowerCase())) return null;
  if (!kind) return { kind: 'repo', owner, repo };
  if ((kind === 'issues' || kind === 'pull') && /^\d{1,9}$/.test(ref) && (kind === 'pull' || !rest.length)) {
    return { kind: kind === 'pull' ? 'pr' : 'issue', owner, repo, number: Number(ref) };
  }
  if (kind === 'commit' && /^[0-9a-f]{7,40}$/i.test(ref) && !rest.length) return { kind: 'commit', owner, repo, sha: ref.toLowerCase() };
  return null;
}

function match(url) {
  const t = target(url);
  if (!t) return null;
  const base = `${t.owner}/${t.repo}`.toLowerCase();
  return t.kind === 'repo' ? `repo:${base}` : t.kind === 'commit' ? `commit:${base}@${t.sha}` : `${t.kind}:${base}#${t.number}`;
}

function shortText(key, url) {
  const t = target(url);
  if (!t) return '';
  const base = `${t.owner}/${t.repo}`;
  return t.kind === 'repo' ? base : t.kind === 'commit' ? `${base}@${t.sha.slice(0, 7)}` : `${base}#${t.number}`;
}

// Orbit Projects: { enabled, api } (api only while it is loaded and offers the card calls).
function projects(app) {
  const api = app?.plugins?.plugins?.[PROJECTS]?.api;
  const usable = api && typeof api.lookup === 'function' && typeof api.fetchCard === 'function' ? api : null;
  return { enabled: Boolean(usable) || app?.plugins?.enabledPlugins?.has?.(PROJECTS) === true, api: usable };
}

function attempt(call) {
  try { return call(); } catch (_) { return null; }
}

// Orbit Projects' cards: { repo, number, kind: issue | pull, title, state, draft, updated } for an issue or a pull request
// (also a pull request's sub-page), { repo, kind: 'repo', title, text, stars, language } for a repository and
// { repo, kind: 'commit', sha, title, author, updated } for a commit: the fields fromApi() gives each kind.
function fromProjects(hit, t) {
  const repo = cleanText(hit.repo || `${t.owner}/${t.repo}`, 140);
  if (hit.kind === 'repo') {
    return { v: DATA, kind: 'repo', repo, title: cleanText(hit.title || repo, 200), text: cleanText(hit.text, 400), stars: Number(hit.stars) || 0, language: cleanText(hit.language, 40) };
  }
  if (hit.kind === 'commit') {
    return { v: DATA, kind: 'commit', repo, sha: String(hit.sha || t.sha).slice(0, 40), title: cleanText(hit.title, 200), author: cleanText(hit.author, 60), updated: String(hit.updated || '') };
  }
  const kind = /pull|pr/i.test(String(hit.kind)) ? 'pr' : t.kind;
  const rawState = String(hit.state || '').toLowerCase();
  const state = hit.merged === true || rawState === 'merged'
    ? 'merged'
    : hit.draft && rawState === 'open'
      ? 'draft'
      : rawState;
  return {
    v: DATA, kind, repo, number: Number(hit.number) || t.number || null,
    title: cleanText(hit.title, 200), state, author: cleanText(hit.author, 60), updated: String(hit.updated || ''),
  };
}

function fromApi(t, json) {
  const repo = `${t.owner}/${t.repo}`;
  if (t.kind === 'repo') {
    return {
      v: DATA, kind: 'repo', repo: cleanText(json.full_name || repo, 140), title: cleanText(json.full_name || repo, 200),
      text: cleanText(json.description, 400), stars: Number(json.stargazers_count) || 0, language: cleanText(json.language, 40),
    };
  }
  if (t.kind === 'commit') {
    return {
      v: DATA, kind: 'commit', repo, sha: String(json.sha || t.sha).slice(0, 40), title: cleanText(String(json.commit?.message || '').split('\n')[0], 200),
      author: cleanText(json.author?.login || json.commit?.author?.name, 60), updated: String(json.commit?.author?.date || ''),
    };
  }
  const kind = t.kind === 'pr' || json.pull_request ? 'pr' : 'issue';
  const state = json.merged_at ? 'merged' : json.draft && json.state === 'open' ? 'draft' : String(json.state || '');
  return {
    v: DATA, kind, repo, number: t.number, title: cleanText(json.title, 200), state,
    author: cleanText(json.user?.login, 60), updated: String(json.updated_at || ''),
  };
}

async function publicFetch(t, previous, { suggestConnect = false } = {}) {
  if (Date.now() < limit.until) {
    if (suggestConnect) return { state: 'connect' };
    throw new Error('rate-limited');
  }
  const path = { repo: '', issue: `/issues/${t.number}`, pr: `/pulls/${t.number}`, commit: `/commits/${t.sha}` }[t.kind];
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (previous?.etag) headers['If-None-Match'] = previous.etag;
  const response = await request(`${API}/repos/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.repo)}${path}`, headers);
  const head = headersOf(response);
  if (response.status === 304 && previous) return { state: 'same' };
  if (response.status === 404 || response.status === 410) return suggestConnect ? { state: 'connect' } : { state: 'gone' };
  if ((response.status === 403 || response.status === 429) && (head['x-ratelimit-remaining'] === '0' || head['retry-after'])) {
    const reset = Number(head['x-ratelimit-reset']) * 1000, wait = Number(head['retry-after']) * 1000;
    limit.until = reset > Date.now() ? reset : Date.now() + (wait > 0 ? wait : 60e3);
    if (suggestConnect && response.status === 403) return { state: 'connect' };
    throw new Error('rate-limited');
  }
  if (response.status === 403 && suggestConnect) return { state: 'connect' };
  const json = response.status === 200 ? jsonOf(response) : null;
  if (!json || typeof json !== 'object') throw new Error(`HTTP ${response.status}`);
  return { state: 'ok', data: fromApi(t, json), etag: head.etag || undefined };
}

// Without a request: Orbit Projects' cached answer when available; otherwise let fetchCard run
// (which falls back to public GitHub API while disconnected, or asks Projects when connected).
function local(ref, app) {
  const { enabled, api } = projects(app);
  if (!enabled) return null;
  const hit = api && attempt(() => api.lookup(ref.url));
  if (hit && typeof hit === 'object') return { state: 'ok', data: fromProjects(hit, target(ref.url)) };
  return null;
}

async function fetchCard(ref, ctx) {
  const t = target(ref.url);
  const { enabled, api } = projects(ctx.app);
  const connected = Boolean(api && attempt(() => api.connected?.()) === true);
  if (!enabled || !connected) {
    return publicFetch(t, ctx.previous, { suggestConnect: enabled && !connected });
  }
  const hit = !ctx.force ? attempt(() => api.lookup(ref.url)) : null;
  if (hit && typeof hit === 'object') return { state: 'ok', data: fromProjects(hit, t) };
  let answer;
  try {
    answer = await api.fetchCard(ref.url, ctx.force ? { force: true, status: true } : { status: true });
  } catch (error) {
    if (error && (error.status === 404 || error.status === 410)) return { state: 'gone' };
    throw error instanceof Error ? error : new Error('projects-miss');
  }
  if (answer && typeof answer === 'object') {
    if (answer.state === 'gone' || answer.status === 404 || answer.status === 410) return { state: 'gone' };
    if (answer.state === 'mismatch') return publicFetch(t, ctx.previous, { suggestConnect: false });
    if (typeof answer.repo === 'string' || typeof answer.title === 'string') return { state: 'ok', data: fromProjects(answer, t) };
  }
  throw new Error('projects-miss');
}

const STATES = { open: 'ghOpen', closed: 'ghClosed', merged: 'ghMerged', draft: 'ghDraft' };
const KINDS = { issue: 'ghIssue', pr: 'ghPull', commit: 'ghCommit', repo: 'ghRepo' };

function frame(ref) {
  return { provider: 'github', icon: 'github', site: `GitHub · ${shortText(ref.key, ref.url).replace(/[#@].*$/, '')}`, title: shortText(ref.key, ref.url), url: ref.url };
}

function render(host, data, settings, ref) {
  const T = lang.T;
  const date = formatTime(data.updated, true);
  const meta = data.kind === 'repo'
    ? [T.ghRepo, data.language, data.stars ? T.ghStars(formatCount(data.stars)) : '']
    : data.kind === 'commit'
      ? [T.ghCommit, String(data.sha || '').slice(0, 7), data.author, date]
      : [`${T[KINDS[data.kind]]} #${data.number}`, data.author ? `@${data.author}` : '', date];
  renderLinkCard(host, {
    ...frame(ref), site: `GitHub · ${data.repo}`, title: data.title || shortText(ref.key, ref.url), text: data.text,
    state: STATES[data.state] ? { kind: data.state, label: T[STATES[data.state]] } : null, meta,
  });
}

// At 240 px the site line, a three-line title and the wrapped meta line still read well.
const provider = {
  id: 'github',
  minWidth: 240,
  match,
  valid: (data) => data?.v === DATA,
  ttl: (key) => (key.startsWith('commit:') ? 365 * 24 * HOUR : key.startsWith('repo:') ? 24 * HOUR : HOUR),
  local,
  fetch: fetchCard,
  render,
  renderLoading: (host, ref) => renderLinkLoading(host, frame(ref)),
  renderStatus: (host, state, ref, retry) => renderLinkStatus(host, state, frame(ref), retry),
  shortText,
};

module.exports = { provider, target, match, shortText, fromProjects, fromApi, limit };
