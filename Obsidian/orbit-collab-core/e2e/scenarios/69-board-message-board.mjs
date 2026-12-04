import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { waitSynced, writeNote, sleep, pluginRequest, clickElement, pollUntil, afterFrames } from '../lib.mjs';

const PAGE = '产品与研发/留言板测试/跳转页.md';
const AGENT = { harness: 'Claude Code', model: 'Opus 5.5' };
const LONG = '这是一段很长的留言，用来确认展开后显示完整内容而不是截断。'.repeat(12);
const NOTICES = [
  { key: 'jump', title: '留言 69 跳转', body: `## 构建完成\n\n请查看 **跳转页** 的第一段，并确认 \`版本号\`。\n\n- 第一项\n- 第二项\n\n${LONG}\n\n结尾句 69。`, paths: [PAGE] },
  { key: 'plain', title: '留言 69 纯文本', body: '没有关联页面的留言，只用来展开和收起。' },
  { key: 'later', title: '留言 69 归档', body: '读过之后会移到已归档。' },
];
const WIDTH = 760, NARROW = 300;
const board = host => host.eval(() => Boolean(window.app.workspace.getLeavesOfType('orbit-board')[0]?.view));
const boardWidth = (host, width) => host.eval(width => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view;
  if (!view) return 0;
  view.containerEl.style.maxWidth = width ? `${width}px` : '';
  return Math.round(view.containerEl.getBoundingClientRect().width);
}, width);
const rowFacts = (host, id) => host.eval(id => {
  const row = document.querySelector(`.orbit-board .orbit-board-notice[data-notice="${id}"]`);
  if (!row) return null;
  const full = row.querySelector('.orbit-board-notice-full'), actions = row.querySelector('.orbit-board-hover-actions'), jump = row.querySelector('[data-action="open"]');
  const text = full?.querySelector('.orbit-board-notice-text');
  const box = row.getBoundingClientRect(), columns = row.closest('.orbit-board-columns')?.getBoundingClientRect();
  return { expanded: row.getAttribute('aria-expanded'), place: row.dataset.place, open: Boolean(full), fullHeight: Math.round(full?.getBoundingClientRect().height || 0),
    text: text?.textContent || '', rendered: { strong: Boolean(text?.querySelector('strong')), list: text?.querySelectorAll('li').length || 0, heading: Boolean(text?.querySelector('h2')), raw: /\*\*|^- /m.test(text?.textContent || '') },
    people: full?.querySelector('.orbit-board-notice-people')?.textContent || '', actions: actions ? Number(getComputedStyle(actions).opacity) : null,
    jump: jump ? { label: jump.getAttribute('aria-label') || '', focusable: jump.tabIndex >= 0 } : null, focused: document.activeElement === row, inJump: document.activeElement === jump,
    fits: !columns || (box.right <= columns.right + 1 && (!full || full.scrollWidth <= full.clientWidth + 1)) };
}, id);
async function zoom(ctx, host, selector, name) {
  const box = await host.eval(selector => { const node = document.querySelector(selector); if (!node) return null; const r = node.getBoundingClientRect(); return { x: Math.max(0, r.left - 4), y: Math.max(0, r.top - 4), width: Math.min(r.width + 8, window.innerWidth), height: Math.min(r.height + 8, window.innerHeight) }; }, selector);
  if (!box || box.width < 2 || box.height < 2) return null;
  const { data } = await host.cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 2 } });
  const dir = path.join(ctx.results, 'shots'), file = path.join(dir, `message-board-${name}.png`);
  await mkdir(dir, { recursive: true }); await writeFile(file, Buffer.from(data, 'base64'));
  return file;
}
const mouseAway = host => host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2, button: 'none' });
const hover = async (host, selector) => {
  const point = await host.eval(selector => { const node = document.querySelector(selector); if (!node) return null; node.scrollIntoView({ block: 'nearest' }); const r = node.getBoundingClientRect(); return { x: Math.round(r.left + r.width * 0.3), y: Math.round(r.top + Math.min(r.height / 2, 14)) }; }, selector);
  if (!point) return false;
  await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none' });
  return true;
};
const chipsPainted = (host, selector) => host.eval(selector => {
  const out = [];
  for (const row of document.querySelectorAll(selector)) {
    for (const chip of row.querySelectorAll('.orbit-ui-chip')) {
      const b = chip.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      const r = Math.min(b.height, b.width) / 2;
      const points = [[b.left + r, b.top + 0.5], [b.right - r, b.top + 0.5], [b.left + r, b.bottom - 0.5], [b.right - r, b.bottom - 0.5], [b.left + 0.5, b.top + b.height / 2], [b.right - 0.5, b.top + b.height / 2]];
      const hits = points.map(([x, y]) => document.elementFromPoint(x, y)).filter(hit => !(hit && (hit === chip || chip.contains(hit))));
      const covered = hits.length, by = [...new Set(hits.map(hit => (hit ? String(hit.className || hit.tagName) : 'none').slice(0, 40)))].join(' | ');
      let clipped = '';
      for (let p = chip.parentElement; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const c = p.getBoundingClientRect();
        if (b.left < c.left - 0.5 || b.right > c.right + 0.5 || b.top < c.top - 0.5 || b.bottom > c.bottom + 0.5) { clipped = String(p.className).slice(0, 60); break; }
      }
      out.push({ row: (row.dataset.notice || '').slice(0, 8), chip: chip.textContent, covered, by, clipped });
    }
  }
  return out;
}, selector);
const inView = (host, selector) => host.eval(selector => { (document.querySelector(`${selector} .is-meta`) || document.querySelector(selector))?.scrollIntoView({ block: 'center' }); return true; }, selector);
const subFacts = host => host.eval(() => {
  const bar = document.querySelector('.orbit-board .orbit-board-sub'), box = bar.getBoundingClientRect();
  const start = bar.querySelector('.orbit-ui-toolbar-start'), end = bar.querySelector('.orbit-ui-toolbar-end'), s = start.getBoundingClientRect();
  const labels = [...start.querySelectorAll('button')].filter(node => node.getClientRects().length).map(node => { const label = node.querySelector('.orbit-ui-btn-label'); return { text: (label || node).textContent, cut: Boolean(label) && label.scrollWidth > label.clientWidth + 1 }; });
  const archive = end.querySelector('[data-action="archive-read"]');
  if (!archive || archive.hidden) return { width: Math.round(box.width), labels, archive: null };
  const a = archive.getBoundingClientRect(), label = archive.querySelector('.orbit-ui-btn-label'), count = archive.querySelector('.orbit-board-archive-count');
  const full = getComputedStyle(label).display !== 'none';
  return { width: Math.round(box.width), labels, archive: { name: archive.getAttribute('aria-label') || '', full, count: getComputedStyle(count).display !== 'none' ? count.textContent : '', inside: a.left >= box.left - 0.5 && a.right <= box.right + 0.5, clear: a.left >= s.right - 0.5, cut: full && label.scrollWidth > label.clientWidth + 1 } };
});
const stripFacts = host => host.eval(() => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, root = view.tabsControl.el, box = root.getBoundingClientRect();
  const active = root.querySelector(':scope > button[aria-checked="true"]'), a = active.getBoundingClientRect();
  const steps = [...root.querySelectorAll(':scope > .orbit-ui-segmented-step')].filter(step => getComputedStyle(step).opacity === '1').map(step => step.getBoundingClientRect());
  const left = Math.max(box.left, ...steps.filter(step => step.left <= box.left + 2).map(step => step.right)), right = Math.min(box.right, ...steps.filter(step => step.right >= box.right - 2).map(step => step.left));
  const x = parseFloat(root.style.getPropertyValue('--orbit-ui-thumb-x')), w = parseFloat(root.style.getPropertyValue('--orbit-ui-thumb-w'));
  return { id: active.dataset.tab, thumb: [Math.round(x), Math.round(w)], button: [active.offsetLeft, active.offsetWidth], inView: a.left >= left - 1 && a.right <= right + 1, visible: [Math.round(left), Math.round(right)], at: [Math.round(a.left), Math.round(a.right)], counts: [...root.querySelectorAll(':scope > button')].map(tab => tab.dataset.tab + ':' + (tab.querySelector('.orbit-ui-count')?.textContent || '')) };
});
const press = async (host, key, code, keyCode) => { await host.key(key, code, keyCode); await sleep(350); };
const activate = async host => {
  for (const type of ['keyDown', 'keyUp']) await host.cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
  await sleep(350);
};

export default {
  name: 'board-message-board', title: 'Board: tabs in the order Notify uses; the message board groups by day, opens a row in place by mouse and keyboard, jumps by its own button and archives what was read',
  devices: ['maint'], fixture: 'teamhub', timeout: 600000,
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    await writeNote(maint, PAGE, '---\nadded: 2026-12-04\nupdated: 2026-12-04\nAuthor:\n  - maint\n---\n\n## 跳转页\n\n第一段。\n');
    const ids = {};
    for (const notice of NOTICES) {
      const posted = await pluginRequest(maint, 'orbit-notify', { operation: 'notify.notice', agent: AGENT, to: ['maint'], title: notice.title, body: notice.body, ...(notice.paths ? { paths: notice.paths } : {}) });
      ctx.check(`an agent of maint leaves maint the notice "${notice.title}"`, posted.ok, JSON.stringify(posted).slice(0, 200));
      ids[notice.key] = posted.value?.notice || '';
      await sleep(300);
    }
    const listed = await pollUntil(() => maint.eval(async titles => {
      const plugin = window.app.plugins.plugins['orbit-notify'];
      await plugin.notices({ force: true }).catch(() => null);
      const items = plugin.api.notices()?.items || [];
      return titles.every(title => items.some(item => item.record?.title === title && item.row)) ? items.length : null;
    }, NOTICES.map(notice => notice.title)), { tries: 20, waitMs: 1000 });
    ctx.require(Boolean(listed), 'Notify lists the three notices with their rows');

    ctx.require(await maint.eval(async () => Boolean(await window.app.plugins.plugins['orbit-board'].openBoard())), 'the Board opens');
    ctx.defer(() => boardWidth(maint, 0));
    await boardWidth(maint, WIDTH); await sleep(300);
    const tabs = await maint.eval(() => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, list = [...view.tabsControl.el.querySelectorAll(':scope > button')];
      const gaps = list.slice(1).map((tab, index) => Math.round(tab.getBoundingClientRect().left - list[index].getBoundingClientRect().right));
      return { ids: list.map(tab => tab.dataset.tab), names: list.map(tab => tab.querySelector('.orbit-ui-segmented-label')?.textContent || ''), start: list.filter(tab => tab.classList.contains('is-group-start')).map(tab => tab.dataset.tab), gaps };
    });
    ctx.check('Board\'s tabs run 任务, 决策, 审阅, then 提及, 讨论, 留言板', JSON.stringify(tabs.ids) === JSON.stringify(['tasks', 'decisions', 'reviews', 'mentions', 'posts', 'notices']), tabs);
    ctx.check('a wider gap separates the work tabs from the conversation tabs', tabs.start.join() === 'mentions' && tabs.gaps[2] > Math.max(...tabs.gaps.filter((_, index) => index !== 2)) + 4, tabs.gaps);
    await zoom(ctx, maint, '.orbit-board .orbit-ui-toolbar:not(.mod-sub)', 'tabs-2x');

    await maint.eval(async () => { await window.app.plugins.plugins['orbit-notify'].api.open(); return true; });
    await sleep(1200);
    const panes = await maint.eval(async () => {
      const view = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view, root = view?.containerEl;
      if (!root) return null;
      const read = () => [...root.querySelectorAll('.orbit-notify-pane[data-pane]')].filter(pane => pane.getClientRects().length).map(pane => pane.dataset.pane);
      view.select?.('todo'); await new Promise(resolve => setTimeout(resolve, 600));
      const todo = read();
      view.select?.('activity'); await new Promise(resolve => setTimeout(resolve, 600));
      return { todo, activity: read() };
    });
    const order = list => (list || []).filter(id => ['tasks', 'decisions', 'reviews', 'mentions', 'discussions', 'notices'].includes(id));
    ctx.check('Notify\'s To-do sections run 任务, 决策, 审阅 and its Activity sections 提及, 讨论, …, 通知: the order of Board\'s tabs',
      order(panes?.todo).join() === 'tasks,decisions,reviews' && order(panes?.activity).join() === 'mentions,discussions,notices', panes);
    await ctx.shot(maint, 'notify-sections');

    await maint.eval(() => { const leaf = window.app.workspace.getLeavesOfType('orbit-board')[0]; window.app.workspace.revealLeaf(leaf); leaf.view.selectTab('notices', '@me'); return true; });
    await sleep(800); await afterFrames(maint, 4);
    const groups = await maint.eval(() => [...document.querySelectorAll('.orbit-board-columns[data-mode="notices"] .orbit-ui-group')].map(group => ({ key: group.dataset.group, open: group.classList.contains('is-open'), count: group.querySelector('.orbit-ui-count')?.textContent || '' })));
    ctx.check('the message board groups the new notices by day, today first, and keeps Sent and Archived folded below', groups[0]?.key === 'day:today' && groups[0].open && groups.filter(group => ['sent', 'archive'].includes(group.key)).every(group => !group.open), groups);
    await ctx.shot(maint, 'message-board');

    const jumpRow = `.orbit-board-notice[data-notice="${ids.jump}"]`;
    await mouseAway(maint);
    await clickElement(maint, `${jumpRow} .orbit-board-title`);
    await sleep(600);
    let facts = await pollUntil(async () => { const value = await rowFacts(maint, ids.jump); return value?.open && value.text.includes('结尾句 69') ? value : null; }, { tries: 10, waitMs: 400 });
    ctx.check('a click on the row opens it in place with the whole text, rendered as Markdown (heading, bold, list), not cut and not raw', Boolean(facts) && facts.expanded === 'true' && facts.fullHeight > 60 && facts.rendered.strong && facts.rendered.list === 2 && facts.rendered.heading && !facts.rendered.raw, facts && { ...facts, text: facts.text.length });
    ctx.check('the opened row names who sent it and to whom', Boolean(facts) && /Claude Code|maint/.test(facts.people) && /我|Me|你|You/.test(facts.people), facts?.people);
    const active = await maint.eval(() => window.app.workspace.getActiveFile()?.path || '');
    ctx.check('the click did not jump to the page', active !== '产品与研发/留言板测试/跳转页.md', active);
    const read = await pollUntil(() => maint.eval(id => window.app.plugins.plugins['orbit-notify'].api.notices()?.items.find(item => item.id === id)?.read === true, ids.jump), { tries: 10, waitMs: 500 });
    ctx.check('opening the row marks it read in Notify, and the row stays in place', Boolean(read) && (await rowFacts(maint, ids.jump))?.place === 'fresh', String(read));
    await hover(maint, `${jumpRow} .orbit-board-title`); await sleep(250);
    const paintedWide = await chipsPainted(maint, `${jumpRow}, .orbit-board-notice[data-notice="${ids.plain}"]`);
    ctx.check('in an open, hovered row and in a plain row every chip lies whole inside what is painted: nothing covers or clips it', paintedWide.length >= 4 && paintedWide.every(chip => !chip.covered && !chip.clipped), paintedWide);
    await zoom(ctx, maint, jumpRow, 'row-open-2x');
    await ctx.shot(maint, 'message-board-row-open');
    await clickElement(maint, `${jumpRow} .orbit-board-title`);
    await sleep(500);
    facts = await rowFacts(maint, ids.jump);
    ctx.check('a second click folds it', facts?.expanded === 'false' && !facts.open, facts);

    const plainRow = `.orbit-board-notice[data-notice="${ids.plain}"]`;
    await maint.eval(selector => { document.querySelector(selector)?.focus(); return true; }, plainRow);
    await press(maint, 'Enter', 'Enter', 13);
    facts = await rowFacts(maint, ids.plain);
    ctx.check('Enter on the focused row opens it and keeps the focus on it', facts?.open && facts.focused, facts);
    await press(maint, ' ', 'Space', 32);
    facts = await rowFacts(maint, ids.plain);
    ctx.check('Space folds it again', facts && !facts.open && facts.expanded === 'false' && facts.focused, facts);

    await maint.eval(() => { document.activeElement?.blur?.(); return true; });
    await mouseAway(maint); await sleep(400);
    facts = await rowFacts(maint, ids.jump);
    ctx.check('the jump button is hidden while the pointer is away and the row has no focus', facts?.jump && facts.actions === 0, facts && { actions: facts.actions, jump: facts.jump });
    await zoom(ctx, maint, jumpRow, 'jump-hidden-2x');
    await hover(maint, `${jumpRow} .orbit-board-title`); await sleep(400);
    facts = await rowFacts(maint, ids.jump);
    ctx.check('it appears when the pointer comes to the row', facts?.actions === 1, facts?.actions);
    await zoom(ctx, maint, jumpRow, 'jump-hover-2x');
    await mouseAway(maint);
    await maint.eval(selector => { document.querySelector(selector)?.focus(); return true; }, jumpRow);
    await press(maint, 'Tab', 'Tab', 9);
    facts = await rowFacts(maint, ids.jump);
    ctx.check('by keyboard, Tab from the row reaches the jump button, which then shows and has a name', facts?.inJump && facts.actions === 1 && /跳转页|打开/.test(facts.jump?.label || ''), facts && { inJump: facts.inJump, actions: facts.actions, jump: facts.jump });
    await zoom(ctx, maint, jumpRow, 'jump-focus-2x');
    await activate(maint);
    const opened = await pollUntil(() => maint.eval(page => window.app.workspace.getActiveFile()?.path === page, PAGE), { tries: 10, waitMs: 400 });
    ctx.check('Enter on the jump button opens the notice\'s page', Boolean(opened));

    await maint.eval(() => { const leaf = window.app.workspace.getLeavesOfType('orbit-board')[0]; window.app.workspace.revealLeaf(leaf); return true; });
    await sleep(600);
    await clickElement(maint, `.orbit-board-notice[data-notice="${ids.later}"] [data-action="archive"]`);
    const archived = await pollUntil(async () => { await maint.eval(() => { for (const toggle of document.querySelectorAll('.orbit-board-columns[data-mode="notices"] .orbit-ui-group[data-group="archive"] .orbit-ui-group-toggle[aria-expanded="false"]')) toggle.click(); return true; }); const value = await rowFacts(maint, ids.later); return value?.place === 'archive' ? value : null; }, { tries: 10, waitMs: 500 });
    ctx.check('Archive moves a row under Archived, with its day', Boolean(archived) && await maint.eval(() => document.querySelectorAll('.orbit-ui-group[data-group="archive"] .orbit-board-notice-day').length > 0));
    const archiveRead = await maint.eval(() => { const button = document.querySelector('.orbit-board-sub [data-action="archive-read"]'); return button && !button.hidden ? button.textContent : ''; });
    ctx.check('the rows read here offer one act that archives them all', /2/.test(archiveRead), archiveRead);
    const widths = {};
    await maint.eval(() => { window.app.workspace.leftSplit?.collapse?.(); window.app.workspace.rightSplit?.collapse?.(); return true; });
    await sleep(400);
    for (const width of [WIDTH, 512, 380]) {
      await boardWidth(maint, width); await afterFrames(maint, 6); await sleep(250);
      widths[width] = await subFacts(maint);
      await zoom(ctx, maint, '.orbit-board .orbit-board-sub', `sub-${width}-2x`);
    }
    await maint.eval(() => { window.app.workspace.leftSplit?.expand?.(); window.app.workspace.rightSplit?.expand?.(); return true; });
    await boardWidth(maint, WIDTH); await afterFrames(maint, 4); await sleep(300);
    ctx.check('with Archive read shown, no filter label shortens at 760, 512 or 380 px: the archive button gives way first (icon and count, its full name kept as its name)',
      Object.entries(widths).every(([width, facts]) => Math.abs(facts.width - (Number(width) - 32)) <= 40 && facts.labels.length >= 2 && facts.labels.every(label => !label.cut) && facts.archive && facts.archive.inside && facts.archive.clear && !facts.archive.cut && /2/.test(facts.archive.name) && (facts.archive.full || facts.archive.count === '2'))
        && !widths[380].archive.full, widths);
    await clickElement(maint, '.orbit-board-sub [data-action="archive-read"]');
    await sleep(600);
    const places = await maint.eval(list => list.map(id => document.querySelector(`.orbit-board-notice[data-notice="${id}"]`)?.dataset.place || ''), [ids.jump, ids.plain]);
    ctx.check('Archive read moves the rows read here under Archived', places.every(place => place === 'archive'), places);
    await ctx.shot(maint, 'message-board-archived');
    await clickElement(maint, `.orbit-board-notice[data-notice="${ids.plain}"] [data-action="unread"]`);
    const back = await pollUntil(async () => (await rowFacts(maint, ids.plain))?.place === 'fresh', { tries: 10, waitMs: 500 });
    ctx.check('Mark as unread takes a row out of the archive', Boolean(back));

    const sub = await maint.eval(() => {
      const bar = document.querySelector('.orbit-board .orbit-board-sub'), box = bar?.getBoundingClientRect();
      const pills = [...(bar?.querySelectorAll('.orbit-board-audience > button') || [])].map(node => ({ name: node.getAttribute('aria-label') || '', pressed: node.getAttribute('aria-pressed'), width: Math.round(node.getBoundingClientRect().width) }));
      const cut = [...(bar?.querySelectorAll('.orbit-ui-btn-label') || [])].filter(label => label.getClientRects().length && label.scrollWidth > label.clientWidth + 1).map(label => label.textContent);
      return { pills, cut, fits: Boolean(box) && [...bar.querySelectorAll('button')].filter(node => node.getClientRects().length).every(node => node.getBoundingClientRect().right <= box.right + 1) };
    });
    ctx.check('To me, To my agents and From me sit in the second row as three named compact toggles that cut no other label', sub.pills.length === 3 && sub.pills.every(pill => pill.name && pill.pressed === 'false' && pill.width <= 32) && !sub.cut.length && sub.fits, sub);
    await clickElement(maint, '.orbit-board-sub [data-filter="audience-agents"]');
    await sleep(500);
    const agentsOnly = await maint.eval(list => list.map(id => Boolean(document.querySelector(`.orbit-board-notice[data-notice="${id}"]`))), [ids.jump, ids.plain, ids.later]);
    ctx.check('To my agents alone hides the notices addressed to maint himself', agentsOnly.every(shown => !shown), agentsOnly);
    await zoom(ctx, maint, '.orbit-board .orbit-board-sub', 'audience-2x');
    await clickElement(maint, '.orbit-board-sub [data-filter="audience-agents"]');
    await sleep(500);
    await clickElement(maint, `.orbit-board-notice[data-notice="${ids.jump}"] .orbit-board-title`);
    await sleep(400);
    await boardWidth(maint, NARROW); await afterFrames(maint, 6); await sleep(300);
    facts = await rowFacts(maint, ids.jump);
    ctx.check(`at ${NARROW} px an opened row wraps its text inside the Board`, facts?.open && facts.fits, facts && { fits: facts.fits, height: facts.fullHeight });
    const narrowPlain = `.orbit-board-notice[data-notice="${ids.plain}"]`, narrowOpen = `.orbit-board-notice[data-notice="${ids.jump}"]`;
    await inView(maint, narrowPlain); await hover(maint, `${narrowPlain} .orbit-board-title`); await sleep(250);
    const paintedHovered = await chipsPainted(maint, narrowPlain);
    await zoom(ctx, maint, narrowPlain, 'narrow-hovered-2x');
    await inView(maint, narrowOpen); await hover(maint, `${narrowOpen} .orbit-board-title`); await sleep(250);
    const paintedNarrow = [...paintedHovered, ...await chipsPainted(maint, narrowOpen)];
    ctx.check(`at ${NARROW} px, in the open row and in a hovered row, every chip lies whole inside what is painted`, paintedNarrow.length >= 4 && paintedNarrow.every(chip => !chip.covered && !chip.clipped), paintedNarrow);
    await ctx.shot(maint, 'message-board-narrow');
    await boardWidth(maint, 380); await afterFrames(maint, 6);
    await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.selectTab('tasks', ''); return true; });
    await sleep(500);
    await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.selectTab('notices', '@me'); return true; });
    await sleep(700);
    await maint.eval(() => { const control = window.app.workspace.getLeavesOfType('orbit-board')[0].view.tabsControl; control.setCount('posts', 12); control.setCount('mentions', 3); control.setCount('notices', 345); return true; });
    await afterFrames(maint, 6); await sleep(600);
    const strip = await stripFacts(maint);
    ctx.check('at 380 px, when counts change after 留言板 was chosen, the strip measures again: the thumb sits on 留言板 and 留言板 stays whole in view',
      strip.id === 'notices' && Math.abs(strip.thumb[0] - strip.button[0]) <= 1 && Math.abs(strip.thumb[1] - strip.button[1]) <= 1 && strip.inView, strip);
    await zoom(ctx, maint, '.orbit-board .orbit-ui-toolbar:not(.mod-sub)', 'tabs-380-2x');
    await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.countKeys = null; view.renderData(); return true; });
    await boardWidth(maint, 0);
    const errors = await maint.eval(() => (window.app.orbitDiagnostics?.recent?.(200) || []).filter(record => record.level === 'error' && /board|kit/i.test(record.source || record.scope || '')).length);
    ctx.check('no error of Board or the kit', errors === 0, String(errors));
  },
};
