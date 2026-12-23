import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { syncNow, waitSynced, writeNote, exists, diskPath, sleep, pollUntil } from '../lib.mjs';

const BULK = '产品与研发/生命周期批量';
const ODD = '产品与研发/生命周期特殊';
const RIGHTS = '产品与研发/生命周期权限/共享页.md';
const COUNT = 300;
const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const until = (fn, tries = 30, waitMs = 1000) => pollUntil(fn, { tries, waitMs });
const timed = async work => { const started = Date.now(); const value = await work(); return { value, ms: Date.now() - started }; };

export default {
  name: 'lifecycle-bulk', fixture: 'teamhub', title: 'Document lifecycle at scale and at the edges: a folder of 300 pages, Unicode and case-only names, items the actor may not change', devices: ['maint', 'bob1'], timeout: 1200000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob1);
    ctx.require(await maint.eval(() => window.app.plugins.plugins['orbit-identity']?.api?.references?.version === 1), 'Identity offers api.references');

    await ctx.step('a folder of 300 pages, each with a mention, and tasks that link some of them', async () => {
      const made = await timed(() => maint.eval(async (folder, count) => {
        const vault = window.app.vault;
        if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
        for (let i = 0; i < count; i++) await vault.create(folder + '/页面 ' + String(i).padStart(3, '0') + '.md', '# 页面 ' + i + '\n\n- @bob 请看第 ' + i + ' 页\n');
        return vault.getFiles().filter(file => file.path.startsWith(folder + '/')).length;
      }, BULK, COUNT));
      ctx.check('maint writes the 300 pages', made.value === COUNT, made);
      await request(maint, { operation: 'workspace.scan' });
      for (let i = 0; i < 20; i++) {
        const result = await request(maint, { operation: 'task.create', values: { title: '批量 任务 ' + i, links: [BULK + '/页面 ' + String(i * 10).padStart(3, '0') + '.md'] } });
        if (!result.ok) { ctx.check('task.create links a page', false, result.error); break; }
      }
      await request(maint, { operation: 'workspace.scan' });
    });

    await ctx.step('the impact of archiving the folder, and the dialog, stay fast and windowed', async () => {
      const impact = await timed(() => request(maint, { operation: 'lifecycle.impact', paths: [BULK] }));
      const items = impact.value.value?.items || [];
      ctx.check('lifecycle.impact of the folder lists its 300 pages, their mentions and the 20 tasks', impact.value.ok && impact.value.value.documents.length === COUNT && items.filter(item => item.kind === 'mention').length === COUNT && items.filter(item => item.kind === 'task').length === 20, impact.value.ok ? { documents: impact.value.value.documents.length, mentions: items.filter(item => item.kind === 'mention').length, tasks: items.filter(item => item.kind === 'task').length } : impact.value.error);
      ctx.check('the impact answers within 3 s through the bridge', impact.ms < 3000, impact.ms + ' ms');
      const opened = await timed(async () => {
        await maint.eval(path => { void window.app.fileManager.promptForDeletion(window.app.vault.getAbstractFileByPath(path)); }, BULK);
        return until(() => maint.eval(() => Boolean(document.querySelector('.modal.orbit-lifecycle-dialog .orbit-ui-group'))), 40, 250);
      });
      ctx.check('one dialog opens for the whole folder within 3 s', Boolean(opened.value) && opened.ms < 3000, opened.ms + ' ms');
      const rows = await maint.eval(() => [...document.querySelectorAll('.modal.orbit-lifecycle-dialog .orbit-ui-group')].map(group => ({ key: group.dataset.key, rows: group.querySelectorAll('.orbit-ui-row').length, more: Boolean(group.querySelector('.orbit-ui-sentinel:not([hidden])')) })));
      const mentions = rows.find(group => group.key === 'mentions');
      ctx.check('the 300 mentions are drawn 30 at a time behind an end marker', mentions && mentions.rows <= 60 && mentions.more, rows);
const edges = await maint.eval(() => {
        const dialog = document.querySelector('.modal.orbit-lifecycle-dialog'), shown = node => node.getClientRects().length > 0;
        const ends = [...dialog.querySelectorAll('[data-field="group-choice"], [data-cell="choice"] > *')].filter(shown).map(node => Math.round(node.getBoundingClientRect().right));
        const people = [...dialog.querySelectorAll('[data-cell="people"]')].filter(shown).map(node => Math.round(node.getBoundingClientRect().left));
        return { ends: [...new Set(ends)], people: [...new Set(people)] };
      });
      ctx.check('the controls of every group header and row end on one right edge, and the avatars stand in one column', edges.ends.length > 0 && Math.max(...edges.ends) - Math.min(...edges.ends) <= 1 && edges.people.length > 0 && Math.max(...edges.people) - Math.min(...edges.people) <= 1, edges);
      for (const theme of ['obsidian', 'moonstone']) {
        await maint.eval(theme => { document.body.classList.toggle('theme-dark', theme === 'obsidian'); document.body.classList.toggle('theme-light', theme !== 'obsidian'); }, theme);
        await sleep(400);
        await ctx.shot(maint, 'lifecycle-bulk-dialog-' + (theme === 'obsidian' ? 'dark' : 'light'));
      }
      const scrolled = await maint.eval(async () => {
        const content = document.querySelector('.modal.orbit-lifecycle-dialog .modal-content');
        const group = document.querySelector('.modal.orbit-lifecycle-dialog .orbit-ui-group[data-key="mentions"]');
        content.scrollTop = group.offsetTop + 400;
        await new Promise(resolve => setTimeout(resolve, 300));
        const header = group.querySelector('.orbit-ui-group-header').getBoundingClientRect(), box = content.getBoundingClientRect();
        return { headerTop: Math.round(header.top), contentTop: Math.round(box.top) };
      });
      ctx.check('while the 300 mentions scroll, their group header stays at the top of the dialog', Math.abs(scrolled.headerTop - scrolled.contentTop) <= 2, scrolled);
      await ctx.shot(maint, 'lifecycle-bulk-dialog-scrolled');
      await maint.key('Escape', 'Escape', 27);
      await sleep(400);
      const applied = await timed(() => request(maint, { operation: 'document.archive', paths: [BULK], dryRun: false }));
      const operation = applied.value.value?.operation;
      ctx.check('archiving the folder through the bridge is one applied operation that names the folder first and then each of its 300 pages', applied.value.ok && operation.state === 'applied' && operation.documents.length === COUNT + 1 && operation.documents[0].path === BULK, applied.value.ok ? { state: operation.state, documents: operation.documents.length, first: operation.documents[0].path, items: operation.items.length, ms: applied.ms } : applied.value.error);
      const log = await request(maint, { operation: 'lifecycle.log', limit: 20 }), logged = log.value?.operations?.find(op => op.id === operation?.id);
      ctx.check('the log names the folder alone, as the one thing that moved', logged?.documents?.length === 1 && logged.documents[0].path === BULK, log.ok ? logged?.documents?.length : log.error);
      ctx.note('archiving 300 pages with their items took ' + applied.ms + ' ms');
      const moved = await maint.eval((folder, count) => window.app.vault.getFiles().filter(file => file.path.includes('/' + folder + '/')).length === count, BULK, COUNT);
      ctx.check('the folder moved into the archive with all 300 pages', moved && !(await exists(ctx.device('maint'), BULK)));
    });

    await ctx.step('Unicode and case-only names keep their references', async () => {
      const device = ctx.device('maint');
      const decomposed = ODD + '/Cafe\u{301} 笔记.md';
      await mkdir(dirname(diskPath(device, decomposed)), { recursive: true });
      await writeFile(diskPath(device, decomposed), '# Café\n');
      const actual = await until(() => maint.eval(() => window.app.vault.getFiles().find(file => file.basename.normalize('NFC') === 'Caf\u{e9} 笔记')?.path || null), 20, 500);
      ctx.check('Obsidian indexes the note written in decomposed form', Boolean(actual), actual);
      const linked = await request(maint, { operation: 'task.create', values: { title: 'Unicode 任务', links: [actual] } });
      await request(maint, { operation: 'workspace.scan' });
      const composed = ODD + '/Caf\u{e9} 笔记.md';
      const impact = await request(maint, { operation: 'lifecycle.impact', paths: [actual] });
      ctx.check('the task is in the impact of archiving the note, whichever form the path takes', impact.ok && impact.value.items.some(item => item.id === linked.value?.id), impact.ok ? impact.value.items.map(item => item.title) : impact.error);
      ctx.note('the vault spells the note ' + (actual === composed ? 'composed (NFC)' : actual === decomposed ? 'decomposed (NFD)' : actual));
      await writeNote(maint, ODD + '/Case 文档.md', '# Case\n');
      const cased = await request(maint, { operation: 'task.create', values: { title: '大小写任务', links: [ODD + '/Case 文档.md'] } });
      await maint.eval(path => window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(path), path.replace('Case', 'case')), ODD + '/Case 文档.md');
      await sleep(1500);
      const link = await until(() => maint.eval(id => { const task = window.app.plugins.plugins['orbit-identity'].api.workspace.get(id); const value = task?.values?.links?.[0] || ''; return value.includes('case 文档') ? value : null; }, cased.value?.id), 20, 500);
      ctx.check('after a rename that changes only the letter case, the task links the renamed note', Boolean(link), link);
      await syncNow(maint); await syncNow(bob1);
      const spelled = await until(() => bob1.eval(folder => window.app.vault.getFiles().filter(file => file.path.startsWith(folder + '/') && /ase 文档/.test(file.path)).map(file => file.path)[0] || null, ODD), 15, 1000);
      ctx.note('after one sync bob1 holds the note as ' + spelled + ' (Orbit Sync on a case-insensitive file system; see the report)');
    });

    await ctx.step('an item the actor may not change is kept and names the person in charge', async () => {
      await writeNote(maint, RIGHTS, '# 共享页\n');
      const owned = await request(maint, { operation: 'task.create', values: { title: '权限 任务', links: [RIGHTS], permission: 'owner' } });
      const open = await request(maint, { operation: 'task.create', values: { title: '团队可改的任务', links: [RIGHTS] } });
      const folder = await maint.eval(async () => (await window.app.plugins.plugins['orbit-identity'].memberTaskFile?.('maint'))?.path || '');
      const memberFolder = folder.split('/').slice(0, -1).join('/');
      const set = await request(maint, { operation: 'access.set', path: memberFolder + '/', rule: { owners: ['maint'], editors: [], duty: '成员任务' } });
      ctx.defer(() => request(maint, { operation: 'access.remove', path: memberFolder + '/' }));
      ctx.check('maint keeps its own task file to itself', set.ok, set.error);
      await syncNow(maint); await syncNow(bob1);
      await until(async () => { const answer = await request(bob1, { operation: 'access.check', action: 'edit', path: folder }); return answer.ok && answer.value.ok === false ? answer : null; }, 15, 1000);
      await request(bob1, { operation: 'workspace.scan' });
      const impact = await until(async () => { const result = await request(bob1, { operation: 'lifecycle.impact', paths: [RIGHTS] }); return result.ok && [owned, open].every(task => result.value.items.some(item => item.id === task.value?.id)) ? result : null; }, 20, 1000);
      const item = impact?.value?.items?.find(entry => entry.id === owned.value?.id);
      ctx.check('on bob1 the task that only maint may change is locked, kept and names @maint', item?.locked === true && item.choice === 'keep' && item.incharge === 'maint', item);
      const other = impact?.value?.items?.find(entry => entry.id === open.value?.id);
      ctx.check('the rule of maint\'s folder alone does not lock a task that the team may change', other?.locked === false && other.choice === 'archive', other);
      const applied = await request(bob1, { operation: 'document.archive', paths: [RIGHTS], dryRun: false, choices: { ['task:' + owned.value?.id]: 'archive' } });
      const entry = applied.value?.operation?.items?.find(record => record.id === owned.value?.id);
      ctx.check('bob\'s archive leaves the task as it is (choice left), even when asked to archive it', applied.ok && entry?.choice === 'left', applied.ok ? entry : applied.error);
      const errors = [maint, bob1].flatMap(host => ctx.consoleErrors(host, /lifecycle|references/i));
      ctx.check('no console error from the lifecycle', !errors.length, errors.slice(0, 3));
    });
  },
};
