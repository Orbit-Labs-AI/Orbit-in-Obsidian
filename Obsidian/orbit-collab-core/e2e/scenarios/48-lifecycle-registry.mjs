import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { environmentWithoutGit } from '../../../orbit-testkit/quiet-git.cjs';
import { syncNow, waitSynced, writeNote, readNote, pollUntil } from '../lib.mjs';

const STAMP = Date.now().toString(36);
const DIR = '公司/周会';
const PAGE_A = DIR + '/registry-A-' + STAMP + '.md', PAGE_B = DIR + '/registry-B-' + STAMP + '.md';
const ONLY = 'Attachments/公司/周会/公司-会议图-' + STAMP + '.png', SHARED = 'Attachments/公司/周会/公司-共享图-' + STAMP + '.png';
const MANIFEST = 'Attachments/清单.json', DECLARATION = 'Tools/obsidian/registries.json';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHElEQVQ4jWP8z8DwnwEJMDFgAUYNGjVo1KBRAwBf2gIfq9x8AAAAAElFTkSuQmCC';
const bytesOf = tail => Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.from(tail)]);
const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const rowOf = (rel, bytes, notes) => ({ path: rel, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, kind: 'original', original_names: [rel.split('/').pop()], source: 'e2e', registered: '2026-12-04', tags: ['公司', '周会'], related_notes: notes });
const text = manifest => JSON.stringify(manifest, null, 2) + '\n';
const parts = value => value.split('/');
const byParts = (a, b) => { const x = parts(a.path), y = parts(b.path); for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return x.length - y.length; };

function toolCheck(ctx, device, label) {
  const tools = process.env.ORBIT_E2E_TEAMHUB_TOOLS;
  if (!tools || !existsSync(path.join(tools, 'teamhub.py'))) { ctx.note(label + ': TeamHub tool not given (ORBIT_E2E_TEAMHUB_TOOLS); the manifest is compared byte for byte instead'); return null; }
  try {
    const out = execFileSync('python3', ['-B', path.join(tools, 'teamhub.py'), '--root', device.vault, 'attachments', '--check'], { env: { ...environmentWithoutGit(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    ctx.check(label + ': python3 Tools/teamhub.py attachments --check passes on the device vault', true, out.trim());
    return true;
  } catch (error) {
    ctx.check(label + ': python3 Tools/teamhub.py attachments --check passes on the device vault', false, String(error.stdout || '') + String(error.stderr || ''));
    return false;
  }
}

export default {
  name: 'lifecycle-registry', fixture: 'teamhub', devices: ['maint', 'bob1'], timeout: 900000,
  title: 'The lifecycle keeps a vault-declared registry (TeamHub attachment manifest) current by itself: archive, restore, a member\'s archive repaired by the maintainers\' device, health and action log',
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    for (const host of [maint, bob1]) await waitSynced(host);
    const supported = await maint.eval(() => typeof window.app.plugins.plugins['orbit-identity']?.referencesService?.()?.monitor === 'function');
    ctx.require(supported, 'Identity has the lifecycle monitor');
    const onlyBytes = bytesOf('only-' + STAMP), sharedBytes = bytesOf('shared-' + STAMP);
    const original = { version: 1, assets: [rowOf(SHARED, sharedBytes, [PAGE_A, PAGE_B].sort()), rowOf(ONLY, onlyBytes, [PAGE_A])].sort(byParts) };
    for (const host of [maint, bob1]) {
      const before = await host.eval(() => window.app.vault.getConfig('newLinkFormat') ?? null);
      await host.eval(() => window.app.vault.setConfig('newLinkFormat', 'relative'));
      ctx.defer(() => host.eval(value => window.app.vault.setConfig('newLinkFormat', value ?? 'shortest'), before));
    }
    await ctx.step('seed: a declaration, two attachments, two pages with Markdown links and the manifest the tool would write', async () => {
      await maint.eval(async (files, declaration, manifest, decl, man) => {
        const vault = window.app.vault;
        for (const folder of ['Tools/obsidian', 'Attachments/公司/周会', '公司/周会']) if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder).catch(() => {});
        for (const [rel, base64] of files) await vault.createBinary(rel, Uint8Array.from(atob(base64), char => char.charCodeAt(0)).buffer);
        await vault.adapter.write(decl, declaration);
        await vault.adapter.write(man, manifest);
        return true;
      }, [[ONLY, onlyBytes.toString('base64')], [SHARED, sharedBytes.toString('base64')]], JSON.stringify({ version: 1, registries: [{ id: 'attachments', path: MANIFEST, format: 'teamhub-attachments' }] }, null, 2) + '\n', text(original), DECLARATION, MANIFEST);
      await writeNote(maint, PAGE_A, '# A\n\n![会议图](../../' + ONLY + ')\n\n![共享图](../../' + SHARED + ')\n');
      await writeNote(maint, PAGE_B, '# B\n\n![共享图](../../' + SHARED + ')\n');
      await maint.waitFor((a, only) => Boolean(window.app.metadataCache.resolvedLinks?.[a]?.[only]), [PAGE_A, ONLY], { timeout: 60000, label: 'the links of page A are resolved' });
      await syncNow(maint); await syncNow(bob1);
      ctx.check('the seed manifest is in place', await readNote(maint, MANIFEST) === text(original));
      toolCheck(ctx, ctx.device('maint'), 'seed');
    });

    let archiveId = '';
    await ctx.step('a maintainer archives page A: the attachment only A used moves into the batch and the manifest follows in the same operation', async () => {
      const done = await request(maint, { operation: 'document.archive', paths: [PAGE_A], dryRun: false });
      ctx.require(done.ok, 'document.archive answered: ' + (done.ok ? '' : done.error));
      const op = done.value.operation;
      archiveId = op.id;
      const moved = op.attachments.find(entry => entry.path === ONLY);
      ctx.check('the operation applied and moved the attachment that only page A used', op.state === 'applied' && Boolean(moved?.done && moved.to), op.attachments);
      const expected = { version: 1, assets: original.assets.map(row => row.path === ONLY ? { ...row, path: moved.to, related_notes: [] } : { ...row, related_notes: [PAGE_B] }).sort(byParts) };
      const reached = await pollUntil(async () => (await readNote(maint, MANIFEST)) === text(expected), { tries: 30, waitMs: 1000 });
      ctx.check('the manifest names the archived path and drops page A from the shared row, byte for byte as the tool writes it', reached, await readNote(maint, MANIFEST));
      const log = await request(maint, { operation: 'lifecycle.log', limit: 20 });
      ctx.check('the action log holds the registry update with the operation as its cause and the before and after paths', log.ok && log.value.entries.some(entry => entry.action === 'registry.update' && entry.cause === 'operation:' + op.id && entry.changes.some(change => Array.isArray(change.path) && change.path[0] === ONLY)), log.ok ? log.value.entries.slice(0, 3) : log.error);
      toolCheck(ctx, ctx.device('maint'), 'after the archive');
    });

    await ctx.step('the maintainer restores page A: the attachment and the manifest come back byte for byte', async () => {
      const done = await request(maint, { operation: 'document.restore', path: PAGE_A, dryRun: false });
      ctx.require(done.ok, 'document.restore answered: ' + (done.ok ? '' : done.error));
      const restored = await pollUntil(async () => { const rows = JSON.parse(await readNote(maint, MANIFEST)).assets; const only = rows.find(row => row.path === ONLY); return only && only.related_notes.includes(PAGE_A) ? rows : null; }, { tries: 60, waitMs: 1000 });
      const pageA = await readNote(maint, PAGE_A);
      ctx.check('after the restore the attachment\'s row is back at its path and lists page A again, read from the restored page\'s links', Boolean(restored), { rows: restored, pageA });
      ctx.note('page A after the restore (Obsidian keeps a relative link that still resolves for it, clamped at the vault root): ' + JSON.stringify(pageA.split('\n').filter(line => line.includes(']('))));
      toolCheck(ctx, ctx.device('maint'), 'after the restore');
      await syncNow(maint); await syncNow(bob1);
    });

    await ctx.step('a member archives page B on another device: the member\'s device leaves the manifest alone and the maintainers\' device repairs it after the pull, unasked', async () => {
      await bob1.waitFor(path => Boolean(window.app.vault.getAbstractFileByPath(path)), [PAGE_B], { timeout: 60000, label: 'page B reached bob1' });
      const baseline = await readNote(maint, MANIFEST);
      await pollUntil(async () => (await readNote(bob1, MANIFEST)) === baseline, { tries: 30, waitMs: 1000 });
      const before = await readNote(bob1, MANIFEST);
      const done = await request(bob1, { operation: 'document.archive', paths: [PAGE_B], dryRun: false });
      ctx.require(done.ok, 'bob1 archived page B: ' + (done.ok ? '' : done.error));
      const untouched = (await readNote(bob1, MANIFEST)) === before;
      ctx.check('the member\'s device does not write the manifest', untouched, { same: untouched, equalsMaint: before === baseline });
      const watching = await request(bob1, { operation: 'lifecycle.health', refresh: true });
      ctx.check('the member\'s device watches: not acting, the repair reported as pending', watching.ok && watching.value.acting === false && watching.value.registries.some(entry => entry.state === 'pending'), watching.ok ? { acting: watching.value.acting, registries: watching.value.registries } : watching.error);
      await syncNow(bob1); await syncNow(maint);
      await maint.eval(() => { const plugin = window.app.plugins.plugins['orbit-sync']; window.__e2eSyncApi = plugin.api; plugin.api = Object.freeze({ ...plugin.api, status: () => ({ ...window.__e2eSyncApi.status(), behind: 1 }) }); return true; });
      const unwrap = () => maint.eval(() => { const plugin = window.app.plugins.plugins['orbit-sync']; if (window.__e2eSyncApi) { plugin.api = window.__e2eSyncApi; delete window.__e2eSyncApi; } return true; });
      ctx.defer(unwrap);
      const parsedBaseline = JSON.parse(baseline);
      const expected = { ...parsedBaseline, assets: parsedBaseline.assets.map(row => ({ ...row, related_notes: row.related_notes.filter(note => note !== PAGE_B) })) };
      const deferred = await pollUntil(async () => { const health = await request(maint, { operation: 'lifecycle.health' }); const entry = health.ok ? health.value.registries?.[0] : null; return health.ok && health.value.acting && entry?.state === 'pending' && entry.reason === 'sync-behind' ? entry : null; }, { tries: 60, waitMs: 1000 });
      ctx.check('while Orbit Sync on the maintainers\' device still has commits to pull, the repair waits and lifecycle.health says why', Boolean(deferred) && (await readNote(maint, MANIFEST)) === baseline, deferred);
      await maint.eval(() => {
        const monitor = window.app.plugins.plugins['orbit-identity'].referencesService().monitor();
        const original = monitor.request;
        window.__e2eRequests = [];
        monitor.request = function (reason, ...rest) { window.__e2eRequests.push(reason); if (reason !== 'retry' && reason !== 'sync-ready') return undefined; return original.call(this, reason, ...rest); };
        window.__e2eUnfilter = () => { delete monitor.request; delete window.__e2eUnfilter; };
        monitor.wanted = null; clearTimeout(monitor.timer); monitor.timer = null;
        return true;
      });
      const unfilter = () => maint.eval(() => { window.__e2eUnfilter?.(); return true; });
      ctx.defer(unfilter);
      await maint.waitFor(() => !window.app.plugins.plugins['orbit-identity'].referencesService().monitor().running, [], { timeout: 30000, label: 'no pass running' });
      await unwrap();
      const reached = await pollUntil(async () => (await readNote(maint, MANIFEST)) === text(expected), { tries: 150, waitMs: 1000 });
      const dropped = await maint.eval(() => (window.__e2eRequests || []).filter(reason => reason !== 'retry' && reason !== 'sync-ready'));
      ctx.note('passes asked for by other causes while the deferred repair waited, held back so that only the retry or Orbit Sync settling could write: ' + JSON.stringify(dropped));
      await unfilter();
      ctx.check('once the sync is ready the deferred repair is written by itself, with no vault event in between: page B leaves the shared row', reached, await readNote(maint, MANIFEST));
      const health = await request(maint, { operation: 'lifecycle.health' });
      ctx.check('lifecycle.health on the maintainers\' device: acting, registry current or updated, a health line', health.ok && health.value.acting === true && ['current', 'updated'].includes(health.value.registries[0]?.state), health.ok ? { acting: health.value.acting, state: health.value.state, registries: health.value.registries, counts: health.value.counts } : health.error);
      const log = await request(maint, { operation: 'lifecycle.log', limit: 50 });
      ctx.check('the deferred repair is in the action log, caused by the retry or by Orbit Sync settling, not by a vault event', log.ok && log.value.entries.some(entry => entry.action === 'registry.update' && ['pass:retry', 'pass:sync-ready'].includes(entry.cause)), log.ok ? log.value.entries.map(entry => entry.cause) : log.error);
      toolCheck(ctx, ctx.device('maint'), 'after the member\'s archive');
      await syncNow(maint); await syncNow(bob1);
      ctx.check('the repaired manifest reaches the member\'s device', await pollUntil(async () => (await readNote(bob1, MANIFEST)) === text(expected), { tries: 30, waitMs: 1000 }));
      ctx.note('archive operation ' + archiveId);
    });

    await ctx.step('an edit links the shared file from a new page, then a script moves the file outside Obsidian: the manifest follows both by itself', async () => {
      const PAGE_C = DIR + '/registry-C-' + STAMP + '.md';
      const RENAMED = SHARED.replace('公司-共享图-', '公司-共享图改名-');
      await writeNote(maint, PAGE_C, '# C\n\n![共享图](../../' + SHARED + ')\n');
      const listed = await pollUntil(async () => { const row = JSON.parse(await readNote(maint, MANIFEST)).assets.find(entry => entry.path === SHARED); return row?.related_notes.includes(PAGE_C) ? row : null; }, { tries: 60, waitMs: 1000 });
      ctx.check('a page that starts to link the file joins its row by itself (an edit is a write barrier too)', Boolean(listed), listed || JSON.parse(await readNote(maint, MANIFEST)).assets);
      toolCheck(ctx, ctx.device('maint'), 'after an edit that links the file');
      await maint.eval(async (from, to) => { await window.app.vault.adapter.rename(from, to); return true; }, SHARED, RENAMED);
      await syncNow(maint);
      const moved = await pollUntil(async () => JSON.parse(await readNote(maint, MANIFEST)).assets.find(entry => entry.path === RENAMED) || null, { tries: 90, waitMs: 1000 });
      ctx.check('once Git records the move, the row names the new path and keeps both names', Boolean(moved) && moved.original_names.includes(SHARED.split('/').pop()) && moved.original_names.includes(RENAMED.split('/').pop()), moved || JSON.parse(await readNote(maint, MANIFEST)).assets);
      ctx.check('page C, whose link a script move did not rewrite, leaves the row as the tool reads it', Boolean(moved) && !moved.related_notes.includes(PAGE_C), moved?.related_notes);
      toolCheck(ctx, ctx.device('maint'), 'after a move outside Obsidian');
    });
  },
};
