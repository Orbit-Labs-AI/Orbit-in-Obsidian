// Orbit Board. Round Feature 11 (0.1.0-dev.5): "Related to me" is precise, long lists draw in pages, a task is created
// with its relations, and the whiteboard shares positions and writes relations. Round Feature 12 (0.1.0-dev.6), on a
// seeded board of 60 tasks (five statuses, four members, priorities, labels, projects, due dates, subtasks): the four
// layouts switch and persist on the device; the list sets status, priority, due date and assignees in place without a
// full redraw; it sorts both ways, groups by assignee, filters by two fields and drops one chip, hides and shows a
// column, and keeps a folded group folded after the Board is reopened; the header stays one row at 600 px with controls
// in More; an expanding button shows its label on hover; every layout and tab is photographed at 1,200 and 600 px in
// the light and the dark theme. Background hosts show no modal dialogs or Obsidian menus, so dialogs are driven through
// the functions that take their values (Identity's requests, the Board view's own methods); the kit's popovers are page
// elements and are clicked.
import { readdir } from 'node:fs/promises';
import { syncNow, waitSynced, writeNote, sleep, diskPath, readDisk } from '../lib.mjs';

const NOTE = '产品与研发/看板测试/相关性.md', BOARDS = 'Collaboration/state/boards/default', ROSTER = '团队/看板测试名册.md';
const DATA = '.obsidian/plugins/orbit-board/data.json';

// The Board view, opened on the Tasks tab with "Related to me" when it is not open yet.
const openBoard = host => host.eval(async () => {
  const plugin = window.app.plugins.plugins['orbit-board'];
  const view = await plugin.openBoard();
  return Boolean(view?.selectTab);
});
// Identity's request API on a device.
const request = (host, body) => host.eval(async body => {
  const api = window.app.plugins.plugins['orbit-identity']?.api;
  try { return { ok: true, value: await api.request(body) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, body);
// A task as the device's workspace lists it: { id, parentId, related, children } or null.
const taskByTitle = (host, title) => host.eval(title => {
  const api = window.app.plugins.plugins['orbit-identity']?.api, tasks = api.list('task'), task = tasks.find(item => item.values?.title === title);
  if (!task) return null;
  return { id: task.id, parentId: task.values.parentId || '', related: [...new Set([...(task.values.related || []), ...(task.relatedIds || [])])],
    children: tasks.filter(item => item.values?.parentId === task.id).map(item => item.values.title).sort() };
}, title);
// The fields a row shows, as the device's workspace has them now.
const fields = (host, id) => host.eval(id => {
  const task = window.app.plugins.plugins['orbit-identity']?.api?.get('task', id);
  return task ? { status: task.values.status, priority: task.values.priority || 'none', due: task.values.due || '', assignees: task.assignees || [task.values.assignee].filter(Boolean) } : null;
}, id);
// What the Board lists for a tab under a member filter, by text: [{ id, kind, text, sourceId }].
const listed = (host, mode, member = '@me') => host.eval((mode, member) => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view, snapshot = view.plugin.snapshot();
  return view.visibleTasks(snapshot, mode, member).map(task => ({ id: task.id, kind: task.nativeKind || '', text: `${task.values.title}\n${task.source?.text || ''}`, sourceId: task.values.sourceId || '' }));
}, mode, member);
// Runs a method of the Board view with arguments.
const call = (host, name, ...args) => host.eval((name, args) => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view[name](...args); return true; }, name, args);
// Polls a condition on the host side of this scenario (a few seconds between tries).
async function until(test, tries = 20, delay = 1500) {
  let last;
  for (let i = 0; i < tries; i++) { last = await test(); if (last) return last; await sleep(delay); }
  return last;
}
// The pointer through the DevTools protocol: a real hover.
const pointer = (host, { x, y }) => host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 });
const frames = host => host.eval(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
const theme = (host, dark) => host.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);
// Sizes the window so that the Board's leaf is `width` CSS pixels wide (both sidebars folded).
async function size(host, width, height = 900) {
  await host.eval(() => { window.app.workspace.leftSplit?.collapse?.(); window.app.workspace.rightSplit?.collapse?.(); return true; });
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + 100, height, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  const extra = await host.eval(() => window.innerWidth - window.app.workspace.getLeavesOfType('orbit-board')[0].view.contentEl.clientWidth);
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + extra, height, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  return host.eval(() => window.app.workspace.getLeavesOfType('orbit-board')[0].view.contentEl.clientWidth);
}
// Clicks rows of the open popover in order. A step names a row by its data-key ("group:assignee", "field:project") or
// by its label ("进行中"); the popover opens first from a header control (data-action) when `action` is given and none is
// open. Returns the rows it saw when a step is missing.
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
// A press outside closes the open popover or date picker, as a click elsewhere would.
const dismiss = host => host.eval(async () => {
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
  await new Promise(resolve => setTimeout(resolve, 150));
  return !document.querySelector('.orbit-ui-popover, .orbit-ui-date-picker');
});
// Opens the in-place editor of one row's field (status, priority, due, assignees).
const editor = (host, id, field) => host.eval(async (id, field) => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
  const control = [...view.board.querySelectorAll('.orbit-board-cell-edit')].find(node => node.dataset.focusKey === `${id}-${field}`);
  if (!control) return false;
  control.click();
  await new Promise(resolve => setTimeout(resolve, 250));
  return true;
}, id, field);
// The task rows as drawn: [{ id, group, depth }] in order.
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
    await waitSynced(maint); await waitSynced(bob);
    ctx.check('the Board opens on both devices', (await openBoard(maint)) && (await openBoard(bob)));
    const bobData = await readDisk(ctx.device('bob1'), DATA), maintData = await readDisk(ctx.device('maint'), DATA);

    // 1. Related to me. A note that bob owns holds an @all paragraph, a mention of bob and a to-do assigned to maint.
    await writeNote(maint, NOTE, ['---', 'Author:', '  - bob', 'orbit_owner: bob', '---', '', '## 广播', '', '@all 请大家看一下这一段。', '',
      '## 提及', '', '@bob 请处理这条提及。', '', '## 待办', '', '- [ ] @maint 完成这条待办', ''].join('\n'));
    await syncNow(maint); await syncNow(bob);
    const mentions = await until(async () => { const found = await listed(bob, 'mentions', ''); return found.some(row => row.text.includes('请处理这条提及')) ? found : null; });
    ctx.check('bob1 indexed the note', Boolean(mentions), mentions ? `${mentions.length} mentions` : 'not indexed');
    const mine = await listed(bob, 'mentions');
    ctx.check('Related to me on bob1 lists the mention of bob', mine.some(row => row.text.includes('请处理这条提及')));
    ctx.check('Related to me on bob1 does not list the @all paragraph', !mine.some(row => row.text.includes('请大家看一下')));
    const broadcast = await bob.eval(() => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
      view.selectTab('mentions', '@me'); if (!view.includeBroadcast) view.broadcastPill.click();
      return view.includeBroadcast === true;
    });
    ctx.check('Include @all can be turned on (Mentions tab)', broadcast);
    ctx.check('with Include @all, the @all paragraph is listed', (await listed(bob, 'mentions')).some(row => row.text.includes('请大家看一下')));
    const stored = await bob.eval(() => window.app.loadLocalStorage('orbit-board-view:bob')?.tabs?.mentions?.broadcast === true);
    ctx.check('Include @all is kept in this device\'s local storage for the account, and data.json is unchanged', stored && (await readDisk(ctx.device('bob1'), DATA)) === bobData, { stored });
    await bob.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; if (view.includeBroadcast) view.broadcastPill.click(); return true; });
    const todo = (await listed(bob, 'tasks')).some(row => row.text.includes('完成这条待办'));
    ctx.check('an inline to-do assigned to maint in a note bob owns is not listed for bob', !todo);
    // Converting the mention: it is then listed once, as the task.
    const mention = mentions.find(row => row.text.includes('请处理这条提及'));
    const accepted = await request(bob, { operation: 'task.accept', id: mention.id, values: { assignees: ['bob'] } });
    ctx.check('bob1 converts the mention into a task', accepted.ok, accepted.error);
    const once = await until(async () => {
      const tasks = await listed(bob, 'tasks'), still = (await listed(bob, 'mentions')).filter(row => row.id === mention.id);
      const converted = tasks.filter(row => row.sourceId === mention.id);
      return converted.length === 1 && !still.length ? { tasks: converted.length, mentions: still.length } : null;
    });
    ctx.check('the converted mention is listed once, as the task', Boolean(once), once);

    // 2. Paging: 70 tasks assigned to bob. The To do column of the board layout draws 30 cards, and more once its end
    // marker is in view; the list draws its To do group the same way.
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
    // A list keeps the rows it has drawn while the Board is open (the column above drew 60), so the list is checked in a
    // Board opened again. Its end marker loads the next page 600 px ahead, and 30 short rows end within that, so the first
    // draw may be two pages: whole pages, fewer than all 71 rows, and the rest once the end is in view.
    const listRows = () => bob.eval(() => window.app.workspace.getLeavesOfType('orbit-board')[0].view.board.querySelectorAll('.orbit-ui-group[data-key="todo"] .orbit-board-task-row').length);
    await call(bob, 'setLayout', 'list');
    await bob.eval(async () => {
      for (const leaf of window.app.workspace.getLeavesOfType('orbit-board')) leaf.detach();
      (await window.app.plugins.plugins['orbit-board'].openBoard()).selectTab('tasks', '@me');
      return true;
    });
    await until(async () => (await listRows()) >= 30 || null, 10, 800);
    await sleep(1500);
    const firstPage = await listRows();
    await bob.eval(() => { window.app.workspace.getLeavesOfType('orbit-board')[0].view.board.querySelector('.orbit-ui-group[data-key="todo"] .orbit-ui-sentinel')?.scrollIntoView({ block: 'end' }); return true; });
    const nextPage = await until(async () => { const count = await listRows(); return count > firstPage ? count : null; }, 10, 800);
    ctx.check('the list draws its To do group in pages of 30 and the rest once its end is in view', firstPage >= 30 && firstPage % 30 === 0 && firstPage < 71 && nextPage > firstPage, { firstPage, nextPage });

    // 3. A task created with a parent, one related task and two new subtasks.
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

    // 4. Whiteboard positions: maint moves one card; its own file under state/boards/default holds it; bob1 sees it.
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

    // 5. Edges on the whiteboard: "As subtask" (作为子任务) sets the parent; an edge that would close a cycle is refused.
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

    // 6. A realistic board on maint: a roster adds alice and carol to maint and bob; 60 tasks over five statuses, with
    // priorities that do not follow the statuses, labels, projects, due dates (some overdue, some none) and subtasks.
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
    // Votes and one discussion, so the other tabs have rows.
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
    // Comments are guarded by the topic's heads (and a task kept in a note by the note's hash) as displayed.
    const topics = [['task', seeded[0], '@bob 列表的列宽请再看一下，标签列有点挤。'], ['task', seeded[7], '这一条我来跟进，周五前给出方案。'], ['decision', votes[0], '我倾向于默认用列表，看板留给按状态拖动的场景。']];
    for (const [kind, id, text] of topics) {
      const guard = await maint.eval((kind, id) => { const record = window.app.plugins.plugins['orbit-identity'].api.get(kind, id); return record ? { heads: record.heads, hash: record.source?.documentHash } : null; }, kind, id);
      const said = guard ? await request(maint, { operation: 'comment.add', topicKind: kind, topicId: id, text, expectedTopicHeads: guard.heads, ...(guard.hash ? { expectedSourceHash: guard.hash } : {}) }) : { ok: false, error: 'no topic' };
      ctx.note(`discussion on ${kind} seeded: ${said.ok ? 'ok' : said.error}`);
    }
    // Three agent pages under review: waiting for maint, changes requested in round 2, approved.
    for (const [name, state, reviewers, author, round] of [['列表视图调研', 'pending', ['maint'], 'bob', 1], ['看板交互审计', 'changes-requested', ['maint', 'alice'], 'carol', 2], ['筛选器命名建议', 'approved', ['maint'], 'alice', 1]]) {
      await writeNote(maint, `产品与研发/看板测试/${name}.md`, ['---', 'origin: agent', `Author: [${author}]`, `orbit_owner: ${author}`, `orbit_reviewers: [${reviewers.join(', ')}]`,
        `status: ${state === 'approved' ? 'done' : 'review'}`, `orbit_review: ${state}`, `orbit_review_round: ${round}`, '---', '', `${name}的正文。`, ''].join('\n'));
    }

    // 7. The four layouts switch and persist on this device (local storage per vault and account), never in data.json.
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
      const view = await window.app.plugins.plugins['orbit-board'].openBoard();
      view.selectTab('tasks', '');
      return Boolean(view);
    });
    await reopen();
    const reopened = await until(() => maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view; return view?.board?.querySelector('.orbit-board-rows.is-table .orbit-board-task-row') ? { layout: view.layout } : null; }), 10, 800);
    ctx.check('a reopened Board comes back in the chosen layout', reopened?.layout === 'table', reopened);
    await size(maint, 1200);

    // 8. In place in the list: priority, due date, assignees and status write the task; the list is not drawn again.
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

    // 9. Sort by due date and by priority, both ways: the table's header sorts, a second click reverses. Tasks without
    // the value come last either way; subtasks stay under their parents, so the order is read on top-level rows.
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

    // 10. Group by assignee (Display → Group by → Assignee): a group per member, each row under the members it names.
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

    // 11. Filter by two fields (status, then priority), then remove the priority chip.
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

    // 12. Hide and show a column (Display → Fields → Project).
    const projectCells = () => maint.eval(() => { const board = window.app.workspace.getLeavesOfType('orbit-board')[0].view.board; return { cells: board.querySelectorAll('.orbit-board-task-row .is-project').length, rows: board.querySelectorAll('.orbit-board-task-row').length }; });
    const hide = await choose(maint, 'display', ['field:project']); await dismiss(maint);
    const hidden = await projectCells();
    const show = await choose(maint, 'display', ['field:project']); await dismiss(maint);
    const back = await projectCells();
    ctx.check('the Project column hides and comes back', hide.ok && show.ok && hidden.cells === 0 && hidden.rows > 0 && back.cells === back.rows && back.rows > 0, { hide, show, hidden, back });

    // 13. Fold a group; after the Board is reopened it is still folded.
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

    // 14. At 600 px the header stays one row and moves controls into More.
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

    // 15. An expanding button (Display) shows its label while hovered and folds it back.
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

    // 16. Every layout and every tab at 1,200 and 600 px, light and dark, with the first groups open.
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
    // The Display and Filter popovers.
    await theme(maint, false); await size(maint, 1200);
    await maint.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view; view.selectTab('tasks', ''); view.setLayout('list'); return true; });
    await choose(maint, 'display', []); await ctx.shot(maint, 'display-popover');
    const displayFit = await maint.eval(() => { const panel = document.querySelector('.orbit-ui-popover'); return panel ? { height: Math.round(panel.getBoundingClientRect().height), overflow: panel.scrollHeight - panel.clientHeight, window: window.innerHeight } : null; });
    ctx.check('Display fits in a 900 px window without scrolling', Boolean(displayFit) && displayFit.overflow <= 0, displayFit);
    await choose(maint, null, ['sort']); await ctx.shot(maint, 'display-sort-choices'); await dismiss(maint);
    await choose(maint, 'filter', []); await ctx.shot(maint, 'filter-popover'); await dismiss(maint);
    const errors = maint.consoleErrors.filter(text => /orbit-board|ui-kit|orbit-ui|OrbitBoard/.test(text));
    ctx.check('no console error from the Board', errors.length === 0, errors.slice(0, 3));
    await maint.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    // The team scope goes back to no roster for any scenario after this one.
    await maint.eval(async () => { try { await window.app.plugins.plugins['orbit-identity'].api.workspace.configure({ rosterSource: '' }); } catch { /* Left as it is. */ } return true; });
  },
};
