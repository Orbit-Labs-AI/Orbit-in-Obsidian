// Orbit Comments: commenting on selected text, and the thread with its replies in the margin.
import { openNote, editorSelect, waitFor, layout } from '../ui.mjs';

// Selectors of these shots: the selection pill (orbit-collab-core/comment-selection.js) and the margin
// (orbit-comments/src/margin.js).
const S = {
  selected: { fn: `$ => $.passage('同一个日程最多同时有 3 个有效链接。', $.q('.workspace-leaf.mod-active .cm-content'))`, describe: 'the selected passage' },
  pill: 'button.orbit-comment-selection:not(.is-extra)',
  underline: '.workspace-leaf.mod-active .orbit-comment-underline',
  margin: '.workspace-leaf.mod-active .orbit-comments-margin',
  thread: '.workspace-leaf.mod-active .orbit-comments-note.is-active',
  reply: { fn: `$ => $.text('.workspace-leaf.mod-active .orbit-comments-note.is-active button, .workspace-leaf.mod-active .orbit-comments-note.is-active [role="button"]', '回复')`, describe: 'the reply button of the open thread' },
};

export default [
  {
    id: 'comment-start', title: '评论选中的文字', device: 'bob1',
    async prepare({ host, seed }) {
      await layout(host, { left: false, right: false });
      await openNote(host, seed.pages.requirements);
      await editorSelect(host, '同一个日程最多同时有 3 个有效链接。');
      await waitFor(host, S.pill, { label: 'the comment pill' });
    },
    steps: [
      { target: S.selected, text: '在笔记里选中要讨论的文字。' },
      // Above the pill's right end, past the end of the line above: below it, the badge would sit beside badge 1.
      { target: S.pill, text: '点旁边出现的“评论”，在页边写下你的意见。也可以按 Cmd/Ctrl + Shift + M。', badge: 'top-right' },
    ],
    // The section's heading above and its three lines in full; the next heading below is left out.
    clip: { target: $ => $.rect($.q('button.orbit-comment-selection:not(.is-extra)'), $.passage('同一个日程最多同时有 3 个有效链接。', $.q('.workspace-leaf.mod-active .cm-content'))), extend: { top: 80, left: 30, right: 150, bottom: 34 } },
  },
  {
    id: 'comment-thread', title: '页边的讨论和回复', device: 'bob1',
    async prepare({ host, seed }) {
      await layout(host, { left: false, right: false });
      await openNote(host, seed.pages.requirements);
      await host.eval(async id => { await window.app.plugins.plugins['orbit-comments'].api.reveal({ topicId: id }); return true; }, seed.thread);
      await waitFor(host, S.thread, { label: 'the open comment thread' });
    },
    steps: [
      { target: S.underline, text: '有讨论的文字下面有一条下划线，点它打开讨论。' },
      { target: S.thread, text: '讨论显示在正文右侧的页边，回复按时间排在下面。' },
      { target: S.reply, text: '点“回复”写下你的回复，按 Cmd/Ctrl + Enter 发出。' },
    ],
    // Wide enough on the left for the headings, which start left of the list's text.
    clip: { target: $ => $.rect($.q('.workspace-leaf.mod-active .orbit-comment-underline'), $.q('.workspace-leaf.mod-active .orbit-comments-note.is-active')), extend: { top: 16, left: 34, right: 16, bottom: 16 } },
  },
];
