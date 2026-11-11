// The changes of a note (orbit-collab-core/changes.js), round Feature 12 (0.1.0-dev.6), on the TeamHub-shaped vault.
// A scratch clone in the environment writes a note that three members (maint, bob, carol) changed twelve times, as Git
// commits with their identities and dates, and pushes it; maint and bob1 pull it. On bob1:
// - the view opens in a tab of the main area from the comments margin's changes button, selected on the aggregate
//   "since you last looked", and from team activity, which shows the same tab;
// - the rail shows a node per change with its editor, newest on top, and a second lane where two members' work overlapped;
// - a click shows one change, Shift-click a range, the member filter removes another member's hunks, a change of only
//   front matter shows property chips and no line (含属性 shows its lines), and a folded stretch unfolds 20 lines a click;
// - 在笔记中高亮 opens the note and flashes the passage;
// - the view opens when, of the plugins that bundle the module, only Orbit Comments or only Orbit Notify runs (Identity
//   always runs: every plugin that bundles the module needs it), and the registration leaves nothing behind when its last
//   owner unloads;
// - the view is photographed at 1,200 and 700 px in the light and the dark theme (and side by side, and with chips).
// Selectors: the view type `orbit-changes`, the root class `orbit-changes-view`, `data-change` on the rail's nodes (the
// change's newest commit, `since` for the aggregate) and `data-action="highlight"` on 在笔记中高亮.
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { git as gitRaw, noreply } from '../env.mjs';
import { syncNow, pauseSync, resumeSync, readNote, sleep } from '../lib.mjs';

const NOTE = '产品与研发/示例项目/产品规划.md', TITLE = '产品规划', MINUTE = 60000;
const items = (word, count) => Array.from({ length: count }, (_, index) => `- ${word}第 ${index + 1} 条`);
// The note as maint creates it: front matter, five sections and a long appendix, so unchanged stretches fold.
const BASE = ['---', 'added: 2026-11-01', 'updated: 2026-11-01', 'Author:', '  - maint', '---', '', '## 背景', '', ...items('背景', 8), '', '## 目标', '',
  ...items('目标', 8), '', '## 需要的规划', '', '### 调研', '', ...items('调研', 8), '', '### 路线图', '', ...items('路线图', 8), '', '## 风险', '',
  ...items('风险', 8), '', '## 附录', '', ...items('附录', 24), ''];
const replace = (from, to) => lines => lines.map(line => (line === from ? to : line));
const after = (anchor, ...added) => lines => { const at = lines.indexOf(anchor); return [...lines.slice(0, at + 1), ...added, ...lines.slice(at + 1)]; };
const drop = line => lines => lines.filter(item => item !== line);
const both = (...edits) => lines => edits.reduce((text, edit) => edit(text), lines);
// Twelve changes by three members, oldest first: [login, minutes ago, edit]. carol works from 360 to 340 minutes ago
// while bob changes the note at 350, and from 20 to 5 minutes ago while maint does at 10: those two overlaps take a
// second lane. maint's change at 420 touches only the front matter; carol's at 360 changes two passages far apart.
const STEPS = [
  ['maint', 600, () => BASE],
  ['bob', 540, replace('- 背景第 2 条', '- 背景第 2 条（补充了数据来源）')],
  ['carol', 480, after('- 路线图第 8 条', '- 路线图：第三季度发布测试版')],
  ['maint', 420, both(replace('updated: 2026-11-01', 'updated: 2026-11-08'), after('  - maint', '  - carol'))],
  ['carol', 360, both(replace('- 背景第 1 条', '- 背景第 1 条（carol 改写）'), replace('- 附录第 24 条', '- 附录第 24 条（carol 改写）'))],
  ['bob', 350, replace('- 目标第 3 条', '- 目标第 3 条：用户留存提升 10%')],
  ['carol', 340, after('- 附录第 24 条（carol 改写）', '- 附录：参考资料清单')],
  ['maint', 240, drop('- 调研第 4 条')],
  ['bob', 120, both(replace('- 风险第 2 条', '- 风险第 2 条：预算可能不足'), replace('updated: 2026-11-08', 'updated: 2026-11-10'))],
  ['carol', 20, after('- 调研第 8 条', '- 新增：用户访谈记录')],
  ['maint', 10, replace('- 风险第 5 条', '- 风险第 5 条：上线时间需要再评估')],
  ['carol', 5, both(after('- 附录：参考资料清单', '- 附录：竞品对比表'), replace('- 目标第 1 条', '- 目标第 1 条：先完成核心流程'))],
];

// The history, written in a scratch clone of the environment's remote (no device's working tree sees the steps) and
// pushed while both devices' syncs wait. Returns [{ login, ago, sha }], oldest first, and the note's final text.
async function writeHistory(ctx) {
  const env = ctx.env, home = ctx.device('maint').home, dir = path.join(env.root, 'changes-history'), now = Date.now(), heads = [];
  await gitRaw(env.root, ['clone', '-q', '--branch', 'collab', env.remote, dir], home);
  let lines = [];
  for (const [login, ago, edit] of STEPS) {
    lines = edit(lines);
    const file = path.join(dir, ...NOTE.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, lines.join('\n'));
    const date = new Date(now - ago * MINUTE).toISOString();
    await gitRaw(dir, ['add', '--', NOTE], home);
    await gitRaw(dir, ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', `docs: ${login} edits ${TITLE}`], home,
      { GIT_AUTHOR_NAME: login, GIT_AUTHOR_EMAIL: noreply(login), GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: login, GIT_COMMITTER_EMAIL: noreply(login), GIT_COMMITTER_DATE: date });
    heads.push({ login, ago, sha: (await gitRaw(dir, ['rev-parse', 'HEAD'], home)).trim() });
  }
  await gitRaw(dir, ['push', '-q', 'origin', 'collab'], home);
  return { heads, text: lines.join('\n') };
}

// Page: what the changes view of a note shows: the rail's nodes, the selection, the caption, chips, blocks, folds and
// lines of the diff, and the toolbar's height.
function viewOf(note) {
  const leaf = window.app.workspace.getLeavesOfType('orbit-changes').find(item => item.view?.path === note || item.getViewState?.()?.state?.path === note);
  const root = leaf?.view?.contentEl;
  if (!root?.classList.contains('orbit-changes-view')) return leaf ? { placeholder: true, type: leaf.view?.getViewType?.() } : null;
  const pane = root.querySelector('.orbit-changes-diff'), text = node => node.textContent.trim();
  return {
    active: window.app.workspace.activeLeaf === leaf, main: leaf.getRoot() === window.app.workspace.rootSplit, title: leaf.view.getDisplayText(), width: root.clientWidth,
    leaves: window.app.workspace.getLeavesOfType('orbit-changes').filter(item => (item.view?.path || item.getViewState?.()?.state?.path) === note).length,
    rows: [...root.querySelectorAll('.orbit-changes-node-row')].map(row => ({ change: row.dataset.change, editor: row.dataset.editor, lane: row.dataset.lane, selected: row.classList.contains('is-selected'), dimmed: row.classList.contains('is-dimmed'), detail: text(row.querySelector('.mod-detail') || row) })),
    branches: root.querySelectorAll('.orbit-changes-graph .orbit-changes-edge.is-branch').length,
    range: root.querySelector('.orbit-ui-segmented [data-id="since"]')?.parentElement.querySelector('.is-active')?.dataset.id || '',
    busy: pane.classList.contains('is-busy') || Boolean(pane.querySelector('.orbit-changes-loading')),
    caption: text(pane.querySelector('.orbit-changes-caption') || pane), empty: text(pane.querySelector('.orbit-ui-empty') || pane.ownerDocument.createElement('i')),
    chips: [...pane.querySelectorAll('.orbit-changes-prop')].map(chip => [chip.dataset.key, text(chip.querySelector('.orbit-changes-prop-value'))]),
    blocks: [...pane.querySelectorAll('.orbit-changes-block')].map(block => ({ owners: block.dataset.owners, trail: text(block.querySelector('.orbit-changes-trail') || block) })),
    folds: [...pane.querySelectorAll('[data-action="unfold"]')].map(button => Number(button.dataset.hidden)),
    added: [...pane.querySelectorAll('.orbit-changes-line.is-added, .orbit-changes-half.is-added')].map(text),
    removed: [...pane.querySelectorAll('.orbit-changes-line.is-removed, .orbit-changes-half.is-removed')].map(text),
    context: pane.querySelectorAll('.orbit-changes-line.is-context').length, split: pane.querySelectorAll('.orbit-changes-pair').length,
    toolbar: Math.round(root.querySelector('.orbit-ui-toolbar').getBoundingClientRect().height), folded: root.querySelectorAll('.orbit-ui-toolbar .is-folded').length,
    highlight: Boolean(root.querySelector('[data-action="highlight"]')),
    hovered: [...root.querySelectorAll('.orbit-changes-node-row:hover, .orbit-changes-node-row:focus-within')].map(row => row.dataset.change.slice(0, 7)),
    header: leaf.view.titleEl?.textContent || '',
  };
}
// Page: clicks inside the view (a rail node by its change, with Shift for a range, or any element by selector).
function clickIn(note, selector, shift) {
  const leaf = window.app.workspace.getLeavesOfType('orbit-changes').find(item => item.view?.path === note);
  const target = leaf?.view?.contentEl.querySelector(selector);
  if (!target) return false;
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: Boolean(shift), view: window }));
  return true;
}
// Page: opens the note on bob1 and clicks the comments margin's changes button (folded or in the open rail's header).
async function openFromMargin(note) {
  const app = window.app, file = app.vault.getAbstractFileByPath(note);
  if (!file) return { error: 'no note' };
  let leaf = app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === note);
  if (!leaf) { leaf = app.workspace.getLeaf('tab'); await leaf.openFile(file, { active: true }); }
  app.workspace.setActiveLeaf(leaf, { focus: true });
  let button = null;
  for (let i = 0; i < 90 && !button; i++) {
    button = [...leaf.view.containerEl.querySelectorAll('.orbit-comments-margin-changes, .orbit-comments-changes-tool')].find(node => !node.hidden && node.getClientRects().length);
    if (!button) await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!button) return { error: 'no changes button in the margin' };
  button.click();
  return { button: button.className, label: button.getAttribute('aria-label') };
}
// Page: opens team activity and clicks the note's 查看改动 (the row action), else asks Notify to open the changes the way
// that action does.
async function openFromActivity(note, title) {
  const plugin = window.app.plugins.plugins['orbit-notify'];
  if (!plugin?.openBulletin) return { error: 'no team activity' };
  const view = await plugin.openBulletin({ focus: true });
  let actions = [];
  for (let i = 0; i < 40; i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    actions = [...(view?.containerEl?.querySelectorAll('[data-action="changes"]') || [])];
    if (actions.length) break;
  }
  const row = action => action.closest('[data-path], .orbit-ui-row, [role="listitem"], li');
  const button = actions.find(action => row(action)?.dataset?.path === note || (row(action)?.textContent || '').includes(title));
  if (button) { button.click(); return { via: 'row action', actions: actions.length }; }
  if (typeof plugin.openBulletinChanges !== 'function') return { error: `no row action for the note among ${actions.length} and no openBulletinChanges` };
  await plugin.openBulletinChanges({ kind: 'page', path: note }, 0);
  return { via: 'openBulletinChanges', actions: actions.length };
}
// Page: the view's registration on the app.
function registration() {
  const app = window.app, hub = app.orbitChangesView;
  return { registered: Boolean(app.viewRegistry.getViewCreatorByType('orbit-changes')), owners: (hub?.owners || []).map(owner => owner.plugin?.manifest?.id), active: hub?.active?.plugin?.manifest?.id || null, hub: Boolean(hub) };
}
// Page: turns a plugin off or on for this session (not saved), as an update through Orbit Sync does.
async function plugin(id, on) {
  const plugins = window.app.plugins;
  if (on) await plugins.enablePlugin(id); else await plugins.disablePlugin(id);
  await new Promise(resolve => setTimeout(resolve, 1500));
  return Boolean(plugins.plugins[id]?._loaded);
}
const closeViews = host => host.eval(() => { window.app.workspace.detachLeavesOfType('orbit-changes'); return true; });
const theme = (host, dark) => host.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);
// The window size that makes the view `width` CSS pixels wide.
async function size(host, width, height = 860) {
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + 100, height, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  const extra = await host.eval(note => window.innerWidth - (window.app.workspace.getLeavesOfType('orbit-changes').find(item => item.view?.path === note)?.view.contentEl.clientWidth || window.innerWidth - 100), NOTE);
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + extra, height, deviceScaleFactor: 1, mobile: false });
  await sleep(600);
}
const settle = host => host.eval(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));

export default {
  name: 'changes', fixture: 'teamhub', title: 'Changes view 0.1.0-dev.6: a tab with a Git-graph rail, member filter, ranges, property chips, folds and highlight', devices: ['maint', 'bob1'], timeout: 900000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    const actor = await bob1.eval(() => window.app.plugins.plugins['orbit-identity']?.api?.getActor?.());
    ctx.require(actor === 'bob', `bob1 runs as ${actor}`);
    const errorsBefore = bob1.consoleErrors.length;
    // ---------- The history: twelve changes by maint, bob and carol ----------
    await pauseSync(maint); await pauseSync(bob1);
    let history;
    try { history = await writeHistory(ctx); } finally { await resumeSync(maint); await resumeSync(bob1); }
    await syncNow(bob1); await syncNow(maint); await syncNow(bob1);
    ctx.require((await readNote(bob1, NOTE)) === history.text, 'bob1 did not receive the note with its twelve changes');
    const sha = (login, ago) => history.heads.find(head => head.login === login && head.ago === ago).sha;
    const newestFirst = [...history.heads].reverse();
    // bob last looked at the note's changes 30 minutes ago (this device's seen marks): carol's and maint's three latest
    // changes are new to him.
    await bob1.eval(since => { window.app.saveLocalStorage('orbit-changes-seen', { since, notes: {} }); return true; }, Date.now() - 30 * MINUTE);
    const view = () => bob1.eval(viewOf, NOTE);
    const until = (test, label, timeout = 30000) => bob1.waitFor(viewOf, [NOTE], { timeout, label }).then(async first => {
      let state = first;
      for (const end = Date.now() + timeout; Date.now() < end; await sleep(400)) { state = await view(); if (state && !state.placeholder && !state.busy && test(state)) return state; }
      return state;
    });

    try {
      // ---------- From the comments margin ----------
      const margin = await bob1.eval(openFromMargin, NOTE);
      ctx.require(!margin.error, `the comments margin: ${margin.error}`);
      let state = await until(s => s.rows.length > 0 && s.caption, 'the changes view from the margin');
      ctx.check('the margin\'s changes button opens the view in a tab of the main area, in front, named after the note', state.main && state.active && state.title.includes(TITLE) && state.header === state.title, { margin, main: state.main, active: state.active, title: state.title, header: state.header });
      ctx.check('it opens on 自上次查看: the aggregate node first and selected, then the three new changes',
        state.range === 'since' && state.rows[0]?.change === 'since' && state.rows[0].selected && state.rows.slice(1).map(row => row.change).join() === newestFirst.slice(0, 3).map(head => head.sha).join() && /3 次修改/.test(state.rows[0].detail + state.caption),
        { range: state.range, rows: state.rows.map(row => [row.change.slice(0, 7), row.editor, row.selected]), caption: state.caption });
      ctx.check('the view carries its stable hooks: data-change on every node and data-action="highlight"', state.highlight && state.rows.every(row => row.change === 'since' || /^[0-9a-f]{40}$/.test(row.change)), state.rows.map(row => row.change.slice(0, 7)));

      // ---------- The rail: every change, newest first, two lanes where work overlapped ----------
      await bob1.eval(clickIn, NOTE, '.orbit-ui-segmented [data-id="all"]', false);
      state = await until(s => s.range === 'all' && s.rows.length === 13, 'the whole history');
      const nodes = state.rows.filter(row => row.change !== 'since');
      ctx.check('the rail shows a node per change with its editor, newest on top', nodes.map(row => row.change).join() === newestFirst.map(head => head.sha).join() && nodes.map(row => row.editor).join() === newestFirst.map(head => head.login).join(),
        nodes.map(row => `${row.editor}:${row.change.slice(0, 7)}`));
      const lanes = Object.fromEntries(nodes.map(row => [row.change, row.lane]));
      ctx.check('overlapping work forks into a second lane: bob at 350 and maint at 10 minutes ago, every other change on the trunk',
        lanes[sha('bob', 350)] === '1' && lanes[sha('maint', 10)] === '1' && nodes.filter(row => row.lane !== '0').length === 2 && state.branches >= 4, { lanes: nodes.map(row => `${row.editor}:${row.lane}`), branchEdges: state.branches });

      // ---------- A click shows one change; Shift-click a range ----------
      await bob1.eval(clickIn, NOTE, `.orbit-changes-node-row[data-change="${sha('maint', 240)}"]`, false);
      state = await until(s => s.caption.includes('maint') && s.removed.length > 0, 'maint\'s change');
      ctx.check('a click shows that change: maint removed 调研第 4 条 and added nothing', state.rows.filter(row => row.selected).map(row => row.change).join() === sha('maint', 240) && state.removed.some(line => line.includes('调研第 4 条')) && !state.added.length,
        { caption: state.caption, removed: state.removed, added: state.added });
      await bob1.eval(clickIn, NOTE, `.orbit-changes-node-row[data-change="${sha('bob', 120)}"]`, false);
      await until(s => s.caption.includes('bob'), 'bob\'s change');
      await bob1.eval(clickIn, NOTE, `.orbit-changes-node-row[data-change="${sha('carol', 360)}"]`, true);
      state = await until(s => s.rows.filter(row => row.selected).length === 5 && /5 次修改/.test(s.caption), 'a range of five changes');
      const range = [sha('bob', 120), sha('maint', 240), sha('carol', 340), sha('bob', 350), sha('carol', 360)];
      ctx.check('Shift-click selects the range: five changes, one net diff of all of them',
        state.rows.filter(row => row.selected).map(row => row.change).join() === range.join() && state.added.some(line => line.includes('参考资料清单')) && state.added.some(line => line.includes('用户留存')) && state.removed.some(line => line.includes('调研第 4 条')),
        { caption: state.caption, selected: state.rows.filter(row => row.selected).map(row => row.editor), added: state.added.length, removed: state.removed.length });
      const before = state.blocks;
      ctx.check('the range\'s blocks name the members who made them and the headings above them', before.some(block => block.owners === 'carol') && before.some(block => block.owners.includes('bob')) && before.some(block => /需要的规划|调研|目标/.test(block.trail)),
        before);

      // ---------- The member filter ----------
      await bob1.eval(clickIn, NOTE, '.orbit-changes-people [data-login="carol"]', false);
      state = await until(s => s.rows.some(row => row.dimmed) && s.blocks.every(block => block.owners.split(' ').includes('carol')), 'the filter on carol');
      ctx.check('the member filter keeps only carol\'s hunks and dims the others\' nodes',
        before.some(block => !block.owners.split(' ').includes('carol')) && state.blocks.length > 0 && state.blocks.every(block => block.owners.split(' ').includes('carol')) && !state.removed.some(line => line.includes('调研第 4 条'))
          && state.rows.filter(row => row.dimmed).every(row => row.editor !== 'carol') && state.rows.some(row => row.dimmed && row.editor === 'bob'),
        { before: before.map(block => block.owners), after: state.blocks.map(block => block.owners), dimmed: state.rows.filter(row => row.dimmed).map(row => row.editor) });
      await settle(bob1); await sleep(250); await ctx.shot(bob1, 'filter-carol');
      await bob1.eval(clickIn, NOTE, '.orbit-changes-people [data-login="carol"]', false);
      state = await until(s => !s.rows.some(row => row.dimmed) && s.blocks.length === before.length, 'the filter cleared');
      ctx.check('a second click on the avatar clears the filter', !state.rows.some(row => row.dimmed) && state.blocks.length === before.length, state.blocks.length);

      // ---------- A change of only front matter ----------
      await bob1.eval(clickIn, NOTE, `.orbit-changes-node-row[data-change="${sha('maint', 420)}"]`, false);
      state = await until(s => s.chips.length > 0 || s.added.length > 0, 'maint\'s property change');
      ctx.check('a change of only front matter shows as property chips and no line',
        state.chips.some(([key, value]) => key === 'updated' && value === '11-01 → 11-08') && state.chips.some(([key, value]) => key === 'Author' && value === '+ carol') && !state.added.length && !state.removed.length && state.empty.includes('只改了属性'),
        { chips: state.chips, added: state.added, empty: state.empty, summary: state.rows.find(row => row.change === sha('maint', 420))?.detail, selected: state.rows.filter(row => row.selected).map(row => row.change.slice(0, 7)), hovered: state.hovered });
      await bob1.eval(clickIn, NOTE, '.orbit-ui-segmented [data-id="props"]', false);
      state = await until(s => s.added.length > 0, '含属性');
      ctx.check('含属性 shows the front matter as lines instead', !state.chips.length && state.added.some(line => line.includes('updated: 2026-11-08')) && state.removed.some(line => line.includes('updated: 2026-11-01')), { added: state.added, removed: state.removed });
      await settle(bob1); await sleep(250); await ctx.shot(bob1, 'with-properties');
      await bob1.eval(clickIn, NOTE, '.orbit-ui-segmented [data-id="text"]', false);
      await until(s => s.chips.length > 0, '正文');

      // ---------- Folded stretches unfold 20 lines a click ----------
      await bob1.eval(clickIn, NOTE, `.orbit-changes-node-row[data-change="${sha('carol', 360)}"]`, false);
      state = await until(s => s.folds.length > 0 && s.added.length === 2, 'carol\'s two passages');
      const folds = [state.folds.slice()], contexts = [state.context];
      for (let click = 0; click < 2; click++) {
        await bob1.eval(clickIn, NOTE, '[data-action="unfold"]', false);
        await sleep(300);
        state = await view(); folds.push(state.folds.slice()); contexts.push(state.context);
      }
      ctx.check('an unchanged stretch folds into one row and unfolds 20 lines per click', folds[0].length === 1 && folds[0][0] >= 40 && folds[1][0] === folds[0][0] - 20 && folds[2][0] === folds[0][0] - 40 && contexts[1] - contexts[0] === 20 && contexts[2] - contexts[1] === 20,
        { hidden: folds, contextRows: contexts, blocks: state.blocks });

      // ---------- Screenshots: 1,200 and 700 px, light and dark ----------
      await bob1.eval(() => { window.app.workspace.leftSplit?.collapse?.(); window.app.workspace.rightSplit?.collapse?.(); return true; });
      await bob1.eval(clickIn, NOTE, '.orbit-changes-node-row[data-change="since"]', false);
      await until(s => s.rows[0]?.selected && s.caption.includes('自上次查看'), 'the aggregate again');
      const darkBefore = await bob1.eval(() => document.body.classList.contains('theme-dark'));
      for (const dark of [false, true]) {
        await theme(bob1, dark);
        for (const width of [1200, 700]) {
          await size(bob1, width);
          await settle(bob1);
          state = await view();
          ctx.check(`${dark ? 'dark' : 'light'} at ${width} px: one 36 px toolbar row`, state.toolbar === 36 && Math.abs(state.width - width) <= 2, { width: state.width, toolbar: state.toolbar, folded: state.folded });
          await ctx.shot(bob1, `${dark ? 'dark' : 'light'}-${width}`);
        }
      }
      await theme(bob1, darkBefore);
      await size(bob1, 1200);
      await bob1.eval(clickIn, NOTE, '.orbit-ui-segmented [data-id="split"]', false);
      state = await until(s => s.split > 0, '并排');
      ctx.check('并排 shows old and new side by side from 900 px', state.split > 0 && state.added.length > 0, { pairs: state.split });
      await settle(bob1); await sleep(250); await ctx.shot(bob1, 'side-by-side-1200');
      await bob1.eval(clickIn, NOTE, '.orbit-ui-segmented [data-id="unified"]', false);
      await bob1.eval(clickIn, NOTE, `.orbit-changes-node-row[data-change="${sha('maint', 420)}"]`, false);
      await until(s => s.chips.length > 0, 'the chips');
      // After the aggregate was selected and another node clicked, only that node reads as selected.
      const tints = await bob1.eval(() => [...document.querySelectorAll('.orbit-changes-node-row')].slice(0, 2).map(row => ({ change: row.dataset.change.slice(0, 7), className: row.className, background: getComputedStyle(row).backgroundColor, hover: row.matches(':hover'), focus: row.matches(':focus-within') })));
      ctx.check('after another node is clicked the aggregate row keeps no selected tint', tints[0].change === 'since' && !/is-selected/.test(tints[0].className), tints);
      await settle(bob1); await sleep(250); await ctx.shot(bob1, 'chips-1200');
      await bob1.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});

      // ---------- 在笔记中高亮 ----------
      await bob1.eval(clickIn, NOTE, `.orbit-changes-node-row[data-change="${sha('carol', 5)}"]`, false);
      await until(s => s.caption.includes('carol') && s.added.length > 0, 'carol\'s last change');
      await bob1.eval(clickIn, NOTE, '[data-action="highlight"]', false);
      const flashed = await bob1.waitFor(note => {
        const leaf = window.app.workspace.activeLeaf;
        const marks = leaf?.view?.file?.path === note ? leaf.view.containerEl.querySelectorAll('.orbit-change-flash').length : 0;
        return marks ? { file: leaf.view.file.path, mode: leaf.view.getMode?.(), marks, text: [...leaf.view.containerEl.querySelectorAll('.orbit-change-flash')].map(node => node.textContent).join(' | ').slice(0, 200) } : null;
      }, [NOTE], { timeout: 10000, label: 'the flash in the note' }).catch(error => ({ error: error.message }));
      ctx.check('在笔记中高亮 opens the note and flashes the passage', flashed.file === NOTE && flashed.marks > 0 && /竞品对比表|先完成核心流程/.test(flashed.text), flashed);
      await settle(bob1); await sleep(250); await ctx.shot(bob1, 'highlight');

      // ---------- From team activity: the same tab ----------
      const activity = await bob1.eval(openFromActivity, NOTE, TITLE);
      ctx.require(!activity.error, `team activity: ${activity.error}`);
      state = await until(s => s.active && s.rows.length > 0, 'the changes view from team activity');
      ctx.check('team activity opens the view, and the tab already open for the note is reused', state.active && state.main && state.leaves === 1, { activity, leaves: state.leaves, active: state.active });
      await bob1.eval(() => { window.app.workspace.detachLeavesOfType('orbit-notify-bulletin'); return true; });

      // ---------- Only Orbit Comments, then only Orbit Notify, of the plugins that bundle the module ----------
      await closeViews(bob1);
      ctx.check('Orbit Notify turned off', !(await bob1.eval(plugin, 'orbit-notify', false)));
      const onlyComments = await bob1.eval(openFromMargin, NOTE);
      state = await until(s => s.rows.length > 0, 'the view with only Orbit Comments');
      const withComments = await bob1.eval(registration);
      ctx.check('with only Orbit Comments (and Identity) the view registers and opens from the margin', !onlyComments.error && state.rows.length > 0 && withComments.registered && !withComments.owners.includes('orbit-notify'), { onlyComments, registration: withComments });
      ctx.check('Orbit Notify back on', await bob1.eval(plugin, 'orbit-notify', true));
      await closeViews(bob1);
      ctx.check('Orbit Comments turned off', !(await bob1.eval(plugin, 'orbit-comments', false)));
      const onlyNotify = await bob1.eval(openFromActivity, NOTE, TITLE);
      state = await until(s => s.rows.length > 0, 'the view with only Orbit Notify');
      const withNotify = await bob1.eval(registration);
      ctx.check('with only Orbit Notify (and Identity) the view registers and opens from team activity', !onlyNotify.error && state.rows.length > 0 && withNotify.registered && !withNotify.owners.includes('orbit-comments'), { onlyNotify, registration: withNotify });
      await bob1.eval(() => { window.app.workspace.detachLeavesOfType('orbit-notify-bulletin'); return true; });
      ctx.check('Orbit Comments back on', await bob1.eval(plugin, 'orbit-comments', true));

      // ---------- The registration leaves nothing behind ----------
      // The view stays open while the plugin that carries its registration unloads: the next owner takes the view over,
      // or, with none left, the type is unregistered and the tab keeps a placeholder that the next registration rebuilds.
      const owned = await bob1.eval(registration);
      ctx.require(owned.active, `no plugin carries the registration: ${JSON.stringify(owned)}`);
      const others = owned.owners.filter(id => id !== owned.active);
      ctx.check(`the plugin that carries the registration (${owned.active}) turned off`, !(await bob1.eval(plugin, owned.active, false)));
      // Obsidian rebuilds the open tab after the type is registered again or unregistered; give it a moment.
      let left = await bob1.eval(registration), tab = await view();
      for (let i = 0; i < 20 && !(others.length ? tab && !tab.placeholder : tab?.placeholder); i++) { await sleep(400); left = await bob1.eval(registration); tab = await view(); }
      ctx.check(others.length ? 'the next owner takes the registration over and the open tab is rebuilt with its code' : 'with no owner left the view type is unregistered and the app keeps no record',
        others.length ? left.registered && others.includes(left.active) && tab && !tab.placeholder : !left.registered && !left.hub && Boolean(tab?.placeholder), { before: owned, after: left, tab: tab && (tab.placeholder ? 'placeholder' : 'view') });
      ctx.check(`${owned.active} back on`, await bob1.eval(plugin, owned.active, true));
      const again = await bob1.eval(openFromMargin, NOTE);
      state = await until(s => s.rows.length > 0, 'the view after the registration came back');
      ctx.check('opening again registers the view and rebuilds the same tab', !again.error && state.rows.length > 0 && state.leaves === 1 && (await bob1.eval(registration)).registered, { again, leaves: state.leaves });
      const errors = bob1.consoleErrors.slice(errorsBefore).filter(text => /orbit-changes|existing view type|ChangesView/.test(text));
      ctx.check('no console error from the changes view', !errors.length, errors.slice(0, 3));
    } finally {
      await bob1.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await closeViews(bob1).catch(() => {});
    }
  },
};
