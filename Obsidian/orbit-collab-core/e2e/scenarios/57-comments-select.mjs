import { waitSynced, writeNote, pluginRequest, sleep, pollUntil, runCommand, clickElement, afterFrames } from '../lib.mjs';

const NOTE = '产品与研发/评论测试/结构选择.md';
const FRONT = ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Author:', '  - maint', 'Owner: maint', 'Agent: []', 'Reviewer:', '  - maint', 'Types: []', '---', ''];
const LONG = Array.from({ length: 14 }, (_, index) => '第 ' + (index + 1) + ' 段：这是一段用于测量滚动与长内容折叠的文字，内容足够长，可以在评论卡片里换行显示，并且需要折叠。');
const BODY = [...FRONT, '# 结构选择', '开头的一段话，含 **加粗**、[[结构选择|链接]] 和 `代码`。', '', '## 列表', '- 第一项', '- 第二项', '  - 子项', '- 第三项', '',
  '## 表格', '| 列一 | 列二 |', '| --- | --- |', '| 甲 | 乙 |', '| 丙 | 丁 |', '', '> [!note] 提示', '> 标注里的第一行', '> 标注里的第二行', '',
  '```js', 'const alpha = 1;', 'const beta = 2;', '```', '', '$$', 'e^{i\\pi} + 1 = 0', '$$', '', ...LONG.flatMap(line => [line, '']), '- 甲级', '  - 乙级', '    - 丙级', '', '![[嵌入目标]]', '', '结尾的一段话。', ''].join('\n');
const EMBED = '产品与研发/评论测试/嵌入目标.md';
const LOST = '产品与研发/评论测试/脱离测试.md';
const KEY_CODES = { ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Enter: 13, Escape: 27, Tab: 9 };
const SHIFT = 8;
const press = async (host, key, modifiers = 0) => { for (const type of ['keyDown', 'keyUp']) await host.cdp.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: KEY_CODES[key] || 0, modifiers }); };
const mouse = (host, type, point, modifiers = 0, buttons = 0) => host.cdp.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, modifiers, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
const click = async (host, point, modifiers = 0) => { await mouse(host, 'mouseMoved', point, modifiers); await mouse(host, 'mousePressed', point, modifiers, 1); await sleep(90); await mouse(host, 'mouseReleased', point, modifiers); };
const request = (host, body) => pluginRequest(host, 'orbit-identity', body);
const near = (a, b, slack = 0.6) => Boolean(a && b) && ['left', 'top', 'width', 'height'].every(key => Math.abs(a[key] - b[key]) <= slack);

function state() {
  const box = document.querySelector('.orbit-comments-structure-box.is-selected'), candidate = document.querySelector('.orbit-comments-structure-box.is-candidate');
  const sink = document.querySelector('.orbit-comments-structure-sink'), rect = el => { if (!el || el.hidden) return null; const r = el.getBoundingClientRect(); return r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height, bottom: r.bottom, right: r.right } : null; };
  const visible = el => Boolean(el) && !el.hidden && el.getClientRects().length > 0;
  const button = [...document.querySelectorAll('.orbit-comment-selection')].find(el => !el.classList.contains('is-extra') && !el.classList.contains('is-close') && visible(el));
  const close = [...document.querySelectorAll('.orbit-comment-selection.is-extra.is-close')].find(visible);
  const layer = document.querySelector('.orbit-comments-structure-layer');
  return { active: Boolean(box), box: rect(box), candidate: rect(candidate), status: sink?.querySelector('[role="status"]')?.textContent || '', focused: document.activeElement === sink,
    button: button ? { text: button.textContent.trim(), rect: rect(button) } : null, close: close ? close.getAttribute('aria-label') : '', inScroller: Boolean(layer?.parentElement?.matches('.cm-scroller, .markdown-preview-view')) };
}

async function framesStable(count) {
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
  const rects = [];
  for (let index = 0; index < count; index++) { await frame(); const r = document.querySelector('.orbit-comments-structure-box.is-selected')?.getBoundingClientRect(); rects.push(r ? [r.left, r.top, r.width, r.height].map(value => Math.round(value * 10) / 10).join(',') : 'none'); }
  return { distinct: [...new Set(rects)], count: rects.length };
}

async function pointAt(path, needle, selector, scrollTo) {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path && item === window.app.workspace.getMostRecentLeaf());
  if (!leaf) return null;
  const view = leaf.view, reading = view.getMode() === 'preview';
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
  if (!reading) {
    const lines = view.editor.getValue().split('\n'), line = lines.findIndex(text => text.includes(scrollTo || needle));
    if (line >= 0) { view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true); for (let index = 0; index < 3; index++) await frame(); }
  } else {
    const lines = String(view.data || '').split('\n'), line = lines.findIndex(text => text.includes(scrollTo || needle));
    if (line >= 0) { view.previewMode.applyScroll(Math.max(0, line - 2)); for (let index = 0; index < 6; index++) await frame(); }
  }
  const root = reading ? view.previewMode.containerEl : view.editor.cm.contentDOM;
  if (selector) {
    const el = [...root.querySelectorAll(selector)].find(item => item.getClientRects().length && (!needle || item.textContent.includes(needle)));
    if (!el) return null;
    if (reading) { el.scrollIntoView({ block: 'center' }); for (let index = 0; index < 3; index++) await frame(); }
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + Math.min(40, r.width / 2)), y: Math.round(r.top + Math.min(r.height / 2, 30)) };
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent.indexOf(needle);
    if (at < 0 || node.parentElement?.closest('.orbit-comments-margin')) continue;
    if (reading) { node.parentElement.scrollIntoView({ block: 'center' }); for (let index = 0; index < 3; index++) await frame(); }
    const range = document.createRange(); range.setStart(node, at); range.setEnd(node, Math.min(node.textContent.length, at + 2));
    const r = range.getBoundingClientRect();
    if (r.width > 0) return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }
  return null;
}

async function open(host, path, mode, source = false) {
  return host.eval(async (path, mode, source) => {
    const existing = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path);
    const leaf = existing || window.app.workspace.getLeaf('tab');
    await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { active: true, state: { mode, source } });
    await leaf.setViewState({ type: 'markdown', state: { file: path, mode, source }, active: true });
    window.app.workspace.setActiveLeaf(leaf, { focus: true });
    return leaf.view.getMode();
  }, path, mode, source);
}

async function blockOffset(path, needle) {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path);
  const view = leaf.view, reading = view.getMode() === 'preview', root = reading ? view.previewMode.containerEl : view.editor.cm.contentDOM;
  const el = [...root.querySelectorAll(reading ? '.markdown-preview-sizer > div' : '.cm-line')].find(item => item.textContent.includes(needle));
  const box = document.querySelector('.orbit-comments-structure-box.is-selected');
  if (!el || !box) return null;
  const scroller = reading ? view.previewMode.containerEl : view.editor.cm.scrollDOM;
  const measure = () => { const a = el.getBoundingClientRect(), b = box.getBoundingClientRect(); return { dy: Math.round((b.top - a.top) * 10) / 10, dx: Math.round((b.left - a.left) * 10) / 10 }; };
  const before = measure(), start = scroller.scrollTop;
  scroller.scrollTop = start + 90;
  const same = measure();
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const later = measure();
  scroller.scrollTop = start;
  return { before, same, later, scrolled: scroller.scrollTop !== start + 90 ? 'clamped' : 'ok' };
}

async function sidebarLayout(width) {
  const split = window.app.workspace.rightSplit;
  if (split.collapsed) split.expand();
  split.setSize?.(width);
  await new Promise(resolve => setTimeout(resolve, 250));
  const root = document.querySelector('.workspace-leaf-content[data-type="orbit-comments-sidebar"] .orbit-comments-sidebar');
  if (!root || !root.getClientRects().length) return null;
  const parts = ['.orbit-ui-toolbar, .orbit-comments-sidebar-title', '.orbit-ui-segmented', '.orbit-comments-sidebar-chips', '.orbit-comments-sidebar-search'].map(selector => root.querySelector(selector)?.getBoundingClientRect());
  const tops = parts.slice(1).map(rect => rect ? Math.round(rect.top) : null);
  const filters = root.querySelector('.orbit-comments-sidebar-filters')?.getBoundingClientRect();
  const names = [...root.querySelectorAll('.orbit-comments-sidebar-chips button')].map(button => button.getAttribute('aria-label'));
  return { width: Math.round(root.getBoundingClientRect().width), tops, rows: new Set(tops).size, filtersHeight: filters ? Math.round(filters.height) : null, names, search: root.querySelector('.orbit-comments-sidebar-search input')?.getAttribute('aria-label') || '' };
}

export default {
  name: 'comments-select', fixture: 'teamhub', devices: ['maint'], timeout: 600000,
  title: 'Structure selection as stable as a text selection: the frame stands in the scroller, holds still at rest, under 1 px moves and while scrolling; clicks never close it; drag, Shift-click and the keyboard combine blocks; the comment button appears every time; the composer quote renders tables and callouts; openThread opens the sidebar on the thread; twenty select-comment-reopen rounds; the sidebar header is one control row',
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    await writeNote(maint, EMBED, [...FRONT, '被嵌入的一段话。', ''].join('\n'));
    await writeNote(maint, LOST, [...FRONT, '保留的一段话。', '', '将被删除的一段话。', ''].join('\n'));
    await writeNote(maint, NOTE, BODY);
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
    await maint.eval(() => { window.app.workspace.detachLeavesOfType('orbit-comments-sidebar'); return true; });
    ctx.note('live preview: ' + await open(maint, NOTE, 'source', false));
    await sleep(900);
    await maint.eval(path => { const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path); const editor = leaf.view.editor; const line = editor.getValue().split('\n').indexOf('- 第二项'); editor.setCursor({ line, ch: 3 }); editor.focus(); return line; }, NOTE);
    await runCommand(maint, 'orbit-comments:comment-structure'); await sleep(400);
    const start = await maint.eval(state);
    ctx.check('the command selects the structure at the cursor: frame in the note scroller, comment button and close control shown, focus on the named application element', start.active && Boolean(start.box) && start.inScroller && Boolean(start.button) && Boolean(start.close) && start.focused && /列表项/.test(start.status), start);
    const rest = await maint.eval(framesStable, 12);
    ctx.check('at rest the frame rectangle does not change between frames', rest.distinct.length === 1 && rest.distinct[0] !== 'none', rest);
    const anchor = await maint.eval(pointAt, NOTE, '第二项');
    await afterFrames(maint, 3);
    const baseline = (await maint.eval(state)).box;
    const rects = [];
    for (let step = 0; step < 8 && anchor; step++) { await mouse(maint, 'mouseMoved', { x: anchor.x + step, y: anchor.y + (step % 2) }); await afterFrames(maint, 2); rects.push((await maint.eval(state)).box); }
    ctx.check('1 px pointer moves over the selected block leave the frame where it is', rects.length === 8 && rects.every(rect => near(rect, baseline)), { baseline, moved: rects.map(rect => rect && [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)].join(',')) });
    const scrolled = await maint.eval(blockOffset, NOTE, '第二项');
    ctx.check('scrolling keeps the frame at the same offset to its block, in the same frame and after it', Boolean(scrolled) && scrolled.before.dy === scrolled.same.dy && scrolled.before.dy === scrolled.later.dy && scrolled.before.dx === scrolled.later.dx, scrolled);

    const insideClick = await maint.eval(pointAt, NOTE, '第二项');
    await click(maint, insideClick); await sleep(250);
    const kept = await maint.eval(state);
    ctx.check('a click inside the selection keeps it and keeps the mode', kept.active && kept.status === start.status && Boolean(kept.button), kept);
    const firstItem = await maint.eval(pointAt, NOTE, '第一项');
    await click(maint, firstItem); await sleep(250);
    const moved = await maint.eval(state);
    ctx.check('a click on another block selects that block instead of closing', moved.active && /列表项/.test(moved.status) && moved.status !== kept.status && Boolean(moved.button), { kept: kept.status, moved: moved.status });
    const secondItem = await maint.eval(pointAt, NOTE, '第二项');
    await click(maint, secondItem, SHIFT); await sleep(250);
    const shifted = await maint.eval(state);
    ctx.check('Shift-click adds the blocks up to the clicked one into one selection with one frame', shifted.active && /2 个结构/.test(shifted.status) && shifted.box && shifted.box.height > moved.box.height, shifted);
    const away = await maint.eval(pointAt, NOTE, '第三项');
    await click(maint, away); await sleep(150);
    const sub = await maint.eval(pointAt, NOTE, '子项');
    await click(maint, sub); await sleep(200);
    const nested = await maint.eval(state);
    await press(maint, 'ArrowLeft'); await sleep(150);
    const grown = await maint.eval(state);
    await press(maint, 'ArrowLeft'); await sleep(150);
    const grownTwice = await maint.eval(state);
    ctx.check('a click picks the nested item; Left grows the selection to the enclosing item, then to the whole list', /列表项/.test(nested.status) && /列表项/.test(grown.status) && grown.status !== nested.status && /^列表 /.test(grownTwice.status) && grownTwice.box.height >= grown.box.height, { nested: nested.status, grown: grown.status, twice: grownTwice.status });
    const para = await maint.eval(pointAt, NOTE, '开头的一段话');
    const cell = await maint.eval(pointAt, NOTE, '甲', 'table td, table th');
    if (para && cell) {
      const paraNow = await maint.eval(pointAt, NOTE, '开头的一段话');
      await mouse(maint, 'mouseMoved', paraNow); await mouse(maint, 'mousePressed', paraNow, 0, 1);
      const cellNow = await maint.eval(pointAt, NOTE, '甲', 'table td, table th');
      for (let step = 1; step <= 6; step++) { await mouse(maint, 'mouseMoved', { x: paraNow.x + (cellNow.x - paraNow.x) * step / 6, y: paraNow.y + (cellNow.y - paraNow.y) * step / 6 }, 0, 1); await sleep(40); }
      await mouse(maint, 'mouseReleased', cellNow); await sleep(300);
    }
    const dragged = await maint.eval(state);
    ctx.check('a drag from a paragraph to a table cell selects every block between them as one selection', dragged.active && /个结构/.test(dragged.status) && Boolean(dragged.button), dragged);
    await ctx.shot(maint, 'select-combined-light');

    const shots = [['heading', '表格', '.HyperMD-header', '## 表格'], ['paragraph', '开头的一段话'], ['item', '第三项'], ['table', '丙', 'table td, table th'], ['callout', '标注里的第一行', '.callout'], ['code', 'alpha', null], ['math', '', '.math-block, mjx-container, .math', '$$']];
    const seen = [];
    for (const [kind, needle, selector, scrollTo] of shots) {
      const point = await maint.eval(pointAt, NOTE, needle, selector || null, scrollTo || null);
      if (!point) { seen.push({ kind, point: null }); continue; }
      await click(maint, point); await sleep(250);
      const shot = await maint.eval(state);
      seen.push({ kind, status: shot.status, button: Boolean(shot.button) });
      await ctx.shot(maint, 'select-' + kind + '-light');
    }
    ctx.check('every structure kind gets the frame and the comment button by a click', seen.every(item => item.status && item.button), seen);
    await maint.eval(() => { document.body.classList.replace('theme-light', 'theme-dark') || document.body.classList.add('theme-dark'); return true; }); await sleep(250);
    await ctx.shot(maint, 'select-math-dark');
    await maint.eval(() => { document.body.classList.replace('theme-dark', 'theme-light'); return true; });

    await open(maint, NOTE, 'source', false); await sleep(400);
    await runCommand(maint, 'orbit-comments:comment-structure'); await sleep(250);
    const third = await maint.eval(pointAt, NOTE, '丙级');
    if (third) { await click(maint, third); await sleep(200); }
    const deep = await maint.eval(state);
    await press(maint, 'ArrowLeft'); await sleep(120);
    const deepUp = await maint.eval(state);
    await press(maint, 'ArrowLeft'); await sleep(120);
    const deepTop = await maint.eval(state);
    await press(maint, 'ArrowLeft'); await sleep(120);
    const deepList = await maint.eval(state);
    ctx.check('three-level nesting: a click picks the third-level item and Left climbs to the second-level item, then the first-level item with the whole list (same lines), then the section', /列表项/.test(deep.status) && /列表项/.test(deepUp.status) && deepUp.status !== deep.status && /列表项/.test(deepTop.status) && deepTop.status !== deepUp.status && /^章节 /.test(deepList.status) && deep.box.height < deepUp.box.height && deepUp.box.height < deepTop.box.height, { deep: deep.status, up: deepUp.status, top: deepTop.status, list: deepList.status });
    await press(maint, 'Escape'); await sleep(150);
    await runCommand(maint, 'orbit-comments:comment-structure'); await sleep(250);
    const embedPoint = await maint.eval(pointAt, NOTE, '被嵌入', '.internal-embed, .markdown-embed', '![[嵌入目标]]');
    if (embedPoint) { await click(maint, embedPoint); await sleep(250); }
    const embed = await maint.eval(state);
    ctx.check('a note embed is selected as one structure with the comment button', embed.active && /嵌入|Embed/.test(embed.status) && Boolean(embed.button), { point: embedPoint, status: embed.status, button: Boolean(embed.button) });
    await ctx.shot(maint, 'select-embed-light');
    const item = await maint.eval(pointAt, NOTE, '第二项');
    if (item) { await click(maint, item); await sleep(200); }
    const beforeResize = await maint.eval(blockOffset, NOTE, '第二项');
    await maint.eval(() => { const split = window.app.workspace.leftSplit; split.collapsed ? split.expand() : split.collapse(); return true; }); await sleep(500);
    const afterResize = await maint.eval(blockOffset, NOTE, '第二项');
    const splitDone = await maint.eval(async path => { const leaf = window.__e2eSplitLeaf = window.app.workspace.getLeaf('split', 'vertical'); await leaf.openFile(window.app.vault.getAbstractFileByPath(path.replace("结构选择.md", "嵌入目标.md")), { active: false }); return true; }, NOTE);
    await sleep(600);
    const afterSplit = await maint.eval(blockOffset, NOTE, '第二项');
    const held = await maint.eval(state);
    ctx.check('a pane resize and a split during a selection keep the selection and its frame on its block', Boolean(beforeResize && afterResize && afterSplit) && held.active && /列表项/.test(held.status) && beforeResize.before.dy === afterResize.before.dy && afterResize.before.dy === afterSplit.before.dy && afterResize.before.dx === afterSplit.before.dx, { beforeResize: beforeResize?.before, afterResize: afterResize?.before, afterSplit: afterSplit?.before, status: held.status, splitDone });
    await ctx.shot(maint, 'select-after-split-light');
    await maint.eval(() => { window.__e2eSplitLeaf?.detach(); window.__e2eSplitLeaf = null; const split = window.app.workspace.leftSplit; if (split.collapsed) split.expand(); return true; }); await sleep(300);
    await press(maint, 'Escape'); await sleep(150);
    const fromPara = await maint.eval(pointAt, NOTE, '开头的一段话');
    await click(maint, fromPara); await sleep(200);
    const toCallout = await maint.eval(pointAt, NOTE, '标注里的第一行', '.callout');
    await click(maint, toCallout, SHIFT); await sleep(300);
    const combined = await maint.eval(state);
    await clickElement(maint, '.orbit-comment-selection.mod-primary:not(.is-extra):not(.is-close)'); await sleep(900);
    const composer = await maint.eval(() => { const root = document.querySelector('.orbit-comments-note.is-draft, .orbit-comments-popover'); const quote = root?.querySelector('.orbit-comments-quote-render, .orbit-comments-popover-quote'); return root ? { table: Boolean(quote?.querySelector('table')), callout: Boolean(quote?.querySelector('.callout')), list: Boolean(quote?.querySelector('ul')), foldable: quote?.classList.contains('is-foldable') || false, raw: /\|\s*---/.test(quote?.textContent || '') } : null; });
    const composing = await maint.eval(state);
    ctx.check('the comment button opens the composer for the combined selection while the frame stays', Boolean(composer) && composing.active && Boolean(composing.box) && !composing.button, { combined: combined.status, composing });
    ctx.check('the composer quote renders the selection as the note shows it: list, table and callout, no raw table syntax', Boolean(composer) && composer.table && composer.callout && composer.list && !composer.raw, composer);
    await ctx.shot(maint, 'select-composer-light');
    if (composer?.foldable) {
      await clickElement(maint, '.orbit-comments-quote-fold.is-foldable');
      await sleep(250);
      const unfolded = await maint.eval(() => { const quote = document.querySelector('.orbit-comments-quote-fold.is-expanded'); return quote ? { full: quote.scrollHeight <= quote.clientHeight + 2, title: quote.title } : null; });
      ctx.check('a click on the long quote unfolds it in place to its full height', Boolean(unfolded) && unfolded.full, unfolded);
      await ctx.shot(maint, 'select-composer-unfolded-light');
    } else ctx.note('the combined quote fitted without folding');
    await maint.eval(() => { const editor = document.querySelector('.orbit-comments-note.is-draft .cm-content, .orbit-comments-popover .cm-content'); editor?.focus?.(); return Boolean(editor); });
    await maint.type('合并选择的评论。'); await sleep(150);
    await clickElement(maint, '.orbit-comments-note.is-draft [data-action="send"], .orbit-comments-popover [data-action="send"]');
    const posted = await pollUntil(async () => { const result = await request(maint, { operation: 'comment.threads', path: NOTE }); return result.ok && result.value.threads.find(thread => thread.comments[0].body === '合并选择的评论。') || null; }, { tries: 12, waitMs: 500 });
    ctx.check('the comment is anchored to the whole combination, from the paragraph to the end of the callout', Boolean(posted) && posted.anchor.quote.includes('开头的一段话') && posted.anchor.quote.includes('标注里的第二行') && posted.anchor.quote.includes('| 甲 |'), posted ? { mode: posted.anchor.mode, start: posted.anchor.startLine, end: posted.anchor.endLine } : 'not posted');
    const ended = await pollUntil(async () => !(await maint.eval(state)).active || null, { tries: 10, waitMs: 300 });
    ctx.check('sending the comment ends the selection', Boolean(ended), await maint.eval(state));

    await maint.eval(() => { window.app.workspace.detachLeavesOfType('orbit-comments-sidebar'); return true; });
    await maint.eval(() => { const leaf = window.app.workspace.getLeaf('tab'); window.app.workspace.setActiveLeaf(leaf, { focus: true }); return true; });
    const reopened = await maint.eval(async (path, id) => {
      const api = window.app.plugins.plugins['orbit-comments'].api;
      try { const result = await api.openThread({ topicId: id, path }); await new Promise(resolve => setTimeout(resolve, 900));
        const card = document.querySelector('.orbit-comments-card.is-active[data-topic-id="' + id + '"]');
        return { result, sidebar: window.app.workspace.getLeavesOfType('orbit-comments-sidebar').length, card: Boolean(card) && card.getClientRects().length > 0, note: window.app.workspace.getMostRecentLeaf()?.view?.file?.path || '' };
      } catch (error) { return { error: String(error?.message || error) }; }
    }, NOTE, posted?.id || '');
    ctx.check('openThread with the sidebar closed and the note in another tab opens the note, the sidebar and the thread card', Boolean(reopened?.result?.ok) && reopened.sidebar === 1 && reopened.card && reopened.note === NOTE, reopened);
    const viaEvent = await maint.eval(async (path, id) => { window.app.workspace.detachLeavesOfType('orbit-comments-sidebar'); window.app.workspace.trigger('orbit-comments:open-thread', { topicId: id, path }); await new Promise(resolve => setTimeout(resolve, 1200)); return Boolean(document.querySelector('.orbit-comments-card.is-active[data-topic-id="' + id + '"]')); }, NOTE, posted?.id || '');
    ctx.check('the event orbit-comments:open-thread does the same for a plugin without the API at hand', viaEvent, { viaEvent });
    const missing = await maint.eval(async () => { try { await window.app.plugins.plugins['orbit-comments'].api.openThread({ topicId: 'no-such-thread', path: 'x.md' }); return 'opened'; } catch (error) { return String(error?.message || error); } });
    ctx.check('an unknown thread is refused with a message, not opened', /unavailable/.test(missing), missing);
    await ctx.shot(maint, 'select-sidebar-reopened-light');

    const layouts = [];
    for (const width of [240, 320, 420]) { layouts.push(await maint.eval(sidebarLayout, width)); await ctx.shot(maint, 'sidebar-head-' + width); }
    const oneRow = layout => Boolean(layout) && layout.tops.every(top => top !== null && Math.abs(top - layout.tops[0]) <= 8);
    ctx.check('the sidebar head is the title row plus one control row at 320 and 420 px, with every filter and the search named', layouts.length === 3 && layouts.slice(1).every(layout => oneRow(layout) && layout.names.length === 3 && layout.names.every(Boolean) && layout.search), layouts);
    ctx.check('at 240 px the control row wraps at most once', Boolean(layouts[0]) && layouts[0].filtersHeight <= 80, layouts[0]);
    await maint.eval(() => { document.body.classList.replace('theme-light', 'theme-dark') || document.body.classList.add('theme-dark'); return true; }); await sleep(250);
    await ctx.shot(maint, 'sidebar-head-320-dark');
    await maint.eval(() => { document.body.classList.replace('theme-dark', 'theme-light'); return true; });

    const targets = [['第一项'], ['开头的一段话'], ['丙', 'table td, table th'], ['标注里的第二行', '.callout'], ['beta'], ['第 3 段'], ['结尾的一段话']];
    let rounds = 0;
    const failures = [];
    for (let round = 0; round < 20; round++) {
      const [needle, selector] = targets[round % targets.length], body = '第 ' + (round + 1) + ' 轮评论。';
      await open(maint, NOTE, 'source', false); await sleep(250);
      await runCommand(maint, 'orbit-comments:comment-structure'); await sleep(250);
      const point = await maint.eval(pointAt, NOTE, needle, selector || null);
      if (point) { await click(maint, point); await sleep(200); }
      const before = await maint.eval(state);
      if (!before.button) { failures.push({ round, step: 'button', needle, status: before.status, box: before.box }); await press(maint, 'Escape'); continue; }
      await clickElement(maint, '.orbit-comment-selection.mod-primary:not(.is-extra):not(.is-close)');
      const ready = await pollUntil(() => maint.eval(() => { const editor = document.querySelector('.orbit-comments-note.is-draft .cm-content, .orbit-comments-popover .cm-content'); editor?.focus?.(); return Boolean(editor); }), { tries: 10, waitMs: 200 });
      if (!ready) { failures.push({ round, step: 'composer', needle, after: await maint.eval(state), notices: await maint.eval(() => [...document.querySelectorAll('.notice')].map(item => item.textContent).slice(-3)) }); await press(maint, 'Escape'); continue; }
      await maint.type(body); await sleep(100);
      await clickElement(maint, '.orbit-comments-note.is-draft [data-action="send"], .orbit-comments-popover [data-action="send"]');
      const thread = await pollUntil(async () => { const result = await request(maint, { operation: 'comment.threads', path: NOTE }); return result.ok && result.value.threads.find(item => item.comments[0].body === body) || null; }, { tries: 12, waitMs: 300 });
      if (!thread) { failures.push({ round, step: 'post' }); continue; }
      const opened = await maint.eval(async (path, id) => { try { const result = await window.app.plugins.plugins['orbit-comments'].api.openThread({ topicId: id, path }); await new Promise(resolve => setTimeout(resolve, 300)); return Boolean(result?.ok) && Boolean(document.querySelector('.orbit-comments-card.is-active[data-topic-id="' + id + '"]')); } catch { return false; } }, NOTE, thread.id);
      if (!opened) { failures.push({ round, step: 'reopen', id: thread.id }); continue; }
      rounds++;
    }
    ctx.check('select, comment and reopen work twenty times in a row', rounds === 20, { rounds, failures: failures.slice(0, 4) });

    await maint.eval(() => { const split = window.app.workspace.rightSplit; split.setSize?.(300); return true; });
    await open(maint, NOTE, 'preview'); await sleep(1200);
    await runCommand(maint, 'orbit-comments:comment-structure'); await sleep(400);
    const reading = await maint.eval(state);
    const readItem = await maint.eval(pointAt, NOTE, '第二项');
    const readProbe = readItem ? await maint.eval((point, path) => {
      const el = document.elementFromPoint(point.x, point.y), chain = [];
      for (let node = el; node && chain.length < 5; node = node.parentElement) chain.push(node.tagName + '.' + String(node.className || '').split(' ').slice(0, 2).join('.'));
      const mode = window.app.plugins.plugins['orbit-comments'].structureMode, hit = mode && el ? mode.blockAt({ target: el, clientX: point.x, clientY: point.y }) : null;
      const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path && item.view.getMode() === 'preview');
      const scroller = leaf?.view.previewMode.containerEl;
      return { point, chain, hit: hit ? hit.kind + '@' + hit.line : null, sections: mode ? mode.sections().length : -1, paneWidth: scroller?.clientWidth ?? null, scrollTop: scroller?.scrollTop ?? null, leaves: window.app.workspace.getLeavesOfType('markdown').length, right: window.app.workspace.rightSplit.collapsed ? 'collapsed' : Math.round(window.app.workspace.rightSplit.containerEl.getBoundingClientRect().width), sameLeaf: mode?.view === leaf?.view };
    }, readItem, NOTE) : null;
    if (readItem) { await click(maint, readItem); await sleep(250); }
    const readPicked = await maint.eval(state);
    const readRest = await maint.eval(framesStable, 10);
    const readScroll = await maint.eval(blockOffset, NOTE, '第二项');
    ctx.check('Reading view: the frame sits in the reading scroller, a click picks the list item, the frame holds still at rest and keeps its offset while scrolling', reading.active && reading.inScroller && /列表项/.test(readPicked.status) && readRest.distinct.length === 1 && Boolean(readScroll) && Math.abs(readScroll.before.dy - readScroll.later.dy) <= 0.5, { reading: reading.status, picked: readPicked.status, readRest, readScroll, readProbe });
    await ctx.shot(maint, 'select-reading-light');
    await press(maint, 'Escape'); await sleep(200);
    ctx.check('Escape ends the selection', !(await maint.eval(state)).active, await maint.eval(state));

    await open(maint, NOTE, 'source', true); await sleep(900);
    await runCommand(maint, 'orbit-comments:comment-structure'); await sleep(300);
    const sourcePoint = await maint.eval(pointAt, NOTE, '标注里的第一行');
    if (sourcePoint) { await click(maint, sourcePoint); await sleep(250); }
    const sourceMode = await maint.eval(state);
    ctx.check('Source mode: a click selects the callout with the frame and the comment button', sourceMode.active && /标注/.test(sourceMode.status) && Boolean(sourceMode.button), sourceMode);
    await ctx.shot(maint, 'select-source-light');
    await press(maint, 'Escape'); await sleep(200);

    await open(maint, NOTE, 'source', false); await sleep(900);
    const lines = await maint.eval(() => [...document.querySelectorAll('.orbit-comment-structure-line')].slice(0, 3).map(line => ({ shadow: getComputedStyle(line).boxShadow, text: line.textContent.slice(0, 8) })));
    ctx.check('a saved structure comment draws its bar outside the text, never as an inset over the first characters', lines.length === 0 || lines.every(line => !/inset/.test(line.shadow)), lines);
    const lostThread = await maint.eval(async (path, front) => {
      const vault = window.app.vault, file = vault.getAbstractFileByPath(path), api = window.app.plugins.plugins['orbit-comments'].api, identity = window.app.plugins.plugins['orbit-identity'].api;
      await identity.comments.refresh({ scan: true });
      const raw = await vault.read(file), doc = identity.comments.document(path), from = raw.indexOf('将被删除的一段话。');
      const anchor = await api.capture({ path, expectedHash: doc.documentHash, from, to: from + '将被删除的一段话。'.length });
      const { id } = await api.add({ topicKind: 'document', anchor, text: '这段会被删掉。', expectedSourceHash: anchor.documentHash, expectedTopicHeads: [] });
      await vault.delete(file);
      await new Promise(resolve => setTimeout(resolve, 600));
      await identity.comments.refresh({ scan: true });
      window.app.workspace.detachLeavesOfType('orbit-comments-sidebar');
      try {
        const result = await api.openThread({ topicId: id, path });
        await new Promise(resolve => setTimeout(resolve, 900));
        const card = document.querySelector('.orbit-comments-card.is-active[data-topic-id="' + id + '"]');
        const popover = [...document.querySelectorAll('.orbit-comments-popover')].find(el => el.getClientRects().length);
        return { result, card: Boolean(card), chip: card?.querySelector('[data-state]')?.dataset.state || '', popover: Boolean(popover), said: popover?.querySelector('.orbit-comments-note-gone')?.textContent || '', quote: popover?.querySelector('.orbit-comments-popover-quote')?.textContent.slice(0, 20) || '' };
      } catch (error) { return { error: String(error?.message || error) }; }
    }, LOST, FRONT);
    ctx.check('a thread whose note was deleted still opens through openThread: status detached, the thread shows with its passage and says that the note no longer exists', lostThread?.result?.ok === true && lostThread.result.status === 'detached' && lostThread.popover && /已不存在/.test(lostThread.said) && /将被删除/.test(lostThread.quote), lostThread);
    await ctx.shot(maint, 'select-detached-thread-light');
    const errors = await ctx.consoleErrors(maint, /orbit-comments|structure|comment/i);
    ctx.check('no console error from comments', errors.length === 0, errors.slice(0, 3));
  },
};
