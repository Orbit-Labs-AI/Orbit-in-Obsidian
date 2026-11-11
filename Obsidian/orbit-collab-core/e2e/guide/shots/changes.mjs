// The changes of a note: the margin's button and the view with the history and the diff.
// The view is being redesigned in this round (0.1.0-dev.6): its targets are found by name.
import { openNote, waitFor, layout, click, byText } from '../ui.mjs';

// Selectors of these shots (orbit-comments/src/margin.js and orbit-collab-core/changes.js).
const S = {
  bubble: '.workspace-leaf.mod-active .orbit-comments-margin-chip',
  tool: '.workspace-leaf.mod-active .orbit-comments-margin-changes',
  dialog: { fn: `$ => $.modal() || $.viewEl('orbit-changes')`, describe: 'the changes view' },
  list: { fn: `$ => { const root = $.modal() || $.viewEl('orbit-changes'); return root && $.all('*', root).find(el => /林知远/.test(el.textContent) && el.children.length && el.getBoundingClientRect().height < 80 && el.getBoundingClientRect().width < 420); }`, describe: 'a change by 林知远 in the history' },
  diff: { fn: `$ => { const root = $.modal() || $.viewEl('orbit-changes'); return root && $.all('[class*="diff"], [class*="hunk"]', root).sort((a, b) => b.getBoundingClientRect().height - a.getBoundingClientRect().height)[0]; }`, describe: 'the diff' },
  highlight: byText('.modal-container button, .workspace-leaf button', '在笔记中高亮'),
};

export default [
  {
    id: 'changes-open', title: '查看别人的修改', device: 'bob1',
    async prepare({ host, seed }) { await layout(host, { left: true, right: false }); await openNote(host, seed.pages.requirements); await waitFor(host, S.tool, { label: 'the changes button' }); },
    steps: [
      { target: S.tool, text: '正文右侧的这个按钮是“查看其他成员的修改”；有圆点时说明别人改过这一页，点它看改动。' },
      { target: S.bubble, text: '旁边的数字是这一页的讨论数，点它展开页边的讨论。' },
    ],
    // The note's title and first lines with the margin's buttons beside them.
    clip: { target: $ => $.rect($.q('.workspace-leaf.mod-active .inline-title'), $.q('.workspace-leaf.mod-active .orbit-comments-margin-chip'), $.q('.workspace-leaf.mod-active .orbit-comments-margin-changes')), extend: { top: 16, left: 16, right: 16, bottom: 90 } },
  },
  {
    id: 'changes-view', title: '一页的修改记录', device: 'bob1',
    async prepare({ host, seed }) {
      await layout(host, { left: false, right: false });
      await openNote(host, seed.pages.requirements);
      await click(host, S.tool);
      await waitFor(host, S.highlight, { label: 'the changes view' });
    },
    steps: [
      { target: S.list, text: '左边按时间列出谁改了这一页，点一条看那次的改动。' },
      { target: S.diff, text: '右边是改动：新增的行标绿，删掉的行标红。' },
      { target: S.highlight, text: '点“在笔记中高亮”，回到笔记里看改了哪几段。' },
    ],
    clip: S.dialog,
  },
];
