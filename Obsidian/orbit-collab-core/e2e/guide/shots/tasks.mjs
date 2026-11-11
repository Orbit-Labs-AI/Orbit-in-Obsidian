// Tasks: Orbit Board's Tasks view, a new task with its relations, taking a task, finishing it from Orbit 通知's to-do, and
// drawing a relation on the whiteboard.
// The Board of 0.1.0-dev.6 shows rows (its list layout is the default for tasks; table, board and whiteboard are the
// others). Every target is found by its visible name or aria-label (显示, 新建任务, 与我相关, field labels), so a new look
// keeps the shots working while the names stay.
import { command, waitFor, byText, type, click, layout, drag, rectOf, hover, mouse } from '../ui.mjs';
import { sleep } from '../../lib.mjs';
import { todo, unfold } from './notify.mjs';

// Selectors of these shots (orbit-board/src: plugin.js toolbar, task-modals.js dialogs, whiteboard-panel.js).
const VIEW = '.workspace-leaf-content[data-type="orbit-board"]';
const S = {
  view: $ => $.viewEl('orbit-board'),
  tabs: { fn: `$ => { const view = $.viewEl('orbit-board'); return view && $.all('[role="tablist"], nav, .orbit-ui-segmented', view).find(el => /任务/.test(el.textContent) && /提及/.test(el.textContent) && /讨论/.test(el.textContent)); }`, describe: 'the Board tabs (任务 … 讨论)' },
  mine: byText(`${VIEW} button`, '与我相关'),
  display: { fn: `$ => $.label('显示', $.viewEl('orbit-board'))`, describe: 'the Board’s 显示 button' },
  newTask: { fn: `$ => $.label('新建任务', $.viewEl('orbit-board')) || $.text('${VIEW} button', '新建任务')`, describe: 'the Board’s 新建任务 button' },
  dialog: { fn: `$ => $.modal()`, describe: 'the open dialog' },
  title: { fn: `$ => $.modal()?.querySelector('input[type="text"], input:not([type])')`, describe: 'the task title field' },
  field: label => ({ fn: `$ => $.field(${JSON.stringify(label)}, $.modal())`, describe: `the field “${label}” in the dialog` }),
  relations: { fn: `$ => $.rect($.field('父任务', $.modal()), $.field('子任务', $.modal()))`, describe: 'the 父任务 and 子任务 fields' },
  childInput: { fn: `$ => $.field('子任务', $.modal())?.querySelector('input')`, describe: 'the new subtask field' },
  create: byText('.modal-container .modal button', '创建任务'),
  card: title => ({ fn: `$ => $.text('.orbit-board-wb-card .orbit-board-wb-title', ${JSON.stringify(title)})?.closest('.orbit-board-wb-card')`, describe: `the whiteboard card “${title}”` }),
  // The handle shows while its card is hovered or focused; its place counts either way.
  handle: title => ({ fn: `$ => $.text('.orbit-board-wb-card .orbit-board-wb-title', ${JSON.stringify(title)})?.closest('.orbit-board-wb-card')?.querySelector('.orbit-board-wb-handle')?.getBoundingClientRect()`, describe: `the handle of “${title}”` }),
  relation: title => ({ fn: `$ => $.menuItem(${JSON.stringify(title)})`, describe: `the menu item ${title}` }),
  draft: '.orbit-board-wb-draft',
  // Orbit 通知's task to-do (orbit-notify/src/view.js: sections with data-pane, buttons with data-action).
  todoTask: { fn: `$ => $.q('.workspace-leaf-content[data-type="orbit-notify-inbox"] [data-pane="tasks"] .orbit-notify-row')`, describe: 'a task to-do' },
  complete: '.workspace-leaf-content[data-type="orbit-notify-inbox"] [data-pane="tasks"] .orbit-notify-row [data-action="complete"]',
  submit: '.workspace-leaf-content[data-type="orbit-notify-inbox"] [data-pane="tasks"] .orbit-notify-row [data-action="submit"]',
  // The picture's region: Orbit 通知 from its header to a little below its last section (as in notify.mjs).
  inbox: { fn: `$ => { const view = $.viewEl('orbit-notify-inbox'), r = view.getBoundingClientRect(), last = $.all('section.orbit-ui-pane', view).filter(el => el.getBoundingClientRect().height > 0).pop(); return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height - 34, last ? last.getBoundingClientRect().bottom - r.y + 14 : r.height) }; }`, describe: 'Orbit 通知 from its header to its last section' },
};
const PARENT = '1.4 版本提交审核', CHILD = '整理 1.4 的已知问题';

// Presses on the handle of the parent's card (the card takes the focus, so its handle stays shown) and drags to the
// child's card with the button held. Returns where the pointer is.
async function pressAndDrag(host) {
  await waitFor(host, S.card(CHILD), { label: 'the whiteboard cards' });
  await hover(host, S.card(PARENT));
  const from = await rectOf(host, S.handle(PARENT)), to = await rectOf(host, S.card(CHILD));
  if (!from || !to) throw new Error('the whiteboard cards or the handle are not on screen');
  const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  await drag(host, { x: from.x + from.width / 2, y: from.y + from.height / 2 }, end, { hold: true });
  await sleep(300);
  return end;
}

// The Board on its Tasks tab, in the given layout (the default list unless one is named) and for the given member
// ('@me' is 与我相关, '' is 全部).
async function openBoard(host, { layout: kind = null, member = '@me' } = {}) {
  await layout(host, { left: false, right: false });
  const state = await host.eval(async (kind, member) => {
    const plugin = window.app.plugins.plugins['orbit-board'];
    const view = await plugin.openBoard();
    if (typeof view?.selectTab !== 'function' || typeof view?.setLayout !== 'function') return 'the Board view lacks selectTab or setLayout';
    view.selectTab('tasks', member);
    view.setLayout(kind || 'list');
    await new Promise(resolve => setTimeout(resolve, 900));
    return true;
  }, kind, member);
  if (state !== true) throw new Error(state);
}

export default [
  {
    id: 'board-tasks', title: '看板', device: 'bob1',
    prepare: ({ host }) => openBoard(host),
    steps: [
      { target: S.tabs, text: '看板有“任务”“提及”“审阅”“决策”和“讨论”五个页签，数字是条目数。' },
      { target: S.mine, text: '默认只显示与你相关的内容；点“全部”或队友的头像看别人的。' },
      { target: S.display, text: '“显示”里可以换布局（列表、表格、看板、白板），选分组、排序、显示哪些字段和行的密度。' },
      { target: S.newTask, text: '点“新建任务”建一个任务。' },
    ],
    // The whole view down to the end of its rows (the list's last line, 没有任务：…); no padding, so no strip of the tab
    // bar above the view.
    clip: { target: $ => { const view = $.viewEl('orbit-board'), r = view.getBoundingClientRect(), rows = $.q('.orbit-board-rows', view)?.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, rows ? rows.bottom - r.y + 14 : 470) }; } },
    pad: 0,
  },
  {
    id: 'task-new', title: '新建任务和关系', device: 'bob1',
    async prepare({ host }) {
      await layout(host, { left: false, right: false });
      await command(host, 'orbit-board:new-task');
      await waitFor(host, S.title, { label: 'the new task dialog' });
      await click(host, S.title); await type(host, '整理 1.4 上线后的用户反馈');
      await click(host, S.childInput); await type(host, '汇总应用商店评论');
      await host.eval(() => { document.activeElement?.blur?.(); const scroller = document.querySelector('.modal-container .modal .modal-content'); if (scroller) scroller.scrollTop = 0; return true; });
    },
    steps: [
      { target: S.title, text: '写任务标题，下面可以写说明。' },
      { target: S.field('负责人'), text: '负责人默认是你，点头像可以换人或加人。' },
      { target: S.field('截止日期'), text: '截止日期默认一周后，点它在日历里改。' },
      { target: S.relations, text: '在“关系”里选父任务；子任务可以选已有的任务，也可以直接写新标题。' },
      { target: S.create, text: '点“创建任务”。任务存进负责人的“任务与待办”，也出现在看板上。' },
    ],
    clip: S.dialog, alone: true,
  },
  {
    id: 'task-take', title: '接手任务', device: 'bob1',
    async prepare({ host, seed }) {
      await openBoard(host);
      await host.eval(async id => { await window.app.plugins.plugins['orbit-board'].openTask(id); return true; }, seed.tasks.known);
      await waitFor(host, S.field('负责人'), { label: 'the task details' });
      // Opened from code, the dialog puts the keyboard focus ring on its first link; a click on a row shows none.
      await host.eval(() => { document.activeElement?.blur?.(); return true; });
    },
    steps: [
      { target: S.field('状态'), text: '在看板上点开任务。开始做时把“状态”改成“进行中”，做完改成“已完成”。' },
      { target: S.field('负责人'), text: '“负责人”写着未分配时，点它把自己设为负责人。' },
      { target: S.field('截止日期'), text: '截止日期也在这里改，改完马上保存。' },
    ],
    clip: S.dialog, alone: true,
  },
  {
    id: 'task-finish', title: '完成任务', device: 'bob1',
    async prepare({ host }) { await todo(host, ['tasks']); await waitFor(host, S.complete, { label: 'a task to-do', timeout: 20000 }); },
    cleanup: unfold,
    steps: [
      { target: S.todoTask, text: '分给你的任务和快到期的任务出现在“待办”的“任务”下。' },
      { target: S.complete, text: '做完点“完成”。' },
      { target: S.submit, text: '需要别人验收时点“提交验收”，任务进入“待验收”。' },
    ],
    // From the sidebar's left edge: the margin would show a sliver of the note beside it.
    clip: { target: S.inbox, extend: { left: -5 } },
  },
  {
    id: 'whiteboard-link', title: '在白板上拖出关系', device: 'bob1',
    async prepare(ctx) {
      const { host } = ctx;
      await openBoard(host, { layout: 'whiteboard', member: '' });
      ctx.to = await pressAndDrag(host);
    },
    // Letting go opens the relation menu, which the next shot shows; reset closes it here.
    async cleanup(ctx) { if (ctx.to) await mouse(ctx.host, 'mouseReleased', ctx.to.x, ctx.to.y); },
    steps: [
      { target: S.handle(PARENT), text: '把布局换成“白板”（页首的布局切换或“显示”里都可以）。指针移到卡片上，从它右边的圆点按住，拖出一条线。' },
      { target: S.card(CHILD), text: '拖到另一张卡片上再松开。' },
    ],
    clip: { target: $ => $.rect($.text('.orbit-board-wb-card .orbit-board-wb-title', '1.4 版本提交审核')?.closest('.orbit-board-wb-card'), $.text('.orbit-board-wb-card .orbit-board-wb-title', '整理 1.4 的已知问题')?.closest('.orbit-board-wb-card')), extend: 30 },
  },
  {
    id: 'whiteboard-relation', title: '选择关系', device: 'bob1',
    async prepare({ host }) {
      await openBoard(host, { layout: 'whiteboard', member: '' });
      const to = await pressAndDrag(host);
      await mouse(host, 'mouseReleased', to.x, to.y);
      await waitFor(host, S.relation('作为子任务'), { label: 'the relation menu' });
    },
    steps: [
      { target: S.relation('作为子任务'), text: '“作为子任务”：松开处的卡片成为子任务。', badge: 'right' },
      { target: S.relation('先完成它'), text: '“先完成它”：拖出线的任务要先完成，另一个才能开始。', badge: 'right' },
      { target: S.relation('关联'), text: '“关联”：两个任务只是相关。关系建好后，两张卡片之间会连一条线。', badge: 'right' },
    ],
    clip: { target: $ => $.rect($.text('.orbit-board-wb-card .orbit-board-wb-title', '整理 1.4 的已知问题')?.closest('.orbit-board-wb-card'), $.menu()), extend: 24 },
  },
];
