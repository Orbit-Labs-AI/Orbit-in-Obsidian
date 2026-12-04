import { readdir } from 'node:fs/promises';
import { syncNow, waitSynced, writeNote, sleep, diskPath, readDisk, clickElement, commitOld } from '../lib.mjs';

const NOTE = '产品与研发/看板测试/相关性.md', BOARDS = 'Collaboration/state/boards/default', ROSTER = '团队/看板测试名册.md';
const DATA = '.obsidian/plugins/orbit-board/data.json';

const openBoard = host => host.eval(async () => {
  const plugin = window.app.plugins.plugins['orbit-board'];
  const view = await plugin.openBoard();
  return Boolean(view?.selectTab);
});
const request = (host, body) => host.eval(async body => {
  const api = window.app.plugins.plugins['orbit-identity']?.api;
  try { return { ok: true, value: await api.request(body) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, body);
const taskByTitle = (host, title) => host.eval(title => {
  const api = window.app.plugins.plugins['orbit-identity']?.api, tasks = api.list('task'), task = tasks.find(item => item.values?.title === title);
  if (!task) return null;
  return { id: task.id, parentId: task.values.parentId || '', related: [...new Set([...(task.values.related || []), ...(task.relatedIds || [])])],
    children: tasks.filter(item => item.values?.parentId === task.id).map(item => item.values.title).sort() };
}, title);
const fields = (host, id) => host.eval(id => {
  const task = window.app.plugins.plugins['orbit-identity']?.api?.get('task', id);
  return task ? { status: task.values.status, priority: task.values.priority || 'none', due: task.values.due || '', assignees: task.assignees || [task.values.assignee].filter(Boolean) } : null;
}, id);
const listed = (host, mode, member = '@me') => host.eval((mode, member) => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view, snapshot = view.plugin.snapshot();
  return view.visibleTasks(snapshot, mode, member).map(task => ({ id: task.id, kind: task.nativeKind || '', text: `${task.values.title}\n${task.source?.text || ''}`, sourceId: task.values.sourceId || '' }));
}, mode, member);
const call = (host, name, ...args) => host.eval((name, args) => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view[name](...args); return true; }, name, args);
async function until(test, tries = 20, delay = 1500) {
  let last;
  for (let i = 0; i < tries; i++) { last = await test(); if (last) return last; await sleep(delay); }
  return last;
}
const pointer = (host, { x, y }) => host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 });
const frames = host => host.eval(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
const theme = (host, dark) => host.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);
async function size(host, width, height = 900) {
  await host.eval(() => { window.app.workspace.leftSplit?.collapse?.(); window.app.workspace.rightSplit?.collapse?.(); return true; });
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + 100, height, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  const extra = await host.eval(() => window.innerWidth - window.app.workspace.getLeavesOfType('orbit-board')[0].view.contentEl.clientWidth);
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + extra, height, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  return host.eval(() => window.app.workspace.getLeavesOfType('orbit-board')[0].view.contentEl.clientWidth);
}
const choose = (host, action, steps) => host.eval(async (action, steps) => {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms)), view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
  if (action && !document.querySelector('.orbit-ui-popover')) {
    const anchor = view.contentEl.querySelector(`[data-action="${action}"]`);
    if (!anchor) return { error: `no ${action}` };
    anchor.click(); await wait(250);
  }
  for (const step of steps) {
    const rows = [...document.querySelectorAll('.orbit-ui-popover .orbit-ui-pop-row, .orbit-ui-date-picker .orbit-ui-pop-row')], label = node => node.querySelector('.orbit-ui-pop-label')?.textContent.trim() || '';
    const row = rows.find(node => node.dataset.key === step) || rows.find(node => label(node) === step);
    if (!row) return { error: `no ${step}`, rows: rows.map(node => node.dataset.key || label(node)) };
    row.click(); await wait(250);
  }
  return { ok: true, open: Boolean(document.querySelector('.orbit-ui-popover, .orbit-ui-date-picker')) };
}, action, steps);
const dismiss = host => host.eval(async () => {
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
  await new Promise(resolve => setTimeout(resolve, 150));
  return !document.querySelector('.orbit-ui-popover, .orbit-ui-date-picker');
});
const editor = (host, id, field) => host.eval(async (id, field) => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
  const control = [...view.board.querySelectorAll('.orbit-board-cell-edit')].find(node => node.dataset.focusKey === `${id}-${field}`);
  if (!control) return false;
  control.click();
  await new Promise(resolve => setTimeout(resolve, 250));
  return true;
}, id, field);
const rows = host => host.eval(() => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
  return [...view.board.querySelectorAll('.orbit-board-task-row')].map(node => ({ id: node.dataset.taskId, group: node.closest('.orbit-ui-group')?.dataset.key ?? '',
    depth: Number(node.style.getPropertyValue('--orbit-board-depth') || 0) }));
});
const day = offset => { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };

export default {
  name: 'board', title: 'Board: Related to me, paging, relations, whiteboard; layouts, edits in place, sort, group, filters, fields, folds, header, screenshots',
  devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 1800000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    ctx.defer(() => maint.eval(async () => {
      try { await window.app.plugins.plugins['orbit-identity'].api.workspace.configure({ rosterSource: '' }); } catch { return false; }
      return true;
    }));
    await waitSynced(maint); await waitSynced(bob);
    ctx.check('the Board opens on both devices', (await openBoard(maint)) && (await openBoard(bob)));
    const bobData = await readDisk(ctx.device('bob1'), DATA), maintData = await readDisk(ctx.device('maint'), DATA);

    await commitOld(maint, ctx.device('maint'), { [NOTE]: ['---', 'Author:', '  - bob', 'orbit_owner: bob', '---', '', '## 广播', '', '@all 请大家看一下这一段。', '',
      '## 提及', '', '@bob 请处理这条提及。', '', '## 待办', '', '- [ ] @maint 完成这条待办', ''].join('\n') }, 'board: a note with mentions, written before Orbit Notify\'s hold', 20 * 60000);
    await syncNow(maint); await syncNow(bob);
    const mentions = await until(async () => { const found = await listed(bob, 'mentions', ''); return found.some(row => row.text.includes('请处理这条提及')) ? found : null; });
    ctx.check('bob1 indexed the note', Boolean(mentions), mentions ? `${mentions.length} mentions` : 'not indexed');
    const mine = await listed(bob, 'mentions');
    ctx.check('Related to me on bob1 lists the mention of bob', mine.some(row => row.text.includes('请处理这条提及')));
    ctx.check('Related to me on bob1 lists the @all paragraph too, as Orbit Notify counts it (Include @all is on by default since 0.1.0)', mine.some(row => row.text.includes('请大家看一下')));
    const broadcast = await bob.eval(() => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
      view.selectTab('mentions', '@me'); if (view.includeBroadcast) view.broadcastPill.click();
      return view.includeBroadcast === false;
    });
    ctx.check('Include @all can be turned off (Mentions tab)', broadcast);
    ctx.check('without Include @all, the @all paragraph is not listed', !(await listed(bob, 'mentions')).some(row => row.text.includes('请大家看一下')));
    const stored = await bob.eval(() => window.app.loadLocalStorage('orbit-board-view:bob')?.tabs?.mentions?.broadcast === false);
    ctx.check('Include @all is kept in this device\'s local storage for the account, and data.json is unchanged', stored && (await readDisk(ctx.device('bob1'), DATA)) === bobData, { stored });
    await bob.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; if (!view.includeBroadcast) view.broadcastPill.click(); return true; });
    const todo = (await listed(bob, 'tasks')).some(row => row.text.includes('完成这条待办'));
    ctx.check('an inline to-do assigned to maint in a note bob owns is not listed for bob', !todo);
    const mention = mentions.find(row => row.text.includes('请处理这条提及'));
    const accepted = await request(bob, { operation: 'task.accept', id: mention.id, values: { assignees: ['bob'] } });
    ctx.check('bob1 converts the mention into a task', accepted.ok, accepted.error);
    const once = await until(async () => {
      const tasks = await listed(bob, 'tasks'), still = (await listed(bob, 'mentions')).filter(row => row.id === mention.id);
      const converted = tasks.filter(row => row.sourceId === mention.id);
      return converted.length === 1 && !still.length ? { tasks: converted.length, mentions: still.length } : null;
    });
    ctx.check('the converted mention is listed once, as the task', Boolean(once), once);

    for (let i = 1; i <= 70; i++) {
      const made = await request(maint, { operation: 'task.create', values: { title: `分页任务 ${String(i).padStart(2, '0')}`, assignees: ['bob'] } });
      if (!made.ok) { ctx.check(`create paging task ${i}`, false, made.error); break; }
    }
    await syncNow(maint); await syncNow(bob);
    const lane = () => bob.eval(() => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
      const body = view.board.querySelector('.orbit-board-lane[data-group="todo"] .orbit-board-lane-body');
      return body ? body.querySelectorAll('.orbit-board-card').length : -1;
    });
    const drawn = await until(async () => {
      await bob.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.selectTab('tasks', '@me'); view.setGroup('status'); view.setLayout('board'); return true; });
      const count = await lane();
      return count === 30 ? count : null;
    });
    ctx.check('the To do column draws 30 cards at first', drawn === 30, await lane());
    await bob.eval(() => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
      const end = view.board.querySelector('.orbit-board-lane[data-group="todo"] .orbit-ui-sentinel');
      end?.scrollIntoView({ block: 'end' }); return Boolean(end);
    });
    const more = await until(async () => { const count = await lane(); return count > 30 ? count : null; }, 10, 1000);
    ctx.check('scrolling the end marker into view draws more cards', Boolean(more), more ?? await lane());
    await ctx.shot(bob, 'paged-lane');
    const listRows = () => bob.eval(() => window.app.workspace.getLeavesOfType('orbit-board')[0].view.board.querySelectorAll('.orbit-ui-group[data-group="@waiting"] .orbit-board-task-row').length);
    await call(bob, 'setLayout', 'list');
    await bob.eval(async () => {
      for (const leaf of window.app.workspace.getLeavesOfType('orbit-board')) leaf.detach();
      for (let i = 0; i < 40 && !window.app.workspace.getMostRecentLeaf(); i++) await new Promise(r => setTimeout(r, 25));
      (await window.app.plugins.plugins['orbit-board'].openBoard()).selectTab('tasks', '@me');
      return true;
    });
    await until(async () => (await listRows()) >= 30 || null, 10, 800);
    await sleep(1500);
    const firstPage = await listRows();
    await bob.eval(() => { window.app.workspace.getLeavesOfType('orbit-board')[0].view.board.querySelector('.orbit-ui-group[data-group="@waiting"] .orbit-ui-sentinel')?.scrollIntoView({ block: 'end' }); return true; });
    const nextPage = await until(async () => { const count = await listRows(); return count > firstPage ? count : null; }, 10, 800);
    ctx.check('on Related to me the list draws its first group, Waiting for me, in pages of 30 and the rest once its end is in view', firstPage >= 30 && firstPage % 30 === 0 && firstPage < 71 && nextPage > firstPage, { firstPage, nextPage });

    const parent = await request(maint, { operation: 'task.create', values: { title: '关系父任务', assignees: ['maint'] } });
    const related = await request(maint, { operation: 'task.create', values: { title: '关系关联任务', assignees: ['maint'] } });
    const created = parent.ok && related.ok ? await request(maint, { operation: 'task.create', values: { title: '关系主任务', assignees: ['maint'], parentId: parent.value.id,
      related: [related.value.id], children: [{ title: '新子任务一' }, { title: '新子任务二' }] } }) : { ok: false, error: parent.error || related.error };
    ctx.check('task.create accepts parentId, related and children', created.ok, created.error);
    const expected = task => task && task.parentId === parent.value?.id && task.related.includes(related.value?.id) && task.children.join('|') === '新子任务一|新子任务二';
    const onMaint = await until(async () => { const task = await taskByTitle(maint, '关系主任务'); return expected(task) ? task : null; });
    ctx.check('maint: the task has its parent, related task and both subtasks', Boolean(onMaint), onMaint || await taskByTitle(maint, '关系主任务'));
    await syncNow(maint); await syncNow(bob);
    const onBob = await until(async () => { const task = await taskByTitle(bob, '关系主任务'); return expected(task) ? task : null; }, 10, 1500);
    ctx.check('bob1: the same relations after one sync', Boolean(onBob), onBob || await taskByTitle(bob, '关系主任务'));

    const moved = onMaint?.id || created.value?.id;
    const saved = await maint.eval(async id => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
      view.selectTab('tasks', ''); view.setLayout('whiteboard');
      view.wbMove(id, 800, 400);
      return { saved: await view.wbSave(), unsupported: view.wb.unsupported, bar: Boolean(view.wbBar?.querySelector('[data-focus-key="wb-fit"]')) && !view.wbBar.hidden };
    }, moved);
    ctx.check('the whiteboard saves the move through board.layout.set', saved.saved === true && !saved.unsupported, saved);
    ctx.check('the whiteboard\'s controls sit in the header\'s second row', saved.bar, saved);
    let files = [];
    try { files = (await readdir(diskPath(ctx.device('maint'), BOARDS))).filter(name => name.endsWith('.jsonl')); } catch { files = []; }
    const own = files.find(name => name.startsWith('maint--'));
    const content = own ? await readDisk(ctx.device('maint'), `${BOARDS}/${own}`) : '';
    ctx.check('maint wrote its own positions file under state/boards/default', Boolean(own), files);
    ctx.check('the file holds the moved task at x 800, y 400', (content || '').split('\n').some(line => { try { const node = JSON.parse(line); return node.id === moved && node.x === 800 && node.y === 400; } catch { return false; } }), content);
    await ctx.shot(maint, 'whiteboard');
    await syncNow(maint); await syncNow(bob);
    const seen = await until(async () => {
      const result = await request(bob, { operation: 'board.layout.get' });
      const node = result.ok ? (result.value?.nodes || []).find(item => item.id === moved) : null;
      return node && node.x === 800 && node.y === 400 ? node : null;
    }, 10, 1500);
    ctx.check('bob1 sees the position after a sync', Boolean(seen), seen);

    const a = await request(maint, { operation: 'task.create', values: { title: '连线甲', assignees: ['maint'] } });
    const b = await request(maint, { operation: 'task.create', values: { title: '连线乙', assignees: ['maint'] } });
    ctx.check('two tasks to connect exist', a.ok && b.ok, a.error || b.error);
    await until(async () => (await taskByTitle(maint, '连线乙')) ? true : null);
    const linked = await maint.eval((from, to) => window.app.workspace.getLeavesOfType('orbit-board')[0].view.connectTasks('parent', from, to), a.value?.id, b.value?.id);
    ctx.check('connecting 连线甲 → 连线乙 as subtask succeeds', linked?.ok === true, linked);
    const child = await until(async () => { const task = await taskByTitle(maint, '连线乙'); return task?.parentId === a.value?.id ? task : null; });
    ctx.check('连线乙 now has 连线甲 as its parent', Boolean(child), await taskByTitle(maint, '连线乙'));
    const refused = await maint.eval((from, to) => window.app.workspace.getLeavesOfType('orbit-board')[0].view.connectTasks('parent', from, to), b.value?.id, a.value?.id);
    ctx.check('the edge that would close a cycle is refused with a message', refused?.ok === false && Boolean(refused.error), refused);
    const unchanged = await taskByTitle(maint, '连线甲');
    ctx.check('the refused edge wrote nothing', unchanged?.parentId === '', unchanged);
    const shown = await maint.eval(id => window.app.workspace.getLeavesOfType('orbit-board')[0].view.wb?.errors?.get(id) || '', a.value?.id);
    ctx.check('the refusal is kept for the card that would change', Boolean(shown), shown);
    await ctx.shot(maint, 'edges');

    await writeNote(maint, ROSTER, ['| 账号 | 角色 |', '| --- | --- |', '| `maint` | 维护者 |', '| `bob` | 成员 |', '| `alice` | 成员 |', '| `carol` | 成员 |', ''].join('\n'));
    const roster = await maint.eval(async path => {
      const api = window.app.plugins.plugins['orbit-identity'].api;
      try { await api.workspace.configure({ rosterSource: path }); return api.getMembers().map(member => member.id); } catch (error) { return { error: String(error?.message || error) }; }
    }, ROSTER);
    ctx.check('the roster names four members', Array.isArray(roster) && ['maint', 'bob', 'alice', 'carol'].every(login => roster.includes(login)), roster);
    const STATUSES = ['backlog', 'todo', 'in-progress', 'in-review', 'done'], PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'];
    const PEOPLE = [['maint'], ['bob'], ['alice'], ['carol'], ['maint', 'alice'], ['bob', 'carol']];
    const LABELS = [['设计'], ['同步', '缺陷'], [], ['文档'], ['设计', '界面', '体验'], ['性能']], PROJECTS = ['Orbit Tools', 'TeamHub', '官网', ''];
    const TITLES = ['重新设计看板的列表视图', '同步提交时检查编辑权限', '整理新手指南第二版', '修复移动端标签页闪烁', '白板增加对齐线', '决策页显示投票进度', '提及页按文档分组',
      '审阅流程增加二次确认', '优化大仓库的扫描速度', '通知中心合并重复提醒', '成员资料页增加负责领域', '任务导出到白板快照'];
    const seeded = [];
    let fallbacks = 0;
    for (let i = 0; i < 60; i++) {
      const values = { title: `${TITLES[i % 12]} ${Math.floor(i / 12) + 1}`, status: STATUSES[i % 5], priority: PRIORITIES[(i + Math.floor(i / 5)) % 5],
        assignees: PEOPLE[i % 6], labels: LABELS[i % 6], ...(PROJECTS[i % 4] ? { project: PROJECTS[i % 4] } : {}),
        ...(i % 4 === 3 ? {} : { due: day((i % 9) - 3) }), ...((i % 10 === 9 || i % 20 === 8) ? { parentId: seeded[i - 3] } : {}) };
      let made = await request(maint, { operation: 'task.create', values });
      if (!made.ok) { fallbacks++; ctx.note(`seed task ${i + 1} for ${values.assignees.join(', ')} failed (${made.error}); created for maint instead`); made = await request(maint, { operation: 'task.create', values: { ...values, assignees: ['maint'] } }); }
      if (!made.ok) { ctx.check(`seed task ${i + 1}`, false, made.error); break; }
      seeded.push(made.value.id);
    }
    const listedSeed = await until(async () => (await maint.eval(ids => { const api = window.app.plugins.plugins['orbit-identity'].api; return ids.every(id => api.get('task', id)); }, seeded)) || null, 20, 1000);
    ctx.check('60 tasks were seeded over five statuses and four members', seeded.length === 60 && Boolean(listedSeed) && fallbacks === 0, { seeded: seeded.length, fallbacks });
    const votes = await maint.eval(async () => {
      const api = window.app.plugins.plugins['orbit-decisions']?.api, day = offset => { const date = new Date(); date.setDate(date.getDate() + offset); return date.toISOString().slice(0, 10); };
      if (typeof api?.request !== 'function') return ['no request API'];
      const made = [];
      for (const [title, start] of [['0.1.0 是否默认使用列表布局', true], ['看板的默认分组', true], ['下一轮重点：移动端', false]]) {
        try { made.push((await api.request({ operation: 'decision.create', values: { title, options: ['同意', '不同意', '再讨论'], closesAt: day(5), priority: 'high' }, start })).decision?.id || 'no id'); }
        catch (error) { made.push(String(error?.message || error)); }
      }
      return made;
    });
    ctx.note(`votes seeded: ${JSON.stringify(votes)}`);
    const topics = [['task', seeded[0], '@bob 列表的列宽请再看一下，标签列有点挤。'], ['task', seeded[7], '这一条我来跟进，周五前给出方案。'], ['decision', votes[0], '我倾向于默认用列表，看板留给按状态拖动的场景。']];
    for (const [kind, id, text] of topics) {
      const guard = await maint.eval((kind, id) => { const record = window.app.plugins.plugins['orbit-identity'].api.get(kind, id); return record ? { heads: record.heads, hash: record.source?.documentHash } : null; }, kind, id);
      const said = guard ? await request(maint, { operation: 'comment.add', topicKind: kind, topicId: id, text, expectedTopicHeads: guard.heads, ...(guard.hash ? { expectedSourceHash: guard.hash } : {}) }) : { ok: false, error: 'no topic' };
      ctx.note(`discussion on ${kind} seeded: ${said.ok ? 'ok' : said.error}`);
    }
    for (const [name, state, reviewers, author, round] of [['列表视图调研', 'pending', ['maint'], 'bob', 1], ['看板交互审计', 'changes-requested', ['maint', 'alice'], 'carol', 2], ['筛选器命名建议', 'approved', ['maint'], 'alice', 1]]) {
      await writeNote(maint, `产品与研发/看板测试/${name}.md`, ['---', 'origin: agent', `Author: [${author}]`, `orbit_owner: ${author}`, `orbit_reviewers: [${reviewers.join(', ')}]`,
        `status: ${state === 'approved' ? 'done' : 'review'}`, `orbit_review: ${state}`, `orbit_review_round: ${round}`, '---', '', `${name}的正文。`, ''].join('\n'));
    }

    await size(maint, 1200);
    await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.selectTab('tasks', ''); view.setGroup('status'); return true; });
    const shapes = { list: '.orbit-board-rows.is-list .orbit-board-task-row', table: '.orbit-board-rows.is-table .orbit-ui-thead', board: '.orbit-board-lane .orbit-board-card', whiteboard: '.orbit-board-wb-viewport' };
    const layouts = {};
    for (const [id, selector] of Object.entries(shapes)) {
      layouts[id] = await maint.eval(async (id, selector) => {
        const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
        view.contentEl.querySelector(`.orbit-board-bar [data-layout="${id}"]`)?.click();
        await new Promise(resolve => setTimeout(resolve, 400));
        const stored = window.app.loadLocalStorage(`orbit-board-view:${view.plugin.provider().getActor()}`);
        return { drawn: Boolean(view.board.querySelector(selector)), stored: stored?.tabs?.tasks?.layout, checked: view.contentEl.querySelector(`.orbit-board-bar [data-layout="${id}"]`)?.getAttribute('aria-checked') };
      }, id, selector);
    }
    ctx.check('the layout switch draws list, table, board and whiteboard', Object.values(layouts).every(item => item.drawn && item.checked === 'true'), layouts);
    ctx.check('each layout choice is kept in this device\'s local storage', Object.entries(layouts).every(([id, item]) => item.stored === id), layouts);
    await call(maint, 'setLayout', 'table');
    const reopen = () => maint.eval(async () => {
      for (const leaf of window.app.workspace.getLeavesOfType('orbit-board')) leaf.detach();
      for (let i = 0; i < 40 && !window.app.workspace.getMostRecentLeaf(); i++) await new Promise(r => setTimeout(r, 25));
      const view = await window.app.plugins.plugins['orbit-board'].openBoard();
      view.selectTab('tasks', '');
      return Boolean(view);
    });
    await reopen();
    const reopened = await until(() => maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view; return view?.board?.querySelector('.orbit-board-rows.is-table .orbit-board-task-row') ? { layout: view.layout } : null; }), 10, 800);
    ctx.check('a reopened Board comes back in the chosen layout', reopened?.layout === 'table', reopened);
    await size(maint, 1200);

    await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.setLayout('list'); view.setGroup('status'); view.setSort('tasks', 'created'); return true; });
    const target = await taskByTitle(maint, '提及页按文档分组 1');
    const marked = await maint.eval(id => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, all = [...view.board.querySelectorAll('.orbit-board-task-row')];
      const row = all.find(node => node.dataset.taskId === id), other = all.find(node => node.dataset.taskId !== id && node.closest('.orbit-ui-group')?.dataset.key === 'todo');
      const list = view.board.querySelector('.orbit-board-rows');
      if (list) list.e2eMark = true;
      if (row) row.e2eMark = true;
      if (other) other.e2eMark = true;
      return { row: Boolean(row), other: other?.dataset.taskId || '', priority: row?.dataset.priority, group: row?.closest('.orbit-ui-group')?.dataset.key };
    }, target?.id);
    ctx.check('the task to edit is drawn in To do', marked.row && marked.group === 'todo', marked);
    const rowState = () => maint.eval((id, other) => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, all = [...view.board.querySelectorAll('.orbit-board-task-row')];
      const row = all.find(node => node.dataset.taskId === id);
      return { list: view.board.querySelector('.orbit-board-rows')?.e2eMark === true, row: row?.e2eMark === true, other: all.find(node => node.dataset.taskId === other)?.e2eMark === true,
        priority: row?.dataset.priority, status: row?.dataset.status, group: row?.closest('.orbit-ui-group')?.dataset.key, due: row?.querySelector('.is-due')?.textContent || '',
        people: row?.querySelectorAll('.is-assignees .orbit-ui-avatars > *').length || 0 };
    }, target?.id, marked.other);
    await editor(maint, target?.id, 'priority');
    const priorityPick = await choose(maint, null, ['紧急']);
    const afterPriority = await until(async () => { const task = await fields(maint, target?.id), row = await rowState(); return task?.priority === 'urgent' && row.priority === 'urgent' ? { task, row } : null; }, 10, 800);
    ctx.check('priority set in place writes the task, and the same row shows it without a full redraw', priorityPick.ok && afterPriority?.row.list && afterPriority.row.row && afterPriority.row.other, { priorityPick, afterPriority });
    await editor(maint, target?.id, 'due');
    const duePick = await choose(maint, null, ['明天']);
    const afterDue = await until(async () => { const task = await fields(maint, target?.id), row = await rowState(); return task?.due === day(1) && row.due.includes('明天') ? { task, row } : null; }, 10, 800);
    ctx.check('a due date set in place (date picker) writes the task and updates the same row', duePick.ok && afterDue?.row.list && afterDue.row.row, { duePick, afterDue });
    await editor(maint, target?.id, 'assignees');
    const assigneePick = await choose(maint, null, ['carol']);
    await ctx.shot(maint, 'list-assignee-popover');
    await dismiss(maint);
    const afterAssignee = await until(async () => { const task = await fields(maint, target?.id), row = await rowState(); return task?.assignees.includes('carol') && task.assignees.includes('maint') && row.people === 2 ? { task, row } : null; }, 10, 800);
    ctx.check('an assignee added in place joins the task, and the same row shows both people', assigneePick.ok && afterAssignee?.row.list && afterAssignee.row.row, { assigneePick, afterAssignee });
    await editor(maint, target?.id, 'status');
    const statusPick = await choose(maint, null, ['进行中']);
    const afterStatus = await until(async () => { const task = await fields(maint, target?.id), row = await rowState(); return task?.status === 'in-progress' && row.group === 'in-progress' ? { task, row } : null; }, 10, 800);
    ctx.check('a status set in place writes the task; the row moves to its group while the list and other rows stay', statusPick.ok && afterStatus?.row.list && afterStatus.row.other, { statusPick, afterStatus });
    await ctx.shot(maint, 'list-edited');

    await call(maint, 'setLayout', 'table');
    const RANKS = { urgent: 4, high: 3, medium: 2, low: 1, none: 0 };
    const order = async () => {
      const ids = (await rows(maint)).filter(item => !item.depth).map(item => item.id);
      return maint.eval(ids => ids.map(id => { const task = window.app.plugins.plugins['orbit-identity'].api.get('task', id); return { due: task?.values.due || '', priority: task?.values.priority || 'none' }; }), ids);
    };
    const sorted = (list, key, dir) => {
      const has = item => key === 'due' ? Boolean(item.due) : item.priority !== 'none', value = item => key === 'due' ? item.due : RANKS[item.priority];
      const known = list.filter(has), lastOk = list.slice(known.length).every(item => !has(item));
      return list.length > 5 && lastOk && known.every((item, i) => i === 0 || (dir === 'asc' ? value(known[i - 1]) <= value(item) : value(known[i - 1]) >= value(item)));
    };
    const header = column => maint.eval(async column => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
      view.board.querySelector(`.orbit-ui-thead .is-${column}`)?.click();
      await new Promise(resolve => setTimeout(resolve, 400));
      return view.board.querySelector(`.orbit-ui-thead .is-${column}`)?.getAttribute('aria-sort') || '';
    }, column);
    const dueAsc = await header('due'), dueAscOk = sorted(await order(), 'due', 'asc');
    await ctx.shot(maint, 'table-due-ascending');
    const dueDesc = await header('due'), dueDescOk = sorted(await order(), 'due', 'desc');
    ctx.check('sorting by due date works both ways, tasks without one last', dueAsc === 'ascending' && dueAscOk && dueDesc === 'descending' && dueDescOk, { dueAsc, dueAscOk, dueDesc, dueDescOk });
    const prioDesc = await header('priority'), prioDescOk = sorted(await order(), 'priority', 'desc');
    const prioAsc = await header('priority'), prioAscOk = sorted(await order(), 'priority', 'asc');
    ctx.check('sorting by priority works both ways, tasks without one last', prioDesc === 'descending' && prioDescOk && prioAsc === 'ascending' && prioAscOk, { prioDesc, prioDescOk, prioAsc, prioAscOk });

    await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.setLayout('list'); view.setSort('tasks', 'created', 'desc'); return true; });
    const grouping = await choose(maint, 'display', ['group', 'group:assignee']);
    await dismiss(maint);
    const byMember = await maint.eval(() => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, api = view.plugin.provider();
      const groups = [...view.board.querySelectorAll('.orbit-ui-group')].map(group => group.dataset.key);
      const wrong = [...view.board.querySelectorAll('.orbit-board-task-row')].filter(row => {
        const key = row.closest('.orbit-ui-group')?.dataset.key ?? '', task = api.get('task', row.dataset.taskId), people = task?.assignees || [task?.values.assignee].filter(Boolean);
        return key.startsWith('@') ? false : key ? !people.includes(key) : people.length > 0;
      }).map(row => row.dataset.taskId);
      return { groupBy: view.state.groupBy, groups, wrong };
    });
    ctx.check('grouping by assignee shows a group per member and puts each row under the members it names', grouping.ok && byMember.groupBy === 'assignee'
      && ['maint', 'bob', 'alice', 'carol'].every(login => byMember.groups.includes(login)) && !byMember.wrong.length, { grouping, byMember });
    await ctx.shot(maint, 'list-by-assignee');
    await call(maint, 'setGroup', 'status');

    const filtering = await choose(maint, 'filter', ['状态', '进行中', '状态', '优先级', '高']);
    await dismiss(maint);
    const two = await maint.eval(() => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, api = view.plugin.provider();
      const values = [...view.board.querySelectorAll('.orbit-board-task-row')].map(row => api.get('task', row.dataset.taskId)?.values);
      return { chips: [...view.contentEl.querySelectorAll('.orbit-board-chips .orbit-ui-filter-chip')].map(chip => chip.dataset.field), rows: values.length,
        match: values.every(value => value?.status === 'in-progress' && value.priority === 'high'), label: view.contentEl.querySelector('[data-action="filter"] .orbit-ui-btn-label')?.textContent };
    });
    ctx.check('two filters show two chips and keep only matching rows', filtering.ok && two.chips.join() === 'status,priority' && two.rows > 0 && two.match, { filtering, two });
    await ctx.shot(maint, 'list-two-filters');
    const one = await maint.eval(async () => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, api = view.plugin.provider();
      view.contentEl.querySelector('.orbit-board-chips .orbit-ui-filter-chip[data-field="priority"] .orbit-ui-filter-chip-remove')?.click();
      await new Promise(resolve => setTimeout(resolve, 400));
      const values = [...view.board.querySelectorAll('.orbit-board-task-row')].map(row => api.get('task', row.dataset.taskId)?.values);
      return { chips: [...view.contentEl.querySelectorAll('.orbit-board-chips .orbit-ui-filter-chip')].map(chip => chip.dataset.field), rows: values.length,
        status: values.every(value => value?.status === 'in-progress'), priorities: [...new Set(values.map(value => value?.priority || 'none'))] };
    });
    ctx.check('removing the priority chip keeps the status filter only', one.chips.join() === 'status' && one.status && one.priorities.length > 1, one);
    await call(maint, 'clearFilters');

    const projectCells = () => maint.eval(() => { const board = window.app.workspace.getLeavesOfType('orbit-board')[0].view.board; return { cells: board.querySelectorAll('.orbit-board-task-row .is-project').length, rows: board.querySelectorAll('.orbit-board-task-row').length }; });
    const hide = await choose(maint, 'display', ['field:project']); await dismiss(maint);
    const hidden = await projectCells();
    const show = await choose(maint, 'display', ['field:project']); await dismiss(maint);
    const back = await projectCells();
    ctx.check('the Project column hides and comes back', hide.ok && show.ok && hidden.cells === 0 && hidden.rows > 0 && back.cells === back.rows && back.rows > 0, { hide, show, hidden, back });

    const folded = await maint.eval(async () => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, group = view.board.querySelector('.orbit-ui-group[data-key="done"]');
      group?.querySelector('.orbit-ui-group-toggle')?.click();
      await new Promise(resolve => setTimeout(resolve, 300));
      return Boolean(group) && !group.classList.contains('is-open');
    });
    await reopen();
    const stillFolded = await until(() => maint.eval(() => {
      const group = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view?.board?.querySelector('.orbit-ui-group[data-key="done"]');
      return group ? { open: group.classList.contains('is-open'), expanded: group.querySelector('.orbit-ui-group-toggle')?.getAttribute('aria-expanded') } : null;
    }), 10, 800);
    ctx.check('a folded group is still folded after the Board is reopened', folded && stillFolded && !stillFolded.open && stillFolded.expanded === 'false', { folded, stillFolded });
    await maint.eval(() => { window.app.workspace.getLeavesOfType('orbit-board')[0].view.board.querySelector('.orbit-ui-group[data-key="done"] .orbit-ui-group-toggle')?.click(); return true; });
    ctx.check('the device\'s choices left data.json unchanged on maint', (await readDisk(ctx.device('maint'), DATA)) === maintData);

    const header600 = await size(maint, 600);
    await frames(maint); await sleep(300);
    const narrow = await maint.eval(() => {
      const bar = window.app.workspace.getLeavesOfType('orbit-board')[0].view.contentEl.querySelector('.orbit-board-bar'), box = bar.getBoundingClientRect();
      const shown = [...bar.querySelectorAll(':scope > * > *')].filter(node => node.getClientRects().length);
      const more = bar.querySelector('.orbit-ui-toolbar-more');
      return { height: Math.round(box.height), overflow: bar.scrollWidth - bar.clientWidth, outside: shown.filter(node => { const rect = node.getBoundingClientRect(); return rect.right > box.right + 1 || rect.top < box.top - 1 || rect.bottom > box.bottom + 1; }).length,
        folded: [...bar.querySelectorAll('.is-folded')].map(node => node.dataset.action || node.getAttribute('aria-label') || node.className), more: Boolean(more) && !more.hidden };
    });
    ctx.check('at 600 px the header is one 36 px row, nothing spills out, and controls fold into More', narrow.height === 36 && narrow.overflow <= 0 && !narrow.outside && narrow.folded.length > 0 && narrow.more, { width: header600, ...narrow });
    await ctx.shot(maint, 'header-600');
    const moreMenu = await maint.eval(async () => {
      const more = window.app.workspace.getLeavesOfType('orbit-board')[0].view.contentEl.querySelector('.orbit-board-bar .orbit-ui-toolbar-more');
      more?.click(); await new Promise(resolve => setTimeout(resolve, 300));
      return [...document.querySelectorAll('.orbit-ui-popover .orbit-ui-pop-label')].map(node => node.textContent);
    });
    await ctx.shot(maint, 'header-600-more');
    await dismiss(maint);
    ctx.check('More lists the folded controls', moreMenu.length > 0, moreMenu);
    await size(maint, 1200);

    const labelWidth = () => maint.eval(() => Math.round(window.app.workspace.getLeavesOfType('orbit-board')[0].view.contentEl.querySelector('[data-action="display"] .orbit-ui-btn-label').getBoundingClientRect().width));
    const spot = await maint.eval(() => { document.activeElement?.blur?.(); const box = window.app.workspace.getLeavesOfType('orbit-board')[0].view.contentEl.querySelector('[data-action="display"]').getBoundingClientRect(); return { x: Math.round(box.left + 12), y: Math.round(box.top + box.height / 2) }; });
    await pointer(maint, { x: 5, y: 880 }); await sleep(700);
    const rest = await labelWidth();
    await pointer(maint, spot); await sleep(700);
    const hovered = await labelWidth();
    await ctx.shot(maint, 'display-hovered');
    await pointer(maint, { x: 5, y: 880 }); await sleep(900);
    const after = await labelWidth();
    ctx.check('Display shows its label while hovered and folds it back', rest === 0 && hovered > 10 && after === 0, { rest, hovered, after });

    const views = [['tasks', 'list'], ['tasks', 'table'], ['tasks', 'board'], ['tasks', 'whiteboard'], ['mentions'], ['reviews'], ['decisions'], ['posts']];
    for (const dark of [false, true]) {
      await theme(maint, dark);
      for (const width of [1200, 600]) {
        await size(maint, width);
        const heights = [];
        for (const [tab, layout] of views) {
          await maint.eval(async (tab, layout) => {
            const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
            view.selectTab(tab, '');
            if (layout) view.setLayout(layout);
            await new Promise(resolve => setTimeout(resolve, 300));
            for (const group of [...view.board.querySelectorAll('.orbit-ui-group:not(.is-open)')].slice(0, 2)) group.querySelector('.orbit-ui-group-toggle')?.click();
            if (layout === 'whiteboard') view.wbFit?.();
            view.board.scrollTop = 0;
            await new Promise(resolve => setTimeout(resolve, 300));
            return true;
          }, tab, layout);
          await pointer(maint, { x: 5, y: 880 });
          await frames(maint);
          heights.push(await maint.eval(() => Math.round(window.app.workspace.getLeavesOfType('orbit-board')[0].view.contentEl.querySelector('.orbit-board-bar').getBoundingClientRect().height)));
          await ctx.shot(maint, `${dark ? 'dark' : 'light'}-${width}-${tab}${layout ? `-${layout}` : ''}`);
        }
        ctx.check(`${dark ? 'dark' : 'light'} at ${width} px: the header is one 36 px row on every tab`, heights.every(height => height === 36), heights);
      }
    }
    await theme(maint, false); await size(maint, 1200);
    await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.selectTab('tasks', ''); view.setLayout('list'); return true; });
    await choose(maint, 'display', []); await ctx.shot(maint, 'display-popover');
    const displayFit = await maint.eval(() => { const panel = document.querySelector('.orbit-ui-popover'); return panel ? { height: Math.round(panel.getBoundingClientRect().height), overflow: panel.scrollHeight - panel.clientHeight, window: window.innerHeight } : null; });
    ctx.check('Display fits in a 900 px window without scrolling', Boolean(displayFit) && displayFit.overflow <= 0, displayFit);
    await choose(maint, null, ['sort']); await ctx.shot(maint, 'display-sort-choices'); await dismiss(maint);
    await choose(maint, 'filter', []); await ctx.shot(maint, 'filter-popover'); await dismiss(maint);

    await maint.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    const tasksBefore = await maint.eval(() => window.app.plugins.plugins['orbit-identity'].api.list('task').length);
    const reach = await maint.eval(async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      window.app.commands.executeCommandById('orbit-board:new-task');
      let modal = null;
      for (let i = 0; i < 40 && !modal; i++) { await wait(100); modal = document.querySelector('.modal.orbit-board-dialog .orbit-board-task-editor')?.closest('.modal') || null; }
      if (!modal) return { open: false, containers: document.querySelectorAll('.modal-container').length };
      await wait(400);
      const body = modal.querySelector('.modal-content'), footer = modal.querySelector('.orbit-ui-modal-footer'), box = modal.getBoundingClientRect();
      const measure = async () => {
        const fields = [];
        for (const node of [...modal.querySelectorAll('[data-field]')].filter(item => item.getClientRects().length && !item.parentElement?.closest('details:not([open])'))) {
          node.scrollIntoView({ block: 'nearest' }); await wait(80);
          const field = node.getBoundingClientRect(), view = body.getBoundingClientRect(), floor = Math.min(view.bottom, footer?.getBoundingClientRect().top ?? view.bottom);
          const inReach = field.top >= view.top - 1 && Math.min(field.bottom, field.top + 24) <= floor + 1;
          fields.push({ field: node.dataset.field, reach: inReach, ...(inReach ? {} : { top: Math.round(field.top), bottom: Math.round(field.bottom), floor: Math.round(floor), body: [Math.round(view.top), Math.round(view.bottom)],
            scroll: [Math.round(body.scrollTop), body.scrollHeight - body.clientHeight] }) });
        }
        return fields;
      };
      const closed = await measure(), more = modal.querySelector('details[data-field="more"]');
      more?.querySelector(':scope > summary')?.click(); await wait(300);
      const opened = more?.open ? (await measure()).filter(item => !closed.some(seen => seen.field === item.field)) : [];
      body.scrollTop = 0; await wait(80);
      const primary = footer?.querySelector('button.mod-primary')?.getBoundingClientRect();
      return { open: true, window: window.innerHeight, dialog: [Math.round(box.top), Math.round(box.bottom)], scrolls: body.scrollHeight > body.clientHeight,
        primary: primary ? Math.round(primary.bottom) : null, fields: closed, more: { opened: Boolean(more?.open), fields: opened } };
    });
    await ctx.shot(maint, 'new-task-800');
    ctx.check('at 800 px height the New task dialog stays in the window, shows its footer, and every field scrolls into reach above it, also behind 更多字段',
      reach.open && reach.dialog[0] >= 0 && reach.dialog[1] <= reach.window && reach.primary !== null && reach.primary <= reach.window && reach.fields.length >= 3 && reach.fields.every(item => item.reach)
      && reach.more.opened && reach.more.fields.length >= 1 && reach.more.fields.every(item => item.reach), reach);
    const cancelled = await clickElement(maint, '.modal.orbit-board-dialog .orbit-ui-modal-footer button.mod-quiet');
    await sleep(600);
    const closed = await maint.eval(() => ({ dialog: Boolean(document.querySelector('.modal.orbit-board-dialog')), tasks: window.app.plugins.plugins['orbit-identity'].api.list('task').length }));
    ctx.check('Cancel closes it and creates no task', cancelled && !closed.dialog && closed.tasks === tasksBefore, { cancelled, ...closed, before: tasksBefore });
    if (closed.dialog) await maint.eval(() => { document.querySelectorAll('.modal.orbit-board-dialog').forEach(node => node.closest('.modal-container')?.querySelector('.modal-close-button')?.click()); return true; });

    {
      await size(maint, 1200);
      const wanted = id => maint.eval(id => {
        const record = window.app.plugins.plugins['orbit-identity'].api.get('task', id);
        return record ? { status: record.values.status, priority: record.values.priority || 'none', project: record.values.project || '', parentId: record.values.parentId || '',
          assignees: [...(record.assignees || [record.values.assignee].filter(Boolean))].sort() } : null;
      }, id);
      const steps = list => maint.eval(async list => {
        const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
        for (const [name, ...args] of list) view[name](...args);
        await new Promise(resolve => setTimeout(resolve, 500));
        return true;
      }, list);
      const deviceView = () => maint.eval(() => window.app.loadLocalStorage(`orbit-board-view:${window.app.plugins.plugins['orbit-identity'].api.getActor()}`) || {});
      const drag = (id, at) => maint.eval(async (id, at) => {
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
        const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
        view.showStatus('');
        const items = () => [...view.board.querySelectorAll('.orbit-board-task-row, .orbit-board-card')];
        const source = items().find(node => node.dataset.taskId === id);
        if (!source) return { error: 'not drawn' };
        source.scrollIntoView({ block: 'nearest' });
        let target = null, x = 0, y = 0;
        if (at.onto || at.before) {
          target = items().find(node => node.dataset.taskId === (at.onto || at.before) && node !== source);
          if (!target) return { error: 'no target' };
          target.scrollIntoView({ block: 'nearest' });
          const box = target.getBoundingClientRect();
          x = box.left + Math.min(60, box.width / 2); y = at.onto ? box.top + box.height / 2 : box.top + 2;
        } else {
          const group = [...view.board.querySelectorAll('.orbit-ui-group, .orbit-board-lane')].find(node => node.dataset.group === at.group);
          if (!group) return { error: `no group ${at.group}` };
          target = group.querySelector('.orbit-ui-group-inner, .orbit-board-lane-body') || group;
          const last = [...target.children].filter(node => node.dataset?.taskId).at(-1);
          last?.scrollIntoView({ block: 'nearest' });
          const box = target.getBoundingClientRect();
          x = box.left + 40; y = (last ? last.getBoundingClientRect().bottom : box.top) + 3;
        }
        const data = new DataTransfer(), from = source.closest('.orbit-ui-group, .orbit-board-lane')?.dataset.group ?? null;
        const fire = (node, type) => node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: data }));
        const draggable = source.draggable, started = fire(source, 'dragstart');
        fire(target, 'dragover'); fire(target, 'drop'); fire(source, 'dragend');
        await wait(1500);
        return { draggable, started, from, status: view.statusLine.hidden ? '' : view.statusText.textContent, tone: view.statusLine.hidden ? '' : view.statusLine.dataset.tone || '' };
      }, id, at);
      const unchanged = (before, after) => Boolean(before && after) && ['status', 'priority', 'project'].every(key => before[key] === after[key]) && before.assignees.join() === after.assignees.join();

      await steps([['selectTab', 'tasks', ''], ['clearFilters'], ['setLayout', 'list'], ['setGroup', 'status'], ['setSort', 'tasks', 'created', 'desc'], ['setLayout', 'table']]);
      const tableIds = (await rows(maint)).filter(item => !item.depth && seeded.includes(item.id)).map(item => item.id);
      const [rowA, rowB] = [tableIds[3], tableIds[0]], tableBefore = await wanted(rowA);
      const underStatus = await drag(rowA, { before: rowB }), afterStatusDrop = await wanted(rowA);
      await steps([['setGroup', 'priority']]);
      const underPriority = await drag(rowA, { before: rowB }), afterPriorityDrop = await wanted(rowA);
      const altDown = await maint.eval(async id => {
        const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
        view.showStatus('');
        const row = [...view.board.querySelectorAll('.orbit-board-task-row')].find(node => node.dataset.taskId === id);
        if (!row) return { error: 'not drawn' };
        row.focus(); row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 1500));
        return { status: view.statusLine.hidden ? '' : view.statusText.textContent, tone: view.statusLine.hidden ? '' : view.statusLine.dataset.tone || '' };
      }, rowA);
      const afterAlt = await wanted(rowA);
      ctx.check('in the table a drag and Alt+↓ reorder without an error and change no field, under status and under priority grouping',
        [underStatus, underPriority, altDown].every(result => !result.error && result.tone !== 'error') && underStatus.started && unchanged(tableBefore, afterStatusDrop) && unchanged(tableBefore, afterPriorityDrop) && unchanged(tableBefore, afterAlt),
        { underStatus, underPriority, altDown, tableBefore, afterStatusDrop, afterPriorityDrop, afterAlt });

      const moving = await maint.eval(ids => {
        const api = window.app.plugins.plugins['orbit-identity'].api;
        const found = ids.map(id => api.get('task', id)).find(record => record && !record.values.parentId && (record.values.priority || 'none') === 'low' && record.values.project
          && ['todo', 'backlog', 'in-progress'].includes(record.values.status) && (record.assignees || []).length === 1);
        return found?.id || '';
      }, seeded);
      const groupDrops = [];
      const dropInto = async (layout, groupBy, group, expect) => {
        await steps([['selectTab', 'tasks', ''], ['setLayout', layout], ['setGroup', groupBy]]);
        const result = await drag(moving, { group }), value = await wanted(moving);
        groupDrops.push({ layout, groupBy, group, ok: !result.error && result.tone !== 'error' && expect(value), result, value });
      };
      await dropInto('list', 'priority', 'high', value => value.priority === 'high');
      await dropInto('list', 'priority', 'none', value => value.priority === 'none');
      const projectNow = (await wanted(moving))?.project, otherProject = projectNow === '官网' ? 'TeamHub' : '官网';
      await dropInto('list', 'project', otherProject, value => value.project === otherProject);
      await dropInto('list', 'project', '', value => value.project === '');
      await dropInto('list', 'status', 'in-review', value => value.status === 'in-review');
      const memberNow = (await wanted(moving))?.assignees[0], otherMember = memberNow === 'carol' ? 'alice' : 'carol';
      await dropInto('list', 'assignee', otherMember, value => value.assignees.join() === otherMember);
      await dropInto('board', 'priority', 'medium', value => value.priority === 'medium');
      ctx.check('in the list and the board a drop into a group sets status, assignee, priority or project to that group\'s value, and the empty group clears it',
        Boolean(moving) && groupDrops.length === 7 && groupDrops.every(item => item.ok), { moving, groupDrops });
      await steps([['setLayout', 'list'], ['setGroup', 'status']]);

      await writeNote(maint, '产品与研发/看板测试/行内待办.md', ['---', 'orbit_owner: maint', '---', '', '- [ ] @maint 行内待办拖动测试', ''].join('\n'));
      const inlineId = await until(() => maint.eval(() => window.app.plugins.plugins['orbit-identity'].api.list('task').find(record => record.source && !record.source.managed && !record.source.documentTask
        && String(record.values.title || '').includes('行内待办拖动测试'))?.id || null), 20, 1000);
      const holder = await request(maint, { operation: 'task.create', values: { title: '行内待办的子任务', assignees: ['maint'] } });
      await until(async () => (await wanted(holder.value?.id)) || null, 10, 800);
      await steps([['selectTab', 'tasks', ''], ['setLayout', 'list'], ['setGroup', 'status'], ['setSearch', '行内待办'], ['renderData']]);
      await until(() => maint.eval(ids => ids.every(id => [...window.app.workspace.getLeavesOfType('orbit-board')[0].view.board.querySelectorAll('.orbit-board-task-row')].some(node => node.dataset.taskId === id)) || null, [inlineId, holder.value?.id]), 10, 800);
      const inlineDrag = await drag(inlineId, { before: holder.value?.id }), inlineAfter = await wanted(inlineId);
      await steps([['setLayout', 'board']]);
      const inlineCard = await maint.eval(id => [...window.app.workspace.getLeavesOfType('orbit-board')[0].view.board.querySelectorAll('.orbit-board-card')].find(node => node.dataset.taskId === id)?.draggable ?? null, inlineId);
      await steps([['setLayout', 'list']]);
      ctx.check('an inline to-do cannot be dragged: neither its row nor its card is draggable, and a drag of it starts nothing and reports nothing',
        Boolean(inlineId) && inlineDrag.draggable === false && inlineDrag.started === false && !inlineDrag.status && inlineAfter?.status === 'todo' && inlineCard === false, { inlineId, inlineDrag, inlineAfter, inlineCard });
      const onto = await drag(holder.value?.id, { onto: inlineId }), nested = await until(async () => { const value = await wanted(holder.value?.id); return value?.parentId === inlineId ? value : null; }, 6, 800);
      ctx.check('a task dropped onto an inline to-do becomes its subtask', Boolean(nested) && onto.tone !== 'error', { onto, nested: nested || await wanted(holder.value?.id) });
      await steps([['setSearch', ''], ['renderData']]);

      const clickComment = async (tab, selector) => {
        await steps([['selectTab', tab, '']]);
        const opened = await maint.eval(async selector => {
          const wait = ms => new Promise(resolve => setTimeout(resolve, ms)), view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
          for (const group of [...view.board.querySelectorAll('.orbit-ui-group:not(.is-open)')]) group.querySelector('.orbit-ui-group-toggle')?.click();
          await wait(400);
          const row = view.board.querySelector(selector);
          if (!row) return { error: 'no row' };
          const toggle = row.querySelector('.orbit-discussion-toggle');
          if (toggle && toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
          for (let i = 0; i < 30 && !row.querySelector('.orbit-discussion-text'); i++) await wait(100);
          row.querySelector('.orbit-discussion-text')?.scrollIntoView({ block: 'center' });
          return { toggle: Boolean(toggle), text: Boolean(row.querySelector('.orbit-discussion-text')) };
        }, selector);
        const where = () => maint.eval(() => ({ modals: document.querySelectorAll('.modal-container').length, view: window.app.workspace.activeLeaf?.view?.getViewType?.() || '', file: window.app.workspace.getActiveFile()?.path || '' }));
        const before = await where(), clicked = await clickElement(maint, `${selector} .orbit-discussion-text`);
        await sleep(1500);
        const after = await where();
        if (after.modals > before.modals || after.view !== 'orbit-board') {
          await maint.eval(() => { for (const modal of [...(window.app.plugins.plugins['orbit-board'].modals || [])]) modal.close(); return true; });
          for (let i = 0; i < 3 && await maint.eval(() => document.querySelectorAll('.modal-container').length > 0); i++) { await maint.key('Escape', 'Escape', 27); await sleep(300); }
          await maint.eval(async () => { await window.app.plugins.plugins['orbit-board'].openBoard(); return true; });
          await sleep(500);
        }
        return { opened, clicked, before, after };
      };
      const postClick = await clickComment('posts', `.orbit-board-post[data-orbit-topic-id="${seeded[0]}"]`);
      const decisionClick = await clickComment('decisions', `.orbit-board-row[data-orbit-topic-id="${votes[0]}"]`);
      ctx.check('a click on comment text in a thread under a Discussions row or a Decisions row opens nothing and stays on the Board',
        [postClick, decisionClick].every(result => result.opened.text && result.clicked && result.after.modals === result.before.modals && result.after.view === 'orbit-board' && result.after.file === result.before.file),
        { postClick, decisionClick });

      const archived = await maint.eval(async id => {
        const api = window.app.plugins.plugins['orbit-identity'].api, record = api.get('decision', id);
        if (!record) return 'no decision';
        try { await api.archive('decision', id, { expectedHeads: record.heads }); return true; } catch (error) { return String(error?.message || error); }
      }, votes[2]);
      const archivedOpen = () => maint.eval(async () => {
        const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
        view.selectTab('decisions', '');
        await new Promise(resolve => setTimeout(resolve, 600));
        const group = view.board.querySelector('.orbit-ui-group[data-key="decisions:archived"]');
        return group ? group.classList.contains('is-open') : null;
      });
      await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, folded = view.device().tabs.decisions?.folded; if (folded) delete folded['decisions:archived']; view.saveDevice(); return true; });
      const builtIn = await until(async () => { const open = await archivedOpen(); return open === null ? null : { open }; }, 10, 800);
      const teamData = await maint.eval(() => JSON.parse(JSON.stringify(window.app.plugins.plugins['orbit-board'].data || {})));
      await maint.eval(data => { window.app.plugins.plugins['orbit-board'].applyTeamData({ ...data, archivedOpen: true }); return true; }, teamData);
      const teamOpen = await archivedOpen();
      const ownChoice = await maint.eval(async () => {
        const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, states = [];
        for (let i = 0; i < 2; i++) {
          view.board.querySelector('.orbit-ui-group[data-key="decisions:archived"] .orbit-ui-group-toggle')?.click();
          await new Promise(resolve => setTimeout(resolve, 300));
          states.push({ open: Boolean(view.board.querySelector('.orbit-ui-group[data-key="decisions:archived"]')?.classList.contains('is-open')), archivedOpen: view.teamData().archivedOpen });
        }
        return states;
      });
      await maint.eval(data => { window.app.plugins.plugins['orbit-board'].applyTeamData(data); return true; }, teamData);
      ctx.check('the team default archivedOpen opens the Archived decisions where this device chose nothing, and Save as team default writes this device\'s state back',
        archived === true && builtIn?.open === false && teamOpen === true && ownChoice.length === 2 && ownChoice.every(state => state.open === state.archivedOpen), { archived, builtIn, teamOpen, ownChoice });

      const tabState = tab => maint.eval(tab => {
        const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
        return { filters: view.filtersOf(tab), state: tab === 'posts' ? view.opt('state', 'posts') : undefined, scope: view.state.filters.assignee,
          chips: [...view.contentEl.querySelectorAll('.orbit-board-chips .orbit-ui-filter-chip')].map(chip => chip.dataset.field) };
      }, tab);
      await steps([['selectTab', 'tasks', ''], ['setFilter', 'priority', ['high'], 'tasks'], ['renderData']]);
      await maint.eval(async () => { await window.app.plugins.plugins['orbit-board'].openForMember('bob', 'tasks'); await new Promise(resolve => setTimeout(resolve, 600)); return true; });
      const linkVisit = await tabState('tasks'), linkStored = (await deviceView()).tabs?.tasks?.filters || {};
      await steps([['selectTab', 'mentions'], ['selectTab', 'tasks']]);
      const linkBack = await tabState('tasks');
      await steps([['selectTab', 'posts', ''], ['setFilter', 'kind', ['task'], 'posts'], ['setOpt', 'state', 'resolved', 'posts'], ['renderData']]);
      const jumped = await maint.eval(async id => window.app.plugins.plugins['orbit-board'].openThread({ topicKind: 'task', topicId: id }), seeded[0]);
      const threadVisit = await tabState('posts'), threadStored = (await deviceView()).tabs?.posts || {};
      await steps([['selectTab', 'tasks'], ['selectTab', 'posts']]);
      const threadBack = await tabState('posts');
      ctx.check('a member link and a jump to a discussion show what they point at without writing this device\'s filters, which come back when the member leaves the tab',
        linkVisit.scope === 'bob' && !Object.keys(linkVisit.filters).length && (linkStored.priority || []).join() === 'high' && (linkBack.filters.priority || []).join() === 'high' && linkBack.chips.includes('priority')
        && jumped === true && threadVisit.state === 'all' && !Object.keys(threadVisit.filters).length && (threadStored.filters?.kind || []).join() === 'task' && threadStored.state === 'resolved'
        && threadBack.state === 'resolved' && (threadBack.filters.kind || []).join() === 'task',
        { linkVisit, linkStored, linkBack, jumped, threadVisit, threadStored: { filters: threadStored.filters, state: threadStored.state }, threadBack });
      await steps([['setOpt', 'filters', {}, 'posts'], ['setOpt', 'state', 'unresolved', 'posts'], ['selectTab', 'tasks', ''], ['setOpt', 'filters', {}, 'tasks'], ['renderData']]);

      await steps([['selectTab', 'tasks', ''], ['setLayout', 'list'], ['setOpt', 'filters', { status: ['todo', 'in-progress'], priority: ['high'] }, 'tasks'], ['renderData'], ['openSaveView']]);
      const saveDialog = await until(() => maint.eval(() => { const modal = document.querySelector('.modal [data-field="name"]')?.closest('.modal'); return modal ? { text: modal.textContent } : null; }), 10, 300);
      await maint.eval(name => { const field = document.querySelector('.modal [data-field="name"] input'); if (field) { field.value = name; field.dispatchEvent(new Event('input', { bubbles: true })); } return Boolean(field); }, '多值筛选视图');
      const saveClicked = await clickElement(maint, '.modal:has([data-field="name"]) .orbit-ui-modal-footer button.mod-primary');
      const sharedView = await until(() => maint.eval(name => window.app.plugins.plugins['orbit-identity'].api.list('view').find(record => record.values?.name === name)?.values?.filters || null, '多值筛选视图'), 10, 500);
      ctx.check('a shared view leaves out a filter with several values (builds before 0.1.0-dev.6 read one value per field), keeps the single ones, and the dialog names what stays on this device',
        saveClicked && Boolean(sharedView) && !Object.values(sharedView).some(value => String(value).includes('\n')) && sharedView.status === '' && sharedView.priority === 'high' && /只保留在本机/.test(saveDialog?.text || ''),
        { saveDialog: saveDialog?.text?.slice(0, 300), sharedView });
      const teamDefault = await maint.eval(() => {
        const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
        view.setFilter('kind', ['task', 'decision'], 'posts');
        const data = view.teamData();
        view.setOpt('filters', {}, 'posts'); view.setOpt('filters', {}, 'tasks'); view.renderData();
        return { keys: Object.keys(data), postsKind: data.postsKind };
      });
      ctx.check('Save as team default writes no task filters, and several discussion kinds as all, which builds before 0.1.0-dev.6 read as they did',
        !teamDefault.keys.includes('filters') && teamDefault.postsKind === 'all', teamDefault);

      await maint.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      const relationForm = await maint.eval(async () => {
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
        window.app.commands.executeCommandById('orbit-board:new-task');
        let modal = null;
        for (let i = 0; i < 40 && !modal; i++) { await wait(100); modal = document.querySelector('.modal.orbit-board-dialog .orbit-board-task-editor')?.closest('.modal') || null; }
        if (!modal) return { open: false };
        await wait(400);
        const left = modal.querySelector('[data-field="status"]').getBoundingClientRect().left, controls = [];
        for (const field of ['parentId', 'children', 'related', 'blockedBy']) {
          for (const node of modal.querySelectorAll(`[data-field="${field}"] > button.orbit-ui-btn, [data-field="${field}"] > .orbit-board-new-child > input`)) {
            node.scrollIntoView({ block: 'nearest' }); await wait(60);
            const box = node.getBoundingClientRect(), start = (node.querySelector('svg, .orbit-ui-btn-label') || node).getBoundingClientRect();
            controls.push({ field, text: (node.textContent || node.placeholder || '').trim(), left: Math.round(box.left - left), content: Math.round(start.left - left) });
          }
        }
        const line = modal.querySelector('[data-field="children"] .orbit-board-new-child'), title = line?.querySelector('input'), add = line?.querySelector('button.orbit-ui-btn');
        const middle = node => { const box = node.getBoundingClientRect(); return box.top + box.height / 2; };
        const body = modal.querySelector('.modal-content'), footer = modal.querySelector('.orbit-ui-modal-footer');
        body.scrollTop = body.scrollHeight; await wait(400);
        const last = [...body.querySelectorAll('button, input, select, textarea, summary')].filter(node => node.getClientRects().length && !footer.contains(node)
          && !(node.closest('details:not([open])') && !node.matches('details > summary'))).at(-1);
        return { open: true, controls, add: add && title ? { kit: add.classList.contains('orbit-ui-btn'), text: add.textContent.trim(), sameRow: Math.abs(middle(add) - middle(title)) <= 4 } : null,
          last: last ? { text: (last.textContent || last.getAttribute('aria-label') || '').trim().slice(0, 40), bottom: Math.round(last.getBoundingClientRect().bottom), footer: Math.round(footer.getBoundingClientRect().top) } : null };
      });
      await ctx.shot(maint, 'new-task-relations');
      await clickElement(maint, '.modal.orbit-board-dialog .orbit-ui-modal-footer button.mod-quiet');
      await sleep(500);
      await maint.eval(() => { for (const modal of [...(window.app.plugins.plugins['orbit-board'].modals || [])]) modal.close(); return true; });
      ctx.check('the New task dialog\'s Relations line up: each control starts at the status field\'s left edge with its content at its start, 添加 is a kit button in the new subtask\'s row, and at the end of the scroll the last control is above the footer',
        relationForm.open && relationForm.controls.length >= 5 && relationForm.controls.every(item => Math.abs(item.left) <= 1 && item.content <= 32) && relationForm.add?.kit && relationForm.add.sameRow
        && Boolean(relationForm.last) && relationForm.last.bottom <= relationForm.last.footer + 1, relationForm);
      await size(maint, 1200);

      const plane = await maint.eval(async id => {
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms)), view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
        view.selectTab('tasks', ''); view.setLayout('whiteboard');
        await wait(800);
        view.wbMove(id, 0, 240);
        await wait(300);
        const W = 240, H = 96, places = () => view.wb.nodes.map(task => ({ id: task.id, ...view.wbPosition(task.id), placed: view.wb.pending.has(task.id) || view.wb.folded.has(task.id) }));
        const first = places();
        view.renderData(); await wait(800);
        const second = places();
        let overlaps = 0, sample = null;
        for (let i = 0; i < first.length; i++) for (let j = i + 1; j < first.length; j++) {
          const a = first[i], b = first[j];
          if (a.x < b.x + W && b.x < a.x + W && a.y < b.y + H && b.y < a.y + H) { overlaps++; sample ||= [a, b]; }
        }
        const placedRight = Math.max(...first.filter(item => item.placed).map(item => item.x + W)), loose = first.filter(item => !item.placed);
        return { cards: first.length, placed: first.length - loose.length, overlaps, sample, beside: loose.every(item => item.x >= placedRight),
          stable: first.every(item => { const again = second.find(other => other.id === item.id); return again && again.x === item.x && again.y === item.y; }), pending: view.wb.pending.size };
      }, seeded[5]);
      await ctx.shot(maint, 'whiteboard-placed-and-free');
      ctx.check('on the whiteboard the tasks without a position sit beside the placed cards, no two cards overlap, a redraw keeps every place, and only the moved card is waiting to be saved',
        plane.cards > 20 && plane.placed >= 2 && plane.overlaps === 0 && plane.beside && plane.stable && plane.pending === 1, plane);
      const gestures = await maint.eval(() => { const wb = window.app.workspace.getLeavesOfType('orbit-board')[0].view.wb; return Boolean(wb?.cards instanceof Map && Array.isArray(wb.edges) && wb.viewport); });
      if (!gestures) ctx.note('this Board has no gesture model to drive by pointer (wb.cards, wb.edges, wb.viewport)');
      else {
        const send = (type, point, buttons = 0) => maint.cdp.send('Input.dispatchMouseEvent', { type, x: Math.round(point.x), y: Math.round(point.y), button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
        const press = async point => { await send('mouseMoved', point); await send('mousePressed', point, 1); await send('mouseReleased', point); await sleep(250); };
        const glide = async (from, to, during = null) => {
          await send('mouseMoved', from); await send('mousePressed', from, 1);
          let seen = null;
          for (let step = 1; step <= 8; step++) {
            await send('mouseMoved', { x: from.x + (to.x - from.x) * step / 8, y: from.y + (to.y - from.y) * step / 8 }, 1);
            await sleep(40);
            if (step === 4 && during) seen = await during();
          }
          await send('mouseReleased', to);
          await sleep(300);
          return seen;
        };
        const fitted = await maint.eval(async () => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.wbFit?.(); await new Promise(resolve => setTimeout(resolve, 600)); const box = view.wb.viewport.getBoundingClientRect(); return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }; });
        const empty = await maint.eval(box => {
          for (let y = box.bottom - 12; y > box.top + 12; y -= 24) for (let x = box.right - 12; x > box.left + 12; x -= 24) {
            const hit = document.elementFromPoint(x, y);
            if (hit && !hit.closest('.orbit-board-wb-card, .orbit-board-wb-hit, .orbit-board-wb-overlay, button')) return { x, y };
          }
          return null;
        }, fitted);
        const mounted = () => maint.eval(box => [...document.querySelectorAll('.orbit-board-wb-card')].filter(card => { const r = card.getBoundingClientRect(); return r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom; }).length, fitted);
        const panning = empty ? await glide(empty, { x: empty.x - 160, y: empty.y - 120 }, mounted) : null;
        const panned = await mounted();
        ctx.check('dragging the whiteboard background keeps the cards in view on screen while the drag runs', Number.isInteger(panning) && panning > 0 && panned > 0, { start: empty, midPan: panning, after: panned });

        const edgeKey = await maint.eval((from, to) => { const wb = window.app.workspace.getLeavesOfType('orbit-board')[0].view.wb; return wb.edges.find(edge => [edge.from, edge.to].includes(from) && [edge.from, edge.to].includes(to))?.key || null; }, a.value?.id, b.value?.id);
        const midpoint = key => maint.eval(key => {
          const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, hit = [...view.wb.viewport.querySelectorAll('.orbit-board-wb-hit')].find(node => node.dataset.edgeKey === key);
          if (!hit) return null;
          const at = hit.getPointAtLength(hit.getTotalLength() / 2), point = hit.ownerSVGElement.createSVGPoint();
          point.x = at.x; point.y = at.y;
          const screen = point.matrixTransform(hit.getScreenCTM());
          return { x: screen.x, y: screen.y };
        }, key);
        let removal = { key: edgeKey };
        if (edgeKey) {
          await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.selectTab('tasks', ''); view.renderData?.(); view.wbFit?.(); return true; });
          await sleep(600);
          const point = await midpoint(edgeKey);
          if (point) await press(point);
          const badge = await maint.eval(() => { const button = document.querySelector('.orbit-board-wb-remove [data-action="remove-relation"]'); if (!button || !button.getClientRects().length) return null; const r = button.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
          const selected = await maint.eval(() => window.app.workspace.getLeavesOfType('orbit-board')[0].view.wb.selected || null);
          if (badge) await press(badge);
          const gone = await until(() => maint.eval(key => !window.app.workspace.getLeavesOfType('orbit-board')[0].view.wb.edges.some(edge => edge.key === key), edgeKey), 10, 1000);
          removal = { key: edgeKey, point, selected, badge: Boolean(badge), gone: Boolean(gone) };
        }
        ctx.check('a pointer click selects a relation, and a pointer click on Remove relation removes it', removal.selected === edgeKey && removal.badge && removal.gone, removal);

        const cardCenter = id => maint.eval(id => { const card = window.app.workspace.getLeavesOfType('orbit-board')[0].view.wb.cards.get(id); if (!card?.isConnected) return null; const r = card.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 24) }; }, id);
        await maint.eval(async () => { window.app.workspace.getLeavesOfType('orbit-board')[0].view.wbFit?.(); await new Promise(resolve => setTimeout(resolve, 600)); return true; });
        const from = await cardCenter(a.value?.id);
        const before = await maint.eval(id => window.app.workspace.getLeavesOfType('orbit-board')[0].view.wbPosition(id), a.value?.id);
        let during = null;
        if (from) during = await glide(from, { x: from.x + 90, y: from.y + 60 }, () => maint.eval(async (one, two) => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; const linked = await view.connectTasks('parent', one, two); return { linked: linked?.ok ?? null, dragging: Boolean(view.plugin?.dragged ?? view.wb.gesture) }; }, a.value?.id, b.value?.id));
        await sleep(800);
        const afterDrag = await maint.eval(id => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; return { position: view.wbPosition(id), pending: view.wb.pending.has(id), gesture: view.wb.gesture ?? null, dragged: view.plugin?.dragged ?? null, card: Boolean(view.wb.cards.get(id)?.isConnected) }; }, a.value?.id);
        ctx.check('a card dragged by the pointer while a relation of it is written ends its drag where it was dropped and stays drawn',
          Boolean(from) && during?.dragging === true && afterDrag.gesture === null && afterDrag.dragged === null && afterDrag.card && (afterDrag.position.x !== before.x || afterDrag.position.y !== before.y),
          { from, during, before, afterDrag });

        await maint.eval(async () => { window.app.workspace.getLeavesOfType('orbit-board')[0].view.wbFit?.(); await new Promise(resolve => setTimeout(resolve, 600)); return true; });
        const held = await cardCenter(b.value?.id);
        const kept = await maint.eval(id => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; return { position: view.wbPosition(id), pending: view.wb.pending.get(id) ?? null }; }, b.value?.id);
        let cancel = null;
        if (held) {
          await maint.eval(() => { document.addEventListener('pointermove', event => { window.__e2ePointerId = event.pointerId; }, { capture: true, once: true }); return true; });
          await send('mouseMoved', held); await send('mousePressed', held, 1);
          for (let step = 1; step <= 4; step++) { await send('mouseMoved', { x: held.x + step * 20, y: held.y + step * 12 }, 1); await sleep(40); }
          cancel = await maint.eval(() => {
            const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, moving = Boolean(view.wb.drag?.moved);
            document.dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.__e2ePointerId ?? 1, bubbles: true }));
            delete window.__e2ePointerId;
            return { moving, ended: view.wb.gesture === null };
          });
          await send('mouseReleased', { x: held.x + 80, y: held.y + 48 });
          await sleep(400);
          cancel.after = await maint.eval(id => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; return { position: view.wbPosition(id), pending: view.wb.pending.get(id) ?? null, dragged: view.plugin?.dragged ?? null }; }, b.value?.id);
        }
        ctx.check('a drag that the pointer cancels puts the card back where it was and saves nothing', Boolean(held) && cancel?.moving === true && cancel.ended === true && cancel.after.dragged === null
          && cancel.after.position.x === kept.position.x && cancel.after.position.y === kept.position.y && JSON.stringify(cancel.after.pending) === JSON.stringify(kept.pending), { held, kept, cancel });

        const tidy = await maint.eval(async () => {
          const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view, wait = ms => new Promise(resolve => setTimeout(resolve, ms));
          view.renderData?.(); await wait(600);
          const button = view.wbBar?.querySelector('[data-action="wb-tidy"]');
          if (!button) return null;
          const r = button.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2, places: Object.fromEntries(view.wb.nodes.map(task => [task.id, view.wbPosition(task.id)])) };
        });
        let tidied = null;
        if (tidy) {
          await press(tidy); await press(tidy);
          await sleep(600);
          tidied = await maint.eval(places => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; return Object.entries(places).filter(([id, place]) => { const now = view.wbPosition(id); return now && (now.x !== place.x || now.y !== place.y); }).length; }, tidy.places);
        }
        ctx.check('after a rebuild, two pointer presses on Tidy layout arrange the cards', Number.isInteger(tidied) && tidied > 0, { moved: tidied });
        await ctx.shot(maint, 'whiteboard-by-pointer');
      }
      await steps([['setLayout', 'list']]);
    }
    const errors = ctx.consoleErrors(maint, /orbit-board|ui-kit|orbit-ui|OrbitBoard/);
    ctx.check('no console error from the Board', errors.length === 0, errors.slice(0, 3));
  },
};
