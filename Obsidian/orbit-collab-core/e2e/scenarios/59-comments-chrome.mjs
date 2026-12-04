import { waitSynced, writeNote, pluginRequest, sleep, pollUntil, runCommand } from '../lib.mjs';

const DIR = '产品与研发/评论卡片';
const NOTE = DIR + '/卡片与页面按钮.md', EMBEDDED = DIR + '/被嵌入的笔记.md', IMAGE = 'Attachments/e2e-评论示意图.png';
const AGENT = Object.freeze({ harness: 'E2E Harness', model: 'Model X' });
const FRONT = ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Author:', '  - maint', 'Owner: maint', 'Agent: []', 'Reviewer:', '  - maint', 'Types: []', '---', ''];
const LONG = Array.from({ length: 120 }, (_, index) => '长段第 ' + (index + 1) + ' 行：这一行让引用超过四千个字符，展开后必须看到全部内容。');
const BODY = [...FRONT, '# 卡片与页面按钮', '', '一句含 **加粗**、~~删除~~、*倾斜* 与 `代码` 的话。', '', '- 第一项', '- 第二项', '  - 子项', '- 第三项', '',
  '| 列一 | 列二 |', '| --- | --- |', '| 甲 | 乙 |', '| 丙 | 丁 |', '', '> [!note] 提示', '> 标注里的第一行', '> 标注里的第二行', '',
  '```js', 'const alpha = 1;', 'const beta = 2;', '```', '', '$$', 'e^{i\\pi} + 1 = 0', '$$', '', '![[e2e-评论示意图.png]]', '', '![[被嵌入的笔记]]', '', ...LONG, '', '结尾。', ''].join('\n');
const CASES = Object.freeze([
  { id: 'format', quote: '粗**、~~删除~~、*倾', label: '格式' },
  { id: 'list', quote: '- 第一项\n- 第二项\n  - 子项\n- 第三项', label: '列表' },
  { id: 'table', quote: '| 丙 | 丁 |', label: '表格' },
  { id: 'callout', quote: '标注里的第二行', label: '标注' },
  { id: 'code', quote: 'const beta = 2;', label: '代码' },
  { id: 'math', quote: 'e^{i\\pi} + 1 = 0', label: '公式' },
  { id: 'image', quote: '![[e2e-评论示意图.png]]', label: '图片' },
  { id: 'embed', quote: '![[被嵌入的笔记]]', label: '嵌入' },
  { id: 'long', quote: LONG.join('\n'), label: '长段' },
]);
const request = (host, body) => pluginRequest(host, 'orbit-identity', body);
const mouse = (host, type, point) => host.cdp.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
const click = async (host, point) => { await mouse(host, 'mouseMoved', point); await mouse(host, 'mousePressed', point); await sleep(80); await mouse(host, 'mouseReleased', point); };
const key = async (host, key, code, keyCode, text = '') => { for (const type of ['keyDown', 'keyUp']) await host.cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, ...(type === 'keyDown' && text ? { text, unmodifiedText: text } : {}) }); };

async function makeImage(rel) {
  const vault = window.app.vault;
  if (vault.getAbstractFileByPath(rel)) return true;
  const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 120;
  const pen = canvas.getContext('2d'); pen.fillStyle = '#4a7fd6'; pen.fillRect(0, 0, 240, 120); pen.fillStyle = '#ffffff'; pen.font = '28px sans-serif'; pen.fillText('示意图', 78, 70);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  const dir = rel.split('/').slice(0, -1).join('/'); if (dir && !vault.getAbstractFileByPath(dir)) await vault.createFolder(dir).catch(() => {});
  await vault.createBinary(rel, await blob.arrayBuffer());
  return true;
}

async function openNote(path, mode) {
  const file = window.app.vault.getAbstractFileByPath(path); if (!file) return false;
  let leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path);
  if (!leaf) leaf = window.app.workspace.getLeaf(false);
  await leaf.openFile(file, { active: true, state: { mode } });
  window.app.workspace.setActiveLeaf(leaf, { focus: true });
  return true;
}

function railOf(path) {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path);
  const view = leaf?.view, mode = view?.getMode?.(), root = mode === 'preview' ? view.previewMode?.containerEl : view?.editor?.cm?.scrollDOM;
  const rail = root?.querySelector?.('.orbit-comments-margin');
  const shown = el => { if (!el || el.hidden || !el.getClientRects().length) return false; for (let at = el; at && at !== document.body; at = at.parentElement) { const style = getComputedStyle(at); if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.5) return false; } return true; };
  const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; };
  const history = rail?.querySelector('button.orbit-comments-margin-changes'), comments = rail?.querySelector('button.orbit-comments-margin-chip');
  const hit = el => { const b = box(el); if (!b || !b.width) return false; const top = document.elementFromPoint(b.x, b.y); return Boolean(top && (top === el || el.contains(top))); };
  return { mode, rail: Boolean(rail), handedOff: Boolean(rail?.classList.contains('is-handed-off')), folded: Boolean(rail?.classList.contains('is-folded')), compact: Boolean(rail?.classList.contains('is-compact')),
    history: { shown: shown(history), hit: hit(history), box: box(history), name: history?.getAttribute('aria-label') || '' }, comments: { shown: shown(comments), hit: hit(comments), box: box(comments), name: comments?.getAttribute('aria-label') || '' },
    text: (() => { const content = mode === 'preview' ? root?.querySelector('.markdown-preview-sizer') : root?.querySelector('.cm-content'); const r = content?.getBoundingClientRect(); return r ? { x: Math.round(r.left + Math.min(200, r.width / 2)), right: Math.round(r.right) } : null; })() };
}

function sidebarInfo() {
  const leaf = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0], view = leaf?.view;
  const active = window.app.workspace.activeLeaf === leaf, focus = Boolean(document.activeElement?.closest?.('.orbit-comments-sidebar'));
  return { exists: Boolean(view), shown: Boolean(view?.isShown?.()), path: view?.path || '', cards: view ? view.contentEl.querySelectorAll('.orbit-comments-card').length : 0, active, focus };
}

async function stepOnto(host, path, target, steps, ctx) {
  const start = await host.eval(railOf, path);
  const from = { x: start.text?.x || 300, y: start[target].box?.y || 120 }, to = start[target].box;
  const trail = [];
  if (!to) return { trail, start };
  for (let index = 0; index <= steps; index++) {
    const point = { x: Math.round(from.x + (to.x - from.x) * index / steps), y: Math.round(from.y + (to.y - from.y) * index / steps) };
    await mouse(host, 'mouseMoved', point); await sleep(70);
    const now = await host.eval(railOf, path);
    trail.push({ x: point.x, history: now.history.shown, comments: now.comments.shown, folded: now.folded || now.compact || now.handedOff });
  }
  await sleep(600);
  const rest = await host.eval(railOf, path);
  return { trail, rest, start };
}

function quoteState(id) {
  const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view;
  const card = view?.contentEl.querySelector('.orbit-comments-card[data-topic-id="' + id + '"]');
  const box = card?.querySelector('.orbit-comments-card-quote');
  if (!box) return null;
  const toggle = card.querySelector('.orbit-comments-quote-toggle'), r = box.getBoundingClientRect(), c = card.getBoundingClientRect(), next = box.nextElementSibling?.getBoundingClientRect();
  const img = box.querySelector('img');
  const embed = box.querySelector('.markdown-embed, .internal-embed');
  const text = box.textContent.replace(/\s+/g, ' ').trim(), shownText = (box.innerText || '').replace(/\s+/g, ' ').trim();
  return { text: text.slice(0, 160), tail: text.slice(-60), length: text.length, shownText: shownText.slice(0, 160), html: box.innerHTML.slice(0, 700),
    strong: Boolean(box.querySelector('strong')), del: Boolean(box.querySelector('del, s')), em: Boolean(box.querySelector('em')), code: Boolean(box.querySelector('code')),
    items: box.querySelectorAll('li').length, nested: Boolean(box.querySelector('li ul, li ol')), th: [...box.querySelectorAll('th')].map(cell => cell.textContent.trim()), td: [...box.querySelectorAll('td')].map(cell => cell.textContent.trim()),
    callout: box.querySelector('.callout')?.getAttribute('data-callout') || '', calloutTitle: box.querySelector('.callout-title')?.textContent.trim() || '', pre: box.querySelector('pre')?.textContent.trim() || '',
    math: Boolean(box.querySelector('mjx-container, .math')), image: img ? { loaded: img.complete && img.naturalWidth > 0, width: Math.round(img.getBoundingClientRect().width) } : null, embed: embed ? embed.textContent.replace(/\s+/g, ' ').trim().slice(0, 60) : '',
    raw: /\*\*|~~|\|\s*-{3}\s*\||\[!note\]|\$\$|```/.test(box.textContent),
    foldable: box.classList.contains('is-foldable'), expanded: box.classList.contains('is-expanded'), whole: box.scrollHeight <= box.clientHeight + 2,
    toggle: toggle ? { hidden: toggle.hidden, expanded: toggle.getAttribute('aria-expanded'), label: toggle.textContent.trim(), controls: toggle.getAttribute('aria-controls') === box.id } : null,
    height: Math.round(r.height), inside: r.left >= c.left - 1 && r.right <= c.right + 1, below: next ? r.bottom <= next.top + 1 : true, center: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 40)) } };
}

function showCard(id) {
  const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view;
  const card = view?.contentEl.querySelector('.orbit-comments-card[data-topic-id="' + id + '"]');
  card?.scrollIntoView({ block: 'start' });
  return Boolean(card);
}

function headState() {
  const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view, root = view?.contentEl;
  if (!root) return null;
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const head = [...root.querySelectorAll('.orbit-ui-toolbar, .orbit-comments-sidebar-filters')];
  const controls = head.flatMap(part => [...part.querySelectorAll('button, input')]).filter(visible).filter(el => !el.closest('.orbit-ui-search-clear'));
  const clipped = el => { let r = el.getBoundingClientRect(), box = { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; for (let at = el.parentElement; at && at !== root; at = at.parentElement) { if (getComputedStyle(at).overflowX === 'visible') continue; const c = at.getBoundingClientRect(); box = { left: Math.max(box.left, c.left), right: Math.min(box.right, c.right), top: Math.max(box.top, c.top), bottom: Math.min(box.bottom, c.bottom) }; } return box; };
  const boxes = controls.map(el => { const r = clipped(el); return { el, left: r.left, right: r.right, top: r.top, bottom: r.bottom, mid: (r.top + r.bottom) / 2 }; }).filter(box => box.right - box.left > 1);
  const rows = [];
  for (const box of boxes.slice().sort((a, b) => a.mid - b.mid)) { const row = rows.find(item => Math.abs(item - box.mid) < 8); if (row === undefined) rows.push(box.mid); }
  const title = root.querySelector('.orbit-comments-sidebar-title')?.getBoundingClientRect();
  if (title && !rows.some(mid => Math.abs(mid - (title.top + title.height / 2)) < 8)) rows.push(title.top + title.height / 2);
  const overlaps = [];
  for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) { const p = boxes[a], q = boxes[b]; if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1 && !p.el.contains(q.el) && !q.el.contains(p.el)) overlaps.push([p.el.getAttribute('aria-label') || p.el.textContent.trim(), q.el.getAttribute('aria-label') || q.el.textContent.trim()]); }
  const name = el => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim();
  const order = controls.filter(el => el.tabIndex >= 0 && !el.disabled).map(name);
  const width = Math.round(root.getBoundingClientRect().width), right = Math.max(...boxes.map(box => box.right)), left = Math.min(...boxes.map(box => box.left));
  const list = root.querySelector('.orbit-comments-sidebar-list')?.getBoundingClientRect();
  return { width, rows: rows.length, overlaps, unnamed: controls.filter(el => !name(el)).length, order, inside: right <= root.getBoundingClientRect().right + 1 && left >= root.getBoundingClientRect().left - 1,
    headHeight: list && title ? Math.round(list.top - title.top) : null, pressed: controls.filter(el => el.getAttribute('aria-pressed') === 'true').map(name) };
}

async function sidebarWidth(px) {
  const split = window.app.workspace.rightSplit;
  if (split.collapsed) split.expand();
  if (typeof split.setSize === 'function') split.setSize(px); else split.containerEl.style.width = px + 'px';
  await new Promise(resolve => setTimeout(resolve, 450));
  return Math.round(split.containerEl.getBoundingClientRect().width);
}

async function rebuildSidebar(path) {
  const leaf = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0];
  if (!leaf) return false;
  await leaf.setViewState({ type: 'empty' });
  await leaf.setViewState({ type: 'orbit-comments-sidebar', active: false });
  await window.app.workspace.revealLeaf(leaf);
  leaf.view?.setPath?.(path);
  await new Promise(resolve => setTimeout(resolve, 700));
  return true;
}

function setLanguage(language) {
  const identity = window.app.plugins.plugins['orbit-identity'];
  const before = identity.settings.language;
  identity.settings.language = language;
  window.app.workspace.trigger('orbit-language:changed', language);
  return before || 'zh-CN';
}

export default {
  name: 'comments-chrome', fixture: 'teamhub', devices: ['maint'], timeout: 900000,
  title: 'With the Comments sidebar shown the page keeps its history and comments buttons as the pointer approaches them, and both work; a card quote renders formatting, lists, tables, callouts, code, math, images and embeds, opens in place to the whole passage and stays open across redraws; the sidebar head is a title row and one control row',
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    await maint.eval(makeImage, IMAGE);
    await writeNote(maint, EMBEDDED, [...FRONT, '# 被嵌入的笔记', '嵌入笔记里的一句话。', ''].join('\n'));
    await writeNote(maint, NOTE, BODY);
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
    const posted = [];
    for (const item of CASES) posted.push({ id: item.id, result: await request(maint, { operation: 'comment.post', path: NOTE, selector: { quote: item.quote }, text: '卡片：' + item.label, agent: AGENT }) });
    const threads = await request(maint, { operation: 'comment.threads', path: NOTE, limit: 50 });
    const ids = Object.fromEntries(CASES.map(item => [item.id, threads.ok ? threads.value.threads.find(thread => thread.comments[0].body === '卡片：' + item.label)?.id || '' : '']));
    ctx.check('one thread per structure is posted on the note through the bridge', Object.values(ids).every(Boolean), { ids, refused: posted.filter(item => !item.result.ok).map(item => ({ id: item.id, error: item.result.error })) });

    ctx.defer(async () => { await maint.eval(() => { document.body.classList.remove('theme-dark'); document.body.classList.add('theme-light'); return true; }); });
    await maint.eval(() => { const leaves = window.app.workspace.getLeavesOfType('markdown'); for (const leaf of leaves.slice(1)) leaf.detach(); return leaves.length; });
    await maint.eval(openNote, NOTE, 'source'); await sleep(900);
    await runCommand(maint, 'orbit-comments:show-sidebar'); await sleep(900);
    await maint.eval(async path => { const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path); if (leaf) window.app.workspace.setActiveLeaf(leaf, { focus: true }); window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view?.setPath?.(path); return true; }, NOTE);
    await maint.eval(sidebarWidth, 360);
    const listed = await pollUntil(async () => { const info = await maint.eval(sidebarInfo); return info.cards >= CASES.length ? info : null; }, { tries: 20, waitMs: 600 });
    ctx.check('the Comments sidebar lists the note\'s threads beside it', Boolean(listed?.shown) && listed.path === NOTE, listed || await maint.eval(sidebarInfo));

    await ctx.step('page buttons with the sidebar shown', async () => {
      await maint.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
      await maint.eval(() => { window.app.workspace.leftSplit.collapse(); return true; });
      await maint.eval(sidebarWidth, 320); await sleep(600);
      const atRest = await maint.eval(railOf, NOTE);
      ctx.check('with the sidebar shown beside a wide page the margin is handed off (not the narrow layout) and the history and comments buttons are both shown at the page\'s right edge', atRest.handedOff && !atRest.compact && atRest.history.shown && atRest.comments.shown && atRest.history.hit && atRest.comments.hit, atRest);
      await ctx.shot(maint, 'buttons-sidebar-open-rest');
      const toHistory = await stepOnto(maint, NOTE, 'history', 12, ctx);
      ctx.check('moving the pointer onto the history button in 12 steps and resting there never hides either button', !toHistory.rest.compact && toHistory.trail.every(step => step.history && step.comments) && toHistory.rest.history.shown && toHistory.rest.comments.shown && toHistory.rest.history.hit, toHistory);
      await ctx.shot(maint, 'buttons-sidebar-open-on-history');
      await click(maint, toHistory.rest.history.box);
      const history = await pollUntil(async () => maint.eval(path => window.app.workspace.getLeavesOfType('orbit-changes').some(leaf => leaf.view?.path === path) || null, NOTE), { tries: 12, waitMs: 400 });
      ctx.check('a click on the history button opens the note\'s history', Boolean(history), { history });
      await ctx.shot(maint, 'buttons-sidebar-open-history-opened');
      await maint.eval(async path => { for (const leaf of window.app.workspace.getLeavesOfType('orbit-changes')) leaf.detach(); const sidebar = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]; if (sidebar) await window.app.workspace.revealLeaf(sidebar); const note = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path); if (note) window.app.workspace.setActiveLeaf(note, { focus: true }); return true; }, NOTE);
      await sleep(800);
      const toComments = await stepOnto(maint, NOTE, 'comments', 12, ctx);
      ctx.check('moving the pointer onto the comments button in 12 steps and resting there never hides either button', !toComments.rest.compact && toComments.trail.every(step => step.history && step.comments) && toComments.rest.history.shown && toComments.rest.comments.shown && toComments.rest.comments.hit, toComments);
      await click(maint, toComments.rest.comments.box); await sleep(700);
      const after = await maint.eval(sidebarInfo), rail = await maint.eval(railOf, NOTE);
      ctx.check('a click on the comments button with the sidebar shown focuses the sidebar on the note and leaves the margin folded with both buttons', after.shown && after.path === NOTE && (after.active || after.focus) && rail.handedOff && rail.history.shown && rail.comments.shown, { after, rail });
    });

    await ctx.step('page buttons in Reading view with the sidebar shown', async () => {
      await maint.eval(openNote, NOTE, 'preview'); await sleep(900);
      const toHistory = await stepOnto(maint, NOTE, 'history', 10, ctx);
      ctx.check('in Reading view the pointer stepping onto the history button never hides either button', toHistory.rest?.mode === 'preview' && toHistory.trail.every(step => step.history && step.comments) && toHistory.rest.history.shown && toHistory.rest.comments.shown, toHistory);
      await maint.eval(openNote, NOTE, 'source'); await sleep(700);
    });

    await ctx.step('page buttons with the sidebar closed', async () => {
      await maint.eval(() => { window.app.workspace.rightSplit.collapse(); return true; }); await sleep(900);
      const toHistory = await stepOnto(maint, NOTE, 'history', 12, ctx);
      ctx.check('with the sidebar closed, moving onto the history button and resting there keeps both buttons and the margin folded', !toHistory.rest.handedOff && toHistory.trail.every(step => step.history && step.comments) && toHistory.rest.history.shown && toHistory.rest.comments.shown && toHistory.rest.folded, toHistory);
      await ctx.shot(maint, 'buttons-sidebar-closed-on-history');
      await click(maint, toHistory.rest.history.box);
      const history = await pollUntil(async () => maint.eval(path => window.app.workspace.getLeavesOfType('orbit-changes').some(leaf => leaf.view?.path === path) || null, NOTE), { tries: 12, waitMs: 400 });
      ctx.check('with the sidebar closed, a click on the history button opens the note\'s history', Boolean(history), { history });
      await maint.eval(async path => { for (const leaf of window.app.workspace.getLeavesOfType('orbit-changes')) leaf.detach(); window.app.workspace.rightSplit.collapse(); const note = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path); if (note) window.app.workspace.setActiveLeaf(note, { focus: true }); return true; }, NOTE);
      await sleep(900);
      const toComments = await stepOnto(maint, NOTE, 'comments', 12, ctx);
      ctx.check('with the sidebar closed, moving onto the comments button and resting there keeps both buttons', toComments.trail.every(step => step.history && step.comments) && toComments.rest.comments.shown && toComments.rest.history.shown, toComments);
      await click(maint, toComments.rest.comments.box); await sleep(700);
      const opened = await maint.eval(railOf, NOTE);
      ctx.check('with the sidebar closed, a click on the comments button opens the margin beside the note', opened.rail && !opened.folded && !opened.handedOff, opened);
      await ctx.shot(maint, 'buttons-sidebar-closed-margin-open');
      await mouse(maint, 'mouseMoved', { x: 200, y: 300 });
      await maint.eval(async path => { window.app.workspace.rightSplit.expand(); const sidebar = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]; if (sidebar) await window.app.workspace.revealLeaf(sidebar); sidebar?.view?.setPath?.(path); return true; }, NOTE);
      await sleep(900);
    });

    await ctx.step('card quotes', async () => {
      await maint.eval(sidebarWidth, 400);
      const states = {};
      for (const item of CASES) {
        await maint.eval(showCard, ids[item.id]);
        states[item.id] = await pollUntil(async () => { const state = await maint.eval(quoteState, ids[item.id]); const ready = state && (item.id !== 'math' || state.math) && (item.id !== 'image' || state.image?.loaded) && (item.id !== 'embed' || state.embed); return ready ? state : null; }, { tries: 15, waitMs: 500 }) || await maint.eval(quoteState, ids[item.id]);
      }
      const s = states;
      ctx.check('a quote that starts inside bold text and ends inside slanted text renders bold, struck and slanted text without stray markers', Boolean(s.format?.strong && s.format.del && s.format.em && !s.format.raw), s.format);
      ctx.check('a quoted list renders as a list with its nested item', Boolean(s.list && s.list.items >= 4 && s.list.nested && !s.list.raw), s.list);
      ctx.check('a quote of one table row renders as a table with the table\'s header row', Boolean(s.table && s.table.th.join('|') === '列一|列二' && s.table.td.join('|') === '丙|丁' && !s.table.raw), s.table);
      ctx.check('a quote inside a callout renders as the callout with its title', Boolean(s.callout && s.callout.callout === 'note' && s.callout.calloutTitle.includes('提示') && !s.callout.raw), s.callout);
      ctx.check('a quote inside a code block renders as a code block', Boolean(s.code && s.code.pre.includes('const beta = 2;') && !s.code.raw), s.code);
      ctx.check('a quote inside display math renders as math', Boolean(s.math?.math && !s.math.raw), s.math);
      ctx.check('a quoted image renders as the loaded image within the card', Boolean(s.image?.image?.loaded && s.image.image.width > 0 && s.image.inside), { ...s.image, html: (s.image?.html || '').replace(/\/Users\/[^/]+/g, '/Users/…') });
      ctx.check('a quoted embed renders the embedded note, without its properties', Boolean(s.embed?.shownText.includes('嵌入笔记里的一句话') && !s.embed.shownText.includes('added:')), s.embed);
      ctx.note('vault media base: ' + await maint.eval(() => { try { const probe = String(window.app.vault.adapter.getResourcePath('orbit-vault-probe')); return probe.slice(0, probe.lastIndexOf('/orbit-vault-probe') + 1).replace(/\/Users\/[^/]+/, '/Users/…'); } catch (error) { return String(error); } }));
      ctx.check('no quote sticks out of its card or overlaps what follows it', CASES.every(item => s[item.id]?.inside && s[item.id]?.below), Object.fromEntries(CASES.map(item => [item.id, { inside: s[item.id]?.inside, below: s[item.id]?.below }])));
      ctx.check('short quotes are not foldable and show no fold control', ['format', 'table', 'code', 'image'].every(id => s[id] && !s[id].foldable && (!s[id].toggle || s[id].toggle.hidden)), Object.fromEntries(['format', 'table', 'code', 'image'].map(id => [id, { foldable: s[id]?.foldable, toggle: s[id]?.toggle }])));
      await maint.eval(showCard, ids.table); await ctx.shot(maint, 'cards-folded-structures');

      const long = ids.long;
      await maint.eval(showCard, long);
      const folded = await maint.eval(quoteState, long);
      ctx.check('a long quote is folded with a visible control "Show the whole passage" whose state is announced', Boolean(folded?.foldable && !folded.expanded && !folded.whole && folded.toggle && !folded.toggle.hidden && folded.toggle.expanded === 'false' && folded.toggle.controls), folded);
      await ctx.shot(maint, 'card-long-folded');
      await click(maint, folded.center); await sleep(600);
      const opened = await maint.eval(quoteState, long);
      ctx.check('a click on the long quote opens it in place to the whole passage, its last line included', Boolean(opened?.expanded && opened.whole && opened.tail.includes('长段第 120 行') && opened.toggle?.expanded === 'true'), { expanded: opened?.expanded, whole: opened?.whole, tail: opened?.tail, toggle: opened?.toggle, length: opened?.length });
      const laidOut = await maint.eval(id => {
        const box = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view?.contentEl.querySelector('.orbit-comments-card[data-topic-id="' + id + '"] .orbit-comments-card-quote');
        if (!box) return null;
        box.scrollIntoView({ block: 'start' });
        const r = box.getBoundingClientRect(), y = Math.min(r.bottom - 4, r.top + 600), x = r.left + r.width / 2, hit = document.elementFromPoint(x, y);
        return { height: Math.round(r.height), scrollHeight: box.scrollHeight, probeY: Math.round(y - r.top), hit: Boolean(hit && box.contains(hit)), hitClass: hit?.className || hit?.tagName || '' };
      }, long);
      ctx.check('the opened quote is laid out at its full height inside the card: a point 600 px below its top is still inside it', Boolean(laidOut?.hit && laidOut.height >= laidOut.scrollHeight - 2 && laidOut.height > 1000), laidOut);
      await sleep(800);
      await ctx.shot(maint, 'card-long-expanded');
      const sidebarOpen = await maint.eval(sidebarInfo);
      ctx.check('the click that opens the quote does not open the thread in the note', sidebarOpen.shown, sidebarOpen);
      await maint.eval(async () => { const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view; const button = view?.contentEl.querySelector('[data-group="state"] [data-id="resolved"]'); button?.click(); await new Promise(resolve => setTimeout(resolve, 500)); view?.contentEl.querySelector('[data-group="state"] [data-id="open"]')?.click(); await new Promise(resolve => setTimeout(resolve, 900)); view?.render?.(); return true; });
      const redrawn = await pollUntil(async () => maint.eval(quoteState, long), { tries: 10, waitMs: 400 });
      ctx.check('the open quote stays open when the list is drawn again (the card left and came back)', Boolean(redrawn?.expanded && redrawn.whole), redrawn);
      await maint.eval(showCard, long);
      const again = await maint.eval(quoteState, long);
      await click(maint, again.center); await sleep(500);
      const closed = await maint.eval(quoteState, long);
      ctx.check('a second click folds the quote again', Boolean(closed && !closed.expanded && !closed.whole && closed.toggle?.expanded === 'false'), closed);
      await maint.eval(id => { const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view; view?.contentEl.querySelector('.orbit-comments-card[data-topic-id="' + id + '"] .orbit-comments-quote-toggle')?.focus(); return document.activeElement?.classList.contains('orbit-comments-quote-toggle'); }, long);
      await key(maint, 'Enter', 'Enter', 13, '\r'); await sleep(400);
      const byEnter = await maint.eval(quoteState, long);
      await key(maint, ' ', 'Space', 32, ' '); await sleep(400);
      const bySpace = await maint.eval(quoteState, long);
      ctx.check('Enter on the fold control opens the quote and Space folds it again', Boolean(byEnter?.expanded && bySpace && !bySpace.expanded), { enter: byEnter?.expanded, space: bySpace?.expanded });
      for (const id of ['list', 'callout', 'math', 'embed']) { await maint.eval(showCard, ids[id]); await ctx.shot(maint, 'card-' + id); }
    });

    await ctx.step('sidebar head', async () => {
      const results = [];
      let restore = 'zh-CN';
      for (const language of ['zh-CN', 'en']) {
        const before = await maint.eval(setLanguage, language);
        if (language === 'en') restore = before;
        await maint.eval(rebuildSidebar, NOTE);
        for (const theme of ['light', 'dark']) {
          await maint.eval(theme => { document.body.classList.remove('theme-light', 'theme-dark'); document.body.classList.add('theme-' + theme); return true; }, theme);
          for (const width of [240, 320, 420]) {
            const actual = await maint.eval(sidebarWidth, width);
            await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view; view?.contentEl.scrollTo?.(0, 0); return true; });
            await sleep(250);
            const head = await maint.eval(headState);
            results.push({ language, theme, width, actual, ...head });
            await ctx.shot(maint, 'head-' + language + '-' + theme + '-' + width);
          }
        }
      }
      await maint.eval(setLanguage, restore || 'zh-CN');
      await maint.eval(rebuildSidebar, NOTE);
      const usual = results.filter(item => item.width >= 320);
      ctx.check('at 320 and 420 px, light and dark, Chinese and English, the head is the title row and one control row', usual.every(item => item.rows === 2), usual.map(item => [item.language, item.theme, item.width, item.rows]));
      ctx.check('at 240 px the head keeps at most three rows and nothing sticks out', results.filter(item => item.width === 240).every(item => item.rows <= 3 && item.inside), results.filter(item => item.width === 240).map(item => [item.language, item.theme, item.rows, item.inside]));
      ctx.check('no head controls overlap and every one has a name', results.every(item => !item.overlaps.length && !item.unnamed), results.map(item => [item.language, item.theme, item.width, item.overlaps, item.unnamed]));
      const zh = results.find(item => item.language === 'zh-CN' && item.width === 420), en = results.find(item => item.language === 'en' && item.width === 420), narrow = results.filter(item => item.width === 240);
      ctx.check('the keyboard order of the head is: comment, comment on a structure, the state filter, Mine, Agents, Detached, search', [zh, en].every(item => item && item.order.length === 7 && /评论|Comment/.test(item.order[0]) && /^(我的|Mine)$/.test(item.order[3]) && /^(已脱离|Detached)$/.test(item.order[5]) && /搜索|Search/.test(item.order[6])), { zh: zh?.order, en: en?.order });
      ctx.check('when the filters fold into More, More takes their place before the search in the keyboard order', narrow.every(item => item.order.indexOf('更多') >= 0 ? item.order.indexOf('更多') < item.order.findIndex(name => /搜索/.test(name)) : item.order.indexOf('More') < item.order.findIndex(name => /Search/.test(name))), narrow.map(item => [item.language, item.theme, item.order]));
      ctx.note('head heights (px) by language/theme/width: ' + results.map(item => item.language + '/' + item.theme + '/' + item.width + '=' + item.headHeight + ' rows ' + item.rows).join(', '));
      await maint.eval(sidebarWidth, 320);
      await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view; view?.searchBox?.input?.focus(); return true; });
      await sleep(500);
      const searching = await maint.eval(headState);
      ctx.check('at 320 px the search opens in place in the control row', searching?.rows === 2 && !searching.overlaps.length && searching.inside, searching);
      await ctx.shot(maint, 'head-search-open-320');
      await maint.eval(() => { document.activeElement?.blur?.(); return true; });
      await sleep(300);
      await maint.eval(setLanguage, 'en'); await maint.eval(rebuildSidebar, NOTE); await maint.eval(sidebarWidth, 320); await sleep(500);
      const folded = await maint.eval(() => { const root = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view?.contentEl; const more = root?.querySelector('.orbit-comments-sidebar-filters .orbit-ui-toolbar-more'); const chips = root?.querySelector('.orbit-comments-sidebar-chips'); return { more: Boolean(more && !more.hidden && more.getClientRects().length), chipsFolded: Boolean(chips?.classList.contains('is-folded')), name: more?.getAttribute('aria-label') || '' }; });
      let menu = null;
      if (folded.more) {
        await maint.eval(() => { window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view?.contentEl.querySelector('.orbit-comments-sidebar-filters .orbit-ui-toolbar-more')?.click(); return true; });
        await sleep(400);
        menu = await maint.eval(() => [...document.querySelectorAll('.orbit-ui-overlay .orbit-ui-pop-row')].map(row => ({ label: row.textContent.trim(), role: row.getAttribute('role'), checked: row.getAttribute('aria-checked') })));
        await ctx.shot(maint, 'head-en-320-more-menu');
        await maint.eval(() => { const row = [...document.querySelectorAll('.orbit-ui-overlay .orbit-ui-pop-row')].find(item => item.textContent.trim() === 'Mine'); row?.click(); return Boolean(row); });
        await sleep(400);
      }
      const pressed = await maint.eval(() => window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view?.flagButtons?.get('mine')?.getAttribute('aria-pressed'));
      ctx.check('at 320 px in English the filters fold into the control row\'s More menu, which lists Mine, Agents and Detached as checkable items that work', folded.more && folded.chipsFolded && Array.isArray(menu) && ['Mine', 'Agents', 'Detached'].every(label => menu.some(row => row.label === label && row.checked === 'false')) && pressed === 'true', { folded, menu, pressed });
      await maint.eval(() => { window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view?.flagButtons?.get('mine')?.click(); return true; });
      await maint.eval(setLanguage, restore || 'zh-CN'); await maint.eval(rebuildSidebar, NOTE);
    });
  },
};
