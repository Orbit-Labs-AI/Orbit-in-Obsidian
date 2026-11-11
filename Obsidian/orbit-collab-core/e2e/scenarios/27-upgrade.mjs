// The upgrade every member's device takes: the vault runs the previous build, the maintainer installs this checkout's
// build with one commit, and Orbit Sync carries it to the member's device, which loads it by itself at an idle moment.
// Run with `node e2e/run.mjs --fixture teamhub --from <ref of the previous build> upgrade`.
// It proves that data written by the previous build is read by this build with the same IDs, that data this build
// writes right after the install reaches a device that still runs the previous build without an error there, that the
// member's device holds the new build back while a dialog is open (bob joined in this run, so Identity's getting
// started guide shows) and loads it by itself once the member closes the dialog, and that both devices end on this
// build, each running exactly the plugins of this tree (any plugin new in it included).
import { readdir } from 'node:fs/promises';
import { syncNow, readDisk, diskPath, installNextBuild, reloadPlugins, buildOf, clickElement, sleep } from '../lib.mjs';

const request = (host, operation, body = {}) => host.eval(async (operation, body) => {
  const api = window.app.plugins.plugins['orbit-identity']?.api;
  try { return { ok: true, result: await api.request({ operation, ...body }) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, operation, body);
// The plugins a device runs, out of `ids` (the plugins of both trees), sorted.
const running = (host, ids) => host.eval(ids => ids.filter(id => Boolean(window.app.plugins.plugins[id])).sort(), ids);
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const taskTitles = async (host, member) => { const answer = await request(host, 'workspace.query', { member, kind: 'task' }); return answer.ok ? (answer.result || []).map(record => ({ id: record.id, title: record.values?.title, related: record.relatedIds || record.values?.related || [] })) : []; };
const deviceBuilds = async device => {
  const folder = diskPath(device, 'Collaboration/state/devices'), builds = {};
  for (const name of await readdir(folder).catch(() => [])) if (name.endsWith('.json')) { try { const record = JSON.parse(await readDisk(device, `Collaboration/state/devices/${name}`)); builds[record.login] = record.build; } catch { /* A record being written. */ } }
  return builds;
};
// Orbit Sync's reloads that wait for an idle moment (config-sync.js `reloads`, an internal of both builds): the plugin
// IDs, or null when the running build keeps them elsewhere.
const waiting = host => host.eval(() => { const reloads = window.app.plugins.plugins['orbit-sync']?.configSync?.reloads; return reloads instanceof Map ? [...reloads.keys()].sort() : null; });
// Identity's getting started guide; its closing button is its footer's primary button in both builds (关闭指南 in this
// one, 完成 before).
const GUIDE = '.modal.orbit-guide', GUIDE_CLOSE = `${GUIDE} .orbit-ui-modal-footer button.mod-primary`;
const guideShows = host => host.eval(selector => [...document.querySelectorAll(selector)].some(node => node.getClientRects().length > 0), GUIDE);

export default {
  name: 'upgrade', title: 'The previous build → this build: one install commit, the member\'s device follows once idle, old data stays, new data arrives', devices: ['maint', 'bob1'], fixture: 'teamhub', upgrade: true, timeout: 600000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1, env = ctx.env, trees = [...new Set([...env.plugins, ...env.nextPlugins])];
    const before = { maint: await buildOf(maint), bob: await buildOf(bob) };
    ctx.check('both devices start on the previous build', Boolean(before.maint) && before.maint === before.bob, before);
    const old = { maint: await running(maint, trees), bob: await running(bob, trees) };
    ctx.check(`both devices run exactly the ${env.plugins.length} plugins of the previous build's tree`, same(old.maint, env.plugins) && same(old.bob, env.plugins), { tree: env.plugins, ...old });

    // Data of the previous build: a task for bob, and a note that mentions bob.
    const made = await request(maint, 'task.create', { values: { title: '升级前的任务', assignees: ['bob'], status: 'todo' } });
    ctx.check('the previous build creates a task for bob', made.ok && Boolean(made.result?.id), made.ok ? made.result?.id : made.error);
    const oldId = made.result?.id;
    await maint.eval(async () => { await window.app.vault.create('产品与研发/示例项目/升级前的笔记.md', '请 @bob 看一下升级前的内容。\n'); return true; });
    for (let i = 0; i < 3; i++) { await syncNow(maint); await syncNow(bob); }
    let seen = [];
    for (let i = 0; i < 10 && !seen.some(task => task.id === oldId); i++) { await sleep(1500); await syncNow(bob); seen = await taskTitles(bob, 'bob'); }
    ctx.check('bob1 sees the task on the previous build', seen.some(task => task.id === oldId), seen.map(task => task.title));
    const errorsBefore = { maint: maint.consoleErrors.length, bob: bob.consoleErrors.length };

    // The maintainer installs this checkout's build and reloads the plugins, as in the team vault.
    const install = await installNextBuild(maint, ctx.device('maint'), env);
    ctx.check('the install is one commit by the maintainer', /^[0-9a-f]{40}$/.test(install.commit), { commit: install.commit.slice(0, 8), added: install.added });
    await reloadPlugins(maint, env.nextPlugins);
    const now = await running(maint, trees);
    ctx.check(`maint runs exactly the ${env.nextPlugins.length} plugins of this tree${install.added.length ? `, new: ${install.added.join(', ')}` : ''}`, same(now, env.nextPlugins), now);
    let after = null;
    for (let i = 0; i < 20 && (!after || after === before.maint); i++) { await sleep(1000); after = await buildOf(maint); }
    ctx.check('maint reports this build', Boolean(after) && after !== before.maint, { before: before.maint, after });
    await maint.waitFor(() => { try { return Boolean(window.app.plugins.plugins['orbit-identity']?.api?.getActor?.()); } catch { return false; } }, [], { timeout: 60000, label: 'Identity on this build' }).catch(() => null);
    let kept = [];
    for (let i = 0; i < 15 && !kept.some(task => task.id === oldId); i++) { await sleep(1500); kept = await taskTitles(maint, 'bob'); }
    ctx.check('this build reads the task of the previous build with the same ID', kept.some(task => task.id === oldId), kept.map(task => task.title));

    // New data right after the install: a task related to the old one. It travels after the build commit, so bob1's
    // previous build meets it first.
    const next = await request(maint, 'task.create', { values: { title: '升级后的任务', assignees: ['bob'], status: 'todo', related: [oldId] } });
    ctx.check('this build creates a task related to the old one', next.ok && Boolean(next.result?.id), next.ok ? next.result?.id : next.error);
    for (let i = 0; i < 3; i++) await syncNow(maint);
    const pushed = await maint.eval(() => window.app.plugins.plugins['orbit-sync']?.api?.status());
    ctx.check('maint is synced with nothing unpushed after the install', pushed?.state === 'synced' && !pushed.unpushed, { state: pushed?.state, unpushed: pushed?.unpushed, message: pushed?.message });

    // bob joined in this run, so the getting started guide opened by itself on bob1 as a dialog (when an earlier step
    // closed it, the command 打开新手指南 opens it again). Orbit Sync loads an updated build only at an idle moment, and a
    // device with a dialog open is not idle (config-sync.js idle(): no .modal-container, menu or suggestion).
    if (!(await guideShows(bob))) { await bob.eval(() => window.app.commands.executeCommandById('orbit-identity:open-guide')); await sleep(800); }
    ctx.check('the getting started guide shows on bob1 as a dialog', await guideShows(bob), { atStart: ctx.setup?.bob1?.start?.guide || null });
    const pair = list => list.filter(task => [oldId, next.result?.id].includes(task.id)).length === 2;
    let both = [];
    for (let i = 0; i < 20 && !pair(both); i++) { await syncNow(bob); await sleep(1500); both = await taskTitles(bob, 'bob'); }
    ctx.check('bob1, still on the previous build, lists the old and the new task', pair(both) && (await buildOf(bob)) === before.bob, both.map(task => task.title));
    // The build came with the install commit, before the new task. A waiting reload is tried every few seconds
    // (RETRY_MS); several tries pass while the guide shows.
    await sleep(15000);
    const held = { build: await buildOf(bob), guide: await guideShows(bob), waiting: await waiting(bob) };
    ctx.require(Array.isArray(held.waiting), 'Orbit Sync of the previous build keeps no configSync.reloads to read its waiting reloads from');
    ctx.check('while the guide shows, bob1 keeps the previous build and its updated plugins wait for an idle moment', held.build === before.bob && held.guide && held.waiting.length > 0, held);

    // bob closes the guide with its closing button; at the next idle moment Orbit Sync loads this build, Identity first.
    const closedAt = Date.now(), clicked = await clickElement(bob, GUIDE_CLOSE);
    await sleep(500);
    ctx.check('bob closes the guide with its closing button', clicked && !(await guideShows(bob)), { clicked });
    let bobBuild = held.build, left = held.waiting;
    for (let i = 0; i < 60 && bobBuild !== after; i++) { await sleep(2000); bobBuild = await buildOf(bob).catch(() => bobBuild) || bobBuild; }
    const seconds = Math.round((Date.now() - closedAt) / 1000);
    // The other plugins follow one by one (Orbit Sync last); a plugin whose view is in front waits for another tab.
    for (let i = 0; i < 30 && left?.length; i++) { await sleep(2000); left = await waiting(bob).catch(() => left); }
    // For the evidence: the view in front, and the views of plugins still waiting with the flags that Orbit Sync reads as
    // unsaved work (config-apply.js pluginBusy).
    const front = await bob.eval(ids => {
      const views = [];
      window.app.workspace.iterateAllLeaves(leaf => { const view = leaf.view, id = ids.find(item => view?.plugin && view.plugin === window.app.plugins.plugins[item]); if (id) views.push({ plugin: id, type: view.getViewType?.(), dirty: view.dirty ?? null, semaphores: view.semaphores?.dirty ?? null }); });
      return { active: window.app.workspace.activeLeaf?.view?.getViewType?.() || null, views };
    }, left || []);
    ctx.check('bob1 then loads this build by itself within two minutes', bobBuild === after && seconds <= 120, { bob: bobBuild, maint: after, seconds, waiting: left, front });
    const bobPlugins = await running(bob, trees).catch(() => []);
    ctx.check(`bob1 runs exactly the ${env.nextPlugins.length} plugins of this tree${install.added.length ? `, new: ${install.added.join(', ')}` : ''}`, same(bobPlugins, env.nextPlugins), bobPlugins);
    both = [];
    for (let i = 0; i < 15 && !pair(both); i++) { await sleep(1500); both = await taskTitles(bob, 'bob'); }
    ctx.check('on this build bob1 lists the old and the new task', pair(both), both.map(task => task.title));
    ctx.check('bob1 sees the relation between them', (both.find(task => task.id === next.result?.id)?.related || []).includes(oldId) || (both.find(task => task.id === oldId)?.related || []).includes(next.result?.id), both);
    await syncNow(bob);
    const status = await bob.eval(() => window.app.plugins.plugins['orbit-sync']?.api?.status());
    ctx.check('bob1 is synced after the upgrade', status?.state === 'synced', { state: status?.state, message: status?.message });
    const newErrors = { maint: maint.consoleErrors.slice(errorsBefore.maint), bob: bob.consoleErrors.slice(errorsBefore.bob) };
    ctx.check('no console error on maint during the upgrade', !newErrors.maint.length, newErrors.maint.slice(0, 3));
    ctx.check('no console error on bob1, on the previous build or on this one', !newErrors.bob.length, newErrors.bob.slice(0, 3));
    let builds = {};
    for (let i = 0; i < 6 && !(builds.maint === after && builds.bob === after); i++) { await syncNow(bob); await syncNow(maint); builds = await deviceBuilds(ctx.device('maint')); }
    ctx.check('the device records name this build for both members', builds.maint === after && builds.bob === after, builds);
    const diagnostics = await maint.eval(() => { try { return (window.app.orbitDiagnostics?.recent?.() || []).filter(record => record.level === 'error').map(record => `${record.plugin} ${record.event}`); } catch { return []; } });
    ctx.check('no error-level diagnostics on maint after the upgrade', !diagnostics.length, diagnostics.slice(0, 5));
    await ctx.shot(bob, 'after-upgrade');
  },
};
