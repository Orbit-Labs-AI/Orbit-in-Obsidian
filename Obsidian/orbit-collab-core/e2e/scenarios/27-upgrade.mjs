// The upgrade every member's device takes: the vault runs the previous build, the maintainer installs this checkout's
// build with one commit, and Orbit Sync carries it to the member's device, which loads it by itself. Run with
// `node e2e/run.mjs --fixture teamhub --from <ref of the previous build> upgrade`.
// It proves that data written by the previous build is read by this build with the same IDs, that data this build
// writes right after the install reaches a device that still runs the previous build without an error there, and that
// both devices end on this build with every plugin loaded, the new plugin included.
import { readdir } from 'node:fs/promises';
import { syncNow, readDisk, diskPath, installNextBuild, reloadPlugins, buildOf, sleep } from '../lib.mjs';

const request = (host, operation, body = {}) => host.eval(async (operation, body) => {
  const api = window.app.plugins.plugins['orbit-identity']?.api;
  try { return { ok: true, result: await api.request({ operation, ...body }) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, operation, body);
const loaded = (host, ids) => host.eval(ids => ids.filter(id => Boolean(window.app.plugins.plugins[id])), ids);
const taskTitles = async (host, member) => { const answer = await request(host, 'workspace.query', { member, kind: 'task' }); return answer.ok ? (answer.result || []).map(record => ({ id: record.id, title: record.values?.title, related: record.relatedIds || record.values?.related || [] })) : []; };
const deviceBuilds = async device => {
  const folder = diskPath(device, 'Collaboration/state/devices'), builds = {};
  for (const name of await readdir(folder).catch(() => [])) if (name.endsWith('.json')) { try { const record = JSON.parse(await readDisk(device, `Collaboration/state/devices/${name}`)); builds[record.login] = record.build; } catch { /* A record being written. */ } }
  return builds;
};

export default {
  name: 'upgrade', title: 'The previous build → this build: one install commit, the member\'s device follows, old data stays, new data arrives', devices: ['maint', 'bob1'], fixture: 'teamhub', upgrade: true, timeout: 420000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1, env = ctx.env;
    const before = { maint: await buildOf(maint), bob: await buildOf(bob) };
    ctx.check('both devices start on the previous build', Boolean(before.maint) && before.maint === before.bob, before);
    ctx.check('the previous build has no Orbit Projects', !(await loaded(bob, ['orbit-projects'])).length, env.plugins);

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
    const running = await reloadPlugins(maint, env.nextPlugins);
    ctx.check(`maint runs all ${env.nextPlugins.length} plugins of this build`, running.length === env.nextPlugins.length, running);
    let after = null;
    for (let i = 0; i < 20 && (!after || after === before.maint); i++) { await sleep(1000); after = await buildOf(maint); }
    ctx.check('maint reports this build', Boolean(after) && after !== before.maint, { before: before.maint, after });
    await maint.waitFor(() => { try { return Boolean(window.app.plugins.plugins['orbit-identity']?.api?.getActor?.()); } catch { return false; } }, [], { timeout: 60000, label: 'Identity on this build' }).catch(() => null);
    let kept = [];
    for (let i = 0; i < 15 && !kept.some(task => task.id === oldId); i++) { await sleep(1500); kept = await taskTitles(maint, 'bob'); }
    ctx.check('this build reads the task of the previous build with the same ID', kept.some(task => task.id === oldId), kept.map(task => task.title));

    // New data right after the install: a task related to the old one. It travels with the build commit, so bob1's
    // previous build meets it first.
    const next = await request(maint, 'task.create', { values: { title: '升级后的任务', assignees: ['bob'], status: 'todo', related: [oldId] } });
    ctx.check('this build creates a task related to the old one', next.ok && Boolean(next.result?.id), next.ok ? next.result?.id : next.error);
    for (let i = 0; i < 3; i++) await syncNow(maint);
    const pushed = await maint.eval(() => window.app.plugins.plugins['orbit-sync']?.api?.status());
    ctx.check('maint is synced with nothing unpushed after the install', pushed?.state === 'synced' && !pushed.unpushed, { state: pushed?.state, unpushed: pushed?.unpushed, message: pushed?.message });

    // The member's device pulls the build and loads it by itself when it is idle.
    let bobBuild = before.bob, bobPlugins = [];
    for (let i = 0; i < 60 && (bobBuild === before.bob || bobPlugins.length < env.nextPlugins.length); i++) {
      await syncNow(bob); await sleep(3000);
      bobBuild = await buildOf(bob).catch(() => before.bob) || before.bob; bobPlugins = await loaded(bob, env.nextPlugins).catch(() => []);
    }
    ctx.check('bob1 loaded this build by itself', bobBuild === after, { bob: bobBuild, maint: after });
    ctx.check(`bob1 runs all ${env.nextPlugins.length} plugins, the new one included`, bobPlugins.length === env.nextPlugins.length, bobPlugins);
    let both = [];
    for (let i = 0; i < 15 && both.filter(task => [oldId, next.result?.id].includes(task.id)).length < 2; i++) { await sleep(1500); await syncNow(bob); both = await taskTitles(bob, 'bob'); }
    ctx.check('bob1 lists the old and the new task', both.filter(task => [oldId, next.result?.id].includes(task.id)).length === 2, both.map(task => task.title));
    ctx.check('bob1 sees the relation between them', (both.find(task => task.id === next.result?.id)?.related || []).includes(oldId) || (both.find(task => task.id === oldId)?.related || []).includes(next.result?.id), both);
    const status = await bob.eval(() => window.app.plugins.plugins['orbit-sync']?.api?.status());
    ctx.check('bob1 is synced after the upgrade', status?.state === 'synced', { state: status?.state, message: status?.message });
    const newErrors = { maint: maint.consoleErrors.slice(errorsBefore.maint), bob: bob.consoleErrors.slice(errorsBefore.bob) };
    ctx.check('no console error on maint during the upgrade', !newErrors.maint.length, newErrors.maint.slice(0, 3));
    ctx.check('no console error on bob1, on the previous build or on this one', !newErrors.bob.length, newErrors.bob.slice(0, 3));
    for (let i = 0; i < 3; i++) { await syncNow(bob); await syncNow(maint); }
    const builds = await deviceBuilds(ctx.device('maint'));
    ctx.check('the device records name this build for both members', builds.maint === after && builds.bob === after, builds);
    const diagnostics = await maint.eval(() => { try { return (window.app.orbitDiagnostics?.recent?.() || []).filter(record => record.level === 'error').map(record => `${record.plugin} ${record.event}`); } catch { return []; } });
    ctx.check('no error-level diagnostics on maint after the upgrade', !diagnostics.length, diagnostics.slice(0, 5));
    await ctx.shot(bob, 'after-upgrade');
  },
};
