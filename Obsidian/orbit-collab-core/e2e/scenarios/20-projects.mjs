// Orbit Projects (Feature 11): the maintainer binds 产品与研发/示例项目 to the synthetic repository acme/widgets of the local
// GitHub stand-in (mock-github.mjs, 127.0.0.1 only); the binding file reaches the member through the sync and only the
// maintainer may change it; the member connects with a pasted test token (a token whose account is someone else's is
// refused), sees the pull request that asks for their review, reads its body as sanitized HTML (no script, no image,
// no vault embed), approves it, refreshes with If-None-Match, and publishes a page as a pull request. Nothing read
// from GitHub reaches the vault. Background hosts show no dialogs, so the scenario calls the functions that the
// dialogs call with the confirmed values (connect, postToGitHub, publishPage).
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { syncNow, readDisk, sleep, git, diskPath } from '../lib.mjs';
import { startMockGitHub } from '../mock-github.mjs';

const TOKEN = 'e2e-test-token-bob-0123456789abcdef';
const FOLDER = '产品与研发/示例项目', PAGE = `${FOLDER}/项目说明.md`, BINDINGS = 'Tools/obsidian/projects.json';
const TITLES = ['Document the sync protocol', 'Crash when the vault is empty', 'Add the protocol page', 'Fix the empty vault crash', 'A synthetic repository for tests'];
// GitHub's rendering of a body that tries a script, a remote image and an Obsidian embed.
const HOSTILE = '<p>Closes <a href="https://github.com/acme/widgets/issues/1">#1</a>.</p><script>window.__orbitProjectsPwned = 1</script>'
  + '<p><img src="https://example.invalid/tracker.png" alt="diagram" onerror="window.__orbitProjectsPwned = 2"></p><p>![[x]]</p>';

// Every file of a device's vault outside .git and .obsidian: Map(relative path → text, or null for large files).
async function vaultFiles(device) {
  const out = new Map();
  const walk = async rel => {
    for (const entry of await readdir(path.join(device.vault, ...rel.split('/').filter(Boolean)), { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (!rel && (entry.name === '.git' || entry.name === '.obsidian')) continue;
      if (entry.isDirectory()) await walk(child);
      else if (entry.isFile()) { const file = diskPath(device, child); out.set(child, (await stat(file)).size < 2 * 1024 * 1024 ? await readFile(file, 'utf8') : null); }
    }
  };
  await walk('');
  return out;
}
const projects = host => host.eval(() => window.app.plugins.plugins['orbit-projects']?.api?.projects?.() || null);
// The review chip of a pull request row in the open projects view: its tone, or '' without one, or null without the row.
const reviewTone = (host, number) => host.eval(number => {
  const row = document.querySelector(`.workspace-leaf-content[data-type="orbit-projects"] .orbit-projects-row[data-number="${number}"]`);
  return row ? row.querySelector('.orbit-projects-review .orbit-ui-chip')?.dataset.tone || '' : null;
}, number);

export default {
  name: 'projects', fixture: 'teamhub', title: 'Bind a project to a repository → the member reviews and publishes; nothing from GitHub enters the vault', devices: ['maint', 'bob1'], timeout: 300000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1, bobDevice = ctx.device('bob1'), maintDevice = ctx.device('maint');
    const mock = await startMockGitHub({ token: TOKEN });
    try {
      mock.state.items.find(item => item.number === 3).body_html = HOSTILE;
      const loaded = await Promise.all([maint, bob].map(host => host.eval(() => window.app.plugins.plugins['orbit-projects']?.api?.version === 1)));
      ctx.require(loaded.every(Boolean), 'Orbit Projects is not loaded on both devices');
      const before = { maint: new Set((await vaultFiles(maintDevice)).keys()), bob: new Set((await vaultFiles(bobDevice)).keys()) };

      // 1. The maintainer points the team at the stand-in and binds the folder.
      await maint.eval(async base => { await window.app.plugins.plugins['orbit-projects'].updateSettings({ apiBase: base }); return true; }, mock.url);
      const set = await maint.eval(async folder => {
        try { return await window.app.plugins.plugins['orbit-projects'].api.request({ operation: 'projects.set', projects: { demo: { name: '示例项目', folder, repo: 'acme/widgets' } } }); }
        catch (error) { return { error: String(error?.message || error) }; }
      }, FOLDER);
      ctx.check('maint binds 产品与研发/示例项目 to acme/widgets through projects.set', Array.isArray(set?.projects) && set.projects.some(item => item.id === 'demo' && !item.broken), set);
      const file = await readDisk(maintDevice, BINDINGS);
      ctx.check('the binding file is written under Tools/obsidian/', Boolean(file?.includes('"acme/widgets"')) && file.endsWith('\n'), file ? `${file.length} bytes` : 'missing');

      // 2. One sync brings it to the member.
      await syncNow(maint); await syncNow(bob);
      let bound = null;
      for (let i = 0; i < 10 && !bound?.some?.(item => item.id === 'demo'); i++) { await sleep(1000); bound = await projects(bob); }
      ctx.check('the binding reaches bob1 through one sync', Boolean(bound?.some(item => item.id === 'demo' && item.repo === 'acme/widgets')), bound);
      let base = null;
      for (let i = 0; i < 5 && base !== mock.url; i++) { base = await bob.eval(() => window.app.plugins.plugins['orbit-projects'].settings.apiBase); if (base !== mock.url) { await syncNow(maint); await syncNow(bob); await sleep(1500); } }
      ctx.check('the team setting apiBase reaches bob1 (needs the orbit-projects policy in sync.json)', base === mock.url, base);
      if (base !== mock.url) { ctx.note('apiBase set on bob1 directly so that the remaining checks run'); await bob.eval(async url => { await window.app.plugins.plugins['orbit-projects'].updateSettings({ apiBase: url }); return true; }, mock.url); }
      const refused = await bob.eval(async () => {
        try { await window.app.plugins.plugins['orbit-projects'].api.request({ operation: 'projects.set', projects: {} }); return 'accepted'; }
        catch (error) { return String(error?.message || error); }
      });
      ctx.check('bob (a member) cannot change the bindings', refused !== 'accepted', refused);
      ctx.check('nothing was requested from GitHub before connecting', mock.requests.length === 0, mock.requests.length);

      // 3. A token whose account is not the member's is refused, then the member's own token connects.
      mock.state.viewer = 'mallory';
      const wrong = await bob.eval(async token => {
        try { await window.app.plugins.plugins['orbit-projects'].connect({ source: 'token', token }); return { ok: true }; }
        catch (error) { return { ok: false, message: String(error?.message || error), connected: window.app.plugins.plugins['orbit-projects'].api.connected() }; }
      }, TOKEN);
      ctx.check('a token whose viewer is not bob is refused, naming both accounts', !wrong.ok && /@mallory/.test(wrong.message) && /@bob/.test(wrong.message) && !wrong.connected, wrong);
      ctx.check('the refusal does not quote the token', !JSON.stringify(wrong).includes(TOKEN));
      mock.state.viewer = 'bob';
      const connected = await bob.eval(async token => {
        try { const result = await window.app.plugins.plugins['orbit-projects'].connect({ source: 'token', token }); return { ...result, connected: window.app.plugins.plugins['orbit-projects'].api.connected() }; }
        catch (error) { return { error: String(error?.message || error) }; }
      }, TOKEN);
      ctx.check('bob1 connects with the pasted test token as @bob', connected?.login === 'bob' && connected.connected === true, connected);

      // 4. The view lists the open pull request with "review requested".
      await bob.eval(async () => { await window.app.plugins.plugins['orbit-projects'].api.open({ project: 'demo' }); return true; });
      let tone = null;
      for (let i = 0; i < 20 && tone !== 'orange'; i++) { await sleep(500); tone = await reviewTone(bob, 3); }
      ctx.check('bob1 lists pull request #3 with "review requested"', tone === 'orange', tone);
      await ctx.shot(bob, 'list');
      const refreshFrom = mock.requests.length;
      await bob.eval(async () => { const view = window.app.workspace.getLeavesOfType('orbit-projects')[0]?.view; await view?.refresh(true); return true; });
      const second = mock.requests.slice(refreshFrom).filter(request => request.method === 'GET' && request.path === '/repos/acme/widgets/pulls');
      ctx.check('the second refresh sends If-None-Match', second.length > 0 && second.every(request => request.ifNoneMatch), second.map(request => request.ifNoneMatch));

      // 5. The detail shows the body from sanitized HTML.
      await bob.eval(async () => { await window.app.plugins.plugins['orbit-projects'].api.open({ project: 'demo', number: 3 }); return true; });
      const body = await bob.waitFor(() => {
        const html = document.querySelector('.workspace-leaf-content[data-type="orbit-projects"] .orbit-projects-detail-header .orbit-projects-html');
        if (!html) return null;
        return { text: html.textContent, scripts: html.querySelectorAll('script').length, images: html.querySelectorAll('img').length, embeds: html.querySelectorAll('.internal-embed, .markdown-embed').length,
          links: [...html.querySelectorAll('a')].map(a => ({ href: a.getAttribute('href'), text: a.textContent })), attributes: [...html.querySelectorAll('*')].flatMap(el => [...el.attributes].map(a => a.name)),
          pwned: window.__orbitProjectsPwned ?? null };
      }, [], { timeout: 20000, label: 'the pull request body' }).catch(error => ({ error: error.message }));
      ctx.check('the body is shown from GitHub\'s HTML', Boolean(body.text?.includes('Closes')), body);
      ctx.check('the <script> neither runs nor stays', body.scripts === 0 && body.pwned === null, body);
      ctx.check('the <img> is a link with its alt text, not an image', body.images === 0 && body.links?.some(link => link.href === 'https://example.invalid/tracker.png' && link.text === '[diagram]'), body.links);
      ctx.check('the embed ![[x]] stays text', body.embeds === 0 && body.text?.includes('![[x]]'), body.text);
      ctx.check('no attribute from GitHub survives (only the plugin\'s own link attributes)', (body.attributes || []).every(name => ['href', 'class', 'rel', 'target', 'type', 'disabled', 'open'].includes(name)), body.attributes);
      await ctx.shot(bob, 'detail');

      // 6. Approve (the composer's confirmed call) posts one review with the token; the row's chip changes.
      const reviewsBefore = mock.requests.filter(request => request.method === 'POST' && request.path.endsWith('/pulls/3/reviews')).length;
      const approved = await bob.eval(async () => {
        const plugin = window.app.plugins.plugins['orbit-projects'];
        try { await plugin.postToGitHub(plugin.project('demo'), 3, { action: 'approve', body: '' }); return { ok: true }; } catch (error) { return { error: String(error?.message || error) }; }
      });
      const reviews = mock.requests.filter(request => request.method === 'POST' && request.path.endsWith('/pulls/3/reviews'));
      ctx.check('Approve posts one review to the stand-in with the token', approved.ok && reviews.length - reviewsBefore === 1 && reviews.at(-1).tokenOk === true && reviews.at(-1).body?.event === 'APPROVE', { approved, posted: reviews.length - reviewsBefore });
      // GitHub (and the stand-in) no longer lists bob as a requested reviewer; the pull request stays related to bob
      // because bob reviewed it, and the row shows the new state before any list refresh.
      ctx.check('the stand-in no longer asks bob for a review', !mock.state.items.find(item => item.number === 3).requested_reviewers.some(user => user.login === 'bob'));
      const local = await bob.eval(() => {
        const plugin = window.app.plugins.plugins['orbit-projects'], item = plugin.listOf(plugin.project('demo'), 'pulls', 'open')?.items.find(entry => entry.number === 3);
        return { reviewed: plugin.reviewedByMe('acme/widgets', 3), asked: Boolean(item?.requested_reviewers?.some(user => user.login === 'bob')) };
      });
      ctx.check('right after Approve this device knows bob reviewed #3 and no longer shows the request', local.reviewed === true && local.asked === false, local);
      const listedFrom = mock.requests.length;
      // Back to the list without the explicit refresh: the row must already read approved.
      await bob.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-projects')[0]?.view; view?.closeDetail(); return true; });
      tone = null;
      for (let i = 0; i < 20 && tone !== 'green'; i++) { await sleep(500); tone = await reviewTone(bob, 3); }
      const scope = await bob.eval(() => window.app.workspace.getLeavesOfType('orbit-projects')[0]?.view?.view?.scope || null);
      ctx.check('after Approve the row is still listed under "Related to me" and its chip reads approved', scope === 'mine' && tone === 'green', { scope, tone });
      ctx.note(`requests while the row turned approved: ${mock.requests.slice(listedFrom).map(request => `${request.method} ${request.path}`).join(', ') || 'none'}`);
      await bob.eval(async () => { await window.app.workspace.getLeavesOfType('orbit-projects')[0]?.view?.refresh(true); return true; });
      tone = null;
      for (let i = 0; i < 20 && tone !== 'green'; i++) { await sleep(500); tone = await reviewTone(bob, 3); }
      ctx.check('after a refresh from GitHub the row stays under "Related to me" and reads approved', tone === 'green', tone);

      // 7. Publishing a page: branch, file and pull request on the stand-in; the suite's front matter stripped; orbit_published written.
      const refsBefore = new Set(Object.keys(mock.state.refs));
      const published = await bob.eval(async page => {
        try { return await window.app.plugins.plugins['orbit-projects'].publishPage(page, { target: 'docs/项目说明.md' }); }
        catch (error) { return { error: String(error?.message || error) }; }
      }, PAGE);
      const branch = published?.branch, content = branch ? mock.state.contents[`${branch}:docs/项目说明.md`] : null;
      ctx.check('publishing creates the branch docs/<slug>-<date>', Boolean(branch && /^docs\/项目说明-\d{8}$/.test(branch) && !refsBefore.has(branch) && mock.state.refs[branch]), published);
      ctx.check('publishing puts the file without the suite\'s front matter', Boolean(content && content.text.includes('## 背景') && !/orbit_owner|Author|^---/m.test(content.text)), content?.text?.slice(0, 200));
      const pull = mock.state.items.find(item => item.head?.ref === branch);
      ctx.check('publishing opens the pull request', Boolean(pull && pull.number === published.pr && pull.base?.ref === 'main'), pull ? { number: pull.number, base: pull.base } : null);
      let property = null;
      for (let i = 0; i < 10 && !property; i++) { await sleep(500); property = await bob.eval(page => { const file = window.app.vault.getAbstractFileByPath(page); return window.app.metadataCache.getFileCache(file)?.frontmatter?.orbit_published || null; }, PAGE); }
      ctx.check('the page carries orbit_published', new RegExp(`^acme/widgets:docs/项目说明\\.md@[0-9a-f]{12}#${published?.pr}$`).test(property || ''), property);

      // 8. Nothing from GitHub was written into the vault; the token is in no file.
      await syncNow(bob); await syncNow(maint); await syncNow(bob);
      for (const [name, device] of [['bob1', bobDevice], ['maint', maintDevice]]) {
        const after = await vaultFiles(device), known = before[name === 'bob1' ? 'bob' : 'maint'];
        const added = [...after.keys()].filter(rel => !known.has(rel) && !rel.startsWith('Collaboration/') && !rel.startsWith('Tools/obsidian/'));
        ctx.check(`${name}: no new vault file outside Tools/obsidian/ and the store`, added.length === 0, added);
        // The team settings file holds the stand-in's address (apiBase); GitHub's own text and the token appear nowhere.
        const leaks = [...after].filter(([, text]) => text && (TITLES.some(title => text.includes(title)) || text.includes(TOKEN))).map(([rel]) => rel);
        ctx.check(`${name}: no vault file holds GitHub titles or the token`, leaks.length === 0, leaks);
      }
      const data = await readDisk(bobDevice, '.obsidian/plugins/orbit-projects/data.json');
      ctx.check('bob1\'s data.json keeps the source, not the token', Boolean(data?.includes('"token"')) && !data.includes(TOKEN), data);
      const cache = await readDisk(bobDevice, '.obsidian/plugins/orbit-projects/cache.json');
      if (cache !== null) ctx.check('bob1\'s GitHub cache holds no token', !cache.includes(TOKEN));
      let ignored = false;
      try { await git(bobDevice, ['check-ignore', '-q', '.obsidian/plugins/orbit-projects/cache.json']); ignored = true; } catch { ignored = false; }
      ctx.check('the GitHub cache is ignored by Git', ignored);
      ctx.check('every request went to the stand-in with the token', mock.requests.every(request => request.auth === 'present'), mock.requests.filter(request => request.auth !== 'present').map(request => request.path));
    } finally {
      await mock.close();
    }
  },
};
