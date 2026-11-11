// Mentions: writing @ and a name in a note, and where the mention arrives (Orbit Notify's Activity tab).
import { openNote, editorAfter, press, type, waitFor, noteText, putNoteText, holdSync, byText, layout } from '../ui.mjs';

// Selectors of these shots: Identity's mention list (orbit-collab-core/people.js MentionSuggest) and Notify's inbox
// (orbit-notify/src/view.js: tabs with data-tab, rows with their kind chip).
const S = {
  typed: { fn: `$ => $.passage('请 @', $.q('.workspace-leaf.mod-active .cm-content'))`, describe: 'the typed “请 @” in the active note' },
  member: name => byText('.suggestion-container .suggestion-item', name),
  // The picture's region: Orbit 通知 from its header to a little below its last section (as in notify.mjs).
  inbox: { fn: `$ => { const view = $.viewEl('orbit-notify-inbox'), r = view.getBoundingClientRect(), last = $.all('section.orbit-ui-pane', view).filter(el => el.getBoundingClientRect().height > 0).pop(); return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height - 34, last ? last.getBoundingClientRect().bottom - r.y + 14 : r.height) }; }`, describe: 'Orbit 通知 from its header to its last section' },
  activityTab: '.workspace-leaf-content[data-type="orbit-notify-inbox"] button[data-tab="activity"]',
  mentionRow: { fn: `$ => $.all('.workspace-leaf-content[data-type="orbit-notify-inbox"] .orbit-notify-row').find(row => row.querySelector('.orbit-notify-kind')?.textContent.trim() === '提及')`, describe: 'the inbox row whose kind is 提及' },
};
const LINE = '3. 应用商店截图换成新配色。';

export default [
  {
    id: 'mention-write', title: '提及队友', device: 'bob1',
    async prepare(ctx) {
      const { host, seed } = ctx;
      await layout(host, { left: false, right: false });
      ctx.saved = await noteText(host, seed.pages.meeting);
      await holdSync(host, true);
      await openNote(host, seed.pages.meeting);
      await editorAfter(host, LINE);
      await press(host, 'Enter'); await type(host, '截图今天下班前发群里，请 @');
      await waitFor(host, S.member('林知远'), { label: 'the mention list' });
    },
    async cleanup(ctx) { await press(ctx.host, 'Escape'); if (ctx.saved) await putNoteText(ctx.host, ctx.seed.pages.meeting, ctx.saved); await holdSync(ctx.host, false); },
    steps: [
      { target: S.typed, text: '在笔记里输入 @，后面可以接名字的头一两个字。' },
      { target: S.member('@所有人'), text: '列表最上面的“@所有人”会提醒每一个人，只在确实需要时用。' },
      { target: S.member('林知远'), text: '平时选中要提醒的队友，Orbit 会写成“@”加对方的名字，对方会在 Orbit 通知里收到提醒。' },
    ],
    clip: { target: $ => $.rect($.q('.suggestion-container'), $.passage('请 @', $.q('.workspace-leaf.mod-active .cm-content'))), extend: { top: 25, left: 300, right: 40, bottom: -1 } },
  },
  {
    id: 'mention-inbox', title: '提及出现在 Orbit 通知里', device: 'bob1',
    async prepare({ host }) {
      await layout(host, { left: false, right: true });
      await host.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify']; await plugin.api.open(); plugin.setTab?.('activity'); await plugin.api.refresh?.(); return true; });
      await waitFor(host, S.mentionRow, { label: 'the mention row', timeout: 30000 });
    },
    steps: [
      { target: S.activityTab, text: '打开右侧栏的 Orbit 通知，切到“动态”。' },
      { target: S.mentionRow, text: '有人提及你时，“提及”下面多一条，写着谁在哪一页提到了你；点它就打开那一行。' },
    ],
    // From the sidebar's left edge: the margin would show a sliver of the note beside it.
    clip: { target: S.inbox, extend: { left: -5 } },
  },
];
