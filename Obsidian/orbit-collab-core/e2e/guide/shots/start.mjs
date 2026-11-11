// The first day: the first-run guide (Orbit Identity), the member card with the display name, and the status bar with
// Identity's name, Notify's to-do count and Orbit Sync's state.
import { command, waitFor, byText, type, layout } from '../ui.mjs';

// Selectors of these shots (Identity's dialogs: orbit-identity/src/guide.js and dialogs.js).
const S = {
  guide: '.modal.orbit-guide',
  guideButton: label => byText('.modal.orbit-guide .orbit-guide-step button', label),
  guideDone: byText('.modal.orbit-guide .orbit-ui-modal-footer button', '关闭指南'),
  card: '.modal.orbit-identity-dialog:has(#orbit-identity-alias)',
  cardHero: '.modal.orbit-identity-dialog .orbit-identity-hero',
  alias: '#orbit-identity-alias',
  cardSave: '.modal.orbit-identity-dialog .orbit-ui-modal-footer button.mod-primary',
  // The status bar items of Identity, Notify and Sync (each plugin's own class on its item).
  identity: '.status-bar .orbit-identity-status',
  todo: '.status-bar .orbit-notify-status',
  sync: '.status-bar .orbit-sync-status',
  bar: $ => $.rect($.q('.status-bar .orbit-identity-status'), $.q('.status-bar .orbit-sync-status')),
};

export default [
  {
    id: 'guide-dialog', title: '新手指南', device: 'bob1',
    async prepare({ host }) { await layout(host); await command(host, 'orbit-identity:open-guide'); await waitFor(host, S.guide, { label: 'the guide dialog' }); },
    steps: [
      { target: S.guideButton('设置显示名'), text: '点“设置显示名”，写上队友认得出的名字。' },
      { target: S.guideButton('打开同步状态'), text: '点“打开同步状态”，确认同步正常。' },
      { target: S.guideButton('发送测试通知'), text: '点“发送测试通知”，看系统通知能不能弹出来。' },
      { target: S.guideButton('新建任务'), text: '点“新建任务”，建你的第一个任务。' },
      { target: S.guideDone, text: '看完点“关闭指南”。以后可以用命令“打开新手指南”再打开它。' },
    ],
    clip: S.guide, alone: true,
  },
  {
    id: 'display-name', title: '设置显示名', device: 'bob1',
    async prepare({ host }) {
      await command(host, 'orbit-identity:publish-member-card');
      await waitFor(host, S.alias, { label: 'the alias field' });
      // A member types the name teammates know; the preview above follows the field.
      await host.eval(() => { const input = document.querySelector('#orbit-identity-alias'); input.focus(); input.select(); return true; });
      await type(host, '小满');
    },
    steps: [
      { target: S.cardHero, text: '上面是队友看到的你：名字、@账号，以及别人提及你时写的 @名字。' },
      { target: S.alias, text: '在“别名”里写上队友认得出的名字，比如“小满”。' },
      { target: S.cardSave, text: '点“保存”。你的成员文件夹会跟着改名，原来的链接不会断。' },
    ],
    clip: S.card, alone: true,
  },
  {
    id: 'status-bar', title: '状态栏', device: 'bob1',
    async prepare({ host }) { await layout(host); await waitFor(host, S.sync, { label: 'the Orbit Sync status' }); },
    steps: [
      { target: S.identity, text: '“Orbit · 你的名字”说明 Orbit 已经认出你；点它可以改别名。' },
      { target: S.todo, text: '“待办”后面的数字是等你处理的事项，点它打开 Orbit 通知。' },
      { target: S.sync, text: '勾加时间表示已同步；点它打开同步状态。' },
    ],
    clip: { target: S.bar, extend: { top: 34, left: 10, right: 6, bottom: 4 } },
  },
];
