import http from 'node:http';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export const SAMPLE_COMMIT = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b';
export const LOOPBACK_HOST = '127.0.0.1';
export const DEFAULT_PAGE_SIZE = 30;
export const MAX_PAGE_SIZE = 100;
export const RATE_LIMITS = Object.freeze({ core: 5000, graphql: 5000, search: 30 });
export const RATE_WINDOW_SECONDS = Object.freeze({ core: 3600, graphql: 3600, search: 60 });
export const EVENTS_POLL_INTERVAL_SECONDS = 60;
export const SECONDARY_RETRY_AFTER_SECONDS = 60;
export const GRAPHQL_MODES = Object.freeze(['ok', 'missing', 'no-counts']);
export const RATE_LIMIT_KINDS = Object.freeze(['primary', 'secondary']);

const DOCS = 'https://docs.github.com/rest';
const sha1 = text => createHash('sha1').update(text).digest('hex');
const opaqueTag = tag => String(tag).trim().replace(/^W\//, '');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const now = () => new Date().toISOString();
const failure = (status, message, extra = {}) => ({ status, body: { message, documentation_url: DOCS, ...extra } });

export function etagOf(payload, { weak = true } = {}) {
  const tag = `"${sha1(payload).slice(0, 16)}"`;
  return weak ? `W/${tag}` : tag;
}

export function matchesEtag(header, etag) {
  if (!header || !etag) return false;
  if (String(header).trim() === '*') return true;
  return String(header).split(',').some(tag => opaqueTag(tag) === opaqueTag(etag));
}

export function sampleState(repo = 'acme/widgets') {
  const user = login => ({ login, avatar_url: '', html_url: `https://github.com/${login}` });
  const at = (days, hours = 0) => new Date(Date.UTC(2026, 10, 10, 12) - days * 86400000 - hours * 3600000).toISOString();
  const [owner, name] = repo.split('/');
  const html = (kind, n) => `https://github.com/${owner}/${name}/${kind}/${n}`;
  return {
    repo, id: 1, defaultBranch: 'main', private: false, viewer: 'bob', graphql: 'ok',
    items: [
      { number: 1, title: 'Document the sync protocol', state: 'open', user: user('maint'), assignees: [user('bob')], labels: [{ name: 'docs', color: '0e8a16' }], comments: 1, created_at: at(9), updated_at: at(2), body: 'The protocol needs **one page**.\n\n- [ ] outline\n- [ ] examples', html_url: html('issues', 1) },
      { number: 2, title: 'Crash when the vault is empty', state: 'closed', state_reason: 'completed', user: user('bob'), assignees: [], labels: [{ name: 'bug', color: 'd73a4a' }], comments: 0, created_at: at(8), updated_at: at(5), closed_at: at(5), body: 'Steps:\n\n1. Open an empty vault.', html_url: html('issues', 2) },
      { number: 3, title: 'Add the protocol page', state: 'open', draft: false, user: user('maint'), assignees: [], labels: [], comments: 0, created_at: at(1), updated_at: at(0, 3), body: 'Closes #1.', html_url: html('pull', 3),
        pull_request: { url: '', html_url: html('pull', 3) }, requested_reviewers: [user('bob')], head: { ref: 'docs/protocol', sha: 'a'.repeat(40) }, base: { ref: 'main' }, merged: false, mergeable_state: 'clean', additions: 12, deletions: 1, changed_files: 1 },
      { number: 4, title: 'Fix the empty vault crash', state: 'closed', draft: false, user: user('bob'), assignees: [], labels: [], comments: 0, created_at: at(6), updated_at: at(5), closed_at: at(5), merged_at: at(5), body: 'Fixes #2.', html_url: html('pull', 4),
        pull_request: { url: '', html_url: html('pull', 4), merged_at: at(5) }, requested_reviewers: [], head: { ref: 'fix/empty', sha: 'b'.repeat(40) }, base: { ref: 'main' }, merged: true, additions: 3, deletions: 2, changed_files: 1 },
    ],
    comments: { 1: [{ id: 11, user: user('bob'), created_at: at(2), updated_at: at(2), body: 'I can take the examples.', html_url: `${html('issues', 1)}#issuecomment-11` }] },
    reviews: { 3: [] },
    reviewComments: { 3: [] },
    files: { 3: [{ filename: 'docs/protocol.md', status: 'added', additions: 12, deletions: 0, changes: 12, patch: '@@ -0,0 +1,3 @@\n+# Protocol\n+\n+One page.' }] },
    checks: { ['a'.repeat(40)]: { state: 'success', runs: [{ name: 'test', status: 'completed', conclusion: 'success', html_url: '' }] } },
    commits: { [SAMPLE_COMMIT]: { message: 'Fix the widget loader when the cache is cold\n\nThe registry was read before it was filled.', author: 'maint', date: at(3),
      files: [{ filename: 'src/loader.js', status: 'modified', additions: 4, deletions: 1, changes: 5, patch: '@@ -1,2 +1,5 @@\n-load();\n+await registry.ready;\n+load();' }] } },
    contents: {}, refs: { main: 'c'.repeat(40) }, events: [],
  };
}

export function normalizeRule(rule = {}) {
  const exact = rule.path;
  const pathPattern = exact instanceof RegExp ? exact : typeof exact === 'string' ? { test: value => value === exact } : null;
  if (rule.rateLimit && !RATE_LIMIT_KINDS.includes(rule.rateLimit)) throw new TypeError(`rateLimit must be ${RATE_LIMIT_KINDS.join(' or ')}`);
  return {
    method: rule.method ? String(rule.method).toUpperCase() : null, path: pathPattern,
    delayMs: Math.max(0, Number(rule.delayMs) || 0), hold: Boolean(rule.hold), offline: Boolean(rule.offline), sso: Boolean(rule.sso),
    status: Number(rule.status) || 0, body: rule.body, headers: rule.headers || {}, rateLimit: rule.rateLimit || null, resource: rule.resource || null,
    times: Number.isFinite(rule.times) ? rule.times : Infinity,
  };
}

export function resourceOf(pathname) {
  if (pathname === '/graphql') return 'graphql';
  if (pathname.startsWith('/search/')) return 'search';
  return 'core';
}

function searchFilters(query, viewer) {
  const filters = { repos: [], kind: null, state: null, reviewRequested: null, author: null, assignee: null, words: [], needsViewer: false };
  for (const term of String(query).split(/\s+/).filter(Boolean)) {
    const colon = term.indexOf(':');
    const key = colon > 0 ? term.slice(0, colon).toLowerCase() : '', value = colon > 0 ? term.slice(colon + 1) : '';
    const person = () => { if (value === '@me') filters.needsViewer = true; return value === '@me' ? viewer : value; };
    if (!key) filters.words.push(term.toLowerCase());
    else if (key === 'repo') filters.repos.push(value.toLowerCase());
    else if ((key === 'is' || key === 'type') && ['pr', 'pull-request'].includes(value)) filters.kind = 'pr';
    else if ((key === 'is' || key === 'type') && value === 'issue') filters.kind = 'issue';
    else if ((key === 'is' || key === 'state') && ['open', 'closed'].includes(value)) filters.state = value;
    else if (key === 'review-requested') filters.reviewRequested = person();
    else if (key === 'author') filters.author = person();
    else if (key === 'assignee') filters.assignee = person();
  }
  return filters;
}

function checkRunState(run) {
  if (run.status !== 'completed') return String(run.status || 'in_progress').toUpperCase();
  return String(run.conclusion || 'neutral').toUpperCase();
}

function rollupState(runs) {
  if (!runs.length) return null;
  if (runs.some(run => run.status === 'completed' && ['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure'].includes(run.conclusion))) return 'FAILURE';
  if (runs.some(run => run.status !== 'completed')) return 'PENDING';
  return 'SUCCESS';
}

export async function startMockGitHub({ state = sampleState(), token = null, rules = [], gzip = false, weakEtags = true } = {}) {
  const requests = [], activeRules = rules.map(normalizeRule), waiting = new Set(), sockets = new Set();
  const windows = Object.fromEntries(Object.keys(RATE_LIMITS).map(resource => [resource, { start: Math.floor(Date.now() / 1000), used: 0 }]));
  const meter = resource => {
    const window = windows[resource], seconds = Math.floor(Date.now() / 1000);
    if (seconds - window.start >= RATE_WINDOW_SECONDS[resource]) { window.start = seconds; window.used = 0; }
    return window;
  };
  const resetOf = resource => meter(resource).start + RATE_WINDOW_SECONDS[resource];
  const [owner, name] = state.repo.split('/');
  const base = `/repos/${owner}/${name}`, byId = () => `/repositories/${state.id || 1}`;
  state.events ||= [];
  state.reviewComments ||= {};
  state.graphql ||= 'ok';
  let origin = '', eventCount = state.events.length;

  const isPull = item => Boolean(item.pull_request);
  const itemOf = n => state.items.find(entry => entry.number === Number(n));
  const viewer = () => ({ login: state.viewer, id: 1, type: 'User', avatar_url: '', html_url: `https://github.com/${state.viewer}` });
  const record = (type, payload) => {
    state.events.unshift({ id: String(++eventCount), type, actor: { id: 1, login: state.viewer, display_login: state.viewer }, repo: { id: state.id || 1, name: state.repo, url: `${origin}${base}` }, payload, public: !state.private, created_at: now() });
  };
  const nextId = () => 1000 + requests.length;

  function page(items, url, linkPath) {
    const size = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(url.searchParams.get('per_page')) || DEFAULT_PAGE_SIZE));
    const number = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1));
    const last = Math.max(1, Math.ceil(items.length / size));
    const link = target => { const next = new URL(linkPath, origin); for (const [key, value] of url.searchParams) next.searchParams.set(key, value); next.searchParams.set('page', String(target)); return `<${next.href}>`; };
    const relations = [];
    if (number > 1) relations.push(`${link(number - 1)}; rel="prev"`, `${link(1)}; rel="first"`);
    if (number < last) relations.push(`${link(number + 1)}; rel="next"`, `${link(last)}; rel="last"`);
    return { slice: items.slice((number - 1) * size, number * size), headers: relations.length ? { link: relations.join(', ') } : {} };
  }
  const listAnswer = (items, url, linkPath, extra = {}) => { const { slice, headers } = page(items, url, linkPath); return { status: 200, body: slice, headers: { ...headers, ...extra } }; };

  function pullNode(item, withCounts) {
    const sha = item.head?.sha || '';
    const runs = state.checks[sha]?.runs || [];
    const latest = new Map();
    for (const review of state.reviews[item.number] || []) if (['APPROVED', 'CHANGES_REQUESTED'].includes(review.state)) latest.set(review.user.login, review.state);
    const decisions = [...latest.values()];
    const counts = {};
    for (const run of runs) counts[checkRunState(run)] = (counts[checkRunState(run)] || 0) + 1;
    const rollup = runs.length ? { state: rollupState(runs), ...(withCounts ? { contexts: { checkRunCountsByState: Object.entries(counts).map(([key, count]) => ({ state: key, count })), statusContextCountsByState: [] } } : {}) } : null;
    return {
      number: item.number, isDraft: Boolean(item.draft), state: item.merged ? 'MERGED' : String(item.state).toUpperCase(), merged: Boolean(item.merged), updatedAt: item.updated_at,
      reviewDecision: decisions.includes('CHANGES_REQUESTED') ? 'CHANGES_REQUESTED' : decisions.includes('APPROVED') ? 'APPROVED' : (item.requested_reviewers || []).length ? 'REVIEW_REQUIRED' : null,
      mergeable: item.mergeable_state === 'dirty' ? 'CONFLICTING' : 'MERGEABLE', headRefOid: sha,
      comments: { totalCount: (state.comments[item.number] || []).length },
      reviewRequests: { nodes: (item.requested_reviewers || []).map(user => ({ requestedReviewer: { __typename: 'User', login: user.login } })) },
      latestOpinionatedReviews: { nodes: [...latest].map(([login, value]) => ({ state: value, author: { login } })) },
      commits: { nodes: [{ commit: { oid: sha, statusCheckRollup: rollup } }] },
    };
  }

  function graphql(body) {
    if (state.graphql === 'missing') return { ...failure(404, 'Not Found'), resource: 'graphql' };
    const query = String(body?.query || ''), variables = body?.variables || {};
    if (state.graphql === 'no-counts' && query.includes('checkRunCountsByState')) {
      return { status: 200, resource: 'graphql', cache: false, body: { errors: [{ path: ['query'], extensions: { code: 'undefinedField', typeName: 'StatusCheckRollupContextConnection', fieldName: 'checkRunCountsByState' }, message: "Field 'checkRunCountsByState' doesn't exist on type 'StatusCheckRollupContextConnection'" }] } };
    }
    const data = { rateLimit: { cost: 1, remaining: Math.max(0, RATE_LIMITS.graphql - meter('graphql').used - 1), resetAt: new Date(resetOf('graphql') * 1000).toISOString() } };
    if (/\brepository\s*\(/.test(query)) {
      const same = `${variables.owner}/${variables.name}`.toLowerCase() === state.repo.toLowerCase();
      if (!same) return { status: 200, resource: 'graphql', cache: false, body: { data: { ...data, repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: `Could not resolve to a Repository with the name '${variables.owner}/${variables.name}'.` }] } };
      data.repository = {};
      for (const [, alias, number] of query.matchAll(/(\w+)\s*:\s*pullRequest\(\s*number:\s*(\d+)\s*\)/g)) {
        const item = itemOf(number);
        data.repository[alias] = item && isPull(item) ? pullNode(item, query.includes('checkRunCountsByState')) : null;
      }
    }
    if (/\bviewer\s*\{/.test(query)) data.viewer = { login: state.viewer };
    return { status: 200, resource: 'graphql', cache: false, body: { data } };
  }

  function search(url, auth) {
    const filters = searchFilters(url.searchParams.get('q') || '', state.viewer);
    if (filters.needsViewer && !auth) return failure(401, 'Requires authentication');
    let items = filters.repos.length && !filters.repos.includes(state.repo.toLowerCase()) ? [] : state.items.filter(item =>
      (!filters.kind || (filters.kind === 'pr') === isPull(item))
      && (!filters.state || item.state === filters.state)
      && (!filters.reviewRequested || (item.requested_reviewers || []).some(user => user.login === filters.reviewRequested))
      && (!filters.author || item.user?.login === filters.author)
      && (!filters.assignee || (item.assignees || []).some(user => user.login === filters.assignee))
      && filters.words.every(word => `${item.title} ${item.body || ''}`.toLowerCase().includes(word)));
    if (url.searchParams.get('sort') === 'updated') items = [...items].sort((a, b) => (url.searchParams.get('order') === 'asc' ? 1 : -1) * String(a.updated_at).localeCompare(String(b.updated_at)));
    const { slice, headers } = page(items, url, '/search/issues');
    const shaped = slice.map(item => ({ ...item, repository_url: `${origin}${base}`, score: 1, ...(isPull(item) ? { pull_request: { ...item.pull_request, url: `${origin}${base}/pulls/${item.number}` } } : {}) }));
    return { status: 200, resource: 'search', headers, body: { total_count: items.length, incomplete_results: false, items: shaped } };
  }

  function repository(method, rest, url, body, needToken) {
    let match;
    if (rest === '' && method === 'GET') return { status: 200, body: { id: state.id || 1, full_name: state.repo, private: state.private, default_branch: state.defaultBranch, description: 'A synthetic repository for tests', stargazers_count: 7, language: 'JavaScript', html_url: `https://github.com/${state.repo}`, open_issues_count: state.items.filter(entry => entry.state === 'open').length } };
    if (rest === '/issues' && method === 'GET') {
      const wanted = url.searchParams.get('state') || 'open', since = url.searchParams.get('since');
      return listAnswer(state.items.filter(entry => (wanted === 'all' || entry.state === wanted) && (!since || entry.updated_at >= since)), url, `${byId()}/issues`);
    }
    if (rest === '/pulls' && method === 'GET') {
      const wanted = url.searchParams.get('state') || 'open', head = url.searchParams.get('head');
      const branch = head ? head.slice(head.indexOf(':') + 1) : null;
      return listAnswer(state.items.filter(entry => isPull(entry) && (wanted === 'all' || entry.state === wanted) && (!branch || entry.head?.ref === branch)), url, `${byId()}/pulls`);
    }
    if (rest === '/pulls' && method === 'POST') {
      if (needToken()) return needToken.answer;
      const number = Math.max(0, ...state.items.map(entry => entry.number)) + 1, created = now();
      const pull = { number, title: String(body?.title || ''), state: 'open', draft: Boolean(body?.draft), user: viewer(), assignees: [], labels: [], comments: 0, created_at: created, updated_at: created, body: String(body?.body || ''), html_url: `https://github.com/${state.repo}/pull/${number}`, pull_request: { html_url: `https://github.com/${state.repo}/pull/${number}` }, requested_reviewers: [], head: { ref: body?.head, sha: state.refs[body?.head] || 'e'.repeat(40) }, base: { ref: body?.base }, merged: false };
      state.items.push(pull);
      record('PullRequestEvent', { action: 'opened', number, pull_request: { number, title: pull.title } });
      return { status: 201, body: pull };
    }
    if ((match = rest.match(/^\/(issues|pulls)\/(\d+)$/)) && method === 'GET') {
      const found = itemOf(match[2]);
      return found && (match[1] === 'issues' || isPull(found)) ? { status: 200, body: found } : failure(404, 'Not Found');
    }
    if ((match = rest.match(/^\/issues\/(\d+)\/comments$/))) {
      const found = itemOf(match[1]);
      if (!found) return failure(404, 'Not Found');
      const list = state.comments[match[1]] || (state.comments[match[1]] = []);
      if (method === 'GET') return listAnswer(list, url, `${byId()}/issues/${match[1]}/comments`);
      if (method === 'POST') {
        if (needToken()) return needToken.answer;
        if (!String(body?.body || '').trim()) return failure(422, 'Validation Failed');
        const created = { id: nextId(), user: viewer(), created_at: now(), updated_at: now(), body: String(body.body), html_url: '' };
        list.push(created); found.comments = list.length; found.updated_at = created.created_at;
        record('IssueCommentEvent', { action: 'created', issue: { number: found.number }, comment: { id: created.id } });
        return { status: 201, body: created };
      }
    }
    if ((match = rest.match(/^\/(issues|pulls)\/comments\/(\d+)$/)) && ['PATCH', 'DELETE'].includes(method)) {
      if (needToken()) return needToken.answer;
      const lists = match[1] === 'issues' ? state.comments : state.reviewComments;
      for (const list of Object.values(lists)) {
        const index = list.findIndex(comment => comment.id === Number(match[2]));
        if (index < 0) continue;
        if (list[index].user?.login !== state.viewer) return failure(403, 'Must have admin rights to Repository.');
        if (method === 'DELETE') { list.splice(index, 1); return { status: 204 }; }
        if (!String(body?.body || '').trim()) return failure(422, 'Validation Failed');
        list[index] = { ...list[index], body: String(body.body), updated_at: now() };
        return { status: 200, body: list[index] };
      }
      return failure(404, 'Not Found');
    }
    if ((match = rest.match(/^\/pulls\/(\d+)\/reviews$/))) {
      const found = itemOf(match[1]);
      if (!found || !isPull(found)) return failure(404, 'Not Found');
      const list = state.reviews[match[1]] || (state.reviews[match[1]] = []);
      if (method === 'GET') return listAnswer(list, url, `${byId()}/pulls/${match[1]}/reviews`);
      if (method === 'POST') {
        if (needToken()) return needToken.answer;
        if (!['APPROVE', 'REQUEST_CHANGES', 'COMMENT'].includes(body?.event)) return failure(422, 'Unprocessable Entity');
        const review = { id: 2000 + requests.length, user: viewer(), state: { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' }[body.event], body: String(body.body || ''), submitted_at: now(), html_url: '' };
        list.push(review);
        found.requested_reviewers = (found.requested_reviewers || []).filter(reviewer => reviewer.login !== state.viewer);
        found.updated_at = review.submitted_at;
        record('PullRequestReviewEvent', { action: 'created', pull_request: { number: found.number }, review: { id: review.id, state: review.state } });
        return { status: 200, body: review };
      }
    }
    if ((match = rest.match(/^\/pulls\/(\d+)\/comments$/))) {
      const found = itemOf(match[1]);
      if (!found || !isPull(found)) return failure(404, 'Not Found');
      const list = state.reviewComments[match[1]] || (state.reviewComments[match[1]] = []);
      if (method === 'GET') return listAnswer(list, url, `${byId()}/pulls/${match[1]}/comments`);
      if (method === 'POST') {
        if (needToken()) return needToken.answer;
        const parent = body?.in_reply_to ? list.find(comment => comment.id === Number(body.in_reply_to)) : null;
        if (!String(body?.body || '').trim() || (!parent && !body?.path) || (body?.in_reply_to && !parent)) return failure(422, 'Validation Failed');
        const created = { id: nextId(), pull_request_review_id: null, path: parent?.path || String(body.path), line: parent?.line ?? (Number(body.line) || null), side: parent?.side || body.side || 'RIGHT',
          commit_id: parent?.commit_id || String(body.commit_id || found.head?.sha || ''), diff_hunk: parent?.diff_hunk || '@@ -1 +1 @@', user: viewer(), body: String(body.body), created_at: now(), updated_at: now(),
          html_url: `https://github.com/${state.repo}/pull/${found.number}#discussion_r${requests.length}`, ...(parent ? { in_reply_to_id: parent.id } : {}) };
        list.push(created);
        found.updated_at = created.created_at;
        record('PullRequestReviewCommentEvent', { action: 'created', pull_request: { number: found.number }, comment: { id: created.id } });
        return { status: 201, body: created };
      }
    }
    if ((match = rest.match(/^\/pulls\/(\d+)\/requested_reviewers$/))) {
      const found = itemOf(match[1]);
      if (!found || !isPull(found)) return failure(404, 'Not Found');
      found.requested_reviewers ||= [];
      if (method === 'GET') return { status: 200, body: { users: found.requested_reviewers, teams: found.requested_teams || [] } };
      if (needToken()) return needToken.answer;
      const logins = (Array.isArray(body?.reviewers) ? body.reviewers : []).map(String);
      if (!logins.length) return failure(422, 'Validation Failed');
      if (method === 'POST') {
        for (const login of logins) if (!found.requested_reviewers.some(user => user.login === login)) found.requested_reviewers.push({ login, avatar_url: '', html_url: `https://github.com/${login}` });
        record('PullRequestEvent', { action: 'review_requested', number: found.number, requested_reviewers: logins });
        return { status: 201, body: found };
      }
      if (method === 'DELETE') {
        found.requested_reviewers = found.requested_reviewers.filter(user => !logins.includes(user.login));
        record('PullRequestEvent', { action: 'review_request_removed', number: found.number, requested_reviewers: logins });
        return { status: 200, body: found };
      }
    }
    if ((match = rest.match(/^\/pulls\/(\d+)\/files$/)) && method === 'GET') return listAnswer(state.files[match[1]] || [], url, `${byId()}/pulls/${match[1]}/files`);
    if ((match = rest.match(/^\/commits\/([0-9a-f]{40})\/check-runs$/)) && method === 'GET') {
      const runs = state.checks[match[1]]?.runs || [];
      const { slice, headers } = page(runs, url, `${byId()}/commits/${match[1]}/check-runs`);
      return { status: 200, headers, body: { total_count: runs.length, check_runs: slice } };
    }
    if ((match = rest.match(/^\/commits\/([0-9a-f]{40})\/status$/)) && method === 'GET') return { status: 200, body: { state: state.checks[match[1]]?.state || 'pending', statuses: state.checks[match[1]]?.statuses || [] } };
    if ((match = rest.match(/^\/commits\/([0-9a-f]{7,40})$/)) && method === 'GET') {
      const sha = Object.keys(state.commits || {}).find(key => key.startsWith(match[1])), commit = sha && state.commits[sha];
      if (!commit) return failure(404, 'No commit found for SHA');
      const person = { name: commit.author, email: `${commit.author}@users.noreply.github.com`, date: commit.date };
      const account = { login: commit.author, avatar_url: '', html_url: `https://github.com/${commit.author}` };
      return { status: 200, body: { sha, html_url: `https://github.com/${state.repo}/commit/${sha}`, commit: { message: commit.message, author: person, committer: person }, author: account, committer: account, parents: [{ sha: 'c'.repeat(40) }], stats: { additions: 4, deletions: 1, total: 5 }, files: commit.files || [] } };
    }
    if ((match = rest.match(/^\/git\/ref\/heads\/(.+)$/)) && method === 'GET') {
      const branch = decodeURIComponent(match[1]), sha = state.refs[branch];
      return sha ? { status: 200, body: { ref: `refs/heads/${branch}`, object: { sha, type: 'commit' } } } : failure(404, 'Not Found');
    }
    if ((match = rest.match(/^\/git\/matching-refs\/heads\/(.*)$/)) && method === 'GET') {
      const prefix = decodeURIComponent(match[1]);
      const refs = Object.keys(state.refs).filter(branch => branch.startsWith(prefix)).sort().map(branch => ({ ref: `refs/heads/${branch}`, object: { sha: state.refs[branch], type: 'commit' } }));
      return listAnswer(refs, url, `${byId()}/git/matching-refs/heads/${match[1]}`);
    }
    if ((match = rest.match(/^\/branches\/(.+)$/)) && method === 'GET') {
      const branch = decodeURIComponent(match[1]), sha = state.refs[branch];
      if (!sha) return failure(404, 'Branch not found');
      const date = state.commits?.[sha]?.date, person = { name: 'maint', email: 'maint@users.noreply.github.com', ...(date ? { date } : {}) };
      return { status: 200, body: { name: branch, commit: { sha, commit: { author: person, committer: person } }, protected: false } };
    }
    if (rest === '/git/refs' && method === 'POST') {
      if (needToken()) return needToken.answer;
      const branch = String(body?.ref || '').replace(/^refs\/heads\//, '');
      if (!branch || state.refs[branch]) return failure(422, 'Reference already exists');
      state.refs[branch] = body.sha;
      record('CreateEvent', { ref: branch, ref_type: 'branch' });
      return { status: 201, body: { ref: body.ref, object: { sha: body.sha, type: 'commit' } } };
    }
    if ((match = rest.match(/^\/git\/refs\/heads\/(.+)$/)) && method === 'DELETE') {
      if (needToken()) return needToken.answer;
      const branch = decodeURIComponent(match[1]);
      if (!state.refs[branch]) return failure(422, 'Reference does not exist');
      delete state.refs[branch];
      record('DeleteEvent', { ref: branch, ref_type: 'branch' });
      return { status: 204 };
    }
    if ((match = rest.match(/^\/contents\/(.+)$/))) {
      const file = decodeURIComponent(match[1]), branch = url.searchParams.get('ref') || body?.branch || state.defaultBranch, key = `${branch}:${file}`;
      if (method === 'GET') {
        const found = state.contents[key];
        return found ? { status: 200, body: { path: file, sha: found.sha, encoding: 'base64', content: Buffer.from(found.text, 'utf8').toString('base64') } } : failure(404, 'Not Found');
      }
      if (method === 'PUT') {
        if (needToken()) return needToken.answer;
        const existing = state.contents[key];
        if (existing && !body?.sha) return failure(422, 'Invalid request.\n\n"sha" wasn\'t supplied.');
        if (existing && body.sha !== existing.sha) return failure(409, `${file} does not match ${body.sha}`);
        const text = Buffer.from(String(body?.content || ''), 'base64').toString('utf8'), sha = sha1(text);
        const commit = sha1([state.refs[branch], branch, file, sha].join('\0'));
        state.contents[key] = { sha, text, message: body?.message || '' };
        state.refs[branch] = commit;
        for (const pull of state.items.filter(item => isPull(item) && item.state === 'open' && item.head?.ref === branch)) pull.head.sha = commit;
        record('PushEvent', { ref: `refs/heads/${branch}`, size: 1, commits: [{ message: body?.message || '' }] });
        return { status: existing ? 200 : 201, body: { content: { path: file, sha }, commit: { sha: commit } } };
      }
    }
    if (rest === '/events' && method === 'GET') return listAnswer(state.events, url, `${byId()}/events`, { 'x-poll-interval': String(EVENTS_POLL_INTERVAL_SECONDS) });
    return failure(404, 'Not Found');
  }

  function route(entry, url, body, auth) {
    const method = entry.method, pathname = entry.path;
    const needToken = () => {
      if (!auth) { needToken.answer = failure(401, 'Requires authentication'); return true; }
      if (token && auth !== `Bearer ${token}`) { needToken.answer = failure(401, 'Bad credentials'); return true; }
      return false;
    };
    if (state.private && needToken()) return needToken.answer;
    if (method === 'GET' && pathname === '/user') return needToken() ? needToken.answer : { status: 200, body: { login: state.viewer, id: 1, type: 'User' } };
    if (method === 'GET' && pathname === '/rate_limit') {
      const resources = Object.fromEntries(Object.entries(RATE_LIMITS).map(([resource, limit]) => [resource, { limit, used: meter(resource).used, remaining: Math.max(0, limit - meter(resource).used), reset: resetOf(resource) }]));
      return { status: 200, cache: false, counted: false, body: { resources, rate: resources.core } };
    }
    if (method === 'POST' && pathname === '/graphql') return needToken() ? { ...needToken.answer, resource: 'graphql' } : graphql(body);
    if (method === 'GET' && pathname === '/search/issues') return { resource: 'search', ...search(url, auth) };
    const local = pathname === byId() || pathname.startsWith(`${byId()}/`) ? `${base}${pathname.slice(byId().length)}` : pathname;
    if (local === base || local.startsWith(`${base}/`)) return repository(method, local.slice(base.length), url, body, needToken);
    return failure(404, 'Not Found');
  }

  function ruleAnswer(rule, entry) {
    const resource = rule.resource || resourceOf(entry.path);
    if (rule.sso) return { ...failure(403, 'Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.'), resource, cache: false, headers: { 'x-github-sso': `required; url=https://github.com/orgs/${owner}/sso?authorization_request=e2e` } };
    if (rule.rateLimit === 'primary') {
      const reset = String(resetOf(resource));
      if (resource === 'graphql') return { status: 200, resource, cache: false, exhausted: true, headers: { 'x-ratelimit-reset': reset }, body: { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded for user ID 1.' }] } };
      return { ...failure(403, 'API rate limit exceeded for user ID 1.'), resource, cache: false, exhausted: true, headers: { 'x-ratelimit-reset': reset } };
    }
    if (rule.rateLimit === 'secondary') return { ...failure(403, 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.'), resource, cache: false, headers: { 'retry-after': String(SECONDARY_RETRY_AFTER_SECONDS) } };
    if (rule.status) return { status: rule.status, body: rule.body === undefined ? { message: http.STATUS_CODES[rule.status] || 'Error' } : rule.body, headers: rule.headers, resource, cache: false };
    return null;
  }

  function write(req, res, entry, answer) {
    const resource = answer.resource || resourceOf(entry.path);
    let payload = answer.body === undefined ? '' : typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body);
    const etag = answer.status === 200 && req.method === 'GET' && answer.cache !== false ? etagOf(payload, { weak: weakEtags }) : null;
    const notModified = Boolean(etag) && matchesEtag(req.headers['if-none-match'], etag);
    const window = meter(resource);
    if (!notModified && answer.counted !== false && entry.auth === 'present') window.used += 1;
    const limit = RATE_LIMITS[resource];
    const rate = { 'x-ratelimit-resource': resource, 'x-ratelimit-limit': String(limit), 'x-ratelimit-used': String(window.used),
      'x-ratelimit-remaining': String(answer.exhausted ? 0 : Math.max(0, limit - window.used)), 'x-ratelimit-reset': String(resetOf(resource)) };
    if (notModified) {
      entry.status = 304;
      res.writeHead(304, { etag, ...rate });
      res.end();
      return;
    }
    const headers = { ...rate, ...answer.headers, ...(etag ? { etag } : {}) };
    if (payload) headers['content-type'] ||= 'application/json; charset=utf-8';
    if (gzip && payload && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) { payload = gzipSync(payload); headers['content-encoding'] = 'gzip'; }
    entry.status = answer.status;
    res.writeHead(answer.status, headers);
    res.end(payload);
  }

  function holdFor(entry) {
    entry.held = true;
    return new Promise(resolve => { waiting.add({ entry, release: resolve }); }).then(() => { entry.held = false; });
  }

  async function handle(req, res, raw) {
    const entry = { at: Date.now(), method: req.method, path: req.url, query: {}, auth: 'absent', tokenOk: null, body: null, ifNoneMatch: req.headers['if-none-match'] || null, status: 0, ms: 0 };
    requests.push(entry);
    try {
      const url = new URL(req.url, origin);
      entry.path = url.pathname.replace(/\/+$/, '') || '/';
      entry.query = Object.fromEntries(url.searchParams);
      const text = raw.toString('utf8');
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch { body = text; }
      entry.body = body;
      const auth = req.headers.authorization || '';
      entry.auth = auth ? 'present' : 'absent';
      entry.tokenOk = token ? auth === `Bearer ${token}` : null;
      const rule = activeRules.find(candidate => candidate.times > 0 && (!candidate.method || candidate.method === entry.method) && (!candidate.path || candidate.path.test(entry.path))) || null;
      if (rule) { rule.times -= 1; entry.rule = activeRules.indexOf(rule); }
      if (rule?.hold) await holdFor(entry);
      if (rule?.delayMs) await wait(rule.delayMs);
      if (rule?.offline) { entry.error = 'the connection was dropped (offline rule)'; req.socket.destroy(); return; }
      write(req, res, entry, (rule && ruleAnswer(rule, entry)) || route(entry, url, body, auth));
    } catch (error) {
      entry.error = error?.message || String(error);
      entry.status = 500;
      if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ message: 'The stand-in could not answer this request.' })); }
    } finally {
      entry.ms = Date.now() - entry.at;
    }
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => { void handle(req, res, Buffer.concat(chunks)); });
    req.on('error', () => {});
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, LOOPBACK_HOST, resolve); });
  const { address, port } = server.address();
  origin = `http://${LOOPBACK_HOST}:${port}`;
  const release = (pattern = null) => {
    const test = pattern instanceof RegExp ? path => pattern.test(path) : typeof pattern === 'string' ? path => path === pattern : () => true;
    let released = 0;
    for (const held of [...waiting]) if (test(held.entry.path)) { waiting.delete(held); held.release(); released += 1; }
    return released;
  };
  return {
    url: origin, port, address, state, requests,
    rule(spec) { const rule = normalizeRule(spec); activeRules.push(rule); return () => { const index = activeRules.indexOf(rule); if (index >= 0) activeRules.splice(index, 1); }; },
    release,
    held: () => [...waiting].map(held => held.entry.path),
    close: () => new Promise(resolve => { release(); activeRules.length = 0; for (const socket of sockets) socket.destroy(); server.close(() => resolve()); }),
  };
}
