import { sleep, clickPoint } from '../lib.mjs';

const CLOSED = Object.freeze(['backlink', 'outgoing-link', 'outline']);
const NOTIFY = 'orbit-notify-inbox', COMMENTS = 'orbit-comments-sidebar';
const SETTLE_MS = 7000;

const sidebar = host => host.eval(() => {
  const ws = window.app.workspace, types = [];
  const walk = item => { if (!item) return; if (typeof item.getViewState === 'function' && !Array.isArray(item.children)) { types.push(item.getViewState().type); return; } for (const child of item.children || []) walk(child); };
  walk(ws.rightSplit);
  let record = null;
  try { record = window.app.loadLocalStorage('orbit-sidebar-tabs'); } catch { record = null; }
  const core = Object.fromEntries(['backlink', 'outgoing-link', 'outline'].map(id => [id, Boolean(window.app.internalPlugins?.plugins?.[id]?.enabled)]));
  return { types, record, core, collapsed: Boolean(ws.rightSplit?.collapsed), active: ws.activeLeaf?.getViewState?.().type || '' };
});

const ribbonOf = (host, id) => host.eval(id => {
  const item = (window.app.workspace.leftRibbon?.items || []).find(entry => entry.id === id);
  const button = item?.buttonEl;
  if (!button || !button.getClientRects().length) return item ? { listed: true, shown: false, label: button?.getAttribute?.('aria-label') || '' } : null;
  const box = button.getBoundingClientRect();
  return { listed: true, shown: true, label: button.getAttribute('aria-label') || '', icon: Boolean(button.querySelector('svg')), x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
}, id);

async function closeDialogs(host) {
  for (let press = 0; press < 4 && await host.eval(() => Boolean(document.querySelector('.modal-container'))); press += 1) { await host.key('Escape', 'Escape', 27); await sleep(300); }
}

function expectDefaults(ctx, label, state, { kept = [] } = {}) {
  const closedShown = CLOSED.filter(type => state.types.includes(type) && !kept.includes(type));
  ctx.check(`${label}: the right sidebar holds Orbit Notify and Orbit Comments`, state.types.includes(NOTIFY) && state.types.includes(COMMENTS), state);
  ctx.check(`${label}: no Backlinks, Outgoing links or Outline tab although their core plugins are on`, closedShown.length === 0 && CLOSED.every(id => state.core[id]), { closedShown, core: state.core, types: state.types });
}

export default {
  name: 'sidebar-defaults', fixture: 'teamhub', devices: ['bob1'], timeout: 600000,
  title: 'Right sidebar defaults: Notify and Comments by default, Obsidian\'s link and outline tabs closed across restarts, a deliberate choice kept, and the two ribbon buttons',
  async run(ctx) {
    const bob = ctx.hosts.bob1;
    ctx.require(await bob.eval(() => typeof window.app.workspace.ensureSideLeaf === 'function'), 'this Obsidian has no ensureSideLeaf');
    await ctx.step('first start', async () => {
      await sleep(SETTLE_MS);
      const state = await sidebar(bob);
      expectDefaults(ctx, 'first start', state);
      ctx.check('first start: the device remembers that it added the two default tabs', Array.isArray(state.record?.seeded) && [NOTIFY, COMMENTS].every(type => state.record.seeded.includes(type)), state.record);
      await ctx.shot(bob, 'first-start');
    });
    await ctx.step('restart', async () => {
      await bob.relaunch();
      await sleep(SETTLE_MS);
      await closeDialogs(bob);
      const state = await sidebar(bob);
      expectDefaults(ctx, 'after a restart', state);
      await ctx.shot(bob, 'after-restart');
    });
    await ctx.step('a tab opened on purpose survives a restart', async () => {
      await bob.eval(() => window.app.commands.executeCommandById('outline:open'));
      await sleep(800);
      const opened = await sidebar(bob);
      ctx.check('Show outline opens the Outline tab and the device keeps it as the member\'s choice', opened.types.includes('outline') && opened.record?.kept?.includes('outline'), opened);
      await bob.relaunch();
      await sleep(SETTLE_MS);
      await closeDialogs(bob);
      const state = await sidebar(bob);
      ctx.check('after a restart the Outline tab the member opened is still there', state.types.includes('outline'), state);
      expectDefaults(ctx, 'after that restart', state, { kept: ['outline'] });
    });
    await ctx.step('a default tab closed on purpose is not forced back', async () => {
      await bob.eval(type => { for (const leaf of window.app.workspace.getLeavesOfType(type)) leaf.detach(); return true; }, COMMENTS);
      await sleep(600);
      await bob.relaunch();
      await sleep(SETTLE_MS);
      await closeDialogs(bob);
      const state = await sidebar(bob);
      ctx.check('after a restart the Comments tab the member closed stays closed', !state.types.includes(COMMENTS) && state.types.includes(NOTIFY), state);
    });
    await ctx.step('ribbon buttons', async () => {
      await closeDialogs(bob);
      const notify = await ribbonOf(bob, 'orbit-notify:Orbit Notify'), comments = await ribbonOf(bob, 'orbit-comments:Orbit Comments');
      ctx.check('Orbit Notify and Orbit Comments each have a named ribbon button with an icon, listed in Obsidian\'s ribbon so it can be hidden', Boolean(notify?.shown && comments?.shown && notify.label && comments.label && notify.icon && comments.icon), { notify, comments });
      await bob.eval(() => { window.app.workspace.rightSplit.collapse(); return true; });
      await sleep(400);
      const live = await ribbonOf(bob, 'orbit-comments:Orbit Comments');
      const hit = await bob.eval(point => { const top = document.elementFromPoint(point.x, point.y), node = top?.closest?.('.side-dock-ribbon-action'); return { label: node ? node.getAttribute('aria-label') : null, top: top ? top.tagName + '.' + String(top.className).slice(0, 80) : null, actions: [...document.querySelectorAll('.side-dock-ribbon-action')].map(item => [item.getAttribute('aria-label'), Math.round(item.getBoundingClientRect().top), getComputedStyle(item).pointerEvents, getComputedStyle(item).display]) }; }, live);
      await clickPoint(bob, live, { holdMs: 60 });
      await sleep(1200);
      const afterComments = await sidebar(bob);
      const notices = await bob.eval(() => [...document.querySelectorAll('.notice')].map(node => node.textContent.trim()).slice(-3));
      ctx.check('the Comments ribbon button opens the right sidebar on the Comments tab and focuses it', !afterComments.collapsed && afterComments.active === COMMENTS && afterComments.types.includes(COMMENTS), { ...afterComments, measured: comments, live, hit, notices });
      await clickPoint(bob, (await ribbonOf(bob, 'orbit-notify:Orbit Notify')) || notify, { holdMs: 60 });
      await sleep(1200);
      const afterNotify = await sidebar(bob);
      ctx.check('the Notify ribbon button opens the Notify tab and focuses it', !afterNotify.collapsed && afterNotify.active === NOTIFY, afterNotify);
      await ctx.shot(bob, 'ribbon-notify');
    });
    const errors = await ctx.consoleErrors(bob, /sidebar|ensureSideLeaf|orbit/i);
    ctx.check('no console error from the sidebar defaults', !errors.length, errors);
  },
};
