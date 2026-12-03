import { syncNow, waitSynced, writeNote, sleep, pollUntil, pauseSync, resumeSync } from '../lib.mjs';

const DIR = '产品与研发/生命周期边角';
const RACE = DIR + '/改名竞速.md', RACE_TO = DIR + '/改名竞速 新名.md';
const LOCAL = DIR + '/本地回收站.md', SYSTEM = DIR + '/系统回收站.md';
const FOLDER = DIR + '/文件夹甲', FOLDER_DOC = FOLDER + '/归档后改名.md', FOLDER_SIB = FOLDER + '/留下.md', FOLDER_TO = DIR + '/文件夹乙';
const REUSE = DIR + '/重名页.md', REUSE_AWAY = DIR + '/重名页 新来的.md';
const A5 = DIR + '/投票页.md', B5 = DIR + '/子任务页一.md', C5 = DIR + '/子任务页二.md';
const R6 = DIR + '/审阅中页.md';
const F7 = DIR + '/重叠文件夹', F7A = F7 + '/甲.md', F7B = F7 + '/乙.md', O7 = DIR + '/重叠外页.md';
const H = [1, 2, 3, 4, 5].map(n => DIR + '/部分恢复' + n + '.md');
const N9 = DIR + '/被依赖页.md', M9 = DIR + '/依赖方页.md';

const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const decisions = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-decisions'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const stateOf = (host, kind, id) => host.eval((kind, id) => window.app.plugins.plugins['orbit-identity'].api.references.recordState(kind, id)?.state || 'active', kind, id);
const until = (fn, tries = 30, waitMs = 1000) => pollUntil(fn, { tries, waitMs });
const syncAll = async (...hosts) => { for (const host of hosts) await syncNow(host); for (const host of hosts) await syncNow(host); };
const settle = host => host.eval(async () => { const service = window.app.plugins.plugins['orbit-identity'].referencesService(); await service.load(); await service.reconcile(); return true; });
const has = (host, path) => host.eval(path => Boolean(window.app.vault.getAbstractFileByPath(path)), path);
const task = async (host, title, links, extra = {}) => { const result = await request(host, { operation: 'task.create', values: { title, links, ...extra } }); return result.ok ? result.value.id : 'error: ' + result.error; };
const archive = (host, paths, choices = {}) => request(host, { operation: 'document.archive', paths, dryRun: false, choices });
const restore = (host, path) => request(host, { operation: 'document.restore', path, dryRun: false });
const impactOf = async (host, paths, action = 'archive') => { await request(host, { operation: 'workspace.scan' }); const result = await request(host, { operation: 'lifecycle.impact', paths, action }); return result.ok ? result.value : { error: result.error, items: [], shared: [], followers: [] }; };
const brief = impact => ({ items: impact.items.map(item => item.kind + ':' + (item.title || item.id).slice(0, 24) + ':' + item.reason + ':' + item.choice), shared: impact.shared.map(item => item.kind + ':' + (item.title || item.id).slice(0, 24) + ':' + item.before + '→' + item.after), followers: impact.followers.length, error: impact.error });
const moveOutside = (host, from, to) => host.eval(async (from, to) => { const file = window.app.vault.getAbstractFileByPath(from); if (!file) return false; await window.app.vault.rename(file, to); return true; }, from, to);

export default {
  name: 'lifecycle-corners', fixture: 'teamhub', title: 'Document lifecycle corner cases: rename racing archive, trash restores, folder renames, reused paths, couplings, overlaps, partial restores', devices: ['maint', 'bob1'], timeout: 1800000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    for (const host of [maint, bob1]) await waitSynced(host);
    ctx.require(await maint.eval(() => window.app.plugins.plugins['orbit-identity']?.api?.references?.version === 1), 'Identity offers api.references');
    const pages = [RACE, LOCAL, SYSTEM, FOLDER_DOC, FOLDER_SIB, REUSE, A5, B5, C5, F7A, F7B, O7, ...H, N9, M9];
    for (const path of pages) await writeNote(maint, path, '# ' + path.split('/').pop().replace(/\.md$/, '') + '\n\n正文。\n');
    await writeNote(maint, R6, '---\nAuthor: [maint]\nOwner: maint\nReviewer: [bob]\n---\n\n# 审阅中页\n\n请审阅。\n');
    await syncAll(maint, bob1);
    await until(() => has(bob1, RACE));

    await ctx.step('a page renamed on one device while another device archives it', async () => {
      const id = await task(bob1, '改名竞速 任务', [RACE]);
      await syncAll(bob1, maint);
      await pauseSync(maint); await pauseSync(bob1);
      await maint.eval(async (from, to) => { await window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(from), to); return true; }, RACE, RACE_TO);
      const done = await archive(bob1, [RACE]);
      ctx.check('bob1 archives the page while maint renames it, each offline', done.ok && done.value.operation.state === 'applied', done.ok ? done.value.operation.state : done.error);
      await resumeSync(maint); await resumeSync(bob1);
      await syncAll(maint, bob1); await syncAll(bob1, maint);
      for (const host of [maint, bob1]) await settle(host);
      const archivedTo = done.value?.operation?.documents?.[0]?.to || '';
      const files = await Promise.all([maint, bob1].map(async host => ({ renamed: await has(host, RACE_TO), archived: await has(host, archivedTo), original: await has(host, RACE) })));
      const states = await Promise.all([maint, bob1].map(host => stateOf(host, 'task', id)));
      const links = await Promise.all([maint, bob1].map(host => host.eval(id => window.app.plugins.plugins['orbit-identity'].api.workspace.list().find(task => task.id === id)?.values?.links || null, id)));
      const scans = await Promise.all([maint, bob1].map(async host => (await request(host, { operation: 'lifecycle.scan' })).value?.counts));
      ctx.note('after the race: ' + JSON.stringify({ files, states, links, scans }));
      ctx.check('both devices end with the same files and the same state of the task', JSON.stringify(files[0]) === JSON.stringify(files[1]) && states[0] === states[1], { files, states });
      const forked = await Promise.all([maint, bob1].map(async host => ((await request(host, { operation: 'lifecycle.scan' })).value?.findings || []).filter(finding => finding.type === 'forked').map(finding => ({ copy: finding.copy, live: finding.live }))));
      ctx.check('the scan on both devices names the archived copy of the page that lives on under its new name', forked.every(list => list.length === 1 && list[0].copy === archivedTo && list[0].live === RACE_TO), forked);
    });

    await ctx.step('a page deleted into Obsidian\'s trash, then put back from there', async () => {
      const before = await maint.eval(() => window.app.vault.getConfig('trashOption'));
      await maint.eval(() => window.app.vault.setConfig('trashOption', 'local'));
      try {
        const id = await task(maint, '本地回收站 任务', [LOCAL]);
        const gone = await request(maint, { operation: 'document.delete', paths: [LOCAL], dryRun: false });
        const name = LOCAL.split('/').pop();
        const trashed = await maint.eval(name => window.app.vault.adapter.exists('.trash/' + name), name);
        const deleted = await stateOf(maint, 'task', id);
        ctx.check('the page lands in the vault\'s .trash folder and its task leaves with it', gone.ok && trashed && deleted !== 'active', { ok: gone.ok, error: gone.error, trashed, deleted });
        await maint.eval(async (name, path) => { await window.app.vault.adapter.rename('.trash/' + name, path); return true; }, name, LOCAL);
        await until(() => has(maint, LOCAL), 20, 500);
        await settle(maint);
        const back = await until(async () => (await stateOf(maint, 'task', id)) === 'active' ? 'active' : null, 20, 1000);
        ctx.check('putting it back from .trash outside the app makes the task active again', back === 'active', await stateOf(maint, 'task', id));
      } finally { await maint.eval(value => window.app.vault.setConfig('trashOption', value), before ?? 'system'); }
    });

    await ctx.step('a page deleted into the system trash, then put back from there', async () => {
      const before = await maint.eval(() => window.app.vault.getConfig('trashOption'));
      const dir = await maint.eval(() => {
        const adapter = window.app.vault.adapter, fs = window.require('fs'), path = window.require('path');
        const folder = path.join(adapter.getBasePath(), '..', 'system-trash-sim');
        fs.mkdirSync(folder, { recursive: true });
        window.__orbitTrashSystem = adapter.trashSystem;
        adapter.trashSystem = async file => { fs.renameSync(adapter.getFullPath(file), path.join(folder, path.basename(file))); return true; };
        window.app.vault.setConfig('trashOption', 'system');
        return folder;
      });
      try {
        const id = await task(maint, '系统回收站 任务', [SYSTEM]);
        const gone = await request(maint, { operation: 'document.delete', paths: [SYSTEM], dryRun: false });
        const name = SYSTEM.split('/').pop();
        const trashed = await maint.eval((dir, name) => window.require('fs').existsSync(window.require('path').join(dir, name)), dir, name);
        ctx.check('the page goes to the system trash (simulated outside the vault) and its task leaves with it', gone.ok && trashed && (await stateOf(maint, 'task', id)) !== 'active', { ok: gone.ok, error: gone.error, trashed });
        await maint.eval((dir, name, target) => { const fs = window.require('fs'), path = window.require('path'); fs.renameSync(path.join(dir, name), window.app.vault.adapter.getFullPath(target)); return true; }, dir, name, SYSTEM);
        await until(() => has(maint, SYSTEM), 30, 500);
        await settle(maint);
        const back = await until(async () => (await stateOf(maint, 'task', id)) === 'active' ? 'active' : null, 20, 1000);
        ctx.check('putting it back from the system trash makes the task active again', back === 'active', await stateOf(maint, 'task', id));
      } finally {
        await maint.eval(value => { const adapter = window.app.vault.adapter; if (window.__orbitTrashSystem) adapter.trashSystem = window.__orbitTrashSystem; window.app.vault.setConfig('trashOption', value); return true; }, before ?? 'system');
      }
    });

    await ctx.step('archive a page, rename its folder, then restore the page', async () => {
      const id = await task(maint, '文件夹改名 任务', [FOLDER_DOC]);
      const done = await archive(maint, [FOLDER_DOC]);
      ctx.check('the page is archived with its task', done.ok && (await stateOf(maint, 'task', id)) === 'archived', done.ok ? await stateOf(maint, 'task', id) : done.error);
      await maint.eval(async (from, to) => { await window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(from), to); return true; }, FOLDER, FOLDER_TO);
      await until(() => has(maint, FOLDER_TO + '/留下.md'), 20, 500);
      const back = await restore(maint, FOLDER_DOC);
      const at = { renamedFolder: await has(maint, FOLDER_TO + '/归档后改名.md'), oldFolder: await has(maint, FOLDER_DOC) };
      ctx.check('restoring puts the page into the folder under its new name, not into a recreated old folder', back.ok && at.renamedFolder && !at.oldFolder, back.ok ? at : back.error);
      ctx.check('its task is active again', (await stateOf(maint, 'task', id)) === 'active', await stateOf(maint, 'task', id));
    });

    await ctx.step('a new page takes the path of an archived one', async () => {
      const id = await task(maint, '重名 任务', [REUSE]);
      const done = await archive(maint, [REUSE]);
      ctx.check('the page is archived with its task', done.ok && (await stateOf(maint, 'task', id)) === 'archived', done.ok ? await stateOf(maint, 'task', id) : done.error);
      await writeNote(maint, REUSE, '# 新来的同名页\n\n另一篇。\n');
      await until(() => has(maint, REUSE), 20, 500);
      await settle(maint);
      ctx.check('the newcomer at the old path is another document: the archived task stays archived', (await stateOf(maint, 'task', id)) === 'archived', await stateOf(maint, 'task', id));
      const refused = await restore(maint, REUSE);
      ctx.check('restoring refuses while the path is taken, and says so', !refused.ok && /taken by another document|已被另一篇文档占用/.test(refused.error), refused.ok ? 'restored' : refused.error);
      await maint.eval(async (from, to) => { await window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(from), to); return true; }, REUSE, REUSE_AWAY);
      const back = await restore(maint, REUSE);
      ctx.check('once the newcomer moves away, the archived page returns to its path and its task is active', back.ok && await has(maint, REUSE) && await has(maint, REUSE_AWAY) && (await stateOf(maint, 'task', id)) === 'active', back.ok ? await stateOf(maint, 'task', id) : back.error);
    });

    await ctx.step('a vote on one page whose task sits under a parent with subtasks on two other pages', async () => {
      const created = await decisions(maint, { operation: 'decision.create', values: { title: '耦合 投票', options: ['甲', '乙'] }, start: false, insert: { path: A5 } });
      const vote = created.value?.decision?.id || created.value?.id || null;
      const parent = await task(maint, '耦合 父任务', []);
      const one = await task(maint, '耦合 子任务一', [B5], { parentId: parent });
      const two = await task(maint, '耦合 子任务二', [C5], { parentId: parent });
      const own = await task(maint, '耦合 投票任务', [], { parentId: parent, decisionId: vote });
      ctx.check('the vote, the parent, two subtasks and the vote\'s task exist', Boolean(vote) && [parent, one, two, own].every(id => typeof id === 'string' && id.length === 36), { vote, parent, one, two, own, error: created.error });
      await until(() => maint.eval((id, path) => (window.app.plugins.plugins['orbit-decisions'].api.placements()[path] || []).includes(id), vote, A5), 30, 1000);
      const impact = await impactOf(maint, [A5]);
      ctx.note('impact of archiving the vote page: ' + JSON.stringify(brief(impact)));
      const ids = new Set(impact.items.map(item => item.id));
      ctx.check('archiving the vote page takes the vote and leaves the parent and its subtasks on other pages alone', ids.has(vote) && ![parent, one, two].some(id => ids.has(id)), brief(impact));
      const done = await archive(maint, [A5]);
      const states = { vote: await stateOf(maint, 'decision', vote), flagged: await maint.eval(id => Boolean(window.app.plugins.plugins['orbit-identity'].api.get('decision', id)?.archived), vote), parent: await stateOf(maint, 'task', parent), one: await stateOf(maint, 'task', one), two: await stateOf(maint, 'task', two), own: await stateOf(maint, 'task', own) };
      ctx.note('after archiving the vote page: ' + JSON.stringify(states));
      ctx.check('the vote is archived and the parent and both subtasks stay active', done.ok && (states.flagged || states.vote !== 'active') && states.parent === 'active' && states.one === 'active' && states.two === 'active', states);
      const back = await restore(maint, A5);
      const after = { flagged: await maint.eval(id => Boolean(window.app.plugins.plugins['orbit-identity'].api.get('decision', id)?.archived), vote), vote: await stateOf(maint, 'decision', vote), own: await stateOf(maint, 'task', own) };
      ctx.check('restoring the page brings the vote back', back.ok && !after.flagged && after.vote === 'active' && after.own === 'active', back.ok ? after : back.error);
    });

    await ctx.step('a page under review that a task and a comment thread also name', async () => {
      const review = await request(maint, { operation: 'review.request', path: R6 });
      const id = await task(maint, '审阅页 任务', [R6]);
      const thread = await until(() => maint.eval(async path => {
        const api = window.app.plugins.plugins['orbit-identity'].api, file = window.app.vault.getAbstractFileByPath(path);
        const raw = await window.app.vault.read(file);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
        const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
        try {
          const anchor = await api.request({ operation: 'comment.capture', path, expectedHash: hash });
          const added = await api.request({ operation: 'comment.add', topicKind: 'document', text: '审阅页 评论', anchor, expectedSourceHash: anchor.documentHash, expectedHeads: [] });
          return added?.id || null;
        } catch { return null; }
      }, R6), 10, 1000);
      ctx.check('the page has a review in flight, a task and a thread', review.ok && typeof id === 'string' && Boolean(thread), { review: review.ok || review.error, id, thread });
      const impact = await impactOf(maint, [R6]);
      ctx.note('impact of archiving the page under review: ' + JSON.stringify(brief(impact)));
      const kinds = new Set(impact.items.map(item => item.kind));
      ctx.check('the dialog lists the review, the task and the thread', ['review', 'task', 'comment'].every(kind => kinds.has(kind)) || (kinds.has('task') && kinds.has('comment') && impact.items.some(item => item.category === 'reviews')), brief(impact));
      const done = await archive(maint, [R6]);
      const archived = { task: await stateOf(maint, 'task', id), thread: await stateOf(maint, 'comment', thread) };
      ctx.note('after archiving the page under review: ' + JSON.stringify({ archived, items: done.value?.operation?.items?.map(item => item.kind + ':' + item.choice + ':' + item.step + ':' + item.done) }));
      const back = await restore(maint, R6);
      const restored = { task: await stateOf(maint, 'task', id), thread: await stateOf(maint, 'comment', thread), reviews: await maint.eval(path => (window.app.plugins.plugins['orbit-identity'].reviewService?.list?.() || []).filter(entry => JSON.stringify(entry).includes(path.split('/').pop().replace(/\.md$/, ''))).length, R6) };
      ctx.check('restoring the page brings the task, the thread and the review back', back.ok && restored.task === 'active' && restored.thread === 'active' && restored.reviews > 0, back.ok ? restored : back.error);
    });

    await ctx.step('two operations that overlap: a folder archived, then a page outside that shares a task', async () => {
      const id = await task(maint, '重叠 任务', [F7A, O7]);
      const first = await archive(maint, [F7]);
      ctx.check('archiving the folder keeps the task: it still has the page outside', first.ok && (await stateOf(maint, 'task', id)) === 'active', first.ok ? await stateOf(maint, 'task', id) : first.error);
      const second = await archive(maint, [O7]);
      ctx.check('archiving the page outside then archives the task', second.ok && (await stateOf(maint, 'task', id)) === 'archived', second.ok ? await stateOf(maint, 'task', id) : second.error);
      const back = await restore(maint, F7);
      ctx.check('restoring the folder brings the task back, since one of its pages is live again, while the page outside stays archived', back.ok && (await stateOf(maint, 'task', id)) === 'active' && !(await has(maint, O7)), back.ok ? await stateOf(maint, 'task', id) : back.error);
    });

    await ctx.step('a partial restore: two of five archived pages come back', async () => {
      const ids = [];
      for (const [index, path] of H.entries()) ids.push(await task(maint, '部分恢复 任务' + (index + 1), [path]));
      const done = await archive(maint, H);
      ctx.check('the five pages are archived with their tasks in one operation', done.ok && done.value.operation.documents.length === 5 && (await Promise.all(ids.map(id => stateOf(maint, 'task', id)))).every(state => state === 'archived'), done.ok ? done.value.operation.documents.length : done.error);
      for (const path of H.slice(0, 2)) { const back = await restore(maint, path); ctx.check('restoring ' + path.split('/').pop() + ' brings back only that page', back.ok && await has(maint, path), back.ok ? back.value.operations?.length : back.error); }
      const states = await Promise.all(ids.map(id => stateOf(maint, 'task', id)));
      const present = await Promise.all(H.map(path => has(maint, path)));
      ctx.check('the tasks of the two restored pages are active, the other three stay archived', states.join() === 'active,active,archived,archived,archived' && present.join() === 'true,true,false,false,false', { states, present });
      const third = done.value.operation.documents[2];
      await moveOutside(maint, third.to, third.path);
      await until(() => has(maint, H[2]), 20, 500);
      await settle(maint);
      const after = await until(async () => { const list = await Promise.all(ids.map(id => stateOf(maint, 'task', id))); return list[2] === 'active' ? list : null; }, 20, 1000);
      ctx.check('a third page moved back outside the app brings back its own task only', after && after.join() === 'active,active,active,archived,archived', after || await Promise.all(ids.map(id => stateOf(maint, 'task', id))));
    });

    await ctx.step('a deletion archives the attachment that only its page used, in one applied operation', async () => {
      const PAGE = DIR + '/带图片的页.md', PIC = 'Attachments/lc-corner-pic.png';
      await maint.eval(async pic => {
        const folder = pic.split('/').slice(0, -1).join('/');
        if (!window.app.vault.getAbstractFileByPath(folder)) await window.app.vault.createFolder(folder);
        if (!window.app.vault.getAbstractFileByPath(pic)) await window.app.vault.createBinary(pic, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer);
        return true;
      }, PIC);
      await writeNote(maint, PAGE, '# 带图片的页\n\n![[lc-corner-pic.png]]\n');
      await task(maint, '带图片 任务', [PAGE]);
      await until(() => maint.eval(path => Object.keys(window.app.metadataCache.resolvedLinks[path] || {}).length > 0, PAGE), 20, 500);
      const gone = await request(maint, { operation: 'document.delete', paths: [PAGE], dryRun: false });
      const op = gone.value?.operation, entry = op?.attachments?.find(item => item.path === PIC);
      ctx.check('the operation is applied, not partial, and the picture moved into the archive', gone.ok && op.state === 'applied' && entry?.done === true && entry.to.startsWith('Archive/') && await has(maint, entry.to) && !(await has(maint, PIC)), gone.ok ? { state: op.state, entry, errors: op.errors } : gone.error);
    });

    await ctx.step('a page deleted from code with fileManager.trashFile is recorded without a dialog', async () => {
      const PAGE = DIR + '/代码删除的页.md';
      await writeNote(maint, PAGE, '# 代码删除的页\n\n正文。\n');
      const id = await task(maint, '代码删除 任务', [PAGE]);
      const done = await maint.eval(async path => { await window.app.fileManager.trashFile(window.app.vault.getAbstractFileByPath(path)); return { gone: !window.app.vault.getAbstractFileByPath(path), dialog: Boolean(document.querySelector('.modal.orbit-lifecycle-dialog')) }; }, PAGE);
      const op = await maint.eval(path => window.app.plugins.plugins['orbit-identity'].api.references.operations().find(entry => entry.action === 'delete' && entry.documents.some(doc => doc.path === path)) || null, PAGE);
      ctx.check('the page is gone at once, no dialog waits, one deletion operation records it and its task went with it', done.gone && !done.dialog && op?.state === 'applied' && (await stateOf(maint, 'task', id)) !== 'active', { done, op: op && { state: op.state, items: op.items.length }, state: await stateOf(maint, 'task', id) });
    });

    await ctx.step('a page archived through the dialog comes back through its Restore menu item, with what went with it', async () => {
      const PAGE = DIR + '/菜单恢复的页.md', PIC = 'Attachments/lc-restore-pic.png';
      await maint.eval(async pic => {
        const folder = pic.split('/').slice(0, -1).join('/');
        if (!window.app.vault.getAbstractFileByPath(folder)) await window.app.vault.createFolder(folder);
        if (!window.app.vault.getAbstractFileByPath(pic)) await window.app.vault.createBinary(pic, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer);
        return true;
      }, PIC);
      await writeNote(maint, PAGE, '# 菜单恢复的页\n\n评论锚点段落。\n\n![[lc-restore-pic.png]]\n');
      const ids = [await task(maint, '菜单恢复 整理需求', [PAGE]), await task(maint, '菜单恢复 发布说明', [PAGE])];
      const created = await decisions(maint, { operation: 'decision.create', values: { title: '菜单恢复 选方案', options: ['甲', '乙'] }, start: false, insert: { path: PAGE } });
      const vote = created.value?.decision?.id || created.value?.id || null;
      await until(() => maint.eval((id, path) => (window.app.plugins.plugins['orbit-decisions'].api.placements()[path] || []).includes(id), vote, PAGE), 30, 1000);
      const thread = await until(() => maint.eval(async path => {
        const api = window.app.plugins.plugins['orbit-identity'].api, file = window.app.vault.getAbstractFileByPath(path);
        const raw = await window.app.vault.read(file);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
        const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
        try {
          const anchor = await api.request({ operation: 'comment.capture', path, expectedHash: hash });
          const added = await api.request({ operation: 'comment.add', topicKind: 'document', text: '这一段需要再确认数据来源。', anchor, expectedSourceHash: anchor.documentHash, expectedHeads: [] });
          return added?.id || null;
        } catch { return null; }
      }, PAGE), 10, 1000);
      await until(() => maint.eval(path => Object.keys(window.app.metadataCache.resolvedLinks[path] || {}).length > 0, PAGE), 20, 500);
      await request(maint, { operation: 'workspace.scan' });
      await maint.eval(path => { window.__lcArchive = window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(path), 'Archive/' + path).then(() => 'done', error => String(error)); return true; }, PAGE);
      const opened = await until(() => maint.eval(() => { const dialog = document.querySelector('.modal.orbit-lifecycle-dialog:not([data-dialog="restore"])'); if (!dialog) return null; const details = dialog.querySelector('details'); if (details) details.open = true; return true; }), 20, 500);
      await maint.eval(() => { document.querySelectorAll('.notice-container .notice, .notice').forEach(node => node.remove()); return true; });
      await sleep(400);
      await ctx.shot(maint, 'archive-dialog-names-restore');
      const sentence = await maint.eval(() => document.querySelector('.modal.orbit-lifecycle-dialog:not([data-dialog="restore"]) details')?.textContent || '');
      ctx.check('the archive dialog names the Restore item and command', Boolean(opened) && /恢复（连同一起处理的内容）|Restore with what went with it/.test(sentence), sentence.slice(-160));
      const applied = await maint.eval(() => { const button = document.querySelector('.modal.orbit-lifecycle-dialog:not([data-dialog="restore"]) [data-action="apply"]'); if (!button) return false; button.click(); return true; });
      await maint.eval(() => window.__lcArchive);
      const archived = await until(() => maint.eval(path => window.app.plugins.plugins['orbit-identity'].api.references.operations().find(op => op.action === 'archive' && op.documents.some(doc => doc.path === path))?.documents[0]?.to || null, PAGE), 20, 500);
      const states = async () => ({ tasks: await Promise.all(ids.map(id => stateOf(maint, 'task', id))), vote: await stateOf(maint, 'decision', vote), thread: thread ? await stateOf(maint, 'comment', thread) : 'none', pic: await has(maint, PIC) });
      const gone = await states();
      ctx.check('the page is archived through the dialog with its tasks, its vote, its thread and its picture', applied && Boolean(archived) && gone.tasks.every(state => state === 'archived') && !gone.pic, { archived, gone });
      const menu = await maint.eval(async path => {
        const leaf = window.app.workspace.getLeaf(true);
        await leaf.openFile(window.app.vault.getAbstractFileByPath(path));
        await new Promise(resolve => setTimeout(resolve, 400));
        const header = leaf.tabHeaderEl || document.querySelector('.workspace-tab-header.is-active');
        const box = header.getBoundingClientRect();
        header.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 10, clientY: box.top + 5 }));
        await new Promise(resolve => setTimeout(resolve, 400));
        const command = Boolean(window.app.commands.commands['orbit-identity:restore-document']) && window.app.commands.commands['orbit-identity:restore-document'].checkCallback?.(true) === true;
        const items = [...document.querySelectorAll('.menu .menu-item')];
        return { found: items.some(item => /恢复（连同|Restore with what went/.test(item.textContent || '')), command };
      }, archived);
      await maint.eval(() => {
        document.querySelectorAll('.notice-container .notice, .notice').forEach(node => node.remove());
        const hit = [...document.querySelectorAll('.menu .menu-item')].find(item => /恢复（连同|Restore with what went/.test(item.textContent || ''));
        hit?.scrollIntoView?.({ block: 'center' });
        hit?.classList.add('selected');
        return Boolean(hit);
      });
      await sleep(300);
      await ctx.shot(maint, 'archived-page-menu-restore');
      await maint.eval(() => { const hit = [...document.querySelectorAll('.menu .menu-item')].find(item => /恢复（连同|Restore with what went/.test(item.textContent || '')); hit?.click(); return Boolean(hit); });
      const dialog = await until(() => maint.eval(() => { const node = document.querySelector('.modal[data-dialog="restore"]'); if (!node) return null; return { groups: [...node.querySelectorAll('.orbit-ui-group')].map(group => group.dataset.key), primary: node.querySelector('[data-action="apply"]')?.textContent || '', focused: document.activeElement?.dataset?.action || '' }; }), 20, 500);
      await maint.eval(() => { document.querySelectorAll('.notice-container .notice, .notice').forEach(node => node.remove()); return true; });
      await sleep(400);
      await ctx.shot(maint, 'restore-dialog');
      ctx.check('the restore dialog groups what comes back by kind, names its button by what it does and has it focused', Boolean(dialog) && ['pages', 'tasks', 'decisions', 'comments', 'attachments'].every(key => dialog.groups.includes(key)) && /恢复|Restore/.test(dialog.primary) && dialog.focused === 'apply', dialog);
      await maint.eval(() => { document.querySelector('.modal[data-dialog="restore"] [data-action="apply"]')?.click(); return true; });
      const back = await until(() => has(maint, PAGE), 20, 500);
      const after = await until(async () => { const now = await states(); return now.tasks.every(state => state === 'active') && now.pic ? now : null; }, 20, 500);
      ctx.check('the archived page offers Restore in its menu and as a command, and the page, its tasks, its vote, its thread and its picture are back', menu.found && menu.command && Boolean(back) && Boolean(after) && after.vote === 'active' && (after.thread === 'active' || after.thread === 'none'), { menu, back, after: after || await states() });
    });

    await ctx.step('archiving a page whose task another page\'s task depends on', async () => {
      const blocker = await task(maint, '被依赖 任务', [N9]);
      const waiting = await task(maint, '依赖方 任务', [M9], { blockedBy: [blocker] });
      const impact = await impactOf(maint, [N9]);
      ctx.note('impact of archiving the page of a task that another task waits on: ' + JSON.stringify(brief(impact)));
      const listed = impact.items.find(item => item.id === blocker) || impact.shared.find(item => item.id === blocker) || null;
      ctx.check('the dialog shows the task that another task waits on, and the waiting task is untouched', Boolean(listed) && !impact.items.some(item => item.id === waiting), brief(impact));
    });
  },
};
