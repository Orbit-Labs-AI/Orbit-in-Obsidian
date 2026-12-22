'use strict';

const { lang, STRINGS } = require('./strings');
const { fetchable } = require('./links');
const {
  tryGet, pluginApi, cleanText, formatCount, formatTime,
  renderLinkCard, renderLinkLoading, renderLinkStatus,
} = require('./render');
const x = require('./providers/x').provider;
const { GITHUB_WEB, webUrl } = require('../../orbit-core/projects/web-origin');
const { cacheAge } = require('../../orbit-core/runtime/cache-age');

const HOUR = 3600e3;
const MAX_WEB_BYTES = 512 * 1024;
const GH_NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const GH_RESERVED = new Set((
  'about account apps codespaces collections customer-stories dashboard enterprise '
  + 'events explore features issues login logout marketplace new notifications orgs '
  + 'organizations pricing pulls search security settings signup site sponsors stars '
  + 'team topics trending users'
).split(' '));
const GH_STATES = { open: 'ghOpen', closed: 'ghClosed', merged: 'ghMerged', draft: 'ghDraft' };
const GH_KINDS = { issue: 'ghIssue', pr: 'ghPull', commit: 'ghCommit', repo: 'ghRepo' };
const ghLimits = new WeakMap();

const linkProvider = (spec) => ({
  minWidth: 240,
  valid: (d) => d?.v === 1,
  renderLoading: (host, ref) => renderLinkLoading(host, spec.frame(ref)),
  renderStatus: (host, st, ref, retry) => renderLinkStatus(host, st, spec.frame(ref), retry),
  ...spec,
});

function ghLimitFor(ctx) {
  const key = ctx?.store || ctx?.app;
  if (!key || typeof key !== 'object') return { until: 0 };
  let state = ghLimits.get(key);
  if (!state) ghLimits.set(key, (state = { until: 0 }));
  return state;
}

function ghTarget(href) {
  const u = webUrl(href);
  if (u?.origin !== GITHUB_WEB) return null;
  const [owner, rawRepo, kind, ref, ...rest] = u.pathname.split('/').filter(Boolean);
  const repo = String(rawRepo || '').replace(/\.git$/i, '');
  if (!GH_NAME.test(owner || '') || !GH_NAME.test(repo) || GH_RESERVED.has(owner.toLowerCase())) return null;
  if (!kind) return { kind: 'repo', owner, repo };
  if ((kind === 'issues' || kind === 'pull') && /^\d{1,9}$/.test(ref) && (kind === 'pull' || !rest.length)) {
    return { kind: kind === 'pull' ? 'pr' : 'issue', owner, repo, number: Number(ref) };
  }
  if (kind === 'commit' && /^[0-9a-f]{7,40}$/i.test(ref) && !rest.length) {
    return { kind: 'commit', owner, repo, sha: ref.toLowerCase() };
  }
  return null;
}

const ghSuffix = (t, full) => (
  t.kind === 'repo' ? '' : t.kind === 'commit' ? `@${full ? t.sha : t.sha.slice(0, 7)}` : `#${t.number}`
);

function ghShort(_key, url) {
  const t = ghTarget(url);
  return t ? `${t.owner}/${t.repo}${ghSuffix(t)}` : '';
}

function ghProjectsUrl(t) {
  const suffix = { repo: '', issue: `/issues/${t.number}`, pr: `/pull/${t.number}`, commit: `/commit/${t.sha}` }[t.kind];
  return `${GITHUB_WEB}/${t.owner}/${t.repo}${suffix}`;
}

function ghProjects(app) {
  const api = pluginApi(app, 'orbit-projects');
  const usable = api && typeof api.lookup === 'function' && typeof api.fetchCard === 'function' ? api : null;
  return { enabled: Boolean(usable) || app?.plugins?.enabledPlugins?.has?.('orbit-projects') === true, api: usable };
}

function ghItem(t, src, fromApi) {
  const pick = (a, b) => (fromApi ? a : b);
  const repo = cleanText(pick(src.full_name, src.repo) || `${t.owner}/${t.repo}`, 140);
  const kind = fromApi
    ? (t.kind === 'pr' || src.pull_request ? 'pr' : t.kind)
    : (src.kind === 'repo' || src.kind === 'commit' ? src.kind : /pull|pr/i.test(String(src.kind)) ? 'pr' : t.kind);
  const base = { v: 1, kind, repo };
  if (kind === 'repo') {
    return {
      ...base,
      title: cleanText(pick(src.full_name, src.title) || repo, 200),
      text: cleanText(pick(src.description, src.text), 400),
      stars: Number(pick(src.stargazers_count, src.stars)) || 0,
      language: cleanText(src.language, 40),
    };
  }
  if (kind === 'commit') {
    return {
      ...base,
      sha: String(src.sha || t.sha).slice(0, 40),
      title: cleanText(pick(String(src.commit?.message || '').split('\n')[0], src.title), 200),
      author: cleanText(pick(src.author?.login || src.commit?.author?.name, src.author), 60),
      updated: String(pick(src.commit?.author?.date, src.updated || src.updatedAt) || ''),
    };
  }
  const rawState = String(src.state || '').toLowerCase();
  const merged = fromApi ? Boolean(src.merged_at) : (src.merged === true || rawState === 'merged');
  return {
    ...base,
    number: fromApi ? t.number : (Number(src.number) || t.number || null),
    title: cleanText(src.title, 200),
    state: merged ? 'merged' : (src.draft && rawState === 'open' ? 'draft' : rawState),
    author: cleanText(pick(src.user?.login, src.author), 60),
    updated: String(pick(src.updated_at, src.updated || src.updatedAt) || ''),
  };
}

async function ghPublicFetch(t, prev, ctx, suggest) {
  const lim = ghLimitFor(ctx);
  if (Date.now() < lim.until) {
    if (suggest) return { state: 'connect' };
    throw new Error('rate-limited');
  }
  const { fixedHostRequest, jsonOf, headersOf } = require('./fetch');
  const sub = { repo: '', issue: `/issues/${t.number}`, pr: `/pulls/${t.number}`, commit: `/commits/${t.sha}` }[t.kind];
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(prev?.etag ? { 'If-None-Match': prev.etag } : {}),
  };
  const url = `https://api.github.com/repos/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.repo)}${sub}`;
  const res = await fixedHostRequest(url, { headers, signal: ctx.signal });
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
  return { state: 'ok', data: ghItem(t, json, true), public: true, etag: head.etag || undefined };
}

const ghTtl = (key) => (key.startsWith('commit:') ? 365 * 24 * HOUR : key.startsWith('repo:') ? 24 * HOUR : HOUR);

function ghLookup(api, t, key) {
  const hit = tryGet(() => api.lookup(ghProjectsUrl(t)));
  if (!hit || typeof hit !== 'object') return null;
  const fetchedAt = Number.isFinite(hit.fetchedAt) ? hit.fetchedAt : Number.isFinite(hit.checkedAt) ? hit.checkedAt : null;
  const stale = Boolean(hit.stale) || (fetchedAt !== null && cacheAge(fetchedAt) > ghTtl(key));
  return {
    state: 'ok',
    data: ghItem(t, hit, false),
    stale,
    ...(fetchedAt !== null ? { fetchedAt } : {}),
  };
}

const ghFrame = (ref) => {
  const short = ghShort(ref.key, ref.url);
  return {
    provider: 'github',
    icon: 'github',
    site: `GitHub · ${short.replace(/[#@].*$/, '')}`,
    title: short,
    url: ref.url,
  };
};

const githubProvider = linkProvider({
  id: 'github',
  frame: ghFrame,
  shortText: ghShort,
  ttl: ghTtl,
  match(url) {
    const t = ghTarget(url);
    return t ? `${t.kind}:${`${t.owner}/${t.repo}`.toLowerCase()}${ghSuffix(t, true)}` : null;
  },
  local(ref, app) {
    const t = ghTarget(ref.url);
    if (!t) return null;
    const { api } = ghProjects(app);
    if (!api || (api.connected && tryGet(() => api.connected()) !== true)) return null;
    return ghLookup(api, t, ref.key);
  },
  async fetch(ref, ctx = {}) {
    const t = ghTarget(ref.url);
    if (!t) throw new Error('projects-miss');
    const { enabled, api } = ghProjects(ctx.app);
    const connected = Boolean(api && tryGet(() => api.connected?.()) === true);
    if (!enabled || !connected) return ghPublicFetch(t, ctx.previous, ctx, enabled && !connected);
    const hit = ctx.force ? null : ghLookup(api, t, ref.key);
    if (hit && !hit.stale) return { state: 'ok', data: hit.data };
    let ans;
    try {
      ans = await api.fetchCard(ghProjectsUrl(t), ctx.force ? { force: true, status: true } : { status: true });
    } catch (err) {
      if (err?.status === 404 || err?.status === 410) return { state: 'gone' };
      throw err instanceof Error ? err : new Error('projects-miss');
    }
    if (ans && typeof ans === 'object') {
      if (ans.state === 'gone' || ans.status === 404 || ans.status === 410) return { state: 'gone' };
      if (ans.state === 'mismatch') return ghPublicFetch(t, ctx.previous, ctx, false);
      if (typeof ans.repo === 'string' || typeof ans.title === 'string') {
        return { state: 'ok', data: ghItem(t, ans, false) };
      }
    }
    throw new Error('projects-miss');
  },
  render(host, data, _settings, ref) {
    const T = lang.T;
    const date = formatTime(data.updated, true);
    const meta = data.kind === 'repo'
      ? [T.ghRepo, data.language, data.stars ? T.ghStars(formatCount(data.stars)) : '']
      : data.kind === 'commit'
        ? [T.ghCommit, String(data.sha || '').slice(0, 7), data.author, date]
        : [`${T[GH_KINDS[data.kind]]} #${data.number}`, data.author ? `@${data.author}` : '', date];
    renderLinkCard(host, {
      ...ghFrame(ref),
      site: `GitHub · ${data.repo}`,
      title: data.title || ghShort(ref.key, ref.url),
      text: data.text,
      state: GH_STATES[data.state] ? { kind: data.state, label: T[GH_STATES[data.state]] } : null,
      meta,
    });
  },
});

const hostOf = (url) => tryGet(() => new URL(url).hostname.replace(/^www\./i, '')) || '';

function hostText(href) {
  const u = tryGet(() => new URL(href));
  if (!u) return href;
  const host = u.hostname.replace(/^www\./i, '');
  const seg = u.pathname.split('/').filter(Boolean).pop() || '';
  const tail = cleanText(tryGet(() => decodeURIComponent(seg)) ?? seg, 60);
  return tail ? `${host} › ${tail}` : host;
}

function decodeHtml(bytes, type) {
  const { bomEncoding, headMetadata } = require('./fetch');
  const bom = bomEncoding(bytes);
  if (bom) return new TextDecoder(bom).decode(bytes);
  const head = headMetadata(new TextDecoder('latin1').decode(bytes.subarray(0, 4096)));
  const label = /charset=["']?([\w-]+)/i.exec(type)?.[1]
    || /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]
    || 'utf-8';
  return tryGet(() => new TextDecoder(label).decode(bytes)) ?? new TextDecoder('utf-8').decode(bytes);
}

const webFrame = (ref, data) => ({
  provider: 'web',
  icon: 'globe',
  site: data?.site || hostOf(ref.url),
  title: data?.title || hostText(ref.url),
  text: data?.text,
  url: ref.url,
});

const webProvider = linkProvider({
  id: 'web',
  frame: webFrame,
  shortText: (_key, url) => hostText(url),
  ttl: () => 7 * 24 * HOUR,
  match(url) {
    if (!fetchable(url)) return null;
    const u = new URL(url);
    u.hash = '';
    return u.href;
  },
  async fetch(ref, { signal } = {}) {
    if (!fetchable(ref.key)) return { state: 'gone' };
    const { request, headersOf, isRefusal, headMetadata } = require('./fetch');
    let res;
    try {
      res = await request(ref.key, {
        signal,
        headers: {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Language': lang.T === STRINGS.zh ? 'zh-CN,zh;q=0.9,en;q=0.8' : 'en;q=0.9,*;q=0.5',
        },
        maxBytes: MAX_WEB_BYTES,
        truncate: true,
        stopAtHead: true,
        validateUrl: fetchable,
      });
    } catch (err) {
      if (isRefusal(err)) return { state: 'refused', reason: err.message };
      throw err;
    }
    if (res.status === 404 || res.status === 410) return { state: 'gone' };
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const host = hostOf(ref.url);
    const type = headersOf(res)['content-type'] || '';
    if (!/text\/html|application\/xhtml\+xml/i.test(type)) {
      return { state: 'ok', data: { v: 1, site: host, title: '', text: '' } };
    }
    const html = decodeHtml(new Uint8Array(res.arrayBuffer).subarray(0, MAX_WEB_BYTES), type);
    const doc = new DOMParser().parseFromString(headMetadata(html), 'text/html');
    const values = new Map();
    for (const el of doc.querySelectorAll('meta')) {
      const content = el.getAttribute('content');
      if (!content?.trim()) continue;
      for (const attr of ['property', 'name', 'itemprop']) {
        const key = el.getAttribute(attr)?.trim().toLowerCase();
        if (key && !values.has(key)) values.set(key, content);
      }
    }
    const meta = (...names) => names.map((n) => values.get(n)).find(Boolean) || '';
    return {
      state: 'ok',
      data: {
        v: 1,
        site: cleanText(meta('og:site_name') || host, 80),
        title: cleanText(meta('og:title', 'twitter:title') || doc.title, 200),
        text: cleanText(meta('og:description', 'twitter:description', 'description'), 400),
      },
    };
  },
  render: (host, data, _settings, ref) => renderLinkCard(host, webFrame(ref, data)),
});

const PROVIDERS = [x, githubProvider, webProvider];
const byId = new Map(PROVIDERS.map((p) => [p.id, p]));

function resolve(url, titled) {
  for (const provider of titled ? PROVIDERS : [x]) {
    const key = provider.match(url);
    if (key) return { id: `${provider.id}:${key}`, provider, key, url };
  }
  return null;
}

function shortText(url) {
  for (const provider of [x, githubProvider]) {
    const key = provider.match(url);
    const text = key && provider.shortText(key, url);
    if (text) return text;
  }
  return webProvider.shortText(null, url);
}

module.exports = { PROVIDERS, byId, resolve, shortText, githubProvider, webProvider };
