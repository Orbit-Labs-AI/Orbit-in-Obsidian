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

const traceReload = (host, ids, { settleMs = 3000 } = {}) => host.eval(async (ids, settleMs) => {
  const ws = window.app.workspace, plugins = window.app.plugins, t0 = performance.now(), log = [], calls = [];
  const leaves = () => { const out = []; const walk = item => { if (!item) return; if (typeof item.getViewState === 'function' && !Array.isArray(item.children)) { out.push({ id: item.id, type: item.getViewState().type, view: item.view?.getViewType?.() || '', deferred: Boolean(item.isDeferred) }); return; } for (const child of item.children || []) walk(child); }; walk(ws.rightSplit); return out; };
  const snap = label => log.push({ t: Math.round(performance.now() - t0), label, leaves: leaves() });
  const own = Object.hasOwn(ws, 'ensureSideLeaf'), original = ws.ensureSideLeaf;
  ws.ensureSideLeaf = function (...args) { calls.push({ t: Math.round(performance.now() - t0), type: args[0], side: args[1], options: JSON.stringify(args[2] || {}), seen: leaves().map(item => item.type) }); return original.apply(this, args); };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    snap('before');
    for (const id of ids) {
      await plugins.disablePlugin(id); snap(id + ' disabled');
      try { await plugins.loadManifests?.(); } catch {}
      await plugins.enablePlugin(id); snap(id + ' enabled');
      await pause(0); snap(id + ' +0 ms');
      await pause(100); snap(id + ' +100 ms');
      await pause(900); snap(id + ' +1000 ms');
    }
    await pause(settleMs); snap('settled');
  } finally { if (own) ws.ensureSideLeaf = original; else delete ws.ensureSideLeaf; }
  let record = null;
  try { record = window.app.loadLocalStorage('orbit-sidebar-tabs'); } catch { record = null; }
  return { log, calls, record };
}, ids, settleMs);

const rightOf = (trace, label = 'settled') => trace.log.find(entry => entry.label === label)?.leaves || [];
const idsOf = (leaves, type) => leaves.filter(item => item.type === type).map(item => item.id);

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
    await ctx.step('reload in a running app on a device that comes from 0.1.0-dev.18', async () => {
      await bob.eval(type => { const leaf = window.app.workspace.getLeavesOfType(type)[0]; if (leaf) window.app.workspace.setActiveLeaf(leaf, { focus: false }); return true; }, NOTIFY);
      await sleep(600);
      await bob.relaunch();
      await sleep(SETTLE_MS);
      await closeDialogs(bob);
      await bob.eval(() => { window.app.saveLocalStorage('orbit-sidebar-tabs', null); return true; });
      const loaded = await bob.eval(async type => { const leaf = window.app.workspace.getLeavesOfType(type)[0]; await leaf?.loadIfDeferred?.(); return Boolean(leaf && !leaf.isDeferred); }, COMMENTS);
      ctx.check('before the reload the Comments tab is loaded in the background and the Notify tab is the active tab, as on the maintainer\'s device', loaded);
      const trace = await traceReload(bob, ['orbit-comments', 'orbit-notify']);
      ctx.note('reload trace: ' + JSON.stringify(trace.log.map(entry => [entry.t, entry.label, entry.leaves.map(item => [item.type, item.view, item.deferred ? 'deferred' : 'loaded', item.id.slice(0, 6)])])));
      ctx.note('ensureSideLeaf calls: ' + JSON.stringify(trace.calls));
      const before = rightOf(trace, 'before'), after = rightOf(trace);
      ctx.check('after the reload the right sidebar holds exactly one Notify and one Comments tab', idsOf(after, NOTIFY).length === 1 && idsOf(after, COMMENTS).length === 1, { before: before.map(item => item.type), after: after.map(item => item.type) });
      ctx.check('the old tabs stay, in their places', JSON.stringify(after.map(item => item.id)) === JSON.stringify(before.map(item => item.id)), { before: before.map(item => item.id), after: after.map(item => item.id) });
      ctx.check('the device marks both default tabs as seeded', [NOTIFY, COMMENTS].every(type => trace.record?.seeded?.includes(type)), trace.record);
      ctx.check('no default tab is added during the reload', !trace.calls.some(call => [NOTIFY, COMMENTS].includes(call.type)), trace.calls);
    });
    await ctx.step('reload after the member closed Comments', async () => {
      await bob.eval(type => { for (const leaf of window.app.workspace.getLeavesOfType(type)) leaf.detach(); return true; }, COMMENTS);
      await sleep(600);
      const trace = await traceReload(bob, ['orbit-comments'], { settleMs: 1500 });
      ctx.check('a reload adds no Comments tab that the member closed', idsOf(rightOf(trace), COMMENTS).length === 0 && !trace.calls.some(call => call.type === COMMENTS), { after: rightOf(trace).map(item => item.type), calls: trace.calls });
    });
    await ctx.step('reload with no record and no tab', async () => {
      await bob.eval(() => { window.app.saveLocalStorage('orbit-sidebar-tabs', null); return true; });
      const trace = await traceReload(bob, ['orbit-comments'], { settleMs: 1500 });
      ctx.check('a reload with no record and no Comments tab adds exactly one', idsOf(rightOf(trace), COMMENTS).length === 1 && trace.record?.seeded?.includes(COMMENTS), { after: rightOf(trace).map(item => item.type), record: trace.record });
    });
    await ctx.step('repair of surplus default tabs at the next plugin start', async () => {
      await bob.eval(closed => { const types = []; const walk = item => { if (!item) return; if (typeof item.getViewState === 'function' && !Array.isArray(item.children)) { types.push(item.getViewState().type); return; } for (const child of item.children || []) walk(child); }; walk(window.app.workspace.rightSplit); window.app.saveLocalStorage('orbit-sidebar-tabs', { v: 1, seeded: ['orbit-notify-inbox', 'orbit-comments-sidebar'], kept: closed.filter(type => types.includes(type)) }); return true; }, CLOSED);
      await bob.eval(async types => { for (const type of types) await window.app.workspace.getRightLeaf(false).setViewState({ type, active: false }); return true; }, [NOTIFY, COMMENTS]);
      await sleep(600);
      const trace = await traceReload(bob, ['orbit-notify'], { settleMs: 2500 });
      const before = rightOf(trace, 'before'), after = rightOf(trace);
      const without = (leaves, type) => leaves.filter(item => item.type !== type).map(item => item.id);
      ctx.check('a reload of Orbit Notify with two Notify tabs closes the surplus and keeps the earliest', idsOf(before, NOTIFY).length === 2 && JSON.stringify(idsOf(after, NOTIFY)) === JSON.stringify(idsOf(before, NOTIFY).slice(0, 1)), { before: before.map(item => [item.type, item.id.slice(0, 6)]), after: after.map(item => [item.type, item.id.slice(0, 6)]) });
      ctx.check('that reload closes no tab of another type, not even the second Comments tab', JSON.stringify(without(after, NOTIFY)) === JSON.stringify(without(before, NOTIFY)) && idsOf(after, COMMENTS).length === 2, { before: before.map(item => item.type), after: after.map(item => item.type) });
      await sleep(1500);
      const cold = await sidebar(bob);
      await bob.relaunch();
      await sleep(SETTLE_MS);
      await closeDialogs(bob);
      const restarted = await sidebar(bob);
      const firstComments = cold.types.indexOf(COMMENTS);
      ctx.check('after a restart with two Comments tabs in the saved layout, one Comments tab remains', restarted.types.filter(type => type === COMMENTS).length === 1, { before: cold.types, after: restarted.types });
      ctx.check('the restart keeps every other tab and the order of the right sidebar', JSON.stringify(restarted.types) === JSON.stringify(cold.types.filter((type, index) => type !== COMMENTS || index === firstComments)), { before: cold.types, after: restarted.types });
      await ctx.shot(bob, 'after-repair');
    });
    const errors = await ctx.consoleErrors(bob, /sidebar|ensureSideLeaf|orbit/i);
    ctx.check('no console error from the sidebar defaults', !errors.length, errors);
  },
};
