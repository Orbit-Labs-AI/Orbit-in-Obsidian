import { waitFor, layout } from '../ui.mjs';

const INBOX = '.workspace-leaf-content[data-type="orbit-notify-inbox"]';
const REVIEWS = `${INBOX} [data-pane="reviews"] .orbit-notify-row`;
export const TODO_WAIT_MS = 20000;
const S = {
  inbox: { fn: `$ => { const view = $.viewEl('orbit-notify-inbox'), r = view.getBoundingClientRect(), last = $.all('section.orbit-ui-pane', view).filter(el => el.getBoundingClientRect().height > 0).pop(); return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height - 34, last ? last.getBoundingClientRect().bottom - r.y + 14 : r.height) }; }`, describe: 'Orbit 通知 from its header to its last section' },
  todoTab: `${INBOX} button[data-tab="todo"]`,
  options: { fn: `$ => $.rect($.all('${INBOX} [data-pane="decisions"] .orbit-notify-row [data-action^="vote:"]'))`, describe: 'the option buttons of the vote to-do' },
  vote: { fn: `$ => $.q('${INBOX} [data-pane="decisions"] .orbit-notify-row')`, describe: 'the vote to-do' },
  review: { fn: `$ => { const verdicts = row => $.all('button[data-action="approve"], button[data-action="request-changes"]', row); const row = $.all('${REVIEWS}[data-kind="page"]').find(item => verdicts(item).length === 2); return row ? $.rect(verdicts(row)) : null; }`, describe: 'the 通过 and 需修改 buttons of the first page that waits for your review' },
  pullRequest: { fn: `$ => { const row = $.q('${REVIEWS}[data-kind="provided"]'); return row ? $.q('button[data-action="open"]', row) : null; }`, describe: 'the 打开条目 button of a pull request that asks for your review' },
  tasksFolded: { fn: `$ => $.q('${INBOX} section.orbit-ui-pane.is-folded[data-pane="tasks"]')`, describe: 'the folded 任务 pane of 待办' },
};

export async function todo(host, open) {
  await layout(host, { left: false, right: true });
  const done = await host.eval(async open => {
    const plugin = window.app.plugins.plugins['orbit-notify'];
    if (typeof plugin.setPaneOpen !== 'function') return 'Orbit Notify has no setPaneOpen';
    await plugin.api.open(); plugin.setTab('todo');
    for (const pane of ['tasks', 'decisions', 'reviews', 'system', 'archived']) plugin.setPaneOpen('todo', pane, open.includes(pane));
    plugin.changed?.(); await plugin.api.refresh?.();
    return true;
  }, open);
  if (done !== true) throw new Error(done);
}
export const unfold = ({ host }) => host.eval(() => { const plugin = window.app.plugins.plugins['orbit-notify']; for (const pane of ['tasks', 'decisions', 'reviews']) plugin.setPaneOpen?.('todo', pane, true); plugin.changed?.(); return true; });

export default [
  {
    id: 'notify-todo', title: 'Orbit 通知的待办', device: 'bob1',
    async prepare({ host }) {
      await todo(host, ['decisions', 'reviews']);
      await waitFor(host, S.tasksFolded, { label: 'the to-do panes as chosen', timeout: TODO_WAIT_MS });
      await waitFor(host, S.options, { label: 'the vote to-do', timeout: TODO_WAIT_MS });
      await waitFor(host, S.review, { label: 'a page that waits for your review', timeout: TODO_WAIT_MS });
      await waitFor(host, S.pullRequest, { label: 'the pull request that asks for your review', timeout: TODO_WAIT_MS });
    },
    cleanup: unfold,
    steps: [
      { target: S.todoTab, text: '“待办”里是等你处理的任务、投票、审阅、同步冲突和新版本，按“任务”“决策”“审阅”和“冲突与升级”分组。' },
      { target: S.options, text: '投票直接点选项按钮，一下就投了。' },
      { target: S.pullRequest, text: '有人在 GitHub 上请你审阅拉取请求时，“审阅”里也有一条，点“打开条目”在项目工作区里打开它。' },
      { target: S.review, text: 'Agent 写的页面等你审阅时，读完点“通过”或“需修改”。' },
    ],
    clip: { target: S.inbox, extend: { left: -5 } },
  },
];
