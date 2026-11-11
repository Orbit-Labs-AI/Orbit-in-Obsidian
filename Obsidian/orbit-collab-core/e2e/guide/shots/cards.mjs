// Orbit Cards: pasting a GitHub link as a card, switching a card back to a link, and its width.
// Cards can be resized from 0.1.0-dev.6 on: the menu's 加宽, 变窄 and 恢复默认宽度, or the thin handle on the card's edge.
// The #15 card has its own width in the vault (|480), so 恢复默认宽度 is enabled in the picture.
import { openNote, waitFor, layout, click, hover, editorAfter, press, noteText, putNoteText, holdSync } from '../ui.mjs';
import { sleep } from '../../lib.mjs';

// Selectors of these shots (tweet-card/src/controls.js and menu.js).
const S = {
  card: n => ({ fn: `$ => $.all('.workspace-leaf.mod-active .tweet-card-host').find(host => host.textContent.includes('#${n}'))`, describe: `the card of #${n}` }),
  menuButton: n => ({ fn: `$ => $.all('.workspace-leaf.mod-active .tweet-card-host').find(host => host.textContent.includes('#${n}'))?.querySelector('.tweet-card-menu')`, describe: `the menu button of the card #${n}` }),
  asLink: { fn: `$ => $.menuItem('显示为链接')`, describe: 'the menu item 显示为链接' },
  width: { fn: `$ => { const items = ['加宽', '变窄', '恢复默认宽度'].map(title => $.menuItem(title)); return items.every(Boolean) ? $.rect(...items) : null; }`, describe: 'the menu items 加宽, 变窄 and 恢复默认宽度' },
  inline: { fn: `$ => $.passage('lightboat-studio/calendar-ios#9', $.q('.workspace-leaf.mod-active .cm-content'))`, describe: 'the short link pasted inside a sentence' },
};
const ISSUE = 'https://github.com/lightboat-studio/calendar-ios/issues/12', OTHER = 'https://github.com/lightboat-studio/calendar-ios/issues/9';
// A paste as the editor receives it (the system clipboard is never used): Orbit Cards writes a GitHub address as a
// short card link on an empty line and as a plain short link inside a sentence.
const paste = (host, url) => host.eval(url => {
  const cm = window.app.workspace.activeEditor?.editor?.cm, data = new DataTransfer();
  data.setData('text/plain', url);
  cm.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  return true;
}, url);

export default [
  {
    id: 'card-paste', title: '粘贴链接显示为卡片', device: 'bob1',
    async prepare(ctx) {
      const { host, seed } = ctx;
      await layout(host, { left: false, right: false });
      ctx.saved = await noteText(host, seed.pages.checklist);
      await holdSync(host, true);
      await openNote(host, seed.pages.checklist);
      await editorAfter(host, '日程共享的代码在这个拉取请求里：');
      // A GitHub address pasted on an empty line, then one pasted inside a sentence.
      await press(host, 'Enter'); await host.type('有一个已知问题：'); await press(host, 'Enter');
      await paste(host, ISSUE);
      await press(host, 'Enter'); await press(host, 'Enter'); await host.type('推送文案的进展见 ');
      await paste(host, OTHER); await host.type('。');
      // The cursor off both lines, so both render as members see them.
      await editorAfter(host, '日程共享的代码在这个拉取请求里：');
      await waitFor(host, S.card(12), { label: 'the pasted card', timeout: 15000 });
      await sleep(600);
    },
    async cleanup(ctx) { if (ctx.saved) await putNoteText(ctx.host, ctx.seed.pages.checklist, ctx.saved); await holdSync(ctx.host, false); },
    steps: [
      { target: S.card(12), text: '在空行粘贴 GitHub 议题或拉取请求的网址，这一行就显示为卡片：标题、编号和状态。' },
      { target: S.inline, text: '在句子里粘贴时只写成短链接，不显示卡片。' },
    ],
    clip: { target: $ => $.rect($.all('.workspace-leaf.mod-active .tweet-card-host').find(host => host.textContent.includes('#12')), $.passage('推送文案的进展见', $.q('.workspace-leaf.mod-active .cm-content')), $.passage('lightboat-studio/calendar-ios#9', $.q('.workspace-leaf.mod-active .cm-content'))), extend: { top: 22, left: 30, right: 30, bottom: 16 } },
  },
  {
    id: 'card-menu', title: '把卡片换回链接', device: 'bob1',
    async prepare({ host, seed }) {
      await layout(host, { left: false, right: false });
      await openNote(host, seed.pages.checklist, { mode: 'preview' });
      await waitFor(host, S.card(15), { label: 'the card of #15', timeout: 15000 });
      await hover(host, S.card(15));
      await click(host, S.menuButton(15));
      await waitFor(host, S.asLink, { label: 'the card menu' });
    },
    steps: [
      { target: S.menuButton(15), text: '把指针移到卡片上，点右上角的菜单按钮（也可以右键卡片）。' },
      { target: S.asLink, text: '选“显示为链接”，卡片就变回一行链接；以后可以再“显示为卡片”。' },
      { target: S.width, text: '“加宽”“变窄”和“恢复默认宽度”调整卡片的宽度；也可以像图片一样拖动卡片边缘的细手柄，双击手柄恢复默认宽度。' },
    ],
    // The line above the card in full; the list below the menu is left out.
    clip: { target: $ => $.rect($.all('.workspace-leaf.mod-active .tweet-card-host').find(host => host.textContent.includes('#15')), $.menu()), extend: { top: 34, left: 16, right: 16, bottom: 6 } },
  },
];
