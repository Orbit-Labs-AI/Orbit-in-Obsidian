// Orbit Notify: the To-do tab of Orbit 通知, where votes and reviews wait with their buttons (tasks: tasks.mjs).
import { waitFor, layout } from '../ui.mjs';

// Selectors of these shots (orbit-notify/src/view.js: tabs with data-tab, sections with data-pane, buttons with
// data-action).
const INBOX = '.workspace-leaf-content[data-type="orbit-notify-inbox"]';
const S = {
  // The picture's region: the view from its header to a little below its last section (sections are as tall as their
  // rows, so the rest of the sidebar is empty). The same in mentions.mjs and tasks.mjs.
  inbox: { fn: `$ => { const view = $.viewEl('orbit-notify-inbox'), r = view.getBoundingClientRect(), last = $.all('section.orbit-ui-pane', view).filter(el => el.getBoundingClientRect().height > 0).pop(); return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height - 34, last ? last.getBoundingClientRect().bottom - r.y + 14 : r.height) }; }`, describe: 'Orbit 通知 from its header to its last section' },
  todoTab: `${INBOX} button[data-tab="todo"]`,
  options: { fn: `$ => $.rect($.all('${INBOX} [data-pane="decisions"] .orbit-notify-row [data-action^="vote:"]'))`, describe: 'the option buttons of the vote to-do' },
  vote: { fn: `$ => $.q('${INBOX} [data-pane="decisions"] .orbit-notify-row')`, describe: 'the vote to-do' },
  review: { fn: `$ => { const row = $.q('${INBOX} [data-pane="reviews"] .orbit-notify-row'); return row && $.rect($.all('button', row).filter(b => /通过|需修改/.test(b.textContent))); }`, describe: 'the 通过 and 需修改 buttons of a review to-do' },
};

// Orbit 通知 on its To-do tab, with only the named sections open (the others fold to their headers). tasks.mjs uses it
// for the task to-do.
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
    async prepare({ host }) { await todo(host, ['decisions', 'reviews']); await waitFor(host, S.options, { label: 'the vote to-do', timeout: 20000 }); },
    cleanup: unfold,
    steps: [
      { target: S.todoTab, text: '“待办”里是等你处理的任务、投票、审阅和更新，按类别分组。' },
      { target: S.options, text: '投票直接点选项按钮，一下就投了。' },
      { target: S.review, text: 'Agent 写的页面等你审阅时，读完点“通过”或“需修改”。' },
    ],
    // From the sidebar's left edge: the margin would show a sliver of the note beside it.
    clip: { target: S.inbox, extend: { left: -5 } },
  },
];
