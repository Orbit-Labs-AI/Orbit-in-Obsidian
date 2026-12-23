import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { syncNow, readDisk, sleep, git, diskPath, writeNote, liftAccessRules } from '../lib.mjs';
import { startMockGitHub, SAMPLE_COMMIT } from '../mock-github.mjs';

const TOKEN = 'e2e-test-token-bob-0123456789abcdef';
const FOLDER = '产品与研发/示例项目', PAGE = `${FOLDER}/项目说明.md`, BINDINGS = 'Tools/obsidian/projects.json';
const TITLES = ['Document the sync protocol', 'Crash when the vault is empty', 'Add the protocol page', 'Fix the empty vault crash', 'A synthetic repository for tests',
  'Fix the widget loader when the cache is cold'];
const CARDS = { repo: 'https://github.com/acme/widgets', commit: `https://github.com/acme/widgets/commit/${SAMPLE_COMMIT}`, files: 'https://github.com/acme/widgets/pull/3/files' };
const CARD_PATHS = ['/repos/acme/widgets', `/repos/acme/widgets/commits/${SAMPLE_COMMIT}`, '/repos/acme/widgets/issues/3'];
const EN_PAGE = `${FOLDER}/Overview.md`;
const EN_TEXT = '## Overview\n\nThis page describes the example project in English for the end-to-end harness.\n\n'
  + '[acme/widgets#3|480](https://github.com/acme/widgets/pull/3 "card")\n\n[acme/widgets](https://github.com/acme/widgets "card")\n\n'
  + '[Release notes v1\\|480](https://example.invalid/notes "card")\n\n[Sizes|480](https://example.invalid/sizes)\n';
const same = (a, b) => Boolean(a && b) && JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const HOSTILE = '<p>Closes <a href="https://github.com/acme/widgets/issues/1">#1</a>.</p><script>window.__orbitProjectsPwned = 1</script>'
  + '<p><img src="https://example.invalid/tracker.png" alt="diagram" onerror="window.__orbitProjectsPwned = 2"></p><p>![[x]]</p>';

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
const reviewTone = (host, number) => host.eval(number => {
  const row = document.querySelector(`.workspace-leaf-content[data-type="orbit-projects"] .orbit-projects-row[data-number="${number}"]`);
  return row ? row.querySelector('.orbit-projects-review .orbit-ui-chip')?.dataset.tone || '' : null;
}, number);

const drawn = card => card && Object.fromEntries(Object.entries(card).filter(([name]) => !['fetchedAt', 'stale'].includes(name)));

export default {
  name: 'projects', fixture: 'teamhub', devices: ['maint', 'bob1'], timeout: 600000,
  title: 'Bind a repository, review a pull request and publish a page only when the member may edit it',
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1, bobDevice = ctx.device('bob1'), maintDevice = ctx.device('maint');
    const mock = await startMockGitHub({ token: TOKEN });
    try {
      mock.state.items.find(item => item.number === 3).body_html = HOSTILE;
      const loaded = await Promise.all([maint, bob].map(host => host.eval(() => window.app.plugins.plugins['orbit-projects']?.api?.version === 1)));
      ctx.require(loaded.every(Boolean), 'Orbit Projects is not loaded on both devices');
      const before = { maint: new Set((await vaultFiles(maintDevice)).keys()), bob: new Set((await vaultFiles(bobDevice)).keys()) };

      await maint.eval(async base => { await window.app.plugins.plugins['orbit-projects'].updateSettings({ apiBase: base }); return true; }, mock.url);
      const set = await maint.eval(async folder => {
        try { return await window.app.plugins.plugins['orbit-projects'].api.request({ operation: 'projects.set', projects: { demo: { name: '示例项目', folder, repo: 'acme/widgets' } } }); }
        catch (error) { return { error: String(error?.message || error) }; }
      }, FOLDER);
      ctx.check('maint binds 产品与研发/示例项目 to acme/widgets through projects.set', Array.isArray(set?.projects) && set.projects.some(item => item.id === 'demo' && !item.broken), set);
      const file = await readDisk(maintDevice, BINDINGS);
      ctx.check('the binding file is written under Tools/obsidian/', Boolean(file?.includes('"acme/widgets"')) && file.endsWith('\n'), file ? `${file.length} bytes` : 'missing');

      await syncNow(maint); await syncNow(bob);
      let bound = null;
      for (let i = 0; i < 10 && !bound?.some?.(item => item.id === 'demo'); i++) { await sleep(1000); bound = await projects(bob); }
      ctx.check('the binding reaches bob1 through one sync', Boolean(bound?.some(item => item.id === 'demo' && item.repo === 'acme/widgets')), bound);
      const bobBase = await bob.eval(() => window.app.plugins.plugins['orbit-projects'].settings.apiBase);
      ctx.check('apiBase stays device-local and does not sync from maint to bob1', bobBase === 'https://api.github.com' && bobBase !== mock.url, bobBase);
      await bob.eval(async url => { await window.app.plugins.plugins['orbit-projects'].updateSettings({ apiBase: url }); return true; }, mock.url);
      const refused = await bob.eval(async () => {
        try { await window.app.plugins.plugins['orbit-projects'].api.request({ operation: 'projects.set', projects: {} }); return 'accepted'; }
        catch (error) { return String(error?.message || error); }
      });
      ctx.check('bob (a member) cannot change the bindings', refused !== 'accepted', refused);
      const unconnected = await bob.eval(async urls => {
        const api = window.app.plugins.plugins['orbit-projects'].api, out = { connected: api.connected() };
        for (const [name, url] of Object.entries(urls)) out[name] = { lookup: api.lookup(url), fetched: await api.fetchCard(url) };
        return out;
      }, CARDS);
      ctx.check('before connecting, no card address is answered (repository, commit, pull request sub-page)', unconnected.connected === false
        && Object.keys(CARDS).every(name => unconnected[name]?.lookup === null && unconnected[name]?.fetched === null), unconnected);
      ctx.check('nothing was requested from GitHub before connecting', mock.requests.length === 0, mock.requests.length);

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

      await bob.eval(async () => { await window.app.plugins.plugins['orbit-projects'].api.open({ project: 'demo' }); return true; });
      let tone = null;
      for (let i = 0; i < 20 && tone !== 'orange'; i++) { await sleep(500); tone = await reviewTone(bob, 3); }
      ctx.check('bob1 lists pull request #3 with "review requested"', tone === 'orange', tone);
      await ctx.shot(bob, 'list');
      const refreshFrom = mock.requests.length;
      await bob.eval(async () => { const view = window.app.workspace.getLeavesOfType('orbit-projects')[0]?.view; await view?.refresh(true); return true; });
      const second = mock.requests.slice(refreshFrom).filter(request => request.method === 'GET' && request.path === '/repos/acme/widgets/pulls');
      ctx.check('the second refresh sends If-None-Match', second.length > 0 && second.every(request => request.ifNoneMatch), second.map(request => request.ifNoneMatch));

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

      const reviewsBefore = mock.requests.filter(request => request.method === 'POST' && request.path.endsWith('/pulls/3/reviews')).length;
      const approved = await bob.eval(async () => {
        const plugin = window.app.plugins.plugins['orbit-projects'];
        const project = plugin.project('demo'), revision = plugin.data.item({ repo: project.repo, number: 3 });
        try { await plugin.postToGitHub(project, 3, { action: 'approve', body: '', revision }); return { ok: true }; } catch (error) { return { error: String(error?.message || error) }; }
      });
      const reviews = mock.requests.filter(request => request.method === 'POST' && request.path.endsWith('/pulls/3/reviews'));
      ctx.check('Approve posts one review to the stand-in with the token', approved.ok && reviews.length - reviewsBefore === 1 && reviews.at(-1).tokenOk === true && reviews.at(-1).body?.event === 'APPROVE', { approved, posted: reviews.length - reviewsBefore });
      ctx.check('the stand-in no longer asks bob for a review', !mock.state.items.find(item => item.number === 3).requested_reviewers.some(user => user.login === 'bob'));
      const local = await bob.eval(() => {
        const plugin = window.app.plugins.plugins['orbit-projects'], item = plugin.listOf(plugin.project('demo'), 'pulls', 'open')?.items.find(entry => entry.number === 3);
        return { reviewed: plugin.reviewedByMe('acme/widgets', 3), asked: Boolean(item?.requested_reviewers?.some(user => user.login === 'bob')) };
      });
      ctx.check('right after Approve this device knows bob reviewed #3 and no longer shows the request', local.reviewed === true && local.asked === false, local);
      const listedFrom = mock.requests.length;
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

      const cardsFrom = mock.requests.length;
      const first = await bob.eval(async urls => {
        const api = window.app.plugins.plugins['orbit-projects'].api, out = {};
        for (const [name, url] of Object.entries(urls)) out[name] = await api.fetchCard(url);
        return out;
      }, CARDS);
      const fetched = mock.requests.slice(cardsFrom).filter(request => CARD_PATHS.includes(request.path));
      ctx.check('a repository address answers kind repo with what Cards draws (name, description, stars, language)',
        same(drawn(first.repo), { repo: 'acme/widgets', kind: 'repo', title: 'acme/widgets', text: 'A synthetic repository for tests', stars: 7, language: 'JavaScript' }), first.repo);
      ctx.check('a commit address answers kind commit with what Cards draws (SHA, first message line, author, date)',
        same(drawn(first.commit), { repo: 'acme/widgets', kind: 'commit', sha: SAMPLE_COMMIT, title: 'Fix the widget loader when the cache is cold', author: 'maint', updated: mock.state.commits[SAMPLE_COMMIT].date }), first.commit);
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
      const kept = await bob.eval((sha, url) => {
        const plugin = window.app.plugins.plugins['orbit-projects'];
        if (typeof plugin.cache?.entries === 'function') {
          const entry = plugin.cache.entries().find(([key]) => key.endsWith(`/commits/${sha}`));
          return entry ? { store: 'cache', files: Object.prototype.hasOwnProperty.call(entry[1].body || {}, 'files'), message: Boolean(entry[1].body?.commit?.message) } : null;
        }
        const card = plugin.api.lookup(url);
        return card ? { store: 'cards', files: Object.prototype.hasOwnProperty.call(card, 'files'), message: Boolean(card.title) } : null;
      }, SAMPLE_COMMIT, CARDS.commit);
      ctx.check('the device cache keeps the commit\'s message, not its changed files', kept?.files === false && kept.message === true, kept);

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
      const recordPath = published?.record?.id ? `Collaboration/records/publications/${published.record.id}.json` : '';
      let publication = null;
      try { publication = recordPath ? JSON.parse(await readDisk(bobDevice, recordPath) || 'null') : null; } catch { publication = null; }
      ctx.check('publishing records the page, the repository path, the pull request and the hash in the store', Boolean(publication && publication.page === PAGE && publication.repo === 'acme/widgets'
        && publication.path === 'docs/项目说明.md' && publication.pr === published.pr && /^[0-9a-f]{12}$/.test(publication.hash) && JSON.stringify(publication) === JSON.stringify(published.record)), publication);
      await sleep(1000);
      const property = await bob.eval(page => { const file = window.app.vault.getAbstractFileByPath(page); return window.app.metadataCache.getFileCache(file)?.frontmatter?.orbit_published ?? null; }, PAGE);
      ctx.check('publishing writes no orbit_published into the page', property === null, property);

      await syncNow(bob); await syncNow(maint); await syncNow(bob);
      if (recordPath) ctx.check('the publication record reaches maint with the sync', Boolean(await readDisk(maintDevice, recordPath)), recordPath);
      for (const [name, device] of [['bob1', bobDevice], ['maint', maintDevice]]) {
        const after = await vaultFiles(device), known = before[name === 'bob1' ? 'bob' : 'maint'];
        const added = [...after.keys()].filter(rel => !known.has(rel) && !rel.startsWith('Collaboration/') && !rel.startsWith('Tools/obsidian/'));
        ctx.check(`${name}: no new vault file outside Tools/obsidian/ and the store`, added.length === 0, added);
        const leaks = [...after].filter(([, text]) => text && (TITLES.some(title => text.includes(title)) || text.includes(TOKEN))).map(([rel]) => rel);
        ctx.check(`${name}: no vault file holds GitHub titles or the token`, leaks.length === 0, leaks);
      }
      const data = await readDisk(bobDevice, '.obsidian/plugins/orbit-projects/data.json');
      ctx.check('bob1\'s data.json keeps the source, not the token or apiBase', Boolean(data?.includes('"token"')) && !data.includes(TOKEN) && !data.includes('"apiBase"') && !data.includes(mock.url), data);
      const cache = await readDisk(bobDevice, '.obsidian/plugins/orbit-projects/cache.json');
      if (cache !== null) ctx.check('bob1\'s GitHub cache holds no token', !cache.includes(TOKEN));
      const snapshots = diskPath(bobDevice, '.obsidian/plugins/orbit-projects/snapshots');
      const stored = await readdir(snapshots).catch(() => []);
      if (stored.length) {
        const holding = [];
        for (const name of stored) if ((await readFile(path.join(snapshots, name), 'utf8').catch(() => '')).includes(TOKEN)) holding.push(name);
        ctx.check('bob1\'s device store of GitHub data holds no token', holding.length === 0, { files: stored.length, holding });
      }
      let ignored = false;
      try { await git(bobDevice, ['check-ignore', '-q', '.obsidian/plugins/orbit-projects/cache.json']); ignored = true; } catch { ignored = false; }
      ctx.check('the GitHub cache is ignored by Git', ignored);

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
      await syncNow(bob);

      let ruleLifted = false;
      ctx.defer(async () => { if (!ruleLifted) { await liftAccessRules(maint, [`${FOLDER}/`]); await syncNow(maint); await syncNow(bob); } });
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
        await liftAccessRules(maint, [`${FOLDER}/`]);
        await syncNow(maint); await syncNow(bob);
        ruleLifted = true;
      }
      ctx.check('every request went to the stand-in with the token', mock.requests.every(request => request.auth === 'present'), mock.requests.filter(request => request.auth !== 'present').map(request => request.path));
    } finally {
      await mock.close();
    }
  },
};
