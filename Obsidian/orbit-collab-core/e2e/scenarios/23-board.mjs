// Orbit Board, round Feature 11 (0.1.0-dev.5): "Related to me" is precise, long lanes draw in pages, a task is created
// with its relations, and the whiteboard shares positions and writes relations. Background hosts show no modal dialogs,
// so dialogs are driven through the functions that take their values: Identity's requests (task.create, task.accept,
// board.layout.get) and the Board view's own methods (visibleTasks, wbMove, wbSave, connectTasks).
import { readdir } from 'node:fs/promises';
import { syncNow, waitSynced, writeNote, sleep, diskPath, readDisk } from '../lib.mjs';

const NOTE = '产品与研发/看板测试/相关性.md', BOARDS = 'Collaboration/state/boards/default';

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
// What the Board lists for a tab under a member filter, by text: [{ id, kind, text, sourceId }].
const listed = (host, mode, member = '@me') => host.eval((mode, member) => {
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view, snapshot = view.plugin.snapshot();
  return view.visibleTasks(snapshot, mode, member).map(task => ({ id: task.id, kind: task.nativeKind || '', text: `${task.values.title}\n${task.source?.text || ''}`, sourceId: task.values.sourceId || '' }));
}, mode, member);
// Polls a condition on the host side of this scenario (a few seconds between tries).
async function until(test, tries = 20, delay = 1500) {
  let last;
  for (let i = 0; i < tries; i++) { last = await test(); if (last) return last; await sleep(delay); }
  return last;
}

export default {
  name: 'board', title: 'Board: precise Related to me, paged lanes, relations at creation, whiteboard positions and edges', devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    await waitSynced(maint); await waitSynced(bob);
    ctx.check('the Board opens on both devices', (await openBoard(maint)) && (await openBoard(bob)));

    // 1. Related to me. A note that bob owns holds an @all paragraph, a mention of bob and a to-do assigned to maint.
    await writeNote(maint, NOTE, ['---', 'Author:', '  - bob', 'orbit_owner: bob', '---', '', '## 广播', '', '@all 请大家看一下这一段。', '',
      '## 提及', '', '@bob 请处理这条提及。', '', '## 待办', '', '- [ ] @maint 完成这条待办', ''].join('\n'));
    await syncNow(maint); await syncNow(bob);
    const mentions = await until(async () => { const rows = await listed(bob, 'mentions', ''); return rows.some(row => row.text.includes('请处理这条提及')) ? rows : null; });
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

    // 2. Paging: 70 tasks assigned to bob; the To do lane draws 30 cards, and more once its end marker is in view.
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
    ctx.check('the To do lane draws 30 cards at first', drawn === 30, await lane());
    await bob.eval(() => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0].view;
      const end = view.board.querySelector('.orbit-board-lane[data-group="todo"] .orbit-ui-sentinel');
      end?.scrollIntoView({ block: 'end' }); return Boolean(end);
    });
    const more = await until(async () => { const count = await lane(); return count > 30 ? count : null; }, 10, 1000);
    ctx.check('scrolling the end marker into view draws more cards', Boolean(more), more ?? await lane());
    await ctx.shot(bob, 'paged-lane');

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
      return { saved: await view.wbSave(), unsupported: view.wb.unsupported };
    }, moved);
    ctx.check('the whiteboard saves the move through board.layout.set', saved.saved === true && !saved.unsupported, saved);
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
  },
};
