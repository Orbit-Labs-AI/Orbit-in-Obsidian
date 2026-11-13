// Team activity (Orbit Notify's 团队动态): what the others did since the member last looked, and its statistics.
import { waitFor, layout, hover, click } from '../ui.mjs';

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
// Selectors of the statistics shot (bulletin.js and stats-view.js): the toolbar's controls carry data-action (view,
// stats-range, scope, layout), the tiles data-widget, the heatmap's cells data-day (the newest day is the last cell).
const T = {
  view: { fn: `$ => $.q('${VIEW} [data-action="view"]')`, describe: 'the view switch (动态 | 统计)' },
  stats: { fn: `$ => $.q('${VIEW} [data-action="view"] [data-id="stats"]')`, describe: 'the view switch’s 统计' },
  range: { fn: `$ => $.q('${VIEW} [data-action="stats-range"]')`, describe: 'the range (7 天 · 30 天 · 90 天 · 1 年)' },
  scope: { fn: `$ => $.q('${VIEW} [data-action="scope"]')`, describe: 'the scope button (全部成员)' },
  layout: { fn: `$ => $.q('${VIEW} [data-action="layout"]')`, describe: 'the 编辑布局 button' },
  score: { fn: `$ => $.q('${VIEW} [data-widget="score"] .orbit-ui-stat-value')`, describe: 'the score tile’s figure' },
  day: { fn: `$ => { const cells = $.q('${VIEW} [data-widget="heatmap"]')?.querySelectorAll('.orbit-ui-heat-cell[data-day]'); return cells?.length ? cells[cells.length - 1] : null; }`,
    describe: 'the newest day of the heatmap' },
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
  {
    id: 'team-stats', title: '团队统计', device: 'bob1',
    async prepare({ host }) {
      await layout(host, { left: false, right: false });
      await host.eval(async () => { await window.app.plugins.plugins['orbit-notify'].openBulletin({ focus: true }); return true; });
      await waitFor(host, T.view, { label: 'the view switch of team activity' });
      // A shot taken again finds the dashboard already shown.
      if (await host.eval(() => window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view?.mode !== 'stats')) await click(host, T.stats);
      await waitFor(host, T.score, { label: 'the dashboard’s score' });
      await waitFor(host, T.day, { label: 'the heatmap’s days' });
      // After its first result the board fills in earlier days and then draws once more: the picture waits for that
      // second drawing, or a step's target could be measured while the tiles are being replaced.
      await host.eval(() => new Promise(resolve => setTimeout(() => resolve(true), 2500)));
      await waitFor(host, T.day, { label: 'the heatmap’s days after the board settled' });
    },
    // The shots after this one find the feed again.
    async cleanup({ host }) {
      await host.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view; view?.board?.setEditing?.(false); view?.setMode?.('feed'); return true; });
    },
    steps: [
      { target: T.view, text: '在团队动态顶部切换到“统计”，看团队这段时间的整体情况。' },
      { target: T.range, text: '选择统计的时间范围：7 天、30 天、90 天或 1 年。' },
      { target: T.scope, text: '“全部成员”可以换成某位成员，整个面板就只看他的数字。' },
      { target: T.day, text: '点热力图里的一天，关键数字和关键词就只看那一天；再点一次取消。', badge: 'top' },
      { target: T.layout, text: '“编辑布局”可以拖动、调整大小、移除或添加组件，像整理手机桌面一样。' },
    ],
    // The toolbar with its title, the score with the key figures and the heatmap; room at the sides for the badges.
    clip: { extend: { top: 14, left: 68, right: 44, bottom: 24 } },
  },
];
