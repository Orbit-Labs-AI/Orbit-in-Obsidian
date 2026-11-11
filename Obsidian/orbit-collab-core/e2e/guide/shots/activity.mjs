// Team activity (Orbit Notify's 团队动态): what the others did since the member last looked.
import { waitFor, layout, hover } from '../ui.mjs';

// Selectors of this shot (orbit-notify/src/bulletin.js: the toolbar's buttons carry data-action; each row is an
// .orbit-notify-feed-row whose .orbit-notify-feed-item names the page; the row's actions, 查看改动 among them, show only
// while the pointer is over the row).
const VIEW = '.workspace-leaf-content[data-type="orbit-notify-bulletin"]';
const CREATED = '1.4 已知问题', EDITED = '1.4 发布推广计划';
const row = title => `$.all(${JSON.stringify(`${VIEW} .orbit-notify-feed-row:not(.is-sub)`)}).find(row => row.querySelector('.orbit-notify-feed-item')?.textContent.trim() === ${JSON.stringify(title)})`;
const S = {
  range: { fn: `$ => $.q('${VIEW} [data-action="range"]')`, describe: 'the range button (自上次查看)' },
  created: { fn: `$ => ${row(CREATED)}`, describe: `the row of the new page ${CREATED}` },
  edited: { fn: `$ => ${row(EDITED)}`, describe: `the row of the edited page ${EDITED}` },
  // Found only once the row's actions have faded in, so the picture shows the button.
  changes: { fn: `$ => { const button = ${row(EDITED)}?.querySelector('[data-action="changes"]'); return button && Number(getComputedStyle(button.closest('.orbit-ui-cell') || button).opacity) > 0.99 ? button : null; }`,
    describe: `the 查看改动 button of the row ${EDITED}, shown while the pointer is over the row` },
  seen: { fn: `$ => $.q('${VIEW} [data-action="seen"]')`, describe: 'the 全部标为已看 button' },
};

export default [
  {
    id: 'team-activity', title: '团队动态', device: 'bob1',
    async prepare({ host }) {
      await layout(host, { left: false, right: false });
      await host.eval(async () => { await window.app.plugins.plugins['orbit-notify'].openBulletin({ focus: true }); return true; });
      await waitFor(host, S.edited, { label: 'the rows of team activity' });
      // The pointer rests on the edited page's row, as a member's does before clicking 查看改动.
      await hover(host, S.edited);
      await waitFor(host, S.changes, { label: 'the row’s 查看改动' });
    },
    // Put back before each attempt at the picture: opening the view again redraws its rows, which ends the hover.
    pointer: S.edited,
    steps: [
      { target: S.range, text: '默认列出你上次查看之后的动态，也可以看今天、7 天或 30 天内的。' },
      { target: S.created, text: '每一行写明谁对哪个页面或条目做了什么，右边是文件夹和时间；点一行就打开它。', badge: 'left' },
      { target: S.changes, text: '修改过的页面，指针移到行上时出现“查看改动”，点它看这一页改了什么。' },
      { target: S.seen, text: '看完点“全部标为已看”，下次只列新的动态。' },
    ],
    // The toolbar and the rows below it, with the third row under the hovered one; room at the sides for the badges.
    clip: { extend: { top: 14, left: 44, right: 44, bottom: 70 } },
  },
];
