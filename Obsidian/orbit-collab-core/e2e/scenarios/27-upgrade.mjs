import { readdir } from 'node:fs/promises';
import { syncNow, readDisk, diskPath, installNextBuild, reloadPlugins, buildOf, clickElement, sleep } from '../lib.mjs';

const request = (host, operation, body = {}) => host.eval(async (operation, body) => {
  const api = window.app.plugins.plugins['orbit-identity']?.api;
  try { return { ok: true, result: await api.request({ operation, ...body }) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, operation, body);
const running = (host, ids) => host.eval(ids => ids.filter(id => Boolean(window.app.plugins.plugins[id])).sort(), ids);
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const taskTitles = async (host, member) => { const answer = await request(host, 'workspace.query', { member, kind: 'task' }); return answer.ok ? (answer.result || []).map(record => ({ id: record.id, title: record.values?.title, related: record.relatedIds || record.values?.related || [] })) : []; };
const deviceBuilds = async device => {
  const folder = diskPath(device, 'Collaboration/state/devices'), builds = {};
  for (const name of await readdir(folder).catch(() => [])) if (name.endsWith('.json')) { try { const record = JSON.parse(await readDisk(device, `Collaboration/state/devices/${name}`)); builds[record.login] = record.build; } catch {} }
  return builds;
};
const waiting = host => host.eval(() => { const reloads = window.app.plugins.plugins['orbit-sync']?.configSync?.reloads; return reloads instanceof Map ? [...reloads.keys()].sort() : null; });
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

    const made = await request(maint, 'task.create', { values: { title: '升级前的任务', assignees: ['bob'], status: 'todo' } });
    ctx.check('the previous build creates a task for bob', made.ok && Boolean(made.result?.id), made.ok ? made.result?.id : made.error);
    const oldId = made.result?.id;
    await maint.eval(async () => { await window.app.vault.create('产品与研发/示例项目/升级前的笔记.md', '请 @bob 看一下升级前的内容。\n'); return true; });
    for (let i = 0; i < 3; i++) { await syncNow(maint); await syncNow(bob); }
    let seen = [];
    for (let i = 0; i < 10 && !seen.some(task => task.id === oldId); i++) { await sleep(1500); await syncNow(bob); seen = await taskTitles(bob, 'bob'); }
    ctx.check('bob1 sees the task on the previous build', seen.some(task => task.id === oldId), seen.map(task => task.title));
    const errorsBefore = { maint: maint.consoleErrors.length, bob: bob.consoleErrors.length };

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

    const next = await request(maint, 'task.create', { values: { title: '升级后的任务', assignees: ['bob'], status: 'todo', related: [oldId] } });
    ctx.check('this build creates a task related to the old one', next.ok && Boolean(next.result?.id), next.ok ? next.result?.id : next.error);
    for (let i = 0; i < 3; i++) await syncNow(maint);
    const pushed = await maint.eval(() => window.app.plugins.plugins['orbit-sync']?.api?.status());
    ctx.check('maint is synced with nothing unpushed after the install', pushed?.state === 'synced' && !pushed.unpushed, { state: pushed?.state, unpushed: pushed?.unpushed, message: pushed?.message });

    if (!(await guideShows(bob))) { await bob.eval(() => window.app.commands.executeCommandById('orbit-identity:open-guide')); await sleep(800); }
    ctx.check('the getting started guide shows on bob1 as a dialog', await guideShows(bob), { atStart: ctx.setup?.bob1?.start?.guide || null });
    const pair = list => list.filter(task => [oldId, next.result?.id].includes(task.id)).length === 2;
    let both = [];
    for (let i = 0; i < 20 && !pair(both); i++) { await syncNow(bob); await sleep(1500); both = await taskTitles(bob, 'bob'); }
    ctx.check('bob1, still on the previous build, lists the old and the new task', pair(both) && (await buildOf(bob)) === before.bob, both.map(task => task.title));
    await sleep(15000);
    const held = { build: await buildOf(bob), guide: await guideShows(bob), waiting: await waiting(bob) };
    ctx.require(Array.isArray(held.waiting), 'Orbit Sync of the previous build keeps no configSync.reloads to read its waiting reloads from');
    ctx.check('while the guide shows, bob1 keeps the previous build and its updated plugins wait for an idle moment', held.build === before.bob && held.guide && held.waiting.length > 0, held);

    const closedAt = Date.now(), clicked = await clickElement(bob, GUIDE_CLOSE);
    await sleep(500);
    ctx.check('bob closes the guide with its closing button', clicked && !(await guideShows(bob)), { clicked });
    let bobBuild = held.build, left = held.waiting;
    for (let i = 0; i < 60 && bobBuild !== after; i++) { await sleep(2000); bobBuild = await buildOf(bob).catch(() => bobBuild) || bobBuild; }
    const seconds = Math.round((Date.now() - closedAt) / 1000);
    for (let i = 0; i < 30 && left?.length; i++) { await sleep(2000); left = await waiting(bob).catch(() => left); }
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
