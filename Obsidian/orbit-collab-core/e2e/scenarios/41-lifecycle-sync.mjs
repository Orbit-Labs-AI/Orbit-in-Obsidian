import { syncNow, waitSynced, writeNote, exists, git, sleep, pollUntil, pauseSync, resumeSync } from '../lib.mjs';

const DIR = '产品与研发/生命周期同步';
const P = DIR + '/并发归档.md', Q = DIR + '/离线关联.md', S = DIR + '/外部删除.md', U = DIR + '/投票所在页.md';
const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const stateOf = (host, kind, id) => host.eval((kind, id) => window.app.plugins.plugins['orbit-identity'].api.references.recordState(kind, id), kind, id);
const until = (fn, tries = 30, waitMs = 1000) => pollUntil(fn, { tries, waitMs });
const syncAll = async (...hosts) => { for (const host of hosts) await syncNow(host); for (const host of hosts) await syncNow(host); };
const reload = host => host.eval(async () => { const service = window.app.plugins.plugins['orbit-identity'].referencesService(); await service.load(); return service.operations().length; });

export default {
  name: 'lifecycle-sync', fixture: 'teamhub', title: 'Document lifecycle across devices: concurrent archives converge, offline links become leaks to settle, deletions outside the app', devices: ['maint', 'bob1', 'bob2'], timeout: 1200000,
  async run(ctx) {
    const { maint, bob1, bob2 } = ctx.hosts;
    for (const host of [maint, bob1, bob2]) await waitSynced(host);
    ctx.require(await bob1.eval(() => window.app.plugins.plugins['orbit-identity']?.api?.references?.version === 1), 'Identity offers api.references');
    for (const [path, text] of [[P, '# 并发归档\n\n正文。\n'], [Q, '# 离线关联\n\n正文。\n'], [S, '# 外部删除\n\n正文。\n'], [U, '# 投票所在页\n\n正文。\n']]) await writeNote(maint, path, text);
    await syncAll(maint, bob1, bob2);
    await until(() => bob1.eval(path => Boolean(window.app.vault.getAbstractFileByPath(path)), S));
    const task = await request(bob1, { operation: 'task.create', values: { title: '并发归档 任务', links: [P] } });
    const deleted = await request(bob1, { operation: 'task.create', values: { title: '外部删除 任务', links: [S] } });
    ctx.check('bob1 creates two tasks, each linked to one document only', task.ok && deleted.ok, [task.error, deleted.error]);
    await syncAll(bob1, bob2, maint);

    await ctx.step('two devices archive the same document with different choices', async () => {
      await pauseSync(bob1); await pauseSync(bob2);
      await request(bob1, { operation: 'workspace.scan' }); await request(bob2, { operation: 'workspace.scan' });
      const seen = await until(async () => { const result = await request(bob2, { operation: 'lifecycle.impact', paths: [P] }); return result.ok && result.value.items.some(item => item.id === task.value.id) ? result : null; }, 20, 1000);
      ctx.check('bob2 sees the task in the impact of archiving the document', Boolean(seen), seen?.value?.items?.length);
      const keep = await request(bob1, { operation: 'document.archive', paths: [P], choices: { ['task:' + task.value.id]: 'keep' }, dryRun: false });
      const drop = await request(bob2, { operation: 'document.archive', paths: [P], dryRun: false });
      ctx.check('bob1 archives keeping the task, bob2 archives it with the task, each offline', keep.ok && drop.ok && keep.value.operation.state === 'applied' && drop.value.operation.state === 'applied', [keep.ok ? keep.value.operation.state : keep.error, drop.ok ? drop.value.operation.state : drop.error]);
      await resumeSync(bob1); await resumeSync(bob2);
      await syncAll(bob1, bob2, maint);
      await syncAll(bob1, bob2, maint);
      for (const host of [maint, bob1, bob2]) await reload(host);
      const states = await Promise.all([maint, bob1, bob2].map(host => stateOf(host, 'task', task.value.id)));
      ctx.check('every device reads both operations and keeps the task: keep wins between operations that did not see each other', states.every(state => state?.state === 'kept' && state.concurrent === true), states);
      const archived = await Promise.all([maint, bob1, bob2].map(host => host.eval(path => !window.app.vault.getAbstractFileByPath(path), P)));
      ctx.check('the document is archived on every device', archived.every(Boolean), archived);
    });

    await ctx.step('a task linked offline to a document archived meanwhile becomes a leak that bob settles', async () => {
      await pauseSync(bob1);
      const archived = await request(maint, { operation: 'document.archive', paths: [Q], dryRun: false });
      ctx.check('maint archives the document while bob1 is offline', archived.ok && archived.value.operation.state === 'applied', archived.ok ? archived.value.operation.state : archived.error);
      await syncNow(maint);
      const late = await request(bob1, { operation: 'task.create', values: { title: '离线关联 任务', links: [Q] } });
      ctx.check('bob1, offline, links a new task to the document', late.ok, late.error);
      await resumeSync(bob1);
      await syncAll(bob1, maint, bob1);
      await request(bob1, { operation: 'workspace.scan' });
      const leak = await until(async () => { const result = await request(bob1, { operation: 'lifecycle.settle' }); return result.ok && result.value.impact.items.some(item => item.id === late.value.id) ? result : null; }, 20, 1500);
      ctx.check('after the sync bob1 finds the new task among the items whose documents are gone', Boolean(leak), leak?.value?.impact?.items?.map(item => item.title));
      const settled = await request(bob1, { operation: 'lifecycle.settle', dryRun: false, choices: { ['task:' + late.value.id]: 'archive' } });
      ctx.check('settling records one archive operation over the gone document, with the path it was archived from', settled.ok && settled.value.operation?.action === 'archive' && settled.value.operation.documents.some(doc => doc.path === Q && doc.to.endsWith('/' + Q)), settled.ok ? settled.value.operation?.documents : settled.error);
      const state = await stateOf(bob1, 'task', late.value.id);
      ctx.check('the late task is archived by that operation', state?.state === 'archived', state);
    });

    await ctx.step('restoring the archived document revives what was settled with it', async () => {
      const back = await request(maint, { operation: 'document.restore', path: Q, dryRun: false });
      ctx.check('maint restores the document from the archive', back.ok && await exists(ctx.device('maint'), Q), back.ok ? back.value.operations?.length : back.error);
      await syncAll(maint, bob1, maint);
      await until(() => bob1.eval(path => Boolean(window.app.vault.getAbstractFileByPath(path)), Q), 20, 1000);
      await request(bob1, { operation: 'workspace.scan' });
      const lateState = await until(async () => { const tasks = await bob1.eval(() => window.app.plugins.plugins['orbit-identity'].api.workspace.list().filter(task => task.values.title === '离线关联 任务').map(task => task.id)); const state = tasks[0] ? await stateOf(bob1, 'task', tasks[0]) : 'missing'; return state === null ? 'active' : null; }, 20, 1000);
      ctx.check('on bob1 the settled task is active again once its document is back', lateState === 'active', lateState);
    });

    await ctx.step('a restore made outside the app on another device is completed by another device of the same account', async () => {
      const vote = await bob1.eval(async (path) => { try { const result = await window.app.plugins.plugins['orbit-decisions'].api.request({ operation: 'decision.create', values: { title: '恢复测试 投票', options: ['甲', '乙'] }, start: false, insert: { path } }); return result?.decision?.id || result?.id || null; } catch (error) { return String(error?.message || error); } }, U);
      ctx.check('bob1 places a draft vote of bob\'s in the page', typeof vote === 'string' && vote.length === 36, vote);
      const placed = await until(() => bob1.eval((id, path) => (window.app.plugins.plugins['orbit-decisions'].api.placements()[path] || []).includes(id), vote, U), 30, 1000);
      ctx.check('Decisions knows the placement', Boolean(placed));
      const archived = await request(bob1, { operation: 'document.archive', paths: [U], dryRun: false, choices: { ['decision:' + vote]: 'archive' } });
      const flag = archived.value?.operation?.items?.find(item => item.id === vote);
      ctx.check('bob1 archives the page and writes the vote\'s archive flag', archived.ok && flag?.step === 'flag' && flag.done, archived.ok ? flag : archived.error);
      const target = archived.value?.operation?.documents?.[0]?.to;
      await syncNow(bob1); await syncNow(maint); await syncNow(bob2);
      await pauseSync(bob1);
      await until(() => maint.eval(path => Boolean(window.app.vault.getAbstractFileByPath(path)), target), 20, 1000);
      await maint.eval(async (from, to) => { await window.app.vault.rename(window.app.vault.getAbstractFileByPath(from), to); return true; }, target, U);
      await syncNow(maint); await syncNow(bob2);
      await until(() => bob2.eval(path => Boolean(window.app.vault.getAbstractFileByPath(path)), U), 20, 1000);
      await bob2.eval(async () => { const service = window.app.plugins.plugins['orbit-identity'].referencesService(); await service.load(); await service.reconcile(); return true; });
      const undone = await until(() => bob2.eval(id => !window.app.plugins.plugins['orbit-identity'].api.get('decision', id)?.archived, vote), 20, 1000);
      ctx.check('bob2, another device of bob, removes the flag once the page is back, while bob1 is offline', Boolean(undone));
      const restoreOps = await bob2.eval(op => window.app.plugins.plugins['orbit-identity'].api.references.operations().filter(entry => entry.action === 'restore' && entry.restores.includes(op)).map(entry => ({ actor: entry.actor, device: entry.device, state: entry.state })), archived.value?.operation?.id);
      const bob2Device = await bob2.eval(() => window.app.plugins.plugins['orbit-identity'].deviceId());
      ctx.check('one restore operation written by bob2 records it', restoreOps.length === 1 && restoreOps[0].device === bob2Device && restoreOps[0].state === 'applied', restoreOps);
      await resumeSync(bob1);
      await syncNow(bob2); await syncNow(bob1);
      await bob1.eval(async () => { const service = window.app.plugins.plugins['orbit-identity'].referencesService(); await service.load(); await service.reconcile(); return true; });
      const after = await bob1.eval(op => window.app.plugins.plugins['orbit-identity'].api.references.operations().filter(entry => entry.action === 'restore' && entry.restores.includes(op)).length, archived.value?.operation?.id);
      ctx.check('bob1 coming back online writes no second restore', after === 1, after);
    });

    await ctx.step('a deletion made with Git outside Obsidian reaches bob as a leak', async () => {
      await pauseSync(maint);
      await git(ctx.device('maint'), ['rm', '-q', '--', S]);
      await git(ctx.device('maint'), ['commit', '-q', '-m', 'docs: remove a page outside Obsidian']);
      await resumeSync(maint);
      await syncAll(maint, bob1);
      await until(() => bob1.eval(path => !window.app.vault.getAbstractFileByPath(path), S), 20, 1000);
      await request(bob1, { operation: 'workspace.scan' });
      const scan = await until(async () => { const result = await request(bob1, { operation: 'lifecycle.scan' }); return result.ok && result.value.findings.some(finding => finding.type === 'leak' && finding.id === deleted.value.id) ? result : null; }, 30, 1500);
      ctx.check('bob1\'s scan reports the task of the deleted page as a leak, not as a dangling pointer', Boolean(scan), (await request(bob1, { operation: 'lifecycle.scan' })).value?.counts);
      const kept = await request(bob1, { operation: 'lifecycle.settle', dryRun: false, choices: { ['task:' + deleted.value.id]: 'keep' } });
      ctx.check('bob keeps it: the operation pins the task and the leak is gone', kept.ok && (await stateOf(bob1, 'task', deleted.value.id))?.state === 'kept', kept.ok ? kept.value.operation?.items : kept.error);
      const errors = [maint, bob1, bob2].flatMap(host => ctx.consoleErrors(host, /lifecycle|references/i));
      ctx.check('no console error from the lifecycle on any device', !errors.length, errors.slice(0, 3));
    });
  },
};
