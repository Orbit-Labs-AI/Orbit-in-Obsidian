// Orbit Decisions: /投票 in a note, the quick vote, and the vote card where members vote.
import { openNote, editorAfter, press, type, waitFor, noteText, putNoteText, holdSync, byText, click, layout } from '../ui.mjs';

// Selectors of these shots: the slash menu (orbit-decisions/src/plugin.js DecisionSlashSuggest), the quick vote
// (quick.js) and the card (card.js).
const S = {
  typed: { fn: `$ => $.passage('/投票', $.q('.workspace-leaf.mod-active .cm-content'))`, describe: 'the typed “/投票”' },
  suggestion: byText('.suggestion-container .suggestion-item', '发起投票'),
  quick: '.orbit-decisions-quick',
  question: '.orbit-decisions-quick-question',
  options: '.orbit-decisions-quick-options',
  deadline: '.orbit-decisions-quick .orbit-decisions-quick-deadline',
  start: '.orbit-decisions-quick-footer button.mod-primary',
  card: '.workspace-leaf.mod-active .orbit-decisions-card',
  cardHead: '.workspace-leaf.mod-active .orbit-decisions-card .orbit-ui-card-header',
  vote: '.workspace-leaf.mod-active .orbit-decisions-card .orbit-decisions-card-footer button.mod-primary',
};

async function slash(ctx) {
  const { host, seed } = ctx;
  await layout(host, { left: false, right: false });
  ctx.saved = await noteText(host, seed.pages.meeting);
  await holdSync(host, true);
  await openNote(host, seed.pages.meeting);
  // A new line after the week's list: Enter continues the list, a second Enter leaves it.
  await editorAfter(host, '3. 应用商店截图换成新配色。');
  await press(host, 'Enter'); await press(host, 'Enter'); await type(host, '/投票');
  await waitFor(host, S.suggestion, { label: 'the slash menu' });
}
async function restore(ctx) { await press(ctx.host, 'Escape'); await press(ctx.host, 'Escape'); if (ctx.saved) await putNoteText(ctx.host, ctx.seed.pages.meeting, ctx.saved); await holdSync(ctx.host, false); }

export default [
  {
    id: 'vote-slash', title: '用 /投票 发起投票', device: 'bob1',
    prepare: slash, cleanup: restore,
    steps: [
      { target: S.typed, text: '在新的一行开头输入 /投票。' },
      { target: S.suggestion, text: '选“发起投票”，就在这一行填问题和选项。' },
    ],
    // The list's last line above in full; the line before it is left out.
    clip: { target: $ => $.rect($.q('.suggestion-container'), $.passage('/投票', $.q('.workspace-leaf.mod-active .cm-content'))), extend: { top: 25, left: 60, right: 50, bottom: 10 } },
  },
  {
    id: 'vote-quick', title: '填写投票', device: 'bob1',
    async prepare(ctx) {
      await slash(ctx);
      await click(ctx.host, S.suggestion);
      await waitFor(ctx.host, S.quick, { label: 'the quick vote' });
      await click(ctx.host, S.question); await type(ctx.host, '应用商店截图用哪套配色？');
      await click(ctx.host, S.options); await type(ctx.host, '湖蓝（新主色）\n暖白\n两套都做，A/B 测试');
    },
    cleanup: restore,
    steps: [
      { target: S.question, text: '第一行写要决定的问题。' },
      { target: S.options, text: '下面每行写一个选项。' },
      { target: S.deadline, text: '需要的话选一个截止日期；不选就没有截止时间，由发起人结束投票。' },
      { target: S.start, text: '点“开始投票”（或按 Cmd/Ctrl + Enter），投票卡片就插在这一行。' },
    ],
    // The panel alone (it hangs from the page's body): the window behind it is blanked, so its margin shows no cut text.
    clip: S.quick,
    blank: ['body > .app-container', 'body > .titlebar'],
  },
  {
    id: 'vote-card', title: '在投票卡片上投票', device: 'bob1',
    async prepare({ host, seed }) {
      await layout(host, { left: false, right: false });
      await openNote(host, seed.pages.meeting, { mode: 'preview' });
      await waitFor(host, S.card, { label: 'the vote card' });
      // In the middle of the view, clear of the status bar that floats over the bottom of the note.
      await host.eval(() => { document.querySelector('.workspace-leaf.mod-active .orbit-decisions-card')?.scrollIntoView({ block: 'center' }); return true; });
      await new Promise(resolve => setTimeout(resolve, 400));
    },
    steps: [
      { target: S.cardHead, text: '卡片上是问题、状态、截止时间和已经投票的人数。' },
      { target: S.vote, text: '点“投票”，选一个选项。截止时每台设备自己算出结果，不需要谁去统计。' },
    ],
    clip: S.card,
    hide: ['.status-bar', '.status-bar *'],
  },
];
