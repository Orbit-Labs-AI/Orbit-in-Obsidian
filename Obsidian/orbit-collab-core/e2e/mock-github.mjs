// A local stand-in for the GitHub REST API, for the e2e scenarios of Orbit Projects and Orbit Cards. It listens on
// 127.0.0.1 only, holds one synthetic repository, answers the endpoints the plugins call, supports ETags (304), and
// records every request so that a scenario can check what a plugin sent. Nothing leaves the machine and no real
// repository, user or token is involved: the token a plugin sends is only compared with the one the scenario set.
import http from 'node:http';
import { createHash } from 'node:crypto';

const json = value => JSON.stringify(value);
const etagOf = body => `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;

// state: { repo: 'owner/name', defaultBranch, private, items: [issue or pull], comments: {n: []}, reviews: {n: []},
//          files: {n: []}, checks: {sha: {runs: [], state}}, commits: {sha: {message, author, date, files}},
//          contents: {path: {sha, text}}, refs: {name: sha}, viewer }
// The commit that a card address names (also by its first seven digits).
export const SAMPLE_COMMIT = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b';
export function sampleState(repo = 'acme/widgets') {
  const user = login => ({ login, avatar_url: '', html_url: `https://github.com/${login}` });
  const at = (days, hours = 0) => new Date(Date.UTC(2026, 10, 10, 12) - days * 86400000 - hours * 3600000).toISOString();
  const [owner, name] = repo.split('/');
  const html = (kind, n) => `https://github.com/${owner}/${name}/${kind}/${n}`;
  return {
    repo, defaultBranch: 'main', private: false, viewer: 'bob',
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
    files: { 3: [{ filename: 'docs/protocol.md', status: 'added', additions: 12, deletions: 0, changes: 12, patch: '@@ -0,0 +1,3 @@\n+# Protocol\n+\n+One page.' }] },
    checks: { ['a'.repeat(40)]: { state: 'success', runs: [{ name: 'test', status: 'completed', conclusion: 'success', html_url: '' }] } },
    commits: { [SAMPLE_COMMIT]: { message: 'Fix the widget loader when the cache is cold\n\nThe registry was read before it was filled.', author: 'maint', date: at(3),
      files: [{ filename: 'src/loader.js', status: 'modified', additions: 4, deletions: 1, changes: 5, patch: '@@ -1,2 +1,5 @@\n-load();\n+await registry.ready;\n+load();' }] } },
    contents: {}, refs: { main: 'c'.repeat(40) },
  };
}

export async function startMockGitHub({ state = sampleState(), token = null } = {}) {
  const requests = [];
  const [owner, name] = state.repo.split('/');
  const base = `/repos/${owner}/${name}`;
  const isPull = item => Boolean(item.pull_request);
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const url = new URL(req.url, 'http://127.0.0.1'), path = url.pathname.replace(/\/+$/, '') || '/';
      const text = Buffer.concat(chunks).toString('utf8');
      let body = null; try { body = text ? JSON.parse(text) : null; } catch { body = text; }
      const auth = req.headers.authorization || '';
      requests.push({ method: req.method, path, query: Object.fromEntries(url.searchParams), auth: auth ? 'present' : 'absent', tokenOk: token ? auth === `Bearer ${token}` : null, body, ifNoneMatch: req.headers['if-none-match'] || null });
      const send = (status, value, headers = {}) => {
        const payload = value === undefined ? '' : json(value);
        const etag = status === 200 && req.method === 'GET' ? etagOf(payload) : null;
        if (etag && req.headers['if-none-match'] === etag) { res.writeHead(304, { etag, 'x-ratelimit-remaining': '4999' }); res.end(); return; }
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4999', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600), ...(etag ? { etag } : {}), ...headers });
        res.end(payload);
      };
      const needToken = () => { if (!auth) { send(401, { message: 'Requires authentication' }); return true; } if (token && auth !== `Bearer ${token}`) { send(401, { message: 'Bad credentials' }); return true; } return false; };
      if (state.private && needToken()) return;
      const item = n => state.items.find(entry => entry.number === Number(n));
      let m;
      if (req.method === 'GET' && path === '/user') { if (needToken()) return; return send(200, { login: state.viewer }); }
      if (req.method === 'GET' && path === base) return send(200, { full_name: state.repo, private: state.private, default_branch: state.defaultBranch, description: 'A synthetic repository for tests', stargazers_count: 7, language: 'JavaScript', html_url: `https://github.com/${state.repo}`, open_issues_count: state.items.filter(entry => entry.state === 'open').length });
      if (req.method === 'GET' && path === `${base}/issues`) {
        const wanted = url.searchParams.get('state') || 'open', since = url.searchParams.get('since');
        return send(200, state.items.filter(entry => (wanted === 'all' || entry.state === wanted) && (!since || entry.updated_at >= since)));
      }
      if (req.method === 'GET' && path === `${base}/pulls`) { const wanted = url.searchParams.get('state') || 'open'; return send(200, state.items.filter(entry => isPull(entry) && (wanted === 'all' || entry.state === wanted))); }
      if ((m = path.match(new RegExp(`^${base}/(issues|pulls)/(\\d+)$`))) && req.method === 'GET') { const found = item(m[2]); return found && (m[1] === 'issues' || isPull(found)) ? send(200, found) : send(404, { message: 'Not Found' }); }
      if ((m = path.match(new RegExp(`^${base}/issues/(\\d+)/comments$`)))) {
        if (!item(m[1])) return send(404, { message: 'Not Found' });
        const list = state.comments[m[1]] || (state.comments[m[1]] = []);
        if (req.method === 'GET') return send(200, list);
        if (req.method === 'POST') { if (needToken()) return; const created = { id: 1000 + requests.length, user: { login: state.viewer }, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), body: String(body?.body || ''), html_url: '' }; list.push(created); item(m[1]).comments = list.length; item(m[1]).updated_at = created.created_at; return send(201, created); }
      }
      if ((m = path.match(new RegExp(`^${base}/pulls/(\\d+)/reviews$`)))) {
        const found = item(m[1]); if (!found || !isPull(found)) return send(404, { message: 'Not Found' });
        const list = state.reviews[m[1]] || (state.reviews[m[1]] = []);
        if (req.method === 'GET') return send(200, list);
        if (req.method === 'POST') {
          if (needToken()) return;
          if (!['APPROVE', 'REQUEST_CHANGES', 'COMMENT'].includes(body?.event)) return send(422, { message: 'Unprocessable Entity' });
          const review = { id: 2000 + requests.length, user: { login: state.viewer }, state: { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' }[body.event], body: String(body.body || ''), submitted_at: new Date().toISOString(), html_url: '' };
          list.push(review); found.requested_reviewers = (found.requested_reviewers || []).filter(reviewer => reviewer.login !== state.viewer); found.updated_at = review.submitted_at; return send(200, review);
        }
      }
      if ((m = path.match(new RegExp(`^${base}/pulls/(\\d+)/files$`))) && req.method === 'GET') return send(200, state.files[m[1]] || []);
      if ((m = path.match(new RegExp(`^${base}/commits/([0-9a-f]{40})/check-runs$`))) && req.method === 'GET') { const runs = state.checks[m[1]]?.runs || []; return send(200, { total_count: runs.length, check_runs: runs }); }
      if ((m = path.match(new RegExp(`^${base}/commits/([0-9a-f]{40})/status$`))) && req.method === 'GET') return send(200, { state: state.checks[m[1]]?.state || 'pending', statuses: [] });
      if ((m = path.match(new RegExp(`^${base}/commits/([0-9a-f]{7,40})$`))) && req.method === 'GET') {
        // A full or short SHA, as GitHub resolves it; the answer carries the files, which a card does not need.
        const sha = Object.keys(state.commits || {}).find(key => key.startsWith(m[1])), commit = sha && state.commits[sha];
        if (!commit) return send(404, { message: 'No commit found for SHA' });
        const person = { name: commit.author, email: `${commit.author}@users.noreply.github.com`, date: commit.date };
        const account = { login: commit.author, avatar_url: '', html_url: `https://github.com/${commit.author}` };
        return send(200, { sha, html_url: `https://github.com/${state.repo}/commit/${sha}`, commit: { message: commit.message, author: person, committer: person },
          author: account, committer: account, parents: [{ sha: 'c'.repeat(40) }], stats: { additions: 4, deletions: 1, total: 5 }, files: commit.files || [] });
      }
      if ((m = path.match(new RegExp(`^${base}/git/ref/heads/(.+)$`))) && req.method === 'GET') { const sha = state.refs[decodeURIComponent(m[1])]; return sha ? send(200, { ref: `refs/heads/${decodeURIComponent(m[1])}`, object: { sha } }) : send(404, { message: 'Not Found' }); }
      if (path === `${base}/git/refs` && req.method === 'POST') { if (needToken()) return; const branch = String(body?.ref || '').replace(/^refs\/heads\//, ''); if (!branch || state.refs[branch]) return send(422, { message: 'Reference already exists' }); state.refs[branch] = body.sha; return send(201, { ref: body.ref, object: { sha: body.sha } }); }
      if ((m = path.match(new RegExp(`^${base}/contents/(.+)$`)))) {
        const file = decodeURIComponent(m[1]), branch = url.searchParams.get('ref') || body?.branch || state.defaultBranch, key = `${branch}:${file}`;
        if (req.method === 'GET') { const found = state.contents[key]; return found ? send(200, { path: file, sha: found.sha, encoding: 'base64', content: Buffer.from(found.text, 'utf8').toString('base64') }) : send(404, { message: 'Not Found' }); }
        if (req.method === 'PUT') { if (needToken()) return; const textIn = Buffer.from(String(body?.content || ''), 'base64').toString('utf8'), sha = createHash('sha1').update(textIn).digest('hex'); const existed = Boolean(state.contents[key]); state.contents[key] = { sha, text: textIn, message: body?.message || '' }; return send(existed ? 200 : 201, { content: { path: file, sha }, commit: { sha: 'd'.repeat(40) } }); }
      }
      if (path === `${base}/pulls` && req.method === 'POST') {
        if (needToken()) return;
        const number = Math.max(0, ...state.items.map(entry => entry.number)) + 1, now = new Date().toISOString();
        const created = { number, title: String(body?.title || ''), state: 'open', draft: Boolean(body?.draft), user: { login: state.viewer }, assignees: [], labels: [], comments: 0, created_at: now, updated_at: now, body: String(body?.body || ''), html_url: `https://github.com/${state.repo}/pull/${number}`, pull_request: { html_url: `https://github.com/${state.repo}/pull/${number}` }, requested_reviewers: [], head: { ref: body?.head, sha: 'e'.repeat(40) }, base: { ref: body?.base }, merged: false };
        state.items.push(created); return send(201, created);
      }
      send(404, { message: 'Not Found' });
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  return { url: `http://127.0.0.1:${port}`, port, state, requests, close: () => new Promise(resolve => server.close(() => resolve())) };
}
