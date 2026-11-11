// Orbit Projects (Feature 11, extended in Feature 12): the maintainer binds 产品与研发/示例项目 to the synthetic repository
// acme/widgets of the local GitHub stand-in (mock-github.mjs, 127.0.0.1 only); the binding file reaches the member
// through the sync and only the maintainer may change it; the member connects with a pasted test token (a token whose
// account is someone else's is refused), sees the pull request that asks for their review, reads its body as sanitized
// HTML (no script, no image, no vault embed), approves it, refreshes with If-None-Match, answers the card addresses of a
// repository, a commit and a pull request's sub-page (one request each, then from the device cache), and publishes a
// page as a pull request. Nothing read from GitHub reaches the vault. The proposed path of a page follows its language
// (docs/human/zh-CN/ or docs/human/en-US/), publishing drops a card's width with its title, and while the folder owners'
// rules are enforced a page the member may not edit is refused before anything reaches the stand-in. Background hosts
// show no dialogs, so the scenario calls the functions that the dialogs call with the confirmed values (connect,
// postToGitHub, publishTarget, publishPage).
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { syncNow, readDisk, sleep, git, diskPath, writeNote } from '../lib.mjs';
import { startMockGitHub, SAMPLE_COMMIT } from '../mock-github.mjs';

const TOKEN = 'e2e-test-token-bob-0123456789abcdef';
const FOLDER = '产品与研发/示例项目', PAGE = `${FOLDER}/项目说明.md`, BINDINGS = 'Tools/obsidian/projects.json';
const TITLES = ['Document the sync protocol', 'Crash when the vault is empty', 'Add the protocol page', 'Fix the empty vault crash', 'A synthetic repository for tests',
  'Fix the widget loader when the cache is cold'];
// The card addresses that Orbit Cards asks Orbit Projects about, and the request each one costs.
const CARDS = { repo: 'https://github.com/acme/widgets', commit: `https://github.com/acme/widgets/commit/${SAMPLE_COMMIT}`, files: 'https://github.com/acme/widgets/pull/3/files' };
const CARD_PATHS = ['/repos/acme/widgets', `/repos/acme/widgets/commits/${SAMPLE_COMMIT}`, '/repos/acme/widgets/issues/3'];
// A page in English beside the Chinese one, with card links (one with a width), an escaped pipe and an ordinary link
// whose text ends in a number. The other hosts are .invalid, so even a rendered card could not reach them.
const EN_PAGE = `${FOLDER}/Overview.md`;
const EN_TEXT = '## Overview\n\nThis page describes the example project in English for the end-to-end harness.\n\n'
  + '[acme/widgets#3|480](https://github.com/acme/widgets/pull/3 "card")\n\n[acme/widgets](https://github.com/acme/widgets "card")\n\n'
  + '[Release notes v1\\|480](https://example.invalid/notes "card")\n\n[Sizes|480](https://example.invalid/sizes)\n';
// Two flat objects with the same entries, in any order.
const same = (a, b) => Boolean(a && b) && JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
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
  name: 'projects', fixture: 'teamhub', devices: ['maint', 'bob1'], timeout: 600000,
  title: 'Bind a project to a repository → the member reviews, answers card addresses and publishes by language within the owners\' rules; nothing from GitHub enters the vault',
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
      // Before connecting, Orbit Cards gets no answer for any GitHub address (it shows the short text and the hint to connect).
      const unconnected = await bob.eval(async urls => {
        const api = window.app.plugins.plugins['orbit-projects'].api, out = { connected: api.connected() };
        for (const [name, url] of Object.entries(urls)) out[name] = { lookup: api.lookup(url), fetched: await api.fetchCard(url) };
        return out;
      }, CARDS);
      ctx.check('before connecting, no card address is answered (repository, commit, pull request sub-page)', unconnected.connected === false
        && Object.keys(CARDS).every(name => unconnected[name]?.lookup === null && unconnected[name]?.fetched === null), unconnected);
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

      // 7. Card addresses (Orbit Cards asks api.lookup, then api.fetchCard): a repository, a commit and a pull request's
      // sub-page each cost one request with the token, and a second call answers from the device cache.
      const cardsFrom = mock.requests.length;
      const first = await bob.eval(async urls => {
        const api = window.app.plugins.plugins['orbit-projects'].api, out = {};
        for (const [name, url] of Object.entries(urls)) out[name] = await api.fetchCard(url);
        return out;
      }, CARDS);
      const fetched = mock.requests.slice(cardsFrom).filter(request => CARD_PATHS.includes(request.path));
      ctx.check('a repository address answers kind repo with what Cards draws (name, description, stars, language)',
        same(first.repo, { repo: 'acme/widgets', kind: 'repo', title: 'acme/widgets', text: 'A synthetic repository for tests', stars: 7, language: 'JavaScript' }), first.repo);
      ctx.check('a commit address answers kind commit with what Cards draws (SHA, first message line, author, date)',
        same(first.commit, { repo: 'acme/widgets', kind: 'commit', sha: SAMPLE_COMMIT, title: 'Fix the widget loader when the cache is cold', author: 'maint', updated: mock.state.commits[SAMPLE_COMMIT].date }), first.commit);
      ctx.check('a pull request\'s sub-page (/pull/3/files) answers the pull request', first.files?.kind === 'pull' && first.files.number === 3 && first.files.repo === 'acme/widgets'
        && first.files.title === 'Add the protocol page' && first.files.state === 'open', first.files);
      ctx.check('each card address cost one GET with the token', CARD_PATHS.every(path => fetched.filter(request => request.method === 'GET' && request.path === path).length === 1)
        && fetched.every(request => request.tokenOk === true), fetched.map(request => `${request.method} ${request.path}`));
      const secondFrom = mock.requests.length;
      const again = await bob.eval(async urls => {
        const api = window.app.plugins.plugins['orbit-projects'].api, out = {};
        for (const [name, url] of Object.entries(urls)) out[name] = { lookup: api.lookup(url), fetched: await api.fetchCard(url) };
        out.short = api.lookup(urls.commit.replace(/[0-9a-f]{40}$/, sha => sha.slice(0, 7)));
        return out;
      }, CARDS);
      const repeated = mock.requests.slice(secondFrom).filter(request => CARD_PATHS.includes(request.path));
      ctx.check('the second call answers the repository and the commit from the device cache, as the first did', same(again.repo?.lookup, first.repo) && same(again.repo?.fetched, first.repo)
        && same(again.commit?.lookup, first.commit) && same(again.commit?.fetched, first.commit), { repo: again.repo, commit: again.commit });
      ctx.check('the second call answers the pull request\'s sub-page from the device cache', again.files?.lookup?.number === 3 && again.files?.fetched?.number === 3, again.files);
      ctx.check('the second call sends nothing to the stand-in', repeated.length === 0, repeated.map(request => `${request.method} ${request.path}`));
      ctx.check('a short commit address (seven digits) finds the cached commit', same(again.short, first.commit), again.short);
      const kept = await bob.eval(sha => {
        const entry = window.app.plugins.plugins['orbit-projects'].cache?.entries().find(([key]) => key.endsWith(`/commits/${sha}`));
        return entry ? { files: Object.prototype.hasOwnProperty.call(entry[1].body || {}, 'files'), message: Boolean(entry[1].body?.commit?.message) } : null;
      }, SAMPLE_COMMIT);
      ctx.check('the device cache keeps the commit\'s message, not its changed files', kept?.files === false && kept.message === true, kept);

      // 8. Publishing a page: branch, file and pull request on the stand-in; the suite's front matter stripped; orbit_published written.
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

      // 9. Nothing from GitHub was written into the vault; the token is in no file.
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

      // 10. The binding names no folder for published pages, so the proposed path follows the page's language; publishing
      // the English page there drops a card's width with its title and keeps an escaped pipe and an ordinary link's text.
      // The projects view closes first, so that from here on every request comes from publishing.
      await bob.eval(() => { window.app.workspace.detachLeavesOfType('orbit-projects'); return true; });
      await writeNote(bob, EN_PAGE, EN_TEXT);
      const targets = await bob.eval(async pages => {
        const plugin = window.app.plugins.plugins['orbit-projects'];
        if (typeof plugin.publishTarget !== 'function') return null;
        return { zh: await plugin.publishTarget(pages[0]), en: await plugin.publishTarget(pages[1]) };
      }, [PAGE, EN_PAGE]);
      ctx.require(targets !== null, 'Orbit Projects has no publishTarget (the path the publish dialog proposes)');
      ctx.check('a page in Chinese is proposed under docs/human/zh-CN/', targets.zh === 'docs/human/zh-CN/项目说明.md', targets);
      ctx.check('a page in English is proposed under docs/human/en-US/', targets.en === 'docs/human/en-US/Overview.md', targets);
      const english = await bob.eval(async (page, target) => {
        try { return await window.app.plugins.plugins['orbit-projects'].publishPage(page, { target }); }
        catch (error) { return { error: String(error?.message || error) }; }
      }, EN_PAGE, targets.en);
      const englishText = english?.branch ? mock.state.contents[`${english.branch}:${targets.en}`]?.text || '' : '';
      ctx.check('the English page is published at the proposed path', englishText.includes('This page describes the example project'), english);
      ctx.check('a card link loses its width together with its title', englishText.includes('[acme/widgets#3](https://github.com/acme/widgets/pull/3)\n')
        && englishText.includes('[acme/widgets](https://github.com/acme/widgets)\n') && !englishText.includes('"card"'), englishText);
      ctx.check('an escaped pipe and an ordinary link whose text ends in a number keep their text', englishText.includes('[Release notes v1\\|480](https://example.invalid/notes)\n')
        && englishText.includes('[Sizes|480](https://example.invalid/sizes)\n'), englishText);
      // bob's new page is committed before the rules of step 11 exist.
      await syncNow(bob);

      // 11. While the owners' rules are enforced, a page bob may not edit is refused before anything reaches GitHub, through
      // the function behind the dialog and through the command; afterwards the rules go back to none.
      const ruled = await maint.eval(async folder => {
        const access = window.app.plugins.plugins['orbit-identity']?.api?.access;
        if (!access) return { error: 'Identity has no api.access' };
        try { await access.set(folder, { owners: ['maint'], editors: [] }); await access.setEnforce(true); return { enforce: access.enforce() }; }
        catch (error) { return { error: String(error?.message || error) }; }
      }, `${FOLDER}/`);
      ctx.check('maint keeps the project folder to maint and enforces the rules', ruled?.enforce === true, ruled);
      try {
        await syncNow(maint);
        let verdict = null;
        for (let i = 0; i < 10 && !(verdict?.ok === false && verdict.enforced === true); i++) {
          await syncNow(bob); await sleep(800);
          verdict = await bob.eval(page => { try { return window.app.plugins.plugins['orbit-identity'].api.access.can('edit', page); } catch (error) { return { error: String(error?.message || error) }; } }, PAGE);
        }
        ctx.check('the rules reach bob1: bob may not edit the page and maint is in charge', verdict?.ok === false && verdict.enforced === true && Boolean(verdict.owners?.includes('maint')), verdict);
        const quiet = mock.requests.length;
        const denied = await bob.eval(async page => {
          try { await window.app.plugins.plugins['orbit-projects'].publishPage(page, { target: 'docs/human/zh-CN/项目说明.md' }); return { ok: true }; }
          catch (error) { return { ok: false, message: String(error?.message || error) }; }
        }, PAGE);
        ctx.check('publishing the page is refused with a sentence that names the owner', denied.ok === false && /@maint/.test(denied.message), denied);
        // The command's own check says whether it acts on the active page (Obsidian reports any command as executed). Obsidian
        // shows a notice in its activeDocument, which in a background host is an about:blank document, not the vault
        // window's own document.
        const command = await bob.eval(async page => {
          const leaf = window.app.workspace.getLeaf('tab');
          await leaf.openFile(window.app.vault.getAbstractFileByPath(page), { active: true });
          window.app.workspace.setActiveLeaf(leaf, { focus: true });
          await new Promise(resolve => setTimeout(resolve, 300));
          const where = typeof activeDocument !== 'undefined' && activeDocument ? activeDocument : document, known = new Set(where.querySelectorAll('.notice'));
          const applies = window.app.commands.commands['orbit-projects:publish']?.checkCallback?.(true) ?? null;
          window.app.commands.executeCommandById('orbit-projects:publish');
          await new Promise(resolve => setTimeout(resolve, 1000));
          return { active: window.app.workspace.getActiveFile()?.path || null, applies, notices: [...where.querySelectorAll('.notice')].filter(element => !known.has(element)).map(element => element.textContent) };
        }, PAGE);
        ctx.check('the command 发布到仓库 refuses the same way, with a notice that names the owner', command.applies === true && command.notices.some(text => text.includes('@maint')), command);
        ctx.check('nothing reached the stand-in for the refused page', mock.requests.length === quiet, mock.requests.slice(quiet).map(request => `${request.method} ${request.path}`));
        await ctx.shot(bob, 'refused');
      } finally {
        // Later scenarios start without rules, as the fixture does.
        await maint.eval(async folder => {
          const access = window.app.plugins.plugins['orbit-identity']?.api?.access;
          try { await access?.remove(folder); await access?.setEnforce(false); } catch { /* Reported by the next checks of the next scenario. */ }
          return true;
        }, `${FOLDER}/`);
        await syncNow(maint); await syncNow(bob);
      }
      ctx.check('every request went to the stand-in with the token', mock.requests.every(request => request.auth === 'present'), mock.requests.filter(request => request.auth !== 'present').map(request => request.path));
    } finally {
      await mock.close();
    }
  },
};
