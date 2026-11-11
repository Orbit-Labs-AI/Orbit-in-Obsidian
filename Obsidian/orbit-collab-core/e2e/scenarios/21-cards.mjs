// Orbit Cards (plugin orbit-tweet-card), without the internet: a link titled "card" to a GitHub issue renders as a
// card from a stubbed Orbit Projects API (lookup answers from "its cache", fetchCard is never needed), the card
// menu's action "show as link" removes the title and the card goes, a pasted GitHub URL becomes a card link on an
// empty line and a plain short link inside a sentence (one undo removes it), and the request policy refuses local
// addresses. The plugin's own paste and switch functions are driven with a synthetic clipboard event and the card's
// host; they are internals, so the scenario feature-detects them and reports BLOCKED when they are missing.
//
// Resizing (0.1.0-dev.6), with real mouse input through CDP: every card kind (X posts with and without media, a GitHub
// issue, pull request, repository and commit, a web page) is shown at its minimum width, at the default width and as
// wide as the column, and photographed; nothing sticks out of a card. In Live Preview the handles show on the hovered
// card only; a drag on a card's edge changes its width live without rebuilding the card, writes `|<width>` into the
// link text once on release, one undo restores the previous width, a plugin reload shows the card at the saved width,
// and a double click on the handle removes the number. A bare X link becomes a titled link on its first resize. In
// Reading view a drag writes through the vault, a write after an edit above the card lands on the card's own line or is
// refused, and a centred card grows on both sides.
//
// Edit rules: while maint enforces the folder owners' rules on a folder of its own, bob1 sees the card of a note there
// without handles in both views, and its switch and resize are refused with a sentence that names maint, leaving the
// note as it was; once the rules are lifted the handles come back.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { writeNote, readNote, sleep, syncNow, Blocked } from '../lib.mjs';

const NOTE = '产品与研发/示例项目/卡片.md';
const URL = 'https://github.com/acme/widgets/issues/3';
const CARD_LINE = `[acme/widgets#3](${URL} "card")`;
const LINK_LINE = `[acme/widgets#3](${URL})`;
// Resizing: one note shows every kind of card, another one is dragged.
const GALLERY = '产品与研发/示例项目/卡片宽度.md';
const DRAG = '产品与研发/示例项目/卡片拖动.md';
const SHA = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b';
// [card id, link text, URL]
const KINDS = [
  ['x:2061747648764530968', 'X @sample', 'https://x.com/sample/status/2061747648764530968'],
  ['x:2061747648764530969', 'X @sample', 'https://x.com/sample/status/2061747648764530969'],
  ['github:issue:acme/widgets#3', 'acme/widgets#3', URL],
  ['github:pr:acme/widgets#4', 'acme/widgets#4', 'https://github.com/acme/widgets/pull/4'],
  ['github:repo:acme/widgets', 'acme/widgets', 'https://github.com/acme/widgets'],
  [`github:commit:acme/widgets@${SHA}`, 'acme/widgets@1a2b3c4', `https://github.com/acme/widgets/commit/${SHA}`],
  ['web:https://example.com/guide', 'example.com › guide', 'https://example.com/guide'],
];
const [X_TEXT_ID, X_TEXT] = [KINDS[1][0], KINDS[1][2]];
const ISSUE = KINDS[2][0];
const gallery = size => `## 卡片宽度\n\n${KINDS.map(([, text, url]) => `[${text}${size}](${url} "card")`).join('\n\n')}\n`;
const near = (a, b) => Math.abs(a - b) <= 2;

export default {
  name: 'cards', fixture: 'teamhub', devices: ['maint', 'bob1'], timeout: 300000,
  title: 'Orbit Cards: a "card" link to GitHub renders through Orbit Projects, the menu switches it off, paste writes short links, local hosts are refused, cards resize by dragging, the edit rules refuse a member',
  async run(ctx) {
    const maint = ctx.hosts.maint;
    const ready = await maint.eval(() => {
      const plugin = window.app.plugins.plugins['orbit-tweet-card'];
      return Boolean(plugin) && ['paste', 'switchCard', 'fetchable'].every(name => typeof plugin[name] === 'function');
    });
    if (!ready) throw new Blocked('orbit-tweet-card is not loaded, or it has no paste, switchCard and fetchable');
    // Orbit Projects' card API, stubbed: the real plugin's api (if it runs) is put back at the end.
    await maint.eval(() => {
      const plugins = window.app.plugins.plugins, real = plugins['orbit-projects'];
      const api = {
        version: 1, connected: () => true, fetchCard: async () => null,
        lookup: url => (/github\.com\/acme\/widgets\/issues\/3\b/.test(url) ? { repo: 'acme/widgets', number: 3, kind: 'issue', title: 'Widget fails to load', state: 'open', draft: false, updated: '2026-11-01T00:00:00Z' }
          : /github\.com\/acme\/widgets\/pull\/4\b/.test(url) ? { repo: 'acme/widgets', number: 4, kind: 'pull', title: 'Load widgets lazily so that the first paint no longer waits for the whole registry to resolve', state: 'merged', draft: false, updated: '2026-11-03T00:00:00Z' }
            : null),
      };
      window.__e2eProjects = real ? { api: real.api } : { stub: true };
      if (real) real.api = api; else plugins['orbit-projects'] = { api };
      return true;
    });
    try {
      // Reading view: the "card" line becomes a GitHub card; the same link inside a sentence stays a link.
      await writeNote(maint, NOTE, `## 卡片\n\n${CARD_LINE}\n\n正文里的链接 ${LINK_LINE} 保持为链接。\n\n插入点：\n`);
      await maint.eval(async rel => { const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(rel), { active: true, state: { mode: 'preview' } }); return true; }, NOTE);
      const shown = await maint.waitFor(rel => {
        const view = window.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(v => v.file?.path === rel);
        const root = view?.previewMode?.containerEl;
        const card = root?.querySelector('.link-card');
        return card ? { text: card.innerText, hosts: root.querySelectorAll('.tweet-card-host').length, links: root.querySelectorAll('a.external-link').length } : null;
      }, [NOTE], { timeout: 20000, label: 'GitHub card in Reading view' }).catch(error => ({ error: error.message }));
      ctx.check('the "card" link renders a GitHub card with the title from Orbit Projects', Boolean(shown?.text?.includes('Widget fails to load')), shown);
      ctx.check('the card shows the issue number and state', Boolean(shown?.text?.includes('#3')) && /开放|Open/.test(shown?.text || ''), shown?.text);
      ctx.check('the link inside a sentence stays a link (one card, one link)', shown?.hosts === 1 && shown?.links >= 1, shown);
      await ctx.shot(maint, 'github-card');

      // The card menu's "show as link": the note loses the title, and the card goes.
      const switched = await maint.eval(async rel => {
        const view = window.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(v => v.file?.path === rel);
        const root = view?.previewMode?.containerEl;
        const host = root?.querySelector('.link-card')?.closest('.tweet-card-host');
        if (!host) return 'no card host';
        return window.app.plugins.plugins['orbit-tweet-card'].switchCard(host, false);
      }, NOTE);
      ctx.check('the menu action reports a change', switched === true, switched);
      const text = await readNote(maint, NOTE);
      ctx.check('the note now holds the link without "card"', Boolean(text?.includes(`\n${LINK_LINE}\n`)) && !text.includes('"card"') && !text.includes('nocard'), text);
      const gone = await maint.waitFor(rel => {
        const view = window.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(v => v.file?.path === rel);
        const root = view?.previewMode?.containerEl;
        return root && !root.querySelector('.tweet-card-host') ? true : null;
      }, [NOTE], { timeout: 15000, label: 'card gone' }).catch(() => false);
      ctx.check('Reading view shows no card any more', gone === true);

      // Paste in Live Preview: on an empty line a card link, inside a line a plain link that one undo removes.
      const pasted = await maint.eval(async (rel, url) => {
        const leaf = window.app.workspace.getLeavesOfType('markdown').find(l => l.view.file?.path === rel);
        await leaf.setViewState({ type: 'markdown', state: { file: rel, mode: 'source', source: false } });
        await new Promise(r => setTimeout(r, 500));
        const view = leaf.view, editor = view.editor, plugin = window.app.plugins.plugins['orbit-tweet-card'];
        const paste = () => {
          let evt;
          try { const data = new DataTransfer(); data.setData('text/plain', url); evt = new ClipboardEvent('paste', { clipboardData: data, cancelable: true }); } catch { evt = null; }
          if (!evt?.clipboardData) evt = { defaultPrevented: false, clipboardData: { getData: () => url }, preventDefault() { this.defaultPrevented = true; } };
          return { handled: plugin.paste(evt, editor, view), prevented: evt.defaultPrevented };
        };
        const lines = editor.getValue().split('\n');
        // An empty line at the end of the note.
        const empty = lines.length - 1;
        editor.setCursor({ line: empty, ch: 0 });
        const first = paste();
        const cardLine = editor.getLine(empty);
        // Inside a line: after "插入点：", a moment later, so the editor's history keeps the two pastes apart.
        await new Promise(r => setTimeout(r, 600));
        const at = editor.getValue().split('\n').findIndex(line => line.startsWith('插入点：'));
        editor.setCursor({ line: at, ch: editor.getLine(at).length });
        const second = paste();
        const inline = editor.getLine(at);
        await new Promise(r => setTimeout(r, 800));
        const hosts = view.editor.cm.dom.querySelectorAll('.tweet-card-host').length;
        editor.undo();
        const undone = editor.getLine(at);
        return { first, cardLine, second, inline, hosts, undone };
      }, NOTE, URL);
      ctx.check('a paste on an empty line is handled', pasted?.first?.handled === true && pasted.first.prevented === true, pasted?.first);
      ctx.check('it inserts the short card link', pasted?.cardLine === CARD_LINE, pasted?.cardLine);
      ctx.check('a paste inside a line inserts the short link without "card"', pasted?.inline === `插入点：${LINK_LINE}`, pasted?.inline);
      ctx.check('only the pasted line alone shows as a card in Live Preview', pasted?.hosts === 1, pasted?.hosts);
      ctx.check('one undo removes the whole pasted link', pasted?.undone === '插入点：', pasted?.undone);
      await ctx.shot(maint, 'pasted');

      // The request policy: no local, private or non-https target.
      const refused = await maint.eval(() => {
        const plugin = window.app.plugins.plugins['orbit-tweet-card'];
        return ['http://127.0.0.1', 'https://10.0.0.5/x', 'file:///etc/hosts'].map(url => [url, plugin.fetchable(url)]);
      });
      ctx.check('fetchable refuses http://127.0.0.1, https://10.0.0.5/x and file:///etc/hosts', refused.every(([, ok]) => ok === false), refused);

      await resizing(ctx, maint);
      await rules(ctx, maint, ctx.hosts.bob1);
    } finally {
      await maint.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await maint.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 }).catch(() => {});
      await maint.eval(() => {
        const saved = window.__e2eProjects, plugins = window.app.plugins.plugins;
        if (saved?.stub) delete plugins['orbit-projects']; else if (saved && plugins['orbit-projects']) plugins['orbit-projects'].api = saved.api;
        const cards = plugins['orbit-tweet-card'];
        if (cards?.settings && cards.settings.align !== window.__e2eAlign && window.__e2eAlign) { cards.settings.align = window.__e2eAlign; cards.restyle(); }
        if (typeof window.__e2eOffline === 'boolean' && cards?.offline !== window.__e2eOffline) cards?.setOffline?.(window.__e2eOffline);
        if (typeof window.__e2eDark === 'boolean') {
          document.body.classList.toggle('theme-dark', window.__e2eDark);
          document.body.classList.toggle('theme-light', !window.__e2eDark);
        }
        for (const key of ['__e2eProjects', '__e2eCards', '__e2eHost', '__e2eAlign', '__e2eDark', '__e2eOffline']) delete window[key];
        return true;
      });
      await sleep(200);
    }
  },
};

// Card resizing. Mouse input goes through CDP (Input.dispatchMouseEvent), the same path as a real mouse, so pointer
// events, pointer capture, :hover and double clicks are the browser's own. The cards' data is seeded into the card cache
// (and written to cache.json, which a plugin reload reads) or answered by the Projects stub, and the device's switch
// for network requests is off meanwhile, so nothing is requested.
async function resizing(ctx, maint) {
  const ok = await maint.eval(() => typeof window.app.plugins.plugins['orbit-tweet-card']?.resizeCard === 'function');
  if (!ok) throw new Blocked('orbit-tweet-card has no resizeCard (a build before 0.1.0-dev.6)');
  const mouse = (type, x, y, extra = {}) => maint.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', buttons: 0, clickCount: 0, ...extra });
  // Presses at `at`, moves by dx in steps and releases; `during` runs before the release.
  const drag = async (at, dx, during) => {
    await mouse('mouseMoved', at.x, at.y);
    await mouse('mousePressed', at.x, at.y, { button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i += 1) { await mouse('mouseMoved', at.x + Math.round((dx * i) / 6), at.y, { button: 'left', buttons: 1 }); await sleep(30); }
    await sleep(150);
    const seen = during ? await during() : null;
    await mouse('mouseReleased', at.x + dx, at.y, { button: 'left', buttons: 0, clickCount: 1 });
    await sleep(400);
    return seen;
  };
  const shotClip = async (name, clip) => {
    const { data } = await maint.cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } }, 20000);
    const file = path.join(ctx.results, 'shots', `cards-maint-${name}.png`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(data, 'base64'));
    ctx.note(`screenshot ${file}`);
  };

  // Page helpers, and the cards' data: posts with a local image, a repository, a commit and a web page.
  await maint.eval(async sha => {
    const app = window.app, plugin = app.plugins.plugins['orbit-tweet-card'], now = Date.now();
    window.__e2eAlign = plugin.settings.align;
    window.__e2eOffline = plugin.offline === true;
    window.__e2eDark = document.body.classList.contains('theme-dark');
    window.__e2eCards = {
      view: rel => app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(view => view.file?.path === rel),
      hosts(rel) {
        const view = this.view(rel);
        const root = !view ? null : view.getMode() === 'preview' ? view.previewMode.containerEl : view.editor.cm.contentDOM;
        return root ? [...root.querySelectorAll('.tweet-card-host')].filter(host => host.orbitCard && host.isConnected) : [];
      },
      host(rel, id) { return this.hosts(rel).find(host => host.orbitCard.ref.id === id) || null; },
      async open(rel, mode) {
        await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(rel), { active: true, state: { mode, source: false } });
        return true;
      },
      reveal(rel, id) { this.host(rel, id)?.scrollIntoView({ block: 'center' }); return true; },
      // The centre of a card's handle, the card's width and the column's edges.
      handle(rel, id, edge = 'end') {
        const host = this.host(rel, id), handle = host?.querySelector(`.tweet-card-resize.mod-${edge}`);
        if (!handle) return null;
        const r = handle.getBoundingClientRect(), h = host.getBoundingClientRect(), parent = host.parentElement, style = getComputedStyle(parent);
        const left = parent.getBoundingClientRect().left + parseFloat(style.paddingLeft);
        const column = parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), width: Math.round(h.width), left: Math.round(h.left - left), right: Math.round(left + column - h.right), column: Math.floor(column) };
      },
      line: (rel, needle) => app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(view => view.file?.path === rel)?.editor.getValue().split('\n').find(line => line.includes(needle)),
    };
    const svg = (a, b) => `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='1600' height='900'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='%23${a}'/><stop offset='1' stop-color='%23${b}'/></linearGradient></defs><rect width='1600' height='900' fill='url(%23g)'/></svg>`;
    const post = (id, text, media) => ({
      v: 2, id, url: `https://x.com/sample/status/${id}`, lang: 'zh', created: '2026-11-01T07:30:00.000Z',
      user: { name: '示例作者 Sample Author', handle: 'sample', avatar: '', square: false, badge: 'blue' }, replyTo: [], segments: [{ text }],
      note: false, sensitive: false, media, card: null, article: null, quote: null, communityNote: null, edited: false, latest: null, replies: 12, likes: 3456,
    });
    const cards = {
      'x:2061747648764530968': post('2061747648764530968', '卡片可以像图片一样拖动边缘调整宽度。Cards can now be resized by dragging an edge, like images.',
        [{ kind: 'photo', src: svg('1d9bf0', '7856ff'), href: '', alt: '示意图', w: 1600, h: 900 }]),
      'x:2061747648764530969': post('2061747648764530969', '一条只有文字的帖子：宽度变化时文字重新换行，页脚的日期和计数保持在一行。A text-only post: when the width changes, the text reflows and the footer keeps its date and counts on one line.', []),
      'github:repo:acme/widgets': { v: 1, kind: 'repo', repo: 'acme/widgets', title: 'acme/widgets', text: 'A synthetic widget library for the end-to-end harness: loaders, a registry and a small renderer.', stars: 1234, language: 'TypeScript' },
      [`github:commit:acme/widgets@${sha}`]: { v: 1, kind: 'commit', repo: 'acme/widgets', sha, title: 'Fix the widget loader when the cache is cold and the registry is still empty', author: 'maint', updated: '2026-11-02T10:00:00Z' },
      'web:https://example.com/guide': { v: 1, site: 'Example Docs', title: 'Getting started with widgets: installation, configuration and the first render, step by step', text: 'This guide walks through installing the library, configuring the registry and rendering a first widget, with notes on caching and on errors.' },
    };
    for (const [id, data] of Object.entries(cards)) plugin.store.entries.set(id, { data, fetched: now, used: now });
    await plugin.writeCache();
    plugin.setOffline(true);
    return true;
  }, SHA);

  // Every kind at its minimum width (|200 is below every minimum), at the default width and as wide as the column
  // (|2000), in Reading view with a viewport wide enough for a full 700 px column beside the sidebars (the maintainer's
  // layout is the team's, so it stays as it is) and tall enough for all seven cards. Nothing may stick out of a card.
  // The note is written once; later sizes change only the link texts, so its front matter stays and nothing renders
  // late.
  await maint.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 2600, deviceScaleFactor: 1, mobile: false });
  await writeNote(maint, GALLERY, gallery(''));
  await maint.waitFor(rel => { const f = window.app.vault.getAbstractFileByPath(rel); return f && window.app.metadataCache.getFileCache(f)?.frontmatter ? true : null; }, [GALLERY], { timeout: 8000, label: 'front matter' }).catch(() => null);
  await maint.eval(async rel => window.__e2eCards.open(rel, 'preview'), GALLERY);
  for (const [name, size] of [['narrow', '|200'], ['default', ''], ['wide', '|2000']]) {
    await maint.eval(async (rel, size) => {
      await window.app.vault.process(window.app.vault.getAbstractFileByPath(rel), text => text.replace(/^\[([^\]|]+)(?:\|\d+)?\]\(/gm, (_, name) => `[${name}${size}](`));
      return true;
    }, GALLERY, size);
    const cards = await maint.waitFor((rel, count, size) => {
      const hosts = window.__e2eCards.hosts(rel);
      if (hosts.length < count || hosts.some(host => (host.style.getPropertyValue('--tweet-card-width') !== '') !== Boolean(size))) return null;
      return hosts.map(host => {
        const card = host.querySelector('.tweet-card'), box = card?.getBoundingClientRect(), parent = host.parentElement, style = getComputedStyle(parent);
        const sticking = card ? [...card.querySelectorAll('*')].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1); }) : [];
        return {
          id: host.orbitCard.ref.id, width: Math.round(host.getBoundingClientRect().width), column: Math.floor(parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)),
          loaded: Boolean(card) && !card.matches('.tweet-card--loading, .tweet-card--status, .link-card--status'),
          sticking: sticking.map(el => String(el.className?.baseVal ?? el.className)).slice(0, 3), scroll: card ? card.scrollWidth - card.clientWidth : -1,
        };
      });
    }, [GALLERY, KINDS.length, size], { timeout: 20000, label: `${name} gallery` }).catch(error => ({ error: error.message }));
    if (!Array.isArray(cards)) { ctx.check(`the ${name} gallery shows all seven cards`, false, cards); continue; }
    const expected = card => (size === '|200' ? Math.min(card.id.startsWith('x:') ? 280 : 240, card.column) : size === '' ? Math.min(550, card.column) : card.column);
    ctx.check(`the ${name} gallery shows every kind with its content`, cards.length === KINDS.length && cards.every(card => card.loaded), cards.map(card => `${card.id}: ${card.loaded}`));
    ctx.check(`${name}: each card has the expected width (X 280 and links 240 at least; 550 by default; the column at most)`, cards.every(card => near(card.width, expected(card))), cards.map(card => `${card.id} ${card.width}/${expected(card)} of ${card.column}`));
    ctx.check(`${name}: nothing sticks out of a card`, cards.every(card => !card.sticking.length && card.scroll <= 0), cards.filter(card => card.sticking.length || card.scroll > 0));
    await mouse('mouseMoved', 2, 2);
    await sleep(500);
    const clip = await maint.eval(rel => {
      const rects = window.__e2eCards.hosts(rel).map(host => host.getBoundingClientRect());
      const x = Math.max(0, Math.floor(Math.min(...rects.map(r => r.left)) - 24)), y = Math.max(0, Math.floor(Math.min(...rects.map(r => r.top)) - 16));
      return { x, y, width: Math.ceil(Math.max(...rects.map(r => r.right)) + 24 - x), height: Math.ceil(Math.max(...rects.map(r => r.bottom)) + 16 - y) };
    }, GALLERY);
    await shotClip(`gallery-${name}`, clip);
    if (name === 'default') {
      await maint.eval(() => { document.body.classList.replace('theme-light', 'theme-dark') || document.body.classList.add('theme-dark'); return true; });
      await sleep(300);
      await shotClip('gallery-default-dark', clip);
      await maint.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, await maint.eval(() => window.__e2eDark));
    }
  }
  await maint.cdp.send('Emulation.clearDeviceMetricsOverride');
  await sleep(500);

  // Live Preview: a bare X link and a GitHub card; the cursor sits on the last line, away from both.
  await writeNote(maint, DRAG, `## 拖动\n\n${X_TEXT}\n\n${CARD_LINE}\n\n尾行\n`);
  await maint.waitFor(rel => { const f = window.app.vault.getAbstractFileByPath(rel); return f && window.app.metadataCache.getFileCache(f)?.frontmatter ? true : null; }, [DRAG], { timeout: 8000, label: 'front matter' }).catch(() => null);
  await maint.eval(async rel => {
    await window.__e2eCards.open(rel, 'source');
    const editor = window.__e2eCards.view(rel).editor, last = editor.lineCount() - 1;
    editor.focus();
    editor.setCursor({ line: last, ch: editor.getLine(last).length });
    return true;
  }, DRAG);
  await maint.waitFor((rel, id) => window.__e2eCards.hosts(rel).length === 2 && window.__e2eCards.host(rel, id) ? true : null, [DRAG, ISSUE], { timeout: 15000, label: 'two cards in Live Preview' });
  await maint.eval((rel, id) => window.__e2eCards.reveal(rel, id), DRAG, ISSUE);
  await sleep(300);
  const at = await maint.eval((rel, id) => window.__e2eCards.handle(rel, id), DRAG, ISSUE);
  ctx.check('a Live Preview card starts at the column\'s left edge (Obsidian\'s link icon is hidden with the link)', at && Math.abs(at.left) <= 1, at);

  // Hover: only the hovered card shows its handle, at the end edge only (the card is not centred).
  await mouse('mouseMoved', at.x - 160, at.y);
  await sleep(400);
  const hover = await maint.eval((rel, id, other) => {
    const handles = card => Object.fromEntries([...window.__e2eCards.host(rel, card).querySelectorAll('.tweet-card-resize')].map(el => [el.classList.contains('mod-end') ? 'end' : 'start', `${getComputedStyle(el).display} ${getComputedStyle(el).opacity}`]));
    return { hovered: handles(id), other: handles(other) };
  }, DRAG, ISSUE, X_TEXT_ID);
  ctx.check('the hovered card shows its end handle; the start handle stays hidden on a card that is not centred', hover.hovered.end === 'flex 1' && hover.hovered.start?.startsWith('none'), hover);
  ctx.check('a card that is not hovered shows no handle', hover.other.end === 'flex 0', hover);
  await ctx.shot(maint, 'lp-hover');

  // The drag: the width follows the pointer while the note stays as it is and the card keeps its element.
  const before = await maint.eval((rel, id) => {
    const view = window.__e2eCards.view(rel);
    window.__e2eHost = window.__e2eCards.host(rel, id);
    return { cursor: view.editor.getCursor(), text: view.editor.getValue() };
  }, DRAG, ISSUE);
  const width = at.width - 150;
  const during = await drag(at, -150, async () => {
    const seen = await maint.eval((rel, id, text) => {
      const host = window.__e2eCards.host(rel, id);
      return { same: host === window.__e2eHost, width: Math.round(host.getBoundingClientRect().width), unchanged: window.__e2eCards.view(rel).editor.getValue() === text, resizing: document.body.classList.contains('tweet-card-resizing') };
    }, DRAG, ISSUE, before.text);
    await ctx.shot(maint, 'lp-dragging');
    return seen;
  });
  ctx.check('during the drag the card follows the pointer, keeps its element, and the note is not written yet', during.same && near(during.width, width) && during.unchanged && during.resizing, { ...during, expected: width });
  const after = await maint.eval((rel, id) => {
    const view = window.__e2eCards.view(rel), host = window.__e2eCards.host(rel, id);
    return { line: window.__e2eCards.line(rel, 'issues/3'), same: host === window.__e2eHost && window.__e2eHost.isConnected, width: Math.round(host.getBoundingClientRect().width), cursor: view.editor.getCursor(), resizing: document.body.classList.contains('tweet-card-resizing') };
  }, DRAG, ISSUE);
  const sized = `[acme/widgets#3|${width}](${URL} "card")`;
  ctx.check('the release writes the width into the link text', after.line === sized, after.line);
  ctx.check('the card keeps its element and the new width; the cursor stays where it was', after.same && near(after.width, width) && after.cursor.line === before.cursor.line && after.cursor.ch === before.cursor.ch && !after.resizing, after);
  await maint.eval(async rel => { await window.__e2eCards.view(rel).save(); return true; }, DRAG);
  ctx.check('the note\'s text holds the new width', Boolean((await readNote(maint, DRAG))?.includes(`\n${sized}\n`)));

  // One undo step restores the previous width, again without rebuilding the card; redo brings the width back.
  const undone = await maint.eval((rel, id) => {
    const view = window.__e2eCards.view(rel);
    view.editor.undo();
    const host = window.__e2eCards.host(rel, id), result = { line: window.__e2eCards.line(rel, 'issues/3'), same: host === window.__e2eHost, width: Math.round(host.getBoundingClientRect().width) };
    view.editor.redo();
    result.redone = window.__e2eCards.line(rel, 'issues/3');
    return result;
  }, DRAG, ISSUE);
  ctx.check('one undo restores the previous width and keeps the card\'s element', undone.line === CARD_LINE && undone.same && near(undone.width, at.width), undone);
  ctx.check('redo brings the width back', undone.redone === sized, undone.redone);

  // A reload of the plugin shows the card at the saved width, in Live Preview and in Reading view.
  await maint.eval(async rel => {
    await window.__e2eCards.view(rel).save();
    await window.app.plugins.plugins['orbit-tweet-card'].writeCache();
    await window.app.plugins.disablePlugin('orbit-tweet-card');
    await window.app.plugins.enablePlugin('orbit-tweet-card');
    await new Promise(resolve => setTimeout(resolve, 800));
    await window.__e2eCards.open(rel, 'source');
    return true;
  }, DRAG);
  const reloaded = await maint.waitFor((rel, id, width) => {
    const host = window.__e2eCards.host(rel, id), now = host && Math.round(host.getBoundingClientRect().width);
    return host && Math.abs(now - width) <= 2 ? { width: now, fresh: host !== window.__e2eHost } : null;
  }, [DRAG, ISSUE, width], { timeout: 15000, label: 'card at the saved width after reload' }).catch(error => ({ error: error.message }));
  ctx.check('after a reload of the plugin, Live Preview shows the card at the saved width', Boolean(reloaded?.fresh) && near(reloaded.width, width), reloaded);
  await maint.eval(async rel => window.__e2eCards.open(rel, 'preview'), DRAG);
  const reading = await maint.waitFor((rel, id) => { const host = window.__e2eCards.host(rel, id); return host ? Math.round(host.getBoundingClientRect().width) : null; }, [DRAG, ISSUE], { timeout: 15000, label: 'card in Reading view' }).catch(error => error.message);
  ctx.check('Reading view shows the card at the saved width too', near(reading, width), reading);

  // A double click on the handle removes the number: the card returns to the default width.
  await maint.eval(async rel => window.__e2eCards.open(rel, 'source'), DRAG);
  await maint.waitFor((rel, id) => (window.__e2eCards.host(rel, id) ? true : null), [DRAG, ISSUE], { timeout: 15000, label: 'card in Live Preview' });
  await maint.eval((rel, id) => window.__e2eCards.reveal(rel, id), DRAG, ISSUE);
  await sleep(300);
  const sizedAt = await maint.eval((rel, id) => window.__e2eCards.handle(rel, id), DRAG, ISSUE);
  await mouse('mouseMoved', sizedAt.x, sizedAt.y);
  for (const clickCount of [1, 2]) {
    await mouse('mousePressed', sizedAt.x, sizedAt.y, { button: 'left', buttons: 1, clickCount });
    await mouse('mouseReleased', sizedAt.x, sizedAt.y, { button: 'left', buttons: 0, clickCount });
  }
  await sleep(400);
  const reset = await maint.eval((rel, id) => ({ line: window.__e2eCards.line(rel, 'issues/3'), width: Math.round(window.__e2eCards.host(rel, id).getBoundingClientRect().width) }), DRAG, ISSUE);
  ctx.check('a double click on the handle removes the number and the card returns to the default width', reset.line === CARD_LINE && near(reset.width, at.width), { ...reset, from: sizedAt.width, default: at.width });

  // A bare X link becomes a titled link with its short text on its first resize, in one edit that one undo reverses.
  await maint.eval((rel, id) => window.__e2eCards.reveal(rel, id), DRAG, X_TEXT_ID);
  await sleep(300);
  const xAt = await maint.eval((rel, id) => { window.__e2eHost = window.__e2eCards.host(rel, id); return window.__e2eCards.handle(rel, id); }, DRAG, X_TEXT_ID);
  await drag(xAt, -120);
  const bare = await maint.eval(async (rel, id, url) => {
    const view = window.__e2eCards.view(rel), line = () => view.editor.getValue().split('\n').find(text => text.includes(url));
    const host = window.__e2eCards.host(rel, id), result = { line: line(), same: host === window.__e2eHost, width: Math.round(host.getBoundingClientRect().width) };
    view.editor.undo();
    result.undone = line();
    result.undoneWidth = Math.round(host.getBoundingClientRect().width);
    await view.save();
    return result;
  }, DRAG, X_TEXT_ID, X_TEXT);
  ctx.check('a bare X link becomes [X @sample|<width>](url "card") on its first resize', bare.line === `[X @sample|${xAt.width - 120}](${X_TEXT} "card")` && bare.same, bare);
  ctx.check('one undo gives the bare link back, at the default width', bare.undone === X_TEXT && near(bare.undoneWidth, xAt.width), bare);
  const saved = await maint.waitFor((rel, url) => window.app.vault.cachedRead(window.app.vault.getAbstractFileByPath(rel)).then(text => (text.split('\n').includes(url) ? true : null)),
    [DRAG, X_TEXT], { timeout: 8000, label: 'bare link on disk' }).catch(error => error.message);
  ctx.check('the note on disk holds the bare link again', saved === true, saved);

  // Reading view follows the note: the X card is back at the default width, also three seconds later. The view switches
  // only after the editor's own save has settled: switched at once after an undo, Obsidian kept and later saved the
  // undone text in this harness, also for a plain text edit in a note without cards (round 12 control run).
  await sleep(2500);
  await maint.eval(async rel => { await window.__e2eCards.view(rel).save(); await window.__e2eCards.open(rel, 'preview'); return true; }, DRAG);
  const undoneWidth = `|${xAt.width - 120}]`;
  const readingX = await maint.waitFor((rel, id, sized) => {
    const host = window.__e2eCards.host(rel, id);
    return host ? window.app.vault.cachedRead(window.app.vault.getAbstractFileByPath(rel)).then(text => ({ width: Math.round(host.getBoundingClientRect().width), bare: !text.includes(sized) })) : null;
  }, [DRAG, X_TEXT_ID, undoneWidth], { timeout: 15000, label: 'X card in Reading view' }).catch(error => ({ error: error.message }));
  await sleep(3000);
  readingX.later = await maint.eval(async (rel, id, sized) => {
    const host = window.__e2eCards.host(rel, id), text = await window.app.vault.read(window.app.vault.getAbstractFileByPath(rel));
    return { width: host && Math.round(host.getBoundingClientRect().width), bare: !text.includes(sized) };
  }, DRAG, X_TEXT_ID, undoneWidth);
  ctx.check('Reading view then shows the X card at the default width, and the note keeps the bare link', readingX.bare && near(readingX.width, xAt.width) && readingX.later.bare && near(readingX.later.width, xAt.width), readingX);

  // Reading view: a drag writes through the vault, and the re-rendered card has the new width.
  await maint.waitFor((rel, id) => (window.__e2eCards.host(rel, id) ? true : null), [DRAG, ISSUE], { timeout: 15000, label: 'card in Reading view' });
  await maint.eval((rel, id) => window.__e2eCards.reveal(rel, id), DRAG, ISSUE);
  await sleep(300);
  const readAt = await maint.eval((rel, id) => window.__e2eCards.handle(rel, id), DRAG, ISSUE);
  await drag(readAt, -100);
  const readWidth = readAt.width - 100;
  const written = await maint.waitFor((rel, id, line) => {
    const file = window.app.vault.getAbstractFileByPath(rel), host = window.__e2eCards.host(rel, id);
    return window.app.vault.cachedRead(file).then(text => (text.includes(`\n${line}\n`) && host ? Math.round(host.getBoundingClientRect().width) : null));
  }, [DRAG, ISSUE, `[acme/widgets#3|${readWidth}](${URL} "card")`], { timeout: 15000, label: 'Reading-view width in the note' }).catch(error => error.message);
  const notices = await maint.eval(() => [...document.querySelectorAll('.notice')].map(notice => notice.textContent));
  ctx.check('a drag in Reading view writes the width into the note and the card shows it', near(written, readWidth), { written, expected: readWidth, notices });

  // An edit above the card moves its line; a write right after it lands on the card's own line or is refused.
  const guard = await maint.eval(async (rel, id) => {
    const app = window.app, file = app.vault.getAbstractFileByPath(rel), host = window.__e2eCards.host(rel, id);
    const lines = (await app.vault.read(file)).split('\n');
    lines.splice(lines.findIndex(line => line.startsWith('## ')) + 1, 0, '', '插在卡片上方的一行');
    const edited = lines.join('\n');
    await app.vault.modify(file, edited);
    const connected = host.isConnected;
    const changed = await app.plugins.plugins['orbit-tweet-card'].resizeCard(host, 300);
    const now = await app.vault.read(file);
    const target = edited.split('\n').map(line => (line.includes('issues/3') ? line.replace(/\|\d+\]/, '|300]') : line)).join('\n');
    return { connected, changed, untouched: now === edited, onCardLine: now === target };
  }, DRAG, ISSUE);
  ctx.check('after an edit above the card, a Reading-view write lands on the card\'s line or is refused, never elsewhere', guard.changed ? guard.onCardLine : guard.untouched, guard);

  // A centred card shows both handles and grows on both sides: the start edge dragged out by 40 px widens it by 80.
  await maint.eval(() => { const plugin = window.app.plugins.plugins['orbit-tweet-card']; plugin.settings.align = 'center'; plugin.restyle(); return true; });
  await maint.waitFor((rel, id) => (window.__e2eCards.host(rel, id) ? true : null), [DRAG, ISSUE], { timeout: 15000, label: 'card in Reading view' });
  await maint.eval((rel, id) => window.__e2eCards.reveal(rel, id), DRAG, ISSUE);
  await sleep(300);
  // The pointer comes to rest over the card. The restyle draws the cards again, and the hover follows the element under
  // a resting pointer only with the next move, so the pointer moves a pixel each try until the card under it shows hover.
  let startAt = null, centred = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    startAt = await maint.eval((rel, id) => window.__e2eCards.handle(rel, id, 'start'), DRAG, ISSUE);
    await mouse('mouseMoved', startAt.x + 120 + (attempt % 2), startAt.y);
    await sleep(400);
    centred = await maint.eval((rel, id, other) => {
      const handles = Object.fromEntries([...window.__e2eCards.host(rel, id).querySelectorAll('.tweet-card-resize')].map(el => [el.classList.contains('mod-end') ? 'end' : 'start', `${getComputedStyle(el).display} ${getComputedStyle(el).opacity}`]));
      return { ...handles, x: window.__e2eCards.handle(rel, other) };
    }, DRAG, ISSUE, X_TEXT_ID);
    if (centred.start === 'flex 1' && centred.end === 'flex 1') break;
  }
  ctx.check('a centred card shows a handle on both edges and sits in the middle of the column', centred.start === 'flex 1' && centred.end === 'flex 1' && Math.abs(startAt.left - startAt.right) <= 2, { centred, at: startAt });
  ctx.check('the X card above it, at the default width, is centred too', near(centred.x?.width, xAt.width) && Math.abs(centred.x.left - centred.x.right) <= 2, centred.x);
  await ctx.shot(maint, 'rv-centred-hover');
  await drag(startAt, -40);
  const grown = await maint.waitFor((rel, line) => window.app.vault.cachedRead(window.app.vault.getAbstractFileByPath(rel)).then(text => (text.includes(line) ? true : null)),
    [DRAG, `|${startAt.width + 80}](${URL} "card")`], { timeout: 15000, label: 'centred card width' }).catch(error => error.message);
  ctx.check('dragging a centred card\'s start edge out by 40 px widens it by 80 px', grown === true, { grown, from: startAt.width, expected: startAt.width + 80 });
  await maint.eval(() => { const plugin = window.app.plugins.plugins['orbit-tweet-card']; plugin.settings.align = window.__e2eAlign; plugin.restyle(); return true; });
  await mouse('mouseMoved', 2, 2);
}

// Edit rules: while maint enforces the folder owners' rules on a folder of its own (Identity's access API, as scenario
// 20 does), the card of a note there offers bob1 no handle in Reading view or Live Preview, and its switch and resize
// change nothing and say who is in charge. bob1's network requests are off meanwhile (its GitHub card has no Projects
// stub). The rules go back to none afterwards, as the fixture has them, and the handles come back.
async function rules(ctx, maint, bob) {
  const FOLDER = '产品与研发/卡片权限', PAGE = `${FOLDER}/负责人的卡片.md`;
  // The card host of `rel` in the mode the view shows: its handles and whether its menu button is there.
  const card = rel => bob.waitFor(rel => {
    const view = window.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(v => v.file?.path === rel);
    const root = view && (view.getMode() === 'preview' ? view.previewMode.containerEl : view.editor?.cm?.contentDOM);
    const host = root && [...root.querySelectorAll('.tweet-card-host')].find(el => el.orbitCard && el.isConnected);
    return host ? { mode: view.getMode(), handles: host.querySelectorAll('.tweet-card-resize').length, menu: Boolean(host.querySelector('.tweet-card-menu')) } : null;
  }, [rel], { timeout: 15000, label: 'card on bob1' }).catch(error => ({ error: error.message }));
  const open = (rel, mode) => bob.eval(async (rel, mode) => {
    const app = window.app, plugin = app.plugins.plugins['orbit-tweet-card'];
    if (window.__e2eBobOffline === undefined) { window.__e2eBobOffline = plugin.offline === true; plugin.setOffline(true); }
    await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(rel), { active: true, state: { mode, source: false } });
    return true;
  }, rel, mode);

  await writeNote(maint, PAGE, `## 权限\n\n${CARD_LINE}\n`);
  await syncNow(maint);
  const ruled = await maint.eval(async folder => {
    const access = window.app.plugins.plugins['orbit-identity']?.api?.access;
    if (!access) return { error: 'Identity has no api.access' };
    try { await access.set(folder, { owners: ['maint'], editors: [] }); await access.setEnforce(true); return { enforce: access.enforce() }; }
    catch (error) { return { error: String(error?.message || error) }; }
  }, `${FOLDER}/`);
  if (ruled?.error) throw new Blocked(`the folder owners' rules cannot be set: ${ruled.error}`);
  ctx.check('maint keeps the folder to itself and enforces the rules', ruled?.enforce === true, ruled);
  try {
    await syncNow(maint);
    let verdict = null;
    for (let i = 0; i < 10 && !(verdict?.ok === false && verdict.enforced === true); i += 1) {
      await syncNow(bob);
      await sleep(800);
      verdict = await bob.eval(page => { try { return window.app.plugins.plugins['orbit-identity'].api.access.can('edit', page); } catch (error) { return { error: String(error?.message || error) }; } }, PAGE);
    }
    ctx.check('the rules reach bob1: bob may not edit the note and maint is in charge', verdict?.ok === false && verdict.enforced === true && Boolean(verdict.owners?.includes('maint')), verdict);
    const seen = {};
    for (const mode of ['source', 'preview']) {
      await open(PAGE, mode);
      seen[mode] = await card(PAGE);
    }
    ctx.check('bob1 sees the card without handles in Live Preview and Reading view; its menu button stays', seen.source?.handles === 0 && seen.preview?.handles === 0 && seen.source.menu && seen.preview.menu, seen);
    await ctx.shot(bob, 'refused');
    // The functions behind the menu's Show as link and its width items, as bob1 would reach them.
    const refused = await bob.eval(async rel => {
      const app = window.app, plugin = app.plugins.plugins['orbit-tweet-card'], file = app.vault.getAbstractFileByPath(rel);
      const view = app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(v => v.file?.path === rel);
      const host = [...view.previewMode.containerEl.querySelectorAll('.tweet-card-host')].find(el => el.orbitCard);
      // Obsidian shows a notice in its activeDocument, which in a background host may be another document.
      const docs = [...new Set([document, typeof activeDocument !== 'undefined' && activeDocument ? activeDocument : document])];
      const notices = () => docs.flatMap(doc => [...doc.querySelectorAll('.notice')]);
      const known = new Set(notices()), before = await app.vault.read(file);
      const switched = await plugin.switchCard(host, false);
      const resized = await plugin.resizeCard(host, 300);
      await new Promise(resolve => setTimeout(resolve, 300));
      return { switched, resized, unchanged: (await app.vault.read(file)) === before, notices: notices().filter(el => !known.has(el)).map(el => el.textContent) };
    }, PAGE);
    ctx.check('the switch and the resize are refused, the note stays as it was, and the notice names @maint', refused.switched === false && refused.resized === false && refused.unchanged && refused.notices.some(text => text.includes('@maint')), refused);
  } finally {
    // Later scenarios start without rules, as the fixture does.
    await maint.eval(async folder => {
      const access = window.app.plugins.plugins['orbit-identity']?.api?.access;
      try { await access?.remove(folder); await access?.setEnforce(false); } catch { /* The check below reports it. */ }
      return true;
    }, `${FOLDER}/`);
    await syncNow(maint);
    await syncNow(bob);
  }
  // Without the rules, Identity's change renders bob1's cards again, with their handles.
  let back = null;
  for (let i = 0; i < 5 && !(back?.handles > 0); i += 1) {
    back = await card(PAGE);
    if (!(back?.handles > 0)) { await syncNow(bob); await sleep(800); }
  }
  ctx.check('once the rules are lifted, bob1\'s card shows its handles again', back?.handles > 0, back);
  await bob.eval(() => {
    const plugin = window.app.plugins.plugins['orbit-tweet-card'];
    if (typeof window.__e2eBobOffline === 'boolean' && plugin.offline !== window.__e2eBobOffline) plugin.setOffline(window.__e2eBobOffline);
    delete window.__e2eBobOffline;
    return true;
  });
}
