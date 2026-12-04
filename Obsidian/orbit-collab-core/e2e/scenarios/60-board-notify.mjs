import { syncNow, waitSynced, writeNote, sleep, pluginRequest, clickElement, pollUntil, afterFrames } from '../lib.mjs';

const PAGE = '产品与研发/对照测试/对照页.md';
const TASK = '对照任务 60', VOTE = '对照投票 60', NOTICE_TITLE = '对照通知 60';
const AGENT = { harness: 'Claude Code', model: 'Opus 5.5' };
const PAIRS = [['tasks', 'todo', 'tasks'], ['decisions', 'todo', 'decisions'], ['reviews', 'todo', 'reviews'], ['mentions', 'activity', 'mentions'], ['posts', 'activity', 'discussions'], ['notices', 'activity', 'notices']];

const theme = (host, dark) => host.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);
const openBoard = host => host.eval(async () => Boolean(await window.app.plugins.plugins['orbit-board'].openBoard()));
const openInbox = host => host.eval(async () => Boolean(await window.app.plugins.plugins['orbit-notify'].api.open()));
const selectTab = (host, tab, member = '@me') => host.eval((tab, member) => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view;
  if (!view) return false;
  view.selectTab(tab, member);
  return true;
}, tab, member);
const numbers = host => host.eval(async pairs => {
  const notify = window.app.plugins.plugins['orbit-notify'];
  await notify.renderCount();
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view;
  view.drawStaleCounts();
  const counts = notify.api.sections();
  return pairs.map(([tab, side, section]) => ({ tab, board: Number(view.tabs.get(tab)?.querySelector('.orbit-ui-count')?.textContent || 0), notify: counts?.[side]?.[section] ?? null }));
}, PAIRS);
const agree = list => list.every(item => item.notify !== null && item.board === item.notify);
const closeDialogs = async host => {
  for (let round = 0; round < 3; round++) {
    if (!await host.eval(() => document.querySelectorAll('.modal-container').length)) return 0;
    if (!await clickElement(host, '.modal.orbit-guide .orbit-ui-modal-footer button.mod-primary')) await host.eval(() => { for (const button of document.querySelectorAll('.modal-container .modal-close-button')) button.click(); return true; });
    await sleep(400);
  }
  return host.eval(() => document.querySelectorAll('.modal-container').length);
};
const request = (host, body) => pluginRequest(host, 'orbit-identity', body);
const tagFit = host => host.eval(() => [...document.querySelectorAll('.orbit-board-notice .orbit-ui-agent-tags, .orbit-notify-row .orbit-ui-agent-tags')].filter(group => group.getClientRects().length).map(group => {
  const row = group.closest('.orbit-board-notice, .orbit-notify-row'), box = row.getBoundingClientRect(), chips = [...group.querySelectorAll('.orbit-ui-chip')].map(chip => chip.getBoundingClientRect());
  const gap = parseFloat(getComputedStyle(group).columnGap) || 0, needed = chips.reduce((sum, rect) => sum + rect.width, 0) + gap * Math.max(0, chips.length - 1);
  return { where: row.classList.contains('orbit-board-notice') ? 'board' : 'notify', row: Math.round(box.width), room: Math.round(group.parentElement.getBoundingClientRect().width), needed: Math.round(needed),
    lines: new Set(chips.map(rect => Math.round(rect.top))).size, inside: chips.every(rect => rect.left >= box.left - 1 && rect.right <= box.right + 1),
    overlap: chips.some((a, i) => chips.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)) };
}));
const narrowView = (host, type, width) => host.eval((type, width) => {
  const view = window.app.workspace.getLeavesOfType(type)[0]?.view;
  if (!view) return false;
  view.containerEl.style.maxWidth = width ? `${width}px` : '';
  return true;
}, type, width);
const narrowBoard = (host, width) => narrowView(host, 'orbit-board', width);
const narrowInbox = (host, width) => narrowView(host, 'orbit-notify-inbox', width);
const todoRows = (host, pane) => host.eval(pane => [...document.querySelectorAll(`.orbit-notify-pane[data-pane="${pane}"] .orbit-notify-row`)].map(row => ({ id: row.dataset.id, text: row.textContent, leaving: row.classList.contains('is-leaving') })), pane);

export default {
  name: 'board-notify', title: 'Board and Notify: each Board panel and its Notify section count and open the same objects; the message board and notices from a member and an agent',
  devices: ['maint', 'bob1', 'bob2'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1, other = ctx.hosts.bob2;
    for (const host of [maint, bob, other]) await waitSynced(host);
    await writeNote(maint, PAGE, '---\nadded: 2026-12-03\nupdated: 2026-12-03\nAuthor:\n  - maint\n---\n\n## 对照\n\n@bob 请确认这一段。\n\n第二段用于投票。\n');
    const task = await request(maint, { operation: 'task.create', values: { title: TASK, assignees: ['bob'], priority: 'high' } });
    ctx.check('maint assigns bob a task', task.ok, JSON.stringify(task).slice(0, 200));
    const vote = await pluginRequest(maint, 'orbit-decisions', { operation: 'decision.create', values: { title: VOTE, options: ['甲', '乙'], mode: 'single', allowOther: false, eligible: ['maint', 'bob'] }, insert: { path: PAGE } });
    ctx.check('maint opens a vote that bob may answer', vote.ok, JSON.stringify(vote).slice(0, 200));
    const notice = await pluginRequest(maint, 'orbit-notify', { operation: 'notify.notice', agent: AGENT, to: ['bob'], title: NOTICE_TITLE, body: '构建已完成，请查看 **对照页**。' });
    ctx.check('an agent of maint leaves bob a notice through notify.notice', notice.ok && notice.value?.status === 'posted', JSON.stringify(notice).slice(0, 200));
    const announcement = await maint.eval(async () => window.app.plugins.plugins['orbit-notify'].api.postNotice({ to: ['*'], title: '全员公告 60', body: '周五下午例会。' }).then(result => result.notice.id, error => String(error?.message || error)));
    ctx.check('maint posts an announcement to everyone from the message board', typeof announcement === 'string' && /^[0-9a-f-]{36}$/.test(announcement), announcement);
    await syncNow(maint); await sleep(1500);
    for (const host of [bob, other]) { await syncNow(host); await syncNow(host); }
    ctx.check('the Board and the inbox open on bob1', (await openBoard(bob)) && (await openInbox(bob)));
    const seeded = await pollUntil(async () => {
      await bob.eval(async () => { await window.app.plugins.plugins['orbit-notify'].refresh({ force: true }).catch(() => null); return true; });
      const list = await numbers(bob);
      const by = Object.fromEntries(list.map(item => [item.tab, item.notify]));
      return by.tasks >= 1 && by.decisions >= 1 && by.notices >= 2 ? list : null;
    }, { tries: 40, waitMs: 1500 });
    ctx.check('Notify on bob1 lists the task, the vote and both notices', Boolean(seeded), JSON.stringify(seeded || await numbers(bob)));
    const first = await numbers(bob);
    ctx.check('every Board tab on Related to me shows the number of its Notify section', agree(first), JSON.stringify(first));
    await closeDialogs(bob);
    await selectTab(bob, 'notices'); await afterFrames(bob, 3);
    const board = await bob.eval(() => [...document.querySelectorAll('.orbit-board-notice')].map(row => ({ id: row.dataset.notice, group: row.dataset.audience || '', unread: row.classList.contains('is-unread'),
      tags: [...row.querySelectorAll('.orbit-ui-agent-tags .orbit-ui-chip')].map(chip => chip.textContent) })));
    ctx.check('the message board shows the announcement and the agent\'s message, the latter under its three tags', board.some(row => row.group === 'everyone') && board.some(row => row.group === 'direct' && JSON.stringify(row.tags) === JSON.stringify(['@Claude Code/Opus 5.5', '@Agent', '@maint'])), JSON.stringify(board));
    ctx.defer(() => narrowBoard(bob, 0));
    await narrowBoard(bob, 260); await afterFrames(bob, 4);
    const narrow = (await tagFit(bob)).filter(item => item.where === 'board');
    await ctx.shot(bob, 'message-board-narrow');
    await narrowBoard(bob, 0); await afterFrames(bob, 2);
    ctx.check('in a narrow Board the three tags wrap inside their row instead of overflowing it', narrow.length > 0 && narrow.every(item => item.inside && !item.overlap && (item.needed <= item.room || item.lines > 1)), JSON.stringify(narrow));
    await bob.eval(() => { window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view?.select('activity'); return true; });
    const excerpt = await pollUntil(() => bob.eval(() => [...document.querySelectorAll('.orbit-notify-row[data-kind="message"] .orbit-notify-excerpt')].map(node => node.textContent).join(' | ') || null), { tries: 10, waitMs: 500 });
    if (!excerpt) ctx.note(`notice row: ${await bob.eval(() => { const row = document.querySelector('.orbit-notify-row[data-kind="message"]'); const view = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view; return JSON.stringify({ tab: view?.plugin?.tab?.(), html: row?.outerHTML.slice(0, 400) || '', drawn: [...(view?.panes?.get('notices')?.drawn?.values() || [])].map(item => ({ near: item.near, fill: Boolean(item.fill), slot: Boolean(item.slot?.isConnected) })) }); })}`);
    ctx.check('a notice row in Notify shows the notice\'s text', typeof excerpt === 'string' && excerpt.includes('构建已完成'), String(excerpt));
    ctx.defer(() => narrowInbox(bob, 0));
    await narrowInbox(bob, 220); await afterFrames(bob, 4);
    const inboxFit = (await tagFit(bob)).filter(item => item.where === 'notify');
    await ctx.shot(bob, 'inbox-narrow');
    await narrowInbox(bob, 0); await afterFrames(bob, 2);
    ctx.check('in a narrow inbox the agent\'s tags wrap inside the notice row instead of overflowing it', inboxFit.length > 0 && inboxFit.every(item => item.inside && !item.overlap && (item.needed <= item.room || item.lines > 1)), JSON.stringify(inboxFit));
    for (const dark of [false, true]) { await theme(bob, dark); await afterFrames(bob, 3); await ctx.shot(bob, `message-board-${dark ? 'dark' : 'light'}`); }
    await theme(bob, false);
    const ax = await bob.eval(() => {
      const panel = document.querySelector('.orbit-board-columns[data-mode="notices"]');
      const rows = [...(panel?.querySelectorAll('.orbit-board-notice') || [])];
      return { rows: rows.length, focusable: rows.every(row => row.tabIndex >= 0), named: rows.every(row => (row.textContent || '').trim().length > 0),
        compose: Boolean(document.querySelector('[data-action="new-notice"]')?.getAttribute('aria-label')), tab: document.querySelector('[data-tab="notices"]')?.getAttribute('role') || '' };
    });
    ctx.check('the message board is reachable by keyboard: its rows take focus and carry text, the tab is a radio of the tab group, New notice has a name', ax.rows >= 2 && ax.focusable && ax.named && ax.compose && ax.tab === 'radio', JSON.stringify(ax));
    const tree = await bob.cdp.send('Accessibility.getFullAXTree').catch(() => null);
    const names = (tree?.nodes || []).map(node => node.name?.value || '').filter(Boolean);
    ctx.check('the accessibility tree names the message board tab and its New notice button', names.some(name => name.includes('留言板') || name.includes('Message board')) && names.some(name => name.includes('新建通知') || name.includes('New notice')), names.filter(name => /留言|通知|notice/i.test(name)).slice(0, 8).join(' | '));
    const directRow = board.find(row => row.group === 'direct');
    await closeDialogs(bob);
    await clickElement(bob, `.orbit-board-notice[data-notice="${directRow?.id}"] [data-action="archive"]`);
    const readHere = await pollUntil(() => bob.eval(id => !document.querySelector(`.orbit-board-notice[data-notice="${id}"]`)?.classList.contains('is-unread'), directRow?.id), { tries: 10, waitMs: 500 });
    if (!readHere) ctx.note(`read state: ${await bob.eval(id => { const item = window.app.plugins.plugins['orbit-notify'].api.notices()?.items.find(entry => entry.id === id); return JSON.stringify({ row: item?.row, read: item?.read, button: Boolean(document.querySelector(`.orbit-board-notice[data-notice="${id}"] [data-action="archive"]`)), modals: document.querySelectorAll('.modal-container').length }); }, directRow?.id)}`);
    ctx.check('Archive on the message board marks the notice read and moves it under Archived', Boolean(readHere));
    await bob.eval(async () => { await window.app.plugins.plugins['orbit-notify'].store().flush(); return true; });
    await syncNow(bob); await sleep(1500); await syncNow(other); await syncNow(other);
    const readThere = await pollUntil(() => other.eval(async id => {
      const notify = window.app.plugins.plugins['orbit-notify'];
      await notify.refresh({ force: true }).catch(() => null);
      const item = notify.api.notices()?.items.find(entry => entry.id === id);
      return item && item.read ? true : null;
    }, directRow?.id), { tries: 20, waitMs: 1500 });
    if (readThere !== true) ctx.note(`bob2: ${await other.eval(id => JSON.stringify((window.app.plugins.plugins['orbit-notify'].api.notices()?.items || []).map(item => ({ id: item.id, read: item.read, row: item.row.slice(0, 8), mine: item.mine })).filter(item => item.id === id)), directRow?.id)}`);
    ctx.check('bob2, another device of the account, sees the notice read', readThere === true, String(readThere));
    const taskId = task.value?.id || task.value?.task?.id || '';
    const heads = await bob.eval(id => window.app.plugins.plugins['orbit-identity'].api.get('task', id)?.heads || [], taskId);
    const tasksBefore = (await numbers(bob)).find(item => item.tab === 'tasks')?.notify ?? null;
    const done = await request(bob, { operation: 'task.toggle', id: taskId, done: true, expectedHeads: heads });
    ctx.check('bob completes the task', done.ok, JSON.stringify(done).slice(0, 160));
    const settled = await pollUntil(async () => {
      const list = await numbers(bob);
      return tasksBefore !== null && list.find(item => item.tab === 'tasks')?.notify === tasksBefore - 1 ? list : null;
    }, { tries: 20, waitMs: 1000 });
    ctx.check('the task\'s to-do settles by itself and both numbers drop together', Boolean(settled) && agree(settled), JSON.stringify(settled || await numbers(bob)));
    await openInbox(bob);
    await bob.eval(() => { window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view?.select('todo'); return true; });
    await pollUntil(() => bob.eval(() => Boolean(document.querySelector('.orbit-notify-pane[data-pane="decisions"] .orbit-notify-row [data-action^="vote:"]'))), { tries: 20, waitMs: 500 });
    await closeDialogs(bob);
    await closeDialogs(bob);
    const decisionsBefore = (await numbers(bob)).find(item => item.tab === 'decisions')?.notify ?? null;
    const voteRow = await bob.eval(title => [...document.querySelectorAll('.orbit-notify-pane[data-pane="decisions"] .orbit-notify-row')].find(row => row.textContent.includes(title))?.dataset.id || '', VOTE);
    const voteSelector = `.orbit-notify-pane[data-pane="decisions"] .orbit-notify-row[data-id="${voteRow}"] [data-action^="vote:"]`;
    const steady = await pollUntil(async () => {
      const boxes = [];
      for (let i = 0; i < 3; i++) { boxes.push(await bob.eval(selector => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box ? `${Math.round(box.left)},${Math.round(box.top)}` : ''; }, voteSelector)); await sleep(120); }
      return boxes[0] && boxes.every(box => box === boxes[0]);
    }, { tries: 20, waitMs: 250 });
    if (!steady) ctx.note('the vote button kept moving before the click');
    const voted = await clickElement(bob, voteSelector);
    ctx.check('bob votes from the to-do\'s option button', voted);
    const afterVote = await pollUntil(async () => {
      const list = await numbers(bob);
      return decisionsBefore !== null && list.find(item => item.tab === 'decisions')?.notify === decisionsBefore - 1 ? list : null;
    }, { tries: 20, waitMs: 1000 });
    if (!afterVote) ctx.note(`after the vote: ${await bob.eval(() => JSON.stringify({ error: document.querySelector('.orbit-notify-pane[data-pane="decisions"] .orbit-notify-row-error')?.textContent || '', ballots: window.app.plugins.plugins['orbit-identity'].api.list('ballot').filter(item => item.id.endsWith('--bob')).length, modals: [...document.querySelectorAll('.modal-container .modal-title')].map(node => node.textContent).slice(0, 3) }))}`);
    ctx.check('the vote leaves the Decisions section and Board\'s Decisions number follows', Boolean(afterVote) && agree(afterVote), JSON.stringify(afterVote || await numbers(bob)));
    await bob.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify'], view = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view; plugin.setPaneOpen('todo', 'archived', true); await view?.render(true); return true; });
    await afterFrames(bob, 4);
    const archived = await todoRows(bob, 'archived');
    ctx.check('the settled task waits under Archived with its end state', archived.some(row => row.text.includes(TASK)), JSON.stringify(archived).slice(0, 300));
    const restorable = await bob.eval(() => [...document.querySelectorAll('.orbit-notify-pane[data-pane="archived"] .orbit-notify-row')].map(row => ({ text: row.textContent.slice(0, 40), restore: Boolean(row.querySelector('[data-action="restore"]')) })));
    ctx.check('the vote that bob answered from its to-do ends like the settled task, without Restore, since nothing waits any more', restorable.some(row => row.text.includes(VOTE)) && restorable.filter(row => row.text.includes(VOTE) || row.text.includes(TASK)).every(row => !row.restore), JSON.stringify(restorable));
    for (const dark of [false, true]) { await theme(bob, dark); await afterFrames(bob, 3); await ctx.shot(bob, `inbox-todo-${dark ? 'dark' : 'light'}`); }
    await theme(bob, false);
    const withdrawn = await maint.eval(async id => window.app.plugins.plugins['orbit-notify'].api.withdrawNotice(id).then(() => true, error => String(error?.message || error)), announcement);
    ctx.check('maint withdraws the announcement', withdrawn === true, String(withdrawn));
    await syncNow(maint); await sleep(1500); await syncNow(bob); await syncNow(bob);
    const gone = await pollUntil(async () => {
      await bob.eval(async () => { await window.app.plugins.plugins['orbit-notify'].refresh({ force: true }).catch(() => null); return true; });
      return bob.eval(id => !window.app.plugins.plugins['orbit-notify'].api.notices()?.items.some(item => item.id === id), announcement);
    }, { tries: 20, waitMs: 1500 });
    ctx.check('a withdrawn notice leaves bob\'s message board', Boolean(gone));
    const errors = await ctx.consoleErrors(bob, /orbit-(notify|board)/i);
    ctx.check('no console error of Notify or Board on bob1', !errors.length, errors.slice(0, 3).join(' | '));
  },
};
