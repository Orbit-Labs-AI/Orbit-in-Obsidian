import { writeFile, rm } from 'node:fs/promises';
import { syncNow, waitSynced, diskPath, sleep, pollUntil, pauseSync, resumeSync, git } from '../lib.mjs';

const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const decisions = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-decisions'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const until = (fn, tries = 30, waitMs = 1000) => pollUntil(fn, { tries, waitMs });

export default {
  name: 'journal-held', fixture: 'teamhub', title: 'Shared log: a newer build\'s event, a broken file and a stray note are set aside; everything else stays writable on both devices', devices: ['maint', 'bob1'], timeout: 900000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob1);
    ctx.require(await maint.eval(() => typeof window.app.plugins.plugins['orbit-identity']?.api?.held === 'function'), 'Identity offers api.held');
    const created = await decisions(maint, { operation: 'decision.create', values: { title: '共享日志 搁置测试', options: ['甲', '乙'] }, start: false });
    const id = created.value?.decision?.id || created.value?.id;
    ctx.check('maint creates a draft vote', created.ok && Boolean(id), created.ok ? id : created.error);
    const device = ctx.device('maint');
    const found = await maint.eval(id => {
      const record = window.app.plugins.plugins['orbit-identity'].api.get('decision', id);
      return record ? { head: record.heads[0], at: record.history?.at(-1)?.at || new Date().toISOString() } : null;
    }, id);
    const month = new Date().toISOString().slice(0, 7);
    const root = await maint.eval(() => window.app.vault.getRoot().children.find(child => /^collaboration$/i.test(child.name))?.name || 'Collaboration');
    const folder = root + '/log/events/' + month;
    const newerId = await maint.eval(() => crypto.randomUUID()), brokenId = await maint.eval(() => crypto.randomUUID());
    const newer = { schema: 1, id: newerId, entity: 'decision', entityId: id, actor: 'maint', at: new Date().toISOString(), parents: [found.head], patch: { priority: 'high' }, agent: { harness: 'Future', model: 'Build' } };
    const planted = [folder + '/' + newerId + '.json', folder + '/' + brokenId + '.json', folder + '/notes.txt'];
    ctx.defer(async () => {
      await pauseSync(maint).catch(() => {});
      for (const path of planted) await rm(diskPath(device, path), { force: true });
      await git(device, ['add', '-A', '--', ...planted]).catch(() => {});
      await git(device, ['commit', '-q', '-m', 'test: remove the planted journal files']).catch(() => {});
      await resumeSync(maint).catch(() => {});
      await syncNow(maint).catch(() => {}); await syncNow(bob1).catch(() => {});
    });
    await writeFile(diskPath(device, planted[0]), JSON.stringify(newer, null, 2) + '\n');
    await writeFile(diskPath(device, planted[1]), '{"schema": 1, "id": "' + brokenId);
    await writeFile(diskPath(device, planted[2]), 'a note dropped into the store\n');
    await maint.eval(() => window.app.plugins.plugins['orbit-identity'].journal.refresh().catch(() => null));
    const held = await until(async () => { const result = await request(maint, { operation: 'journal.held' }); return result.ok && result.value.files.length >= 2 ? result.value : null; }, 20, 1000);
    ctx.check('journal.held lists the newer event, the broken file and the stray note, with reasons and no content', held && held.files.some(entry => entry.path === planted[0] && entry.kind === 'newer') && held.files.some(entry => entry.path === planted[1] && entry.kind === 'invalid') && held.ignored.some(entry => entry.path === planted[2]) && !JSON.stringify(held).includes('dropped into'), held);
    ctx.check('the vote a newer build changed is set aside as needing a newer build', held?.records?.some(entry => entry.key === 'decision/' + id && entry.hold === 'newer'), held?.records);
    const errors = await maint.eval(() => window.app.plugins.plugins['orbit-identity'].api.errors());
    ctx.check('the store stays readable: no journal error on maint', errors.length === 0, errors);
    const write = await decisions(maint, { operation: 'decision.create', values: { title: '共享日志 仍可写', options: ['甲', '乙'] }, start: false });
    ctx.check('maint can still create a vote', write.ok, write.ok ? 'created' : write.error);
    const refused = await maint.eval(async id => { try { await window.app.plugins.plugins['orbit-identity'].api.mutate('decision', id, { priority: 'low' }, { expectedHeads: [] }); return 'written'; } catch (error) { return String(error?.message || error); } }, id);
    ctx.check('a write to the set-aside vote is refused with the reason', /cannot be changed on this device/.test(refused), refused);
    await syncNow(maint); await syncNow(bob1);
    const bobHeld = await until(async () => { const result = await request(bob1, { operation: 'journal.held' }); return result.ok && result.value.files.length >= 2 ? result.value : null; }, 20, 1000);
    ctx.check('bob1 sets aside the same files and record after one sync', bobHeld && JSON.stringify(bobHeld.records.map(entry => entry.key)) === JSON.stringify(held.records.map(entry => entry.key)) && JSON.stringify(bobHeld.files.map(entry => entry.path)) === JSON.stringify(held.files.map(entry => entry.path)), { maint: held?.files?.map(entry => entry.path), bob1: bobHeld?.files?.map(entry => entry.path) });
    const task = await request(bob1, { operation: 'task.create', values: { title: '共享日志 bob 仍可写' } });
    ctx.check('bob1 can still create a task', task.ok, task.ok ? 'created' : task.error);
    const forgedId = await maint.eval(() => crypto.randomUUID());
    const forged = { schema: 1, id: forgedId, entity: 'ballot', entityId: id + '--bob', actor: 'mallory', at: new Date().toISOString(), parents: [], patch: { decisionId: id, choices: ['a'], otherText: '', withdrawn: false, futureField: true } };
    planted.push(folder + '/' + forgedId + '.json');
    await writeFile(diskPath(device, planted.at(-1)), JSON.stringify(forged, null, 2) + '\n');
    await maint.eval(() => window.app.plugins.plugins['orbit-identity'].journal.refresh().catch(() => null));
    const set = await until(async () => { const result = await request(maint, { operation: 'journal.held' }); return result.ok && result.value.ignored.some(entry => entry.path === planted.at(-1)) ? result.value : null; }, 20, 1000);
    ctx.check('a broken ballot written in another member\'s name holds nothing: it is set aside and listed', Boolean(set) && !set.records.some(entry => entry.key === 'ballot/' + id + '--bob'), set ? set.ignored.map(entry => entry.reason) : null);
    await syncNow(maint);
    const named = await until(async () => { const result = await request(maint, { operation: 'journal.held' }); return result.ok && [...result.value.files, ...result.value.ignored].some(entry => entry.addedBy) ? result.value : null; }, 20, 1000);
    ctx.check('the list names who added each file (the Git author of the commit that added it)', Boolean(named), named ? [...named.files, ...named.ignored].map(entry => entry.path.split('/').pop() + ': ' + entry.addedBy) : null);
    const scan = await request(maint, { operation: 'lifecycle.scan' });
    ctx.check('the lifecycle scan says that records are set aside, so it collects nothing for them', scan.ok && scan.value.counts['held-records'] === 1, scan.ok ? scan.value.counts : scan.error);
    const ghost = await maint.eval(() => crypto.randomUUID());
    await maint.eval(async id => { await window.app.plugins.plugins['orbit-identity'].workspaceService.setBoardLayout({ nodes: [{ id, x: 1, y: 1, at: new Date().toISOString() }] }); return true; }, ghost);
    const dry = await request(maint, { operation: 'lifecycle.collect' });
    const wet = await request(maint, { operation: 'lifecycle.collect', dryRun: false });
    const kept = await maint.eval(async id => (await window.app.plugins.plugins['orbit-identity'].workspaceService.boardLayout()).nodes.some(node => node.id === id), ghost);
    ctx.check('while records are held, collect removes no whiteboard position (the daily background collect makes the same call) and says why', dry.ok && wet.ok && wet.value.positions === 0 && kept && (!dry.value.positions.length || typeof dry.value.positionsKept === 'string'), { dry: dry.ok ? { positions: dry.value.positions.length, kept: dry.value.positionsKept || '' } : dry.error, wet: wet.ok ? wet.value : wet.error, kept });
    await maint.eval(() => { window.app.setting?.close?.(); window.app.commands.executeCommandById('orbit-identity:rebuild-caches'); });
    const section = await until(() => maint.eval(() => { const node = document.querySelector('.modal [data-section="journal"]'); return node ? node.textContent : null; }), 20, 500);
    ctx.check('Rebuild caches and clean up counts what is set aside and says what to do', Boolean(section) && /更新|Update/.test(section), section?.slice(0, 200));
    await ctx.shot(maint, 'journal-held-maintenance');
    await maint.key('Escape', 'Escape', 27);
  },
};
