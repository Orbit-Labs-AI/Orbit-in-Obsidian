// Team activity (Orbit Notify's 团队动态): what the others changed since the member last looked.
// Being redesigned in this round (0.1.0-dev.6): the targets are its view type, data-action hooks and visible names.
import { waitFor, layout, byText } from '../ui.mjs';

// Selectors of this shot (orbit-notify/src/bulletin.js).
const VIEW = '.workspace-leaf-content[data-type="orbit-notify-bulletin"]';
const S = {
  view: $ => $.viewEl('orbit-notify-bulletin'),
  range: { fn: `$ => $.all('${VIEW} [role="tablist"], ${VIEW} .orbit-ui-segmented, ${VIEW} button').find(el => /今天/.test(el.textContent) && /7 天/.test(el.textContent)) || $.text('${VIEW} button', '自上次')`, describe: 'the range control (自上次访问, 今天, 7 天)' },
  row: { fn: `$ => $.all('${VIEW} [role="listitem"], ${VIEW} [class*="row"]').find(el => el.textContent.includes('1.4 已知问题') && el.getBoundingClientRect().height < 90)`, describe: 'the row of the page 1.4 已知问题' },
  changes: { fn: `$ => { const row = $.all('${VIEW} [role="listitem"], ${VIEW} [class*="row"]').find(el => el.textContent.includes('1.4 已知问题') && el.getBoundingClientRect().height < 90); return row && ($.q('[data-action="changes"]', row) || $.text('button', '查看改动', row)); }`, describe: 'the row’s 查看改动' },
  seen: { fn: `$ => $.q('${VIEW} [data-action="seen"]') || $.text('${VIEW} button', '全部标为已看')`, describe: 'the 全部标为已看 button' },
};

export default [
  {
    id: 'team-activity', title: '团队动态', device: 'bob1',
    async prepare({ host }) {
      await layout(host, { left: false, right: false });
      await host.eval(async () => { await window.app.plugins.plugins['orbit-notify'].openBulletin({ focus: true }); return true; });
      await waitFor(host, S.row, { label: 'a row in team activity' });
    },
    steps: [
      { target: S.range, text: '默认列出你上次查看之后别人的变化，也可以看今天或 7 天内的。' },
      { target: S.row, text: '每一行是一位队友新建、修改或删除的一个页面，点页面名打开它。' },
      { target: S.changes, text: '点“查看改动”看这一页具体改了什么。' },
      { target: S.seen, text: '看完点“全部标为已看”，下次只列新的变化。' },
    ],
    // The steps with the title above them and the next rows below.
    clip: { extend: { top: 46, left: 24, right: 24, bottom: 130 } },
  },
];
