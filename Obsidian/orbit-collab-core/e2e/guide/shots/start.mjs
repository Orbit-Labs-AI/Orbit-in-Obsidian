import { command, waitFor, byText, type, layout } from '../ui.mjs';

const S = {
  guide: '.modal.orbit-guide',
  guideButton: label => byText('.modal.orbit-guide .orbit-guide-step button', label),
  guideDone: byText('.modal.orbit-guide .orbit-ui-modal-footer button', '关闭指南'),
  card: '.modal.orbit-identity-dialog:has(#orbit-identity-alias)',
  cardHero: '.modal.orbit-identity-dialog .orbit-identity-hero',
  alias: '#orbit-identity-alias',
  cardSave: '.modal.orbit-identity-dialog .orbit-ui-modal-footer button.mod-primary',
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
      { target: S.guideButton('设置显示名'), text: '在“身份已识别”这一步点“设置显示名”，写上队友认得出的名字。' },
      { target: S.guideButton('打开同步状态'), text: '在“同步正常”这一步点“打开同步状态”，确认同步正常。' },
      { target: S.guideButton('发送测试通知'), text: '在“通知”这一步点“发送测试通知”，看系统通知能不能弹出来。' },
      { target: S.guideButton('带我看看'), text: '在“简短导览”这一步点“带我看看”：导览依次指向分栏视图的各栏、看板、通知、评论和决策，按 Enter 继续，按 Esc 结束，下次从停下的地方继续。' },
      { target: S.guideButton('新建任务'), text: '在“第一个任务”这一步点“新建任务”，建你的第一个任务。' },
      { target: S.guideDone, text: '看完点“关闭指南”。以后可以用命令“打开新手指南”或“带我看看：界面导览”再打开，也可以在“设置 → Orbit Identity → 新成员”里打开。' },
    ],
    clip: S.guide, alone: true,
  },
  {
    id: 'display-name', title: '设置显示名', device: 'bob1',
    async prepare({ host }) {
      await command(host, 'orbit-identity:publish-member-card');
      await waitFor(host, S.alias, { label: 'the alias field' });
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
