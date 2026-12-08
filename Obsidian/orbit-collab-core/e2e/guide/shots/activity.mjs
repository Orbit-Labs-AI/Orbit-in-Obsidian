import { waitFor, layout, hover, click, rectOf, install } from '../ui.mjs';
import { sleep } from '../../lib.mjs';

const VIEW = '.workspace-leaf-content[data-type="orbit-notify-bulletin"]';
export const STATUS_BAR_MARGIN_PX = 8;
const CREATED = '1.4 已知问题', EDITED = '1.4 发布推广计划';
const row = title => `$.all(${JSON.stringify(`${VIEW} .orbit-notify-feed-row:not(.is-sub)`)}).find(row => row.querySelector('.orbit-notify-feed-item')?.textContent.trim() === ${JSON.stringify(title)})`;
const S = {
  sharedTab: { fn: `$ => $.q('${VIEW} [data-action="shared-tab"]')`, describe: 'the switch between Board and Team activity' },
  range: { fn: `$ => $.q('${VIEW} [data-action="range"]')`, describe: 'the range button (自上次查看)' },
  created: { fn: `$ => ${row(CREATED)}`, describe: `the row of the new page ${CREATED}` },
  edited: { fn: `$ => ${row(EDITED)}`, describe: `the row of the edited page ${EDITED}` },
  changes: { fn: `$ => { const button = ${row(EDITED)}?.querySelector('[data-action="changes"]'); return button && Number(getComputedStyle(button.closest('.orbit-ui-cell') || button).opacity) > 0.99 ? button : null; }`,
    describe: `the 查看改动 button of the row ${EDITED}, shown while the pointer is over the row` },
  seen: { fn: `$ => $.q('${VIEW} [data-action="seen"]')`, describe: 'the 全部标为已看 button' },
};
const T = {
  view: { fn: `$ => $.q('${VIEW} [data-action="view"]')`, describe: 'the view switch (动态 | 统计)' },
  stats: { fn: `$ => $.q('${VIEW} [data-action="view"] [data-id="stats"]')`, describe: 'the view switch’s 统计' },
  range: { fn: `$ => $.q('${VIEW} [data-action="stats-range"]')`, describe: 'the range (7 天 · 30 天 · 90 天 · 1 年)' },
  scope: { fn: `$ => $.q('${VIEW} [data-action="scope"]')`, describe: 'the scope button (全部成员)' },
  layout: { fn: `$ => $.q('${VIEW} [data-action="layout"]')`, describe: 'the 编辑布局 button' },
  score: { fn: `$ => $.q('${VIEW} [data-widget="score"] .orbit-ui-stat-value')`, describe: 'the score tile’s figure' },
  day: { fn: `$ => { const floor = Math.min(innerHeight, document.querySelector('.status-bar')?.getBoundingClientRect().top || innerHeight) - ${STATUS_BAR_MARGIN_PX}; const cells = [...($.q('${VIEW} [data-widget="heatmap"]')?.querySelectorAll('.orbit-ui-heat-cell[data-day]') || [])].filter(cell => { const r = cell.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= floor; }); return cells.length ? cells[cells.length - 1] : null; }`,
    describe: 'the newest day of the heatmap that the window shows whole, above the status bar' },
  ready: { fn: `$ => { const board = $.q('${VIEW} .orbit-notify-stats[data-load-phase="ready"]'); return board && !board.querySelector('.orbit-ui-widget[data-state="pending"]') ? board : null; }`,
    describe: 'the dashboard, ready, with no tile pending' },
};
export const LEGACY_SETTLE_MS = 2500;
export const READY_WAIT_MS = 30000;
export const HOVER_ATTEMPTS = 6;
export const REVEAL_WAIT_MS = 2500;
export const ROW_STILL_MS = 400;
export const ROW_STILL_WAIT_MS = 10000;

async function rowAtRest(host, target) {
  const end = Date.now() + ROW_STILL_WAIT_MS;
  let before = await waitFor(host, target, { label: 'the rows of team activity' });
  for (;;) {
    await sleep(ROW_STILL_MS);
    const now = await rectOf(host, target, { scroll: false });
    if (now && ['x', 'y', 'width', 'height'].every(key => Math.abs(now[key] - before[key]) < 1)) return now;
    if (Date.now() > end) throw new Error(`the row kept moving: ${target.describe}`);
    before = now || await waitFor(host, target, { label: 'the rows of team activity' });
  }
}
async function pointerOn(host, target) {
  await install(host);
  return host.eval(fn => { const found = (0, eval)(`(${fn})`)(window.__guide.$); if (!found) return { row: false }; const r = found.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { row: true, hovered: found.matches(':hover'), hit: hit ? (found.contains(hit) ? 'the row' : `${hit.tagName.toLowerCase()}.${String(hit.className).split(' ').slice(0, 2).join('.')}`) : 'nothing' }; }, target.fn);
}
async function revealOnHover(host, target, control, label) {
  let missed = null;
  for (let attempt = 0; attempt < HOVER_ATTEMPTS; attempt++) {
    await rowAtRest(host, target);
    await hover(host, target);
    try { return await waitFor(host, control, { label, timeout: REVEAL_WAIT_MS }); } catch (error) { missed = error; }
  }
  throw new Error(`${missed.message}; after ${HOVER_ATTEMPTS} hovers the row reads ${JSON.stringify(await pointerOn(host, target))}`);
}

export default [
  {
    id: 'team-activity', title: '团队动态', device: 'bob1',
    async prepare({ host }) {
      await layout(host, { left: false, right: false });
      await host.eval(async () => { await window.app.plugins.plugins['orbit-notify'].openBulletin({ focus: true }); return true; });
      await revealOnHover(host, S.edited, S.changes, 'the row’s 查看改动');
    },
    pointer: S.edited,
    steps: [
      { target: S.sharedTab, text: '团队动态和看板共用一个标签页，点最左边的看板图标就切回看板。' },
      { target: S.range, text: '默认列出你上次查看之后的动态，也可以看今天、7 天或 30 天内的。' },
      { target: S.created, text: '每一行写明谁对哪个页面或条目做了什么，右边是文件夹和时间；点一行就打开它。', badge: 'left' },
      { target: S.changes, text: '修改过的页面，指针移到行上时出现“查看改动”，点它看这一页改了什么。' },
      { target: S.seen, text: '看完点“全部标为已看”，下次只列新的动态。' },
    ],
    clip: { extend: { top: 14, left: 44, right: 44, bottom: 70 } },
  },
  {
    id: 'team-stats', title: '团队统计', device: 'bob1',
    async prepare({ host }) {
      await layout(host, { left: false, right: false });
      await host.eval(async () => { await window.app.plugins.plugins['orbit-notify'].openBulletin({ focus: true }); return true; });
      await waitFor(host, T.view, { label: 'the view switch of team activity' });
      if (await host.eval(() => window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view?.mode !== 'stats')) await click(host, T.stats);
      await waitFor(host, T.score, { label: 'the dashboard’s score' });
      const phased = await host.eval(view => Boolean(document.querySelector(`${view} .orbit-notify-stats[data-load-phase]`)), VIEW);
      if (phased) await waitFor(host, T.ready, { label: 'the dashboard’s load state ready with every tile drawn', timeout: READY_WAIT_MS });
      else await host.eval(ms => new Promise(resolve => setTimeout(() => resolve(true), ms)), LEGACY_SETTLE_MS);
      await host.eval(view => { for (const el of document.querySelectorAll(`${view}, ${view} *`)) if (el.scrollTop) el.scrollTop = 0; return true; }, VIEW);
      await waitFor(host, T.day, { label: 'the heatmap’s days after the board settled' });
    },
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
    clip: { extend: { top: 14, left: 68, right: 34, bottom: 24 } },
  },
];
