import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { syncNow, waitSynced, writeNote, readDisk, exists, diskPath, git, sleep, pollUntil, reloadPlugins } from '../lib.mjs';

const DIR = '产品与研发/生命周期';
const A = DIR + '/甲 文档.md', B = DIR + '/乙.md', C = DIR + '/丙.md', D = DIR + '/丁.md', E = DIR + '/戊.md', F = DIR + '/己.md';
const IMG_A = DIR + '/lc-only-a.png', IMG_SHARED = DIR + '/lc-shared.png';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const references = (host, method, ...args) => host.eval(async (method, args) => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.references[method](...args) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, method, args);
const until = (fn, tries = 30, waitMs = 1000) => pollUntil(fn, { tries, waitMs });
const operations = host => references(host, 'operations');
const dialogOpen = host => host.eval(() => Boolean(document.querySelector('.modal.orbit-lifecycle-dialog')));

async function renderedChip(host, path, { mode = 'preview', keep = false } = {}) {
  return host.eval(async (path, mode, keep) => {
    const file = window.app.vault.getAbstractFileByPath(path);
    if (!file) return { error: 'missing ' + path };
    const leaf = window.app.workspace.getLeavesOfType('markdown').find(old => old.view?.file?.path === path) || window.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: 'markdown', state: { file: path, mode, source: false }, active: true });
    const scope = mode === 'preview' ? '.markdown-reading-view' : '.cm-content';
    for (let i = 0; i < 40; i++) {
      await new Promise(resolve => setTimeout(resolve, 150));
      const chips = [...leaf.view.containerEl.querySelectorAll(scope + ' .orbit-link-state')].map(node => node.dataset.linkState + ':' + node.textContent);
      if (chips.length) { if (!keep) leaf.detach(); return { chips }; }
    }
    const links = [...leaf.view.containerEl.querySelectorAll(scope + ' a.internal-link, ' + scope + ' .cm-hmd-internal-link')].map(node => node.getAttribute('data-href') || node.textContent);
    if (!keep) leaf.detach();
    return { chips: [], links };
  }, path, mode, keep);
}

export default {
  name: 'lifecycle', fixture: 'teamhub', title: 'Document lifecycle: impact dialog, archive with choices, link chips, restore, sync, delete and resume', devices: ['maint', 'bob1'], timeout: 1200000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob1);
    const api = await maint.eval(() => ({ references: window.app.plugins.plugins['orbit-identity']?.api?.references?.version ?? null, prompt: typeof window.app.fileManager.promptForDeletion }));
    ctx.require(api.references === 1, 'Identity offers api.references (' + JSON.stringify(api) + ')');
    ctx.note('fileManager.promptForDeletion is ' + api.prompt + '; deletion functions: ' + JSON.stringify(await maint.eval(() => { const names = new Set(); for (let proto = window.app.fileManager; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) for (const name of Object.getOwnPropertyNames(proto)) if (/delet|trash/i.test(name)) names.add(name); return [...names]; })));

    await ctx.step('seed notes, attachments and tasks', async () => {
      const device = ctx.device('maint');
      await mkdir(dirname(diskPath(device, IMG_A)), { recursive: true });
      await writeFile(diskPath(device, IMG_A), PNG);
      await writeFile(diskPath(device, IMG_SHARED), PNG);
      await writeNote(maint, A, '# 甲\n\n- @bob 请检查这一段\n\n![[lc-only-a.png]]\n\n![[lc-shared.png]]\n');
      await writeNote(maint, B, '# 乙\n\n参见 [[甲 文档]]。\n\n![[lc-shared.png]]\n');
      await writeNote(maint, C, '# 丙\n\n正文。\n');
      await writeNote(maint, D, '# 丁\n\n正文。\n');
      await writeNote(maint, E, '# 戊\n\n正文。\n');
      await writeNote(maint, F, '# 己\n\n正文。\n');
      await until(() => maint.eval((a, b) => Boolean(window.app.vault.getAbstractFileByPath(a) && window.app.vault.getAbstractFileByPath(b)), IMG_A, IMG_SHARED));
      await request(maint, { operation: 'workspace.scan' });
    });
    const created = {};
    for (const [name, values] of [['shared', { title: '生命周期 共享任务', links: [A, C] }], ['only', { title: '生命周期 只属于甲', links: [A] }], ['parent', { title: '生命周期 父任务' }]]) {
      const result = await request(maint, { operation: 'task.create', values });
      created[name] = result.value?.id || '';
      ctx.check('task.create makes the ' + name + ' task', result.ok && Boolean(created[name]), result.ok ? created[name] : result.error);
    }
    const child = await request(maint, { operation: 'task.create', values: { title: '生命周期 子任务', links: [A], parentId: created.parent } });
    created.child = child.value?.id || '';
    ctx.check('task.create makes a subtask that links only 甲', child.ok && Boolean(created.child), child.ok ? created.child : child.error);
    await request(maint, { operation: 'workspace.scan' });
    const earlier = new Set(((await operations(maint)).value || []).map(op => op.id));
    const fresh = async host => ((await operations(host)).value || []).filter(op => !earlier.has(op.id));
    ctx.note('operations from earlier scenarios in the store: ' + earlier.size);

    const impact = await until(async () => {
      const result = await request(maint, { operation: 'lifecycle.impact', paths: [A] });
      return result.ok && result.value.items.some(item => item.id === created.child) ? result : null;
    }, 20, 1500) || await request(maint, { operation: 'lifecycle.impact', paths: [A] });
    const item = id => impact.value?.items?.find(entry => entry.id === id);
    ctx.check('the impact lists the task that links only 甲 as losing its last document', item(created.only)?.reason === 'documents' && item(created.only)?.choice === 'archive', impact.ok ? item(created.only) : impact.error);
    ctx.check('the impact lists the parent as following its subtask (archive chain)', item(created.parent)?.reason === 'chain' && item(created.parent)?.category === 'chain', item(created.parent));
    ctx.check('the shared task stays, its count going from 2 to 1', impact.value?.shared?.some(entry => entry.id === created.shared && entry.before === 2 && entry.after === 1), impact.value?.shared);
    ctx.check('the mention written in 甲 goes with it and can be kept as a task', impact.value?.items?.some(entry => entry.kind === 'mention' && entry.reason === 'home' && entry.may?.rescue), impact.value?.items?.filter(entry => entry.kind === 'mention'));
    ctx.check('the attachment only 甲 uses is collected, the shared one only counted down', impact.value?.attachments?.collected?.map(entry => entry.path).join() === IMG_A && impact.value?.attachments?.shared?.some(entry => entry.path === IMG_SHARED && entry.after === 1), impact.value?.attachments);
    ctx.check('乙 links 甲 and is listed for the Archive chip, never as a pointer', impact.value?.links?.some(link => link.from === B && link.to === A), impact.value?.links);
    ctx.check('the dry run wrote no operation', (await fresh(maint)).length === 0, (await fresh(maint)).map(op => op.documents.map(doc => doc.path)));

    await ctx.step('the dialog opens from Obsidian\'s delete prompt and Cancel changes nothing', async () => {
      await maint.eval(path => { void window.app.fileManager.promptForDeletion(window.app.vault.getAbstractFileByPath(path)); }, A);
      const opened = await until(() => dialogOpen(maint), 20, 500);
      ctx.check('deleting 甲 opens the impact dialog instead of Obsidian\'s prompt', Boolean(opened));
      const look = await maint.eval(() => {
        const modal = document.querySelector('.modal.orbit-lifecycle-dialog');
        return {
          title: modal?.querySelector('.modal-title')?.textContent || '', groups: [...(modal?.querySelectorAll('.orbit-ui-group') || [])].map(group => group.dataset.key),
          radios: [...(modal?.querySelectorAll('[role="radiogroup"]') || [])].map(node => node.getAttribute('aria-label')).slice(0, 3),
          buttons: [...(modal?.querySelectorAll('.orbit-ui-modal-footer button') || [])].map(node => node.dataset.action),
          native: document.querySelectorAll('.modal-container .modal:not(.orbit-lifecycle-dialog)').length,
        };
      });
      ctx.check('the dialog groups tasks, chain items, mentions, attachments and the items still linked elsewhere, with keyboard radio groups and the footer actions', ['tasks', 'chain', 'mentions', 'attachments', 'shared'].every(key => look.groups.includes(key)) && look.radios.length > 0 && look.radios.every(Boolean) && ['cancel', 'apply'].every(key => look.buttons.includes(key)) && look.native === 0, look);
      const tree = await maint.cdp.send('Accessibility.getFullAXTree', {}).catch(error => ({ error: String(error) }));
      const nodes = tree?.nodes || [];
      const dialogs = nodes.filter(node => node.role?.value === 'dialog').map(node => node.name?.value || '');
      const radios = nodes.filter(node => node.role?.value === 'radio').length;
      ctx.check('the accessibility tree names the dialog and exposes the choices as radios', dialogs.some(Boolean) && radios >= 2, { dialogs, radios, error: tree?.error });
      const header = await maint.eval(() => [...document.querySelectorAll('.modal.orbit-lifecycle-dialog .orbit-ui-group')].map(group => ({ key: group.dataset.key, choice: Boolean(group.querySelector(':scope > .orbit-ui-group-header [data-field="group-choice"]')), sticky: getComputedStyle(group.querySelector('.orbit-ui-group-header')).position })));
      ctx.check('every group with choices carries a visible keep, archive or delete control in its header, and headers stay in view while a group scrolls', header.filter(group => ['tasks', 'chain', 'mentions', 'attachments'].includes(group.key)).every(group => group.choice) && header.every(group => group.sticky === 'sticky'), header);
      const summary = await maint.eval(() => [...document.querySelectorAll('.modal.orbit-lifecycle-dialog [data-section="summary"] [data-summary]')].map(node => node.dataset.summary + ':' + node.textContent));
      ctx.check('a compact summary at the top names the action, the counts by choice, the shared items and restore', ['documents', 'archive', 'shared', 'restore'].every(field => summary.some(entry => entry.startsWith(field + ':'))), summary);
      ctx.check('for a deletion the summary promises the Deleted chip that its links will show', summary.some(entry => entry.startsWith('links:') && /已删除|Deleted/.test(entry)), summary);
      const anatomy = await maint.eval(() => { const row = document.querySelector('.modal.orbit-lifecycle-dialog .orbit-ui-group[data-key="tasks"] .orbit-ui-row'); return row ? { state: Boolean(row.querySelector('.orbit-ui-status, .orbit-ui-chip')), people: row.querySelectorAll('.orbit-person, .orbit-ui-avatar, [class*="person"]').length, meta: Boolean(row.querySelector('.orbit-ui-meta')), choice: Boolean(row.querySelector('[data-field="choice"]')) } : null; });
      ctx.check('a task row shows its state, title, one meta line, its people and the choice', anatomy && anatomy.state && anatomy.meta && anatomy.choice && anatomy.people > 0, anatomy);
      const edges = await maint.eval(() => {
        const dialog = document.querySelector('.modal.orbit-lifecycle-dialog'), shown = node => node.getClientRects().length > 0;
        const ends = [...dialog.querySelectorAll('[data-field="group-choice"], [data-cell="choice"] > *')].filter(shown).map(node => Math.round(node.getBoundingClientRect().right));
        const people = [...dialog.querySelectorAll('[data-cell="people"]')].filter(shown).map(node => Math.round(node.getBoundingClientRect().left));
        return { ends: [...new Set(ends)], people: [...new Set(people)] };
      });
      ctx.check('the controls of every group header and row end on one right edge, and the avatars stand in one column', edges.ends.length > 0 && Math.max(...edges.ends) - Math.min(...edges.ends) <= 1 && edges.people.length > 0 && Math.max(...edges.people) - Math.min(...edges.people) <= 1, edges);
      for (const [width, size] of [[1400, 'wide'], [760, 'small']]) {
        await maint.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => {});
        for (const theme of ['obsidian', 'moonstone']) {
          await maint.eval(theme => { document.body.classList.toggle('theme-dark', theme === 'obsidian'); document.body.classList.toggle('theme-light', theme !== 'obsidian'); }, theme);
          await sleep(400);
          await ctx.shot(maint, 'lifecycle-dialog-' + size + '-' + (theme === 'obsidian' ? 'dark' : 'light'));
        }
      }
      await maint.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await maint.key('Escape', 'Escape', 27);
      await until(async () => !(await dialogOpen(maint)), 10, 300);
      ctx.check('Escape closes the dialog and 甲 is untouched with no operation written', !(await dialogOpen(maint)) && await exists(ctx.device('maint'), A) && (await fresh(maint)).length === 0);
    });

    await ctx.step('the command palette\'s Delete current file opens the same dialog', async () => {
      await maint.eval(async path => { const leaf = window.app.workspace.getLeaf(true); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { active: true }); return true; }, A);
      await sleep(500);
      const ran = await maint.eval(() => window.app.commands.executeCommandById('app:delete-file'));
      const opened = await until(() => dialogOpen(maint), 20, 300);
      ctx.check('app:delete-file on 甲 opens the impact dialog', Boolean(opened), { ran });
      await maint.key('Escape', 'Escape', 27);
      await until(async () => !(await dialogOpen(maint)), 10, 300);
      ctx.check('and Escape keeps 甲', await exists(ctx.device('maint'), A));
      await maint.eval(path => { for (const leaf of window.app.workspace.getLeavesOfType('markdown')) if (leaf.view?.file?.path === path) leaf.detach(); }, A);
    });

    await ctx.step('a move into the archive from anywhere opens the dialog, and Cancel keeps the note where it was', async () => {
      const top = await maint.eval(() => window.app.vault.getRoot().children.find(child => /^archive$/i.test(child.name))?.name || 'Archive');
      const target = top + '/手动移动/' + A;
      const moving = maint.eval(async (path, target) => { const vault = window.app.vault; const folder = target.split('/').slice(0, -1).join('/'); let prefix = ''; for (const part of folder.split('/')) { prefix = prefix ? prefix + '/' + part : part; if (!vault.getAbstractFileByPath(prefix)) await vault.createFolder(prefix); } window.__lifecycleMove = window.app.fileManager.renameFile(vault.getAbstractFileByPath(path), target).then(() => 'done', error => String(error)); return true; }, A, target);
      await moving;
      const opened = await until(() => dialogOpen(maint), 20, 300);
      const title = await maint.eval(() => document.querySelector('.modal.orbit-lifecycle-dialog .modal-title')?.textContent || '');
      ctx.check('dragging 甲 into the archive (fileManager.renameFile) opens the impact dialog', Boolean(opened) && /归档/.test(title), title);
      await maint.eval(() => document.querySelector('.modal.orbit-lifecycle-dialog button[data-action="cancel"]')?.click());
      const settled = await until(() => maint.eval(() => window.__lifecycleMove), 10, 300);
      ctx.check('Cancel leaves 甲 where it was and nothing in the archive', settled === 'done' && await exists(ctx.device('maint'), A) && !(await exists(ctx.device('maint'), target)), settled);
    });

    await ctx.step('archive 甲 from the command with one item kept', async () => {
      await maint.eval(path => { const file = window.app.vault.getAbstractFileByPath(path); void window.app.plugins.plugins['orbit-identity'].archiveFromMenu([file]); }, A);
      ctx.check('the archive command opens the dialog', Boolean(await until(() => dialogOpen(maint), 20, 500)));
      const kept = await maint.eval(id => {
        const group = document.querySelector('.modal.orbit-lifecycle-dialog [role="radiogroup"][data-key="task:' + id + '"]');
        const keep = group?.querySelector('button[data-id="keep"]');
        keep?.click();
        return Boolean(keep);
      }, created.only);
      ctx.check('the row of the task that links only 甲 offers Keep', kept);
      await sleep(600);
      await maint.eval(() => document.querySelector('.modal.orbit-lifecycle-dialog button[data-action="apply"]')?.click());
      const done = await until(async () => { const list = await fresh(maint); return list.find(op => op.action === 'archive' && op.state !== 'planned' && op.documents.some(doc => doc.path === A)) || null; }, 40, 1000);
    ctx.check('the operation names only the page the person chose', Boolean(done) && done.documents.length === 1 && done.documents[0].path === A && (await fresh(maint)).filter(op => op.action !== 'restore').length === 1, (await fresh(maint)).map(op => [op.action, op.documents.map(doc => doc.path)]));
      ctx.check('one archive operation is applied', done?.state === 'applied', done ? { state: done.state, errors: done.errors, items: done.items.length } : 'none');
      const target = done?.documents?.[0]?.to || '';
      ctx.check('甲 moved into the archive batch folder, keeping its path', /\/\d{4}-\d{2}-\d{2}-/.test(target) && target.endsWith('/' + A) && await exists(ctx.device('maint'), target) && !(await exists(ctx.device('maint'), A)), target);
      const states = await maint.eval(ids => { const refs = window.app.plugins.plugins['orbit-identity'].api.references; return Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, refs.recordState('task', id)?.state || null])); }, created);
      ctx.check('the kept task is kept, the subtask and its parent are archived by the operation, the shared task is untouched', states.only === 'kept' && states.child === 'archived' && states.parent === 'archived' && states.shared === null, states);
      const files = { only: await exists(ctx.device('maint'), IMG_A), shared: await exists(ctx.device('maint'), IMG_SHARED), archived: done?.attachments?.[0]?.to ? await exists(ctx.device('maint'), done.attachments[0].to) : false };
      ctx.check('the attachment only 甲 used moved into the archive with it, the shared one stayed', !files.only && files.shared && files.archived, files);
      const record = await git(ctx.device('maint'), ['ls-files', '--others', '--exclude-standard', '--', 'Collaboration/log/lifecycle']).catch(() => '');
      ctx.note('untracked operation files before the sync: ' + String(record).trim().split('\n').filter(Boolean).length);
      const chip = await renderedChip(maint, B, { keep: true });
      ctx.check('乙 shows an Archive chip after its link to 甲 in reading view', chip.chips?.some(text => text.startsWith('archived:')), chip);
      await ctx.shot(maint, 'lifecycle-link-chip-reading');
      const live = await renderedChip(maint, B, { mode: 'source', keep: true });
      ctx.check('乙 shows the Archive chip in live preview too, without changing its text', live.chips?.some(text => text.startsWith('archived:')), live);
      await ctx.shot(maint, 'lifecycle-link-chip-live');
      await maint.eval(path => { for (const leaf of window.app.workspace.getLeavesOfType('markdown')) if (leaf.view?.file?.path === path) leaf.detach(); }, B);
    });

    await ctx.step('the operation reaches bob1 with one sync', async () => {
      await syncNow(maint); await syncNow(bob1);
      const arrived = await until(async () => { const list = (await operations(bob1)).value || []; return list.some(op => op.action === 'archive' && op.state === 'applied' && op.documents.some(doc => doc.path === A)) ? list : null; }, 30, 1000);
      ctx.check('bob1 reads the applied operation', Boolean(arrived), (await operations(bob1)).value?.length);
      const state = await bob1.eval(id => window.app.plugins.plugins['orbit-identity'].api.references.recordState('task', id)?.state || null, created.child);
      ctx.check('bob1 counts the subtask as archived by that operation', state === 'archived', state);
      const chip = await renderedChip(bob1, B);
      ctx.check('bob1 shows the Archive chip in 乙 too', chip.chips?.some(text => text.startsWith('archived:')), chip);
    });

    await ctx.step('restore brings back what the archive took', async () => {
      const dry = await request(maint, { operation: 'document.restore', path: A });
      ctx.check('document.restore dry run names the move back', dry.ok && dry.value.moves.some(move => move.to === A), dry.ok ? dry.value : dry.error);
      const restored = await request(maint, { operation: 'document.restore', path: A, dryRun: false });
      ctx.check('document.restore moves 甲 back and writes a restore operation', restored.ok && await exists(ctx.device('maint'), A) && restored.value.operations?.[0]?.action === 'restore', restored.ok ? restored.value.operations?.map(op => ({ action: op.action, state: op.state, restores: op.restores })) : restored.error);
      const states = await maint.eval(ids => { const refs = window.app.plugins.plugins['orbit-identity'].api.references; return [ids.child, ids.parent, ids.only].map(id => refs.recordState('task', id)?.state || null); }, created);
      ctx.check('after the restore the operation no longer applies to its items', states.every(value => value === null), states);
      ctx.check('the attachment moved back too', await exists(ctx.device('maint'), IMG_A));
      const chip = await renderedChip(maint, B);
      ctx.check('乙 no longer shows a chip', !(chip.chips || []).length, chip);
    });

    await ctx.step('a deletion nothing depends on keeps Obsidian\'s own flow', async () => {
      const before = (await operations(maint)).value?.length || 0;
      await maint.eval(path => { void window.app.fileManager.promptForDeletion(window.app.vault.getAbstractFileByPath(path)); }, D);
      await sleep(1500);
      const ours = await dialogOpen(maint), native = await maint.eval(() => document.querySelectorAll('.modal-container .modal').length);
      ctx.check('deleting 丁, which nothing refers to, opens no impact dialog', !ours, { ours, native });
      if (native) { await maint.key('Escape', 'Escape', 27); await sleep(400); }
      else ctx.note('Obsidian deleted 丁 without its own prompt (the vault does not ask before deleting): ' + !(await exists(ctx.device('maint'), D)));
      ctx.check('and writes no operation', ((await operations(maint)).value?.length || 0) === before);
    });

    await ctx.step('delete through the bridge, and what the next start does with an operation that was cut short', async () => {
      const dry = await request(maint, { operation: 'document.delete', paths: [C] });
      ctx.check('document.delete dry run returns the impact without writing', dry.ok && dry.value.dryRun === true && Array.isArray(dry.value.impact?.items), dry.ok ? { items: dry.value.impact.items.length, shared: dry.value.impact.shared.length } : dry.error);
      const applied = await request(maint, { operation: 'document.delete', paths: [C], dryRun: false, agent: { harness: 'Claude Code', model: 'Opus 5.5' } });
      ctx.check('document.delete moves 丙 to the trash and records the agent', applied.ok && !(await exists(ctx.device('maint'), C)) && applied.value.operation?.agent?.harness === 'Claude Code', applied.ok ? { state: applied.value.operation?.state, agent: applied.value.operation?.agent } : applied.error);
      const state = await maint.eval(path => window.app.plugins.plugins['orbit-identity'].api.references.linkState(path.split('/').pop().replace(/\.md$/, ''), ''), C);
      ctx.check('a link to 丙 now reads as deleted from the tombstone', state === 'deleted', state);
      const planned = await maint.eval(async path => {
        const service = window.app.plugins.plugins['orbit-identity'].referencesService();
        service.sched = () => {};
        service.take = () => Promise.reject(Object.assign(new Error('The program ends here.'), { isHalt: true }));
        const answer = await service.apply({ action: 'archive', paths: [path] }).then(() => 'done', error => error.message);
        const { id, state, documents: [{ to }] } = service.operations().filter(op => op.documents[0].path === path).at(-1);
        return { id, state, to, answer };
      }, E);
      ctx.check('an archive that is cut short before the page moves leaves its plan and the page', planned.state === 'planned' && planned.answer.includes('The program ends here.') && await exists(ctx.device('maint'), E), planned);
      const older = await maint.eval(async path => {
        const plugin = window.app.plugins.plugins['orbit-identity'], id = crypto.randomUUID();
        const top = window.app.vault.getRoot().children.find(child => /^archive$/i.test(child.name))?.name || 'Archive', to = top + '/resume-test/' + path;
        await plugin.referencesService().writeOp({ schema: 1, id, action: 'archive', actor: plugin.getActor(), device: plugin.deviceId(), at: new Date().toISOString(), state: 'planned', documents: [{ path, to, documentId: '' }], items: [], attachments: [], supersedes: [], restores: [], errors: [] });
        window.app.saveLocalStorage('orbit-lifecycle-retries', null);
        return { id, to };
      }, F);
      await reloadPlugins(maint, ['orbit-identity']);
      const ended = async id => until(async () => { const op = ((await operations(maint)).value || []).find(entry => entry.id === id); return op && op.state !== 'planned' ? op : null; }, 60, 1000);
      const resumed = await ended(planned.id), refused = await ended(older.id);
      ctx.check('the next start finishes the plan of a page that is unchanged', resumed?.state === 'applied' && await exists(ctx.device('maint'), planned.to) && !(await exists(ctx.device('maint'), E)), resumed ? { state: resumed.state, errors: resumed.errors, moved: await exists(ctx.device('maint'), planned.to) } : 'still planned');
      const running = await until(() => maint.eval(() => { const state = window.app.plugins.plugins['orbit-sync'].api.status().state; return ['paused', 'off'].includes(state) ? null : state; }), 20, 1000);
      ctx.check('Orbit Sync runs again once both operations are over', Boolean(running), running);
      ctx.check('a plan of an earlier build, which does not say what the page held, moves nothing', refused?.state === 'rolled-back' && await exists(ctx.device('maint'), F) && !(await exists(ctx.device('maint'), older.to)), refused ? { state: refused.state, errors: refused.errors } : 'still planned');
    });

    await ctx.step('scan and collect report without touching what people wrote', async () => {
      const scanned = await request(maint, { operation: 'lifecycle.scan' });
      ctx.check('lifecycle.scan answers with counts', scanned.ok && typeof scanned.value.counts === 'object', scanned.ok ? scanned.value.counts : scanned.error);
      const collect = await request(maint, { operation: 'lifecycle.collect' });
      ctx.check('lifecycle.collect defaults to a dry run', collect.ok && collect.value.dryRun === true, collect.ok ? collect.value : collect.error);
      await syncNow(maint);
      const errors = ctx.consoleErrors(maint, /lifecycle|references|orbit-identity/i);
      ctx.check('no console error from the lifecycle on maint', !errors.length, errors.slice(0, 3));
    });
  },
};
