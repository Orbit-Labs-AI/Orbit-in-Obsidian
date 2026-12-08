import { waitSynced, sleep, clickElement, runCommand, afterFrames } from '../lib.mjs';

const VIEWS = ['orbit-board', 'orbit-notify-bulletin'];
const BOARD = VIEWS[0], ACTIVITY = VIEWS[1];
const state = host => host.eval(views => {
  const ws = window.app.workspace, main = [];
  ws.iterateRootLeaves(leaf => { if (views.includes(leaf.view?.getViewType?.())) main.push(leaf); });
  const leaf = main[0], view = leaf?.view, control = view?.containerEl.querySelector('[data-action="shared-tab"]');
  const box = control?.getBoundingClientRect(), bar = control?.parentElement?.getBoundingClientRect();
  return {
    tabs: main.length,
    type: view?.getViewType?.() || '',
    marked: leaf?.orbitSharedTabMark === true,
    active: ws.activeLeaf === leaf,
    options: control ? [...control.querySelectorAll('[data-id]')].map(item => [item.dataset.id, item.getAttribute('aria-checked'), Boolean(item.querySelector('svg')), item.getAttribute('aria-label') || '']) : null,
    leads: Boolean(control) && control.parentElement.firstElementChild === control,
    inside: Boolean(box && bar) && box.left >= bar.left - 1 && box.right <= bar.right + 1 && box.height > 0,
  };
}, VIEWS);
const checked = (facts, id) => facts.options?.find(option => option[0] === id)?.[1] === 'true';
const labelled = facts => facts.options?.length === 2 && facts.options.every(option => option[2] && option[3]);
const sameTab = (facts, type) => facts.tabs === 1 && facts.type === type && facts.marked;
const switchLeads = (facts, type) => facts.leads && facts.inside && checked(facts, type);
const firstBoard = facts => facts.tabs === 1 && facts.type === BOARD && labelled(facts) && switchLeads(facts, BOARD);
const closeAll = host => host.eval(views => { for (const type of views) for (const leaf of window.app.workspace.getLeavesOfType(type)) leaf.detach(); return true; }, VIEWS);
async function after(host, action) {
  const result = await action();
  await afterFrames(host, 4); await sleep(600);
  return { result, facts: await state(host) };
}
const pick = (host, type) => clickElement(host, `.workspace-leaf.mod-active [data-action="shared-tab"] [data-id="${type}"]`);
const theme = (host, dark) => host.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);

export default {
  name: 'board-activity-tab', title: 'Board and Team activity share one tab: the toolbar switch, the commands and the inbox button change the tab in place',
  devices: ['maint'], fixture: 'teamhub', timeout: 300000,
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    await closeAll(maint);
    ctx.defer(() => closeAll(maint));
    ctx.require(await maint.eval(async () => Boolean(await window.app.plugins.plugins['orbit-board'].openBoard())), 'the Board opens');
    await afterFrames(maint, 4); await sleep(400);
    await maint.eval(type => { window.app.workspace.getLeavesOfType(type)[0].orbitSharedTabMark = true; return true; }, BOARD);
    const board = await state(maint);
    ctx.check('the Board toolbar starts with the switch, icons only and labelled, with Board chosen', firstBoard(board), board);
    await ctx.shot(maint, 'board-activity-tab-board-light');

    const activity = (await after(maint, () => pick(maint, ACTIVITY))).facts;
    ctx.check('a click on Team activity shows it in the same tab, without a second tab, with its switch at the toolbar start', sameTab(activity, ACTIVITY) && activity.active && switchLeads(activity, ACTIVITY), activity);
    await theme(maint, true); await afterFrames(maint, 2);
    await ctx.shot(maint, 'board-activity-tab-activity-dark');
    await theme(maint, false);

    const back = (await after(maint, () => pick(maint, BOARD))).facts;
    ctx.check('a click on Board brings the Board back into the same tab', sameTab(back, BOARD) && checked(back, BOARD), back);
    const byCommand = (await after(maint, () => runCommand(maint, 'orbit-notify:open-bulletin'))).facts;
    ctx.check('the command that opens Team activity reuses the tab that shows the Board', sameTab(byCommand, ACTIVITY), byCommand);
    const boardAgain = (await after(maint, () => runCommand(maint, 'orbit-board:open-board'))).facts;
    ctx.check('the command that opens the Board reuses the same tab too', sameTab(boardAgain, BOARD), boardAgain);
    await after(maint, () => runCommand(maint, 'orbit-notify:open-inbox'));
    const byInbox = await after(maint, () => clickElement(maint, '.orbit-notify-bulletin-button'));
    ctx.check('the inbox button that opens Team activity reuses the tab as well', byInbox.result && sameTab(byInbox.facts, ACTIVITY), byInbox);
  },
};
