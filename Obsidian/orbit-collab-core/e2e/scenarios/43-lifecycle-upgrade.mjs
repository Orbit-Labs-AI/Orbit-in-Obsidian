import { syncNow, installNextBuild, reloadPlugins, buildOf, sleep, pollUntil, git, pauseSync, resumeSync } from '../lib.mjs';

const PAGE = '产品与研发/示例项目/升级前将删除的页.md';
const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const until = (fn, tries = 30, waitMs = 1000) => pollUntil(fn, { tries, waitMs });

export default {
  name: 'lifecycle-upgrade', title: 'Lifecycle upgrade: dangling state from the previous build gets one quiet summary, and the previous build ignores lifecycle records', devices: ['maint', 'bob1'], fixture: 'teamhub', upgrade: true, timeout: 900000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts, env = ctx.env;
    const before = await buildOf(maint);
    ctx.check('both devices start on the previous build without the lifecycle API', !(await maint.eval(() => Boolean(window.app.plugins.plugins['orbit-identity']?.api?.references))), before);
    await maint.eval(async path => { const vault = window.app.vault; if (!vault.getAbstractFileByPath(path)) await vault.create(path, '# 将删除\n'); return true; }, PAGE);
    await sleep(1500);
    const task = await request(maint, { operation: 'task.create', values: { title: '升级前 指向被删页面的任务', links: [PAGE] } });
    ctx.check('the previous build creates a task linked only to the page', task.ok && Boolean(task.value?.id), task.ok ? task.value.id : task.error);
    await syncNow(maint);
    await pauseSync(maint);
    await git(ctx.device('maint'), ['rm', '-q', '--', PAGE]);
    await git(ctx.device('maint'), ['commit', '-q', '-m', 'docs: remove a page before the upgrade']);
    await resumeSync(maint);
    for (let i = 0; i < 2; i++) { await syncNow(maint); await syncNow(bob1); }
    const bannersBefore = await bob1.eval(() => (window.__e2eBanners || []).length);

    const install = await installNextBuild(maint, ctx.device('maint'), env);
    ctx.check('the install is one commit', /^[0-9a-f]{40}$/.test(install.commit), install.commit.slice(0, 8));
    await reloadPlugins(maint, env.nextPlugins);
    await maint.waitFor(() => { try { return window.app.plugins.plugins['orbit-identity']?.api?.references?.version === 1; } catch { return false; } }, [], { timeout: 60000, label: 'lifecycle API on this build' }).catch(() => null);
    ctx.check('maint runs this build with the lifecycle API', await maint.eval(() => window.app.plugins.plugins['orbit-identity']?.api?.references?.version === 1), await buildOf(maint));
    await request(maint, { operation: 'workspace.scan' });
    const leak = await until(async () => { const scan = await request(maint, { operation: 'lifecycle.scan' }); return scan.ok && scan.value.findings.some(finding => finding.type === 'leak' && finding.id === task.value?.id) ? scan : null; }, 30, 2000);
    ctx.check('the scan on this build finds the task the previous build left pointing at a deleted page', Boolean(leak), (await request(maint, { operation: 'lifecycle.scan' })).value?.counts);
    const summary = await until(async () => { const recent = await request(maint, { operation: 'diagnostics.recent', event: 'lifecycle.summary' }); return recent.ok && recent.value.length ? recent.value : null; }, 40, 2000);
    ctx.check('this build logs one quiet lifecycle summary to diagnostics, with counts only', Array.isArray(summary) && summary.length === 1 && !JSON.stringify(summary).includes('升级前'), summary);
    const settled = await request(maint, { operation: 'lifecycle.settle', dryRun: false, choices: { ['task:' + task.value?.id]: 'archive' } });
    ctx.check('maint settles the leak into one lifecycle operation', settled.ok && settled.value.operation?.state === 'applied', settled.ok ? settled.value.operation?.state : settled.error);
    for (let i = 0; i < 3; i++) { await syncNow(maint); await syncNow(bob1); }
    const old = await bob1.eval(() => ({ errors: window.app.plugins.plugins['orbit-identity']?.api?.errors?.() || [], problems: window.app.plugins.plugins['orbit-identity']?.api?.problems?.() || [] }));
    ctx.check('bob1, still on the previous build, reads the store with the lifecycle records without a journal error', (await buildOf(bob1)) === before && !old.errors.length, old);
    const bannersAfter = await bob1.eval(() => (window.__e2eBanners || []).length);
    ctx.check('the upgrade sent bob no burst of banners about old items', bannersAfter - bannersBefore <= 1, { before: bannersBefore, after: bannersAfter });
    const errors = ctx.consoleErrors(bob1, /lifecycle|journal|Unknown record field/i);
    ctx.check('no console error on bob1 from the new records', !errors.length, errors.slice(0, 3));
  },
};
