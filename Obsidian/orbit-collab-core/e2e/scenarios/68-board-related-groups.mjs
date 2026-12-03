import { syncNow, waitSynced, writeNote, readNote, sleep, pluginRequest, pollUntil, afterFrames, commitOld, clickElement } from '../lib.mjs';

const STAMP = Date.now().toString(36);
const PAGE = '产品与研发/对照测试/与我相关-' + STAMP + '.md';
const MENTIONED = '产品与研发/对照测试/提及-' + STAMP + '.md', READ_MENTION = '产品与研发/对照测试/已读提及-' + STAMP + '.md', OWN = '产品与研发/对照测试/我的讨论-' + STAMP + '.md';
const TABS = [['tasks', 'todo', 'tasks'], ['decisions', 'todo', 'decisions'], ['reviews', 'todo', 'reviews'], ['mentions', 'activity', 'mentions'], ['posts', 'activity', 'discussions'], ['notices', 'activity', 'notices']];
const BODY = '---\nadded: 2026-12-03\nupdated: 2026-12-03\nAuthor:\n  - maint\nOwner: maint\nAgent: []\nReviewer: []\nTypes:\n  - 文档\n---\n\n# 与我相关\n\n@bob 请看这一段。\n\n第二段用于评论。\n';
const related = (host, tab, side) => host.eval(async (tab, side) => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view, notify = window.app.plugins.plugins['orbit-notify'];
  if (!view) return null;
  window.app.workspace.leftSplit?.collapse?.();
  await window.app.workspace.revealLeaf(view.leaf);
  notify.setTab(side === 'todo' ? 'todo' : 'activity');
  view.selectTab(tab, '@me');
  await notify.renderCount();
  await new Promise(resolve => setTimeout(resolve, 900));
  for (let round = 0, last = -1; round < 10; round++) {
    const now = view.containerEl.querySelector('.orbit-ui-group[data-group="@waiting"]')?.querySelectorAll('.orbit-board-row').length ?? -1;
    if (now === last) break;
    last = now; await new Promise(resolve => setTimeout(resolve, 300));
  }
  view.drawStaleCounts();
  const root = view.containerEl, waiting = root.querySelector('.orbit-ui-group[data-group="@waiting"]');
  const groups = [...root.querySelectorAll('.orbit-board .orbit-ui-group, .orbit-ui-group')].map(group => ({ key: group.dataset.group || '', title: group.querySelector('.orbit-ui-group-title')?.textContent || '', count: group.querySelector('.orbit-ui-count')?.textContent || '' }));
  return { tab: Number(view.tabs.get(tab)?.querySelector('.orbit-ui-count')?.textContent || 0), waiting: waiting ? Number(waiting.querySelector('.orbit-ui-count')?.textContent || 0) : null,
    cards: waiting ? waiting.querySelectorAll('.orbit-board-row').length : null, fromNotify: waiting ? [...waiting.querySelectorAll('.orbit-board-entry .orbit-board-title')].map(node => node.textContent) : [],
    left: (() => { const end = waiting?.querySelector('.orbit-ui-sentinel'); return end && !end.hidden ? Number((end.textContent.match(/\d+/) || ['0'])[0]) : 0; })(),
    note: waiting?.querySelector('.orbit-board-group-note')?.textContent || '', groups: [...new Map(groups.map(group => [group.key + group.title, group])).values()], sections: notify.api.sections() };
}, tab, side);

export default {
  name: 'board-related-groups', fixture: 'teamhub', devices: ['maint', 'bob1'], timeout: 600000,
  title: 'Board on Related to me: every tab opens with Waiting for me, exactly the set that Notify\'s section counts, and lists the rest in groups that do not wait; a picture of every tab',
  async run(ctx) {
    const { maint, bob1: bob } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob);
    await writeNote(maint, PAGE, BODY);
    await commitOld(maint, ctx.device('maint'), { [MENTIONED]: BODY.replace('# 与我相关', '# 提及').replace('第二段用于评论。', '第二段。'), [READ_MENTION]: BODY.replace('# 与我相关', '# 已读提及').replace('第二段用于评论。', '另一段。'), [OWN]: BODY.replace('# 与我相关', '# 我的讨论').replace('@bob 请看这一段。', '这一段由 bob 讨论。') }, 'docs: related groups seed', 10 * 60000);
    await syncNow(maint);
    await maint.waitFor(path => Boolean(window.app.plugins.plugins['orbit-identity'].workspaceService?.documents?.get(path)), [PAGE], { timeout: 60000, label: 'the page is indexed' });
    const request = body => pluginRequest(maint, 'orbit-identity', body);
    const tasks = await Promise.all([
      request({ operation: 'task.create', values: { title: '等我处理的任务 ' + STAMP, assignees: ['bob'] } }),
      request({ operation: 'task.create', values: { title: '等他人验收的任务 ' + STAMP, assignees: ['bob'], status: 'in-review' } }),
      request({ operation: 'task.create', values: { title: '已完成的任务 ' + STAMP, assignees: ['bob'], status: 'done' } }),
      request({ operation: 'task.create', values: { title: '看板布局待归档 ' + STAMP, assignees: ['bob'] } }),
      request({ operation: 'task.create', values: { title: '看板布局待完成 ' + STAMP, assignees: ['bob'] } }),
    ]);
    ctx.check('maint gives bob a task that waits for him, one that waits for someone else and a done one', tasks.every(result => result.ok), tasks.map(result => result.ok || result.error));
    const vote = await pluginRequest(maint, 'orbit-decisions', { operation: 'decision.create', values: { title: '等我投票 ' + STAMP, options: ['甲', '乙'], mode: 'single', allowOther: false, eligible: ['maint', 'bob'] } });
    ctx.check('maint opens a vote that waits for bob', vote.ok, vote.ok ? '' : vote.error);
    const hash = await maint.eval(path => window.app.plugins.plugins['orbit-identity'].workspaceService.documents.get(path)?.source?.documentHash || null, PAGE);
    const raw = await readNote(maint, PAGE), quote = '第二段用于评论。', from = raw.indexOf(quote);
    const anchor = await request({ operation: 'comment.capture', path: PAGE, expectedHash: hash, from, to: from + quote.length });
    const comment = anchor.ok ? await request({ operation: 'comment.add', topicKind: 'document', text: '@bob 这里请你确认。', anchor: anchor.value, expectedSourceHash: hash }) : anchor;
    ctx.check('maint comments on the page and names bob', comment.ok, comment.ok ? '' : comment.error);
    await sleep(1500); await syncNow(maint);
    await syncNow(bob); await sleep(2500); await syncNow(bob);
    await bob.waitFor(path => Boolean(window.app.plugins.plugins['orbit-identity'].workspaceService?.documents?.get(path)), [OWN], { timeout: 60000, label: 'bob indexes the page' });
    const bobRequest = (plugin, body) => pluginRequest(bob, plugin, body);
    const own = await bobRequest('orbit-decisions', { operation: 'decision.create', values: { title: '我发起并已投票 ' + STAMP, options: ['甲', '乙'], mode: 'single', allowOther: false, eligible: ['bob', 'maint'] } });
    const ended = await bobRequest('orbit-decisions', { operation: 'decision.create', values: { title: '我发起并已结束 ' + STAMP, options: ['甲', '乙'], mode: 'single', allowOther: false, eligible: ['bob', 'maint'] } });
    const endResult = ended.ok ? await bobRequest('orbit-decisions', { operation: 'decision.end', id: ended.value.decision?.id || ended.value.id, expectedHeads: ended.value.decision?.heads || ended.value.heads, choice: '甲' }) : ended;
    ctx.note('bob\'s own votes: ' + JSON.stringify({ own: own.ok || own.error, ended: ended.ok || ended.error, end: endResult.ok || endResult.error }).slice(0, 300));
    const ownHash = await bob.eval(path => window.app.plugins.plugins['orbit-identity'].workspaceService.documents.get(path)?.source?.documentHash || null, OWN);
    const ownRaw = await readNote(bob, OWN), ownQuote = '这一段由 bob 讨论。', ownFrom = ownRaw.indexOf(ownQuote);
    const ownAnchor = await bobRequest('orbit-identity', { operation: 'comment.capture', path: OWN, expectedHash: ownHash, from: ownFrom, to: ownFrom + ownQuote.length });
    if (ownAnchor.ok) await bobRequest('orbit-identity', { operation: 'comment.add', topicKind: 'document', text: '我先记一笔。', anchor: ownAnchor.value, expectedSourceHash: ownHash });
    await syncNow(bob);
    await bob.eval(async () => { await window.app.plugins.plugins['orbit-board'].openBoard(); await window.app.plugins.plugins['orbit-notify'].api.open(); return true; });
    const seeded = await pollUntil(async () => {
      const list = await bob.eval(async () => { const notify = window.app.plugins.plugins['orbit-notify']; await notify.refresh({ force: true }).catch(() => null); return notify.api.request({ operation: 'notify.list' }); });
      const todo = list.todo || [], activity = list.activity || [];
      return todo.some(row => row.section === 'tasks') && todo.some(row => row.section === 'decisions') && activity.some(row => row.section === 'discussions' && !row.read) ? list : null;
    }, { tries: 40, waitMs: 1500 });
    ctx.check('Notify on bob1 counts the task, the vote and the comment', Boolean(seeded));
    const review = (seeded?.todo || []).find(row => row.section === 'reviews');
    if (review) await bob.eval(async id => { await window.app.plugins.plugins['orbit-notify'].api.archive([id]); return true; }, review.id);
    const readMention = (seeded?.activity || []).filter(row => row.section === 'mentions' && !row.read && String(row.path || '').includes('已读提及-'));
    if (readMention.length) await bob.eval(async ids => { await window.app.plugins.plugins['orbit-notify'].api.markRead(ids, true); return true; }, readMention.map(row => row.id));
    await bob.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setTab('todo'); await plugin.api.open(); await new Promise(resolve => setTimeout(resolve, 800)); return true; });
    const voteRow = await bob.eval(title => [...document.querySelectorAll('.orbit-notify-pane[data-pane="decisions"] .orbit-notify-row')].find(row => row.textContent.includes(title))?.dataset.id || '', '我发起并已投票 ' + STAMP);
    if (voteRow) { await clickElement(bob, `.orbit-notify-pane[data-pane="decisions"] .orbit-notify-row[data-id="${voteRow}"] [data-action^="vote:"]`); await sleep(1500); }
    ctx.note('bob votes on his own vote from its to-do: ' + Boolean(voteRow));
    await bob.eval(async () => { await window.app.plugins.plugins['orbit-notify'].refresh({ force: true }).catch(() => null); return true; });
    for (const [tab, side, section] of TABS) {
      const read = await related(bob, tab, side);
      await afterFrames(bob, 3);
      await ctx.shot(bob, 'related-' + tab);
      const notifyCount = read?.sections?.[side]?.[section] ?? null;
      if (tab === 'notices') {
        ctx.check('留言板: the tab\'s number is Notify\'s Notices number', Boolean(read) && read.tab === notifyCount, read && { tab: read.tab, notify: notifyCount });
        continue;
      }
      ctx.check(`${tab}: Waiting for me is the first group, it draws a card for every row Notify's ${section} number counts, and the tab shows that number`,
        Boolean(read) && read.groups[0]?.key === '@waiting' && read.waiting === notifyCount && read.tab === notifyCount && read.cards + read.left === notifyCount,
        read && { tab: read.tab, waiting: read.waiting, cards: read.cards, left: read.left, notify: notifyCount, note: read.note, fromNotify: read.fromNotify, groups: read.groups.map(group => `${group.key}:${group.title}:${group.count}`) });
    }
    const lanes = () => bob.eval(async () => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view, notify = window.app.plugins.plugins['orbit-notify'];
      if (!view) return null;
      view.selectTab('tasks', '@me'); view.setLayout('board');
      await notify.renderCount();
      await new Promise(resolve => setTimeout(resolve, 900));
      view.drawStaleCounts();
      const cards = [...view.board.querySelectorAll('.orbit-board-card')];
      return { marked: view.laneWaiting ? [...view.laneWaiting.marked] : null, more: view.laneWaiting?.more ?? null,
        drawn: [...new Set(cards.filter(card => card.querySelector('.orbit-board-card-waiting')).map(card => card.dataset.taskId))],
        titles: Object.fromEntries(cards.map(card => [card.querySelector('.orbit-board-card-title')?.textContent || '', Boolean(card.querySelector('.orbit-board-card-waiting'))])),
        line: view.waitingLine?.isConnected ? view.waitingLine.textContent : '', tab: Number(view.tabs.get('tasks')?.querySelector('.orbit-ui-count')?.textContent || 0),
        notify: notify.api.sections()?.todo?.tasks ?? null };
    });
    const board = await lanes();
    ctx.check('Board layout: the cards of the set carry the waiting mark, one line counts the rows that have no card, and marks + that line = the tab\'s number = Notify\'s Tasks number',
      Boolean(board?.marked) && board.marked.length + board.more === board.notify && board.tab === board.notify && board.drawn.every(id => board.marked.includes(id)) && (board.more ? board.line.includes(String(board.more)) : board.line === ''),
      board && { marked: board.marked.length, more: board.more, drawnMarks: board.drawn.length, line: board.line, tab: board.tab, notify: board.notify });
    const markOf = title => bob.eval(async title => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
      for (let round = 0; round < 40; round++) {
        const card = [...view.board.querySelectorAll('.orbit-board-card')].find(node => node.querySelector('.orbit-board-card-title')?.textContent === title);
        if (card && !card.querySelector('.orbit-board-card-waiting')) return false;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      return true;
    }, title);
    ctx.check('Board layout: both tasks seeded for handling carry the mark', board?.titles?.['看板布局待归档 ' + STAMP] === true && board?.titles?.['看板布局待完成 ' + STAMP] === true, board?.titles && { archive: board.titles['看板布局待归档 ' + STAMP], finish: board.titles['看板布局待完成 ' + STAMP] });
    const todoOf = title => bob.eval(async title => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, card = [...view.board.querySelectorAll('.orbit-board-card')].find(node => node.querySelector('.orbit-board-card-title')?.textContent === title);
      const rows = (await window.app.plugins.plugins['orbit-notify'].api.request({ operation: 'notify.list' })).todo;
      return rows.find(row => (row.targetId === card?.dataset.taskId || row.title === title) && !row.archived)?.id || '';
    }, title);
    const archived = await todoOf('看板布局待归档 ' + STAMP);
    if (archived) await bob.eval(async id => { await window.app.plugins.plugins['orbit-notify'].api.archive([id]); return true; }, archived);
    ctx.check('archiving the to-do in Notify takes the mark off its card', Boolean(archived) && (await markOf('看板布局待归档 ' + STAMP)) === false, { archived: Boolean(archived) });
    const finished = await bob.eval(async title => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, card = [...view.board.querySelectorAll('.orbit-board-card')].find(node => node.querySelector('.orbit-board-card-title')?.textContent === title);
      const task = card?.orbitItem?.record;
      if (!task) return false;
      await view.editTask(task, { status: 'done' }, card, 'Change status');
      return true;
    }, '看板布局待完成 ' + STAMP);
    ctx.check('finishing the task on the Board takes the mark off its card', finished && (await markOf('看板布局待完成 ' + STAMP)) === false, { finished });
    const after = await lanes();
    ctx.check('Board layout after both: marks + line = the tab\'s number = Notify\'s Tasks number', Boolean(after?.marked) && after.marked.length + after.more === after.notify && after.tab === after.notify,
      after && { marked: after.marked.length, more: after.more, tab: after.tab, notify: after.notify });
    await bob.eval(() => { for (const button of document.querySelectorAll('.modal-container .modal-close-button')) button.click(); return true; });
    await ctx.shot(bob, 'related-tasks-board');
    await bob.eval(() => { window.app.workspace.getLeavesOfType('orbit-board')[0].view.setLayout('list'); return true; });
    if (archived) await bob.eval(async id => { await window.app.plugins.plugins['orbit-notify'].api.restore([id]); return true; }, archived);
    if (review) await bob.eval(async id => { await window.app.plugins.plugins['orbit-notify'].api.restore([id]); return true; }, review.id);
  },
};
