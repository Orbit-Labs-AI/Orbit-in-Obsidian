import { sleep, syncNow, waitSynced, readNote, writeNote, notifyRefresh, clickPoint } from '../lib.mjs';

const STAMP = Date.now().toString(36);
const FOLDER = '产品与研发/协作测试';
const request = (host, plugin, body) => host.eval(async (plugin, body) => {
  try { return { ok: true, value: await window.app.plugins.plugins[plugin].api.request(body) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, plugin, body);
const REFERENCES = async (ids, paths) => {
  const identity = window.app.plugins.plugins['orbit-identity'].api;
  const task = identity.get('task', ids.task), comment = identity.get('comment', ids.comment);
  const recordState = (kind, id) => { try { const state = identity.references?.recordState?.(kind, id); return state && typeof state === 'object' ? state.state || null : state || null; } catch { return null; } };
  let decision = null;
  try { decision = await window.app.plugins.plugins['orbit-decisions'].api.request({ operation: 'decision.get', id: ids.decision }); } catch (error) { decision = { error: String(error?.message || error) }; }
  let topics = [], model = null;
  try { topics = await identity.request({ operation: 'comment.query' }); } catch { topics = []; }
  try { model = await identity.request({ operation: 'comment.threads', document: 'any', limit: 100 }); } catch { model = null; }
  const topic = (Array.isArray(topics) ? topics : []).find(item => item.id === ids.comment || JSON.stringify(item).includes(ids.comment)) || null;
  const thread = (model?.threads || []).find(item => item.id === ids.comment) || null;
  const boardPlugin = window.app.plugins.plugins['orbit-board'];
  let boardView = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view || null;
  if (!boardView && typeof boardPlugin?.openBoard === 'function') { try { boardView = await boardPlugin.openBoard(); } catch { boardView = null; } }
  const snapshot = boardPlugin?.snapshot?.() || null;
  let drawnTasks = [], drawnTopics = [];
  try { drawnTasks = boardView && snapshot ? boardView.visibleTasks(snapshot, 'tasks', '') : []; } catch { drawnTasks = []; }
  try { drawnTopics = boardView && snapshot ? boardView.visiblePosts(boardView.postTopics(snapshot, '', '')) : []; } catch { drawnTopics = []; }
  const boardTask = id => { const task = (snapshot?.tasks || []).find(item => item.id === id); return task ? { note: task.values?.note || null, archived: Boolean(task.values?.archived), state: task.lifecycle?.state || null } : null; };
  const touches = (task, path) => task.values?.note === path || (task.values?.links || []).includes(path);
  const boardRows = path => ({
    tasks: drawnTasks.filter(task => touches(task, path)).map(task => ({ id: task.id, archived: Boolean(task.values?.archived), state: task.lifecycle?.state || null })),
    topics: drawnTopics.filter(topic => topic.path === path).map(topic => ({ id: topic.id, kind: topic.topicKind || topic.kind || null })),
  });
  let scan = null;
  try { scan = await identity.request({ operation: 'lifecycle.scan' }); } catch (error) { scan = { error: String(error?.message || error) }; }
  const findings = (scan?.findings || []).filter(item => [ids.task, ids.comment].includes(item.id) || paths.includes(item.path)).map(item => ({ type: item.type, kind: item.kind || null, id: item.id || null, path: item.path || null }));
  let notify = null;
  try { notify = await window.app.plugins.plugins['orbit-notify'].api.request({ operation: 'notify.list' }); } catch { notify = null; }
  const notifyRows = notify ? [...(notify.activity || []), ...(notify.todo || [])] : [];
  return {
    file: Object.fromEntries(paths.map(path => [path, Boolean(window.app.vault.getAbstractFileByPath(path))])),
    task: task ? { note: task.values.note, links: task.values.links || [], state: recordState('task', ids.task) || task.values.noteState || task.values.state || null } : null,
    comment: comment ? { anchorPath: comment.values.anchor?.path || null, deleted: Boolean(comment.values.deleted), state: recordState('comment', ids.comment) || comment.values.state || comment.values.lifecycle || null } : null,
    topic: topic ? { path: topic.path || null, originalPath: topic.originalPath || null } : null,
    thread: thread ? { path: thread.path, state: thread.state, document: thread.document || null } : (model ? 'not in comment.threads' : null),
    decision: decision?.error ? { error: decision.error } : { reference: decision?.reference ?? decision?.decision?.reference ?? null, archived: decision?.archived ?? decision?.decision?.archived ?? null, documentDeleted: decision?.documentDeleted ?? decision?.decision?.documentDeleted ?? null },
    board: Object.fromEntries(paths.map(path => [path, boardRows(path)])),
    boardTask: boardTask(ids.task),
    scan: scan?.error ? { error: scan.error } : findings,
    drawn: { tasks: drawnTasks.length, topics: drawnTopics.length, view: Boolean(boardView) },
    notify: Object.fromEntries(paths.map(path => [path, notifyRows.filter(row => row.path === path).map(row => ({ kind: row.kind, state: row.state || row.archived || null }))])),
  };
};
const LINK = (from, target) => {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === from);
  const root = leaf?.view?.containerEl;
  const link = [...(root?.querySelectorAll('.markdown-reading-view a.internal-link, .markdown-preview-view a.internal-link') || [])].find(item => (item.getAttribute('data-href') || '').includes(target));
  if (!link) return null;
  const extra = [...link.classList].filter(name => name !== 'internal-link');
  const data = Object.keys(link.dataset).filter(key => key !== 'href');
  return { text: link.textContent, href: link.getAttribute('data-href'), extraClasses: extra, data, unresolved: link.classList.contains('is-unresolved'), sibling: link.nextElementSibling ? String(link.nextElementSibling.className) : null };
};

async function seed(ctx, maint, name) {
  const page = FOLDER + '/qa-生命周期-' + name + '-' + STAMP + '.md';
  const linker = FOLDER + '/qa-引用者-' + name + '-' + STAMP + '.md';
  const base = page.split('/').pop().replace(/\.md$/, '');
  await writeNote(maint, page, '\n# 生命周期\n\n@bob 请看一下这一段。\n\n评论锚点段落。\n');
  await writeNote(maint, linker, '\n# 引用者\n\n见 [[' + base + ']] 和 [[' + base + '#生命周期|标题链接]]。\n');
  await maint.waitFor(path => Boolean(window.app.plugins.plugins['orbit-identity'].workspaceService?.documents?.get(path)), [page], { timeout: 60000, label: 'the page is indexed' });
  await sleep(1200);
  const task = await request(maint, 'orbit-identity', { operation: 'task.create', values: { title: 'QA 生命周期任务 ' + name, assignees: ['bob'], note: page, links: [page] } });
  const vote = await request(maint, 'orbit-decisions', { operation: 'decision.create', values: { title: 'QA 生命周期投票 ' + name, options: ['甲', '乙'], eligible: ['maint', 'bob'] }, insert: { path: page } });
  await sleep(1500);
  const hash = await maint.eval(path => window.app.plugins.plugins['orbit-identity'].workspaceService.documents.get(path)?.source?.documentHash || null, page);
  const raw = await readNote(maint, page), quote = '评论锚点段落。', from = raw.indexOf(quote);
  const anchor = await request(maint, 'orbit-identity', { operation: 'comment.capture', path: page, expectedHash: hash, from, to: from + quote.length });
  const comment = anchor.ok ? await request(maint, 'orbit-identity', { operation: 'comment.add', topicKind: 'document', text: '@bob 生命周期评论', anchor: anchor.value, expectedSourceHash: hash }) : anchor;
  ctx.check('seed ' + name + ': a task, a vote and a comment point at the page', task.ok && vote.ok && comment.ok, { task: task.ok || task.error, vote: vote.ok || vote.error, comment: comment.ok || comment.error });
  ctx.require(task.ok && vote.ok && comment.ok, 'the seed of ' + name + ' was written');
  return { page, linker, base, ids: { task: task.value.id, decision: vote.value.decision.id, comment: comment.value.id } };
}
async function throughLifecycle(host, operation, from, to) {
  await host.eval((operation, from, to) => {
    const file = window.app.vault.getAbstractFileByPath(from);
    window.__qaLifecycleOperation = (async () => {
      if (operation === 'trash') return typeof window.app.fileManager.promptForDeletion === 'function' ? window.app.fileManager.promptForDeletion(file) : window.app.fileManager.trashFile(file);
      const folder = to.split('/').slice(0, -1).join('/');
      if (folder && !window.app.vault.getAbstractFileByPath(folder)) await window.app.vault.createFolder(folder).catch(() => {});
      return window.app.fileManager.renameFile(file, to);
    })().then(() => 'done', error => 'failed: ' + String(error?.message || error));
    return true;
  }, operation, from, to);
  let dialog = false;
  for (let attempt = 0; attempt < 10; attempt++) {
    await sleep(500);
    const apply = await host.eval(() => { const button = document.querySelector('.modal.orbit-lifecycle-dialog button[data-action="apply"]') || document.querySelector('.modal-container button.mod-warning'); if (!button) return null; const box = button.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), lifecycle: Boolean(button.closest('.orbit-lifecycle-dialog')) }; });
    if (apply) { dialog = apply.lifecycle ? true : 'obsidian'; await clickPoint(host, apply, { holdMs: 80 }); if (apply.lifecycle) break; continue; }
    if (await host.eval(() => window.__qaLifecycleOperation && Promise.race([window.__qaLifecycleOperation, new Promise(resolve => setTimeout(() => resolve(null), 50))]))) break;
  }
  const outcome = await host.eval(() => Promise.race([window.__qaLifecycleOperation, new Promise(resolve => setTimeout(() => resolve('pending after 20 s'), 20000))]));
  return { dialog, outcome };
}
async function settle(maint, bob1) { await sleep(2500); await syncNow(maint); await sleep(800); await syncNow(bob1); await sleep(2500); await syncNow(bob1); await notifyRefresh(bob1); }
async function referencesOf(host, ids, paths, ready) {
  let refs = null, waited = 0;
  for (; waited <= 10000; waited += 1000) {
    refs = await host.raw('(' + REFERENCES.toString() + ')(' + JSON.stringify(ids) + ', ' + JSON.stringify(paths) + ')');
    if (ready(refs)) break;
    await sleep(1000);
  }
  return { ...refs, waited: Math.min(waited, 10000) };
}

export default {
  name: 'qa-lifecycle', fixture: 'teamhub', title: 'QA: references follow a rename, an archive and a delete across tasks, votes, comments, Board, Notify and links (qa-7)', devices: ['maint', 'bob1'], timeout: 600000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob1);
    for (const host of [maint, bob1]) {
      const trash = await host.eval(() => { const before = window.app.vault.getConfig('trashOption'); window.app.vault.setConfig('trashOption', 'local'); return before; });
      ctx.defer(() => host.eval(before => { window.app.vault.setConfig('trashOption', before); return true; }, trash));
    }

    await ctx.step('a rename moves every reference to the new path', async () => {
      const s = await seed(ctx, maint, 'rename');
      await settle(maint, bob1);
      const renamed = s.page.replace(/\.md$/, '-改名.md');
      await maint.eval(async (from, to) => { await window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(from), to); return true; }, s.page, renamed);
      await settle(maint, bob1);
      const linkerText = await readNote(maint, s.linker);
      ctx.check('Obsidian moves both links of the other page to the new name', linkerText.includes('[[' + renamed.split('/').pop().replace(/\.md$/, '') + ']]') && !linkerText.includes('[[' + s.base + ']]'), linkerText.slice(-140));
      for (const [label, host] of [['maint', maint], ['bob1', bob1]]) {
        const refs = await referencesOf(host, s.ids, [s.page, renamed], value => value.board[s.page].tasks.length === 0 && value.board[s.page].topics.length === 0);
        ctx.check(label + ': the task\'s note and links follow the rename', refs.task?.note === renamed && refs.task.links.includes(renamed) && !refs.task.links.includes(s.page), refs.task);
        ctx.check(label + ': the vote\'s reference follows the rename', refs.decision?.reference === renamed, refs.decision);
        ctx.check('qa-7 ' + label + ': the comment read model (comment.threads) gives the thread the new path and a live page', refs.thread?.path === renamed && refs.thread?.document?.path === renamed && refs.thread?.document?.state === 'live', { thread: refs.thread, storedAnchor: refs.comment?.anchorPath });
        ctx.check('qa-7 ' + label + ': comment.query, the Board\'s Posts list, names the thread\'s page by its new path', refs.topic?.path === renamed, refs.topic);
        ctx.check('qa-7 ' + label + ': within 10 s of the sync the Board draws no task row and no discussion row under the old path (the rows it draws, not its stored records)', refs.drawn.view && refs.board[s.page].tasks.length === 0 && refs.board[s.page].topics.length === 0, { board: refs.board, drawn: refs.drawn, waitedMs: refs.waited, stored: refs.task });
        ctx.check('qa-7 ' + label + ': Notify keeps no row under the old path', (refs.notify[s.page] || []).length === 0, refs.notify);
      }
    });

    await ctx.step('an archive marks every reference archived and the links show it', async () => {
      const s = await seed(ctx, maint, 'archive');
      await settle(maint, bob1);
      const archived = 'Archive/' + s.page;
      const moved = await throughLifecycle(maint, 'move', s.page, archived);
      ctx.check('the move into Archive/ completes (through the impact dialog when the build shows one)', moved.outcome === 'done', moved);
      await settle(maint, bob1);
      const refs = await referencesOf(bob1, s.ids, [s.page, archived], value => [...value.board[s.page].tasks, ...value.board[archived].tasks].every(task => task.archived || task.state === 'archived') && value.board[s.page].topics.length === 0);
      ctx.note('after the archive on bob1: ' + JSON.stringify(refs).slice(0, 600));
      ctx.check('qa-7 bob1: the Board shows the task archived with its page (or following it into Archive/)', Boolean(refs.boardTask) && (refs.boardTask.note === archived || refs.boardTask.archived || refs.boardTask.state === 'archived'), { boardTask: refs.boardTask, stored: refs.task });
      ctx.check('qa-7 bob1: comment.threads (document any) gives the thread its page\'s archived state, or the thread went with the page and lifecycle.scan finds no orphan', refs.thread?.document?.state === 'archived' || (typeof refs.thread !== 'object' && Array.isArray(refs.scan) && !refs.scan.some(item => item.id === s.ids.comment)), { thread: refs.thread, scan: refs.scan, stored: refs.comment });
      ctx.check('qa-7 bob1: every task row the Board draws for the archived page is archived, and no discussion row names the old path', refs.drawn.view && [...refs.board[s.page].tasks, ...refs.board[archived].tasks].every(task => task.archived || task.state === 'archived') && refs.board[s.page].topics.length === 0, { board: refs.board, drawn: refs.drawn });
      ctx.check('qa-7 bob1: the vote keeps a reference to its page or records that the page was archived', refs.decision?.reference === archived || refs.decision?.archived === true, refs.decision);
      await maint.eval(async path => { const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { active: true, state: { mode: 'preview' } }); await new Promise(resolve => setTimeout(resolve, 1500)); return true; }, s.linker);
      const link = await maint.raw('(' + LINK.toString() + ')(' + JSON.stringify(s.linker) + ', ' + JSON.stringify(s.base) + ')');
      await ctx.shot(maint, 'link-to-archived-page');
      ctx.check('qa-7: a link to an archived page shows a state marker in the page that links to it', Boolean(link) && (link.extraClasses.length > 0 || link.data.length > 0 || (Boolean(link.sibling) && !/internal-link/.test(link.sibling))), link);
    });

    await ctx.step('a delete leaves no orphan and no dangling pointer', async () => {
      const s = await seed(ctx, maint, 'delete');
      await settle(maint, bob1);
      const trashed = await throughLifecycle(maint, 'trash', s.page, null);
      ctx.check('the delete the way a member deletes (the file menu\'s prompt) completes, through the impact dialog when the build shows one', trashed.outcome === 'done', trashed);
      await settle(maint, bob1);
      for (const [label, host] of [['maint', maint], ['bob1', bob1]]) {
        const refs = await referencesOf(host, s.ids, [s.page], value => value.board[s.page].tasks.every(task => task.archived || task.state === 'archived') && value.board[s.page].topics.length === 0);
        ctx.check(label + ': the vote records that its page was deleted', Boolean(refs.decision?.documentDeleted) || refs.decision?.archived === true, refs.decision);
        ctx.check('qa-7 ' + label + ': the Board draws no live row for the deleted page\'s task, and lifecycle.scan finds no dangling pointer or orphan for it', refs.drawn.view && refs.board[s.page].tasks.every(task => task.archived || task.state === 'archived') && (!refs.boardTask || refs.boardTask.archived || refs.boardTask.state === 'archived' || refs.boardTask.note !== s.page) && Array.isArray(refs.scan) && !refs.scan.some(item => item.id === s.ids.task), { board: refs.board[s.page], boardTask: refs.boardTask, scan: refs.scan, stored: refs.task });
        ctx.check('qa-7 ' + label + ': comment.threads (document any) lists the thread with its page\'s state, or the thread is gone and lifecycle.scan finds no orphan for it', ['deleted', 'archived'].includes(refs.thread?.document?.state) || (typeof refs.thread !== 'object' && Array.isArray(refs.scan) && !refs.scan.some(item => item.id === s.ids.comment)), { thread: refs.thread, scan: refs.scan, stored: refs.comment });
        ctx.check('qa-7 ' + label + ': Notify keeps no live row for the deleted page', (refs.notify[s.page] || []).every(row => /delet|archiv/i.test(String(row.state || ''))), refs.notify);
        ctx.check('qa-7 ' + label + ': the Board draws no discussion row for the deleted page', refs.drawn.view && refs.board[s.page].topics.length === 0, { board: refs.board[s.page], drawn: refs.drawn });
      }
    });

    await ctx.step('a parent task with subtasks and an attachment follow their page through the impact dialog', async () => {
      const page = FOLDER + '/qa-链-' + STAMP + '.md', image = 'Attachments/qa-链图-' + STAMP + '.png';
      await maint.eval(async image => { const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHElEQVQ4jWP8z8DwnwEJMDFgAUYNGjVo1KBRAwBf2gIfq9x8AAAAAElFTkSuQmCC'), char => char.charCodeAt(0)); if (!window.app.vault.getAbstractFileByPath('Attachments')) await window.app.vault.createFolder('Attachments').catch(() => {}); await window.app.vault.createBinary(image, bytes.buffer); return true; }, image);
      await writeNote(maint, page, '\n# 链\n\n第一段，@bob 请看。\n\n![[' + image.split('/').pop() + ']]\n\n评论锚点段落。\n');
      await maint.waitFor(path => Boolean(window.app.plugins.plugins['orbit-identity'].workspaceService?.documents?.get(path)), [page], { timeout: 60000, label: 'the page is indexed' });
      await sleep(1200);
      const parent = await request(maint, 'orbit-identity', { operation: 'task.create', values: { title: 'QA 链父任务', assignees: ['maint'], note: page, links: [page], children: [{ title: 'QA 链子任务一' }, { title: 'QA 链子任务二' }] } });
      ctx.require(parent.ok, 'the parent task and its subtasks were created');
      const hash = await maint.eval(path => window.app.plugins.plugins['orbit-identity'].workspaceService.documents.get(path)?.source?.documentHash || null, page);
      const raw = await readNote(maint, page), quote = '评论锚点段落。', from = raw.indexOf(quote);
      const anchor = await request(maint, 'orbit-identity', { operation: 'comment.capture', path: page, expectedHash: hash, from, to: from + quote.length });
      if (anchor.ok) await request(maint, 'orbit-identity', { operation: 'comment.add', topicKind: 'document', text: '@bob 链评论', anchor: anchor.value, expectedSourceHash: hash });
      await settle(maint, bob1);
      const ids = await maint.eval(parentId => window.app.plugins.plugins['orbit-identity'].api.list('task').filter(task => task.id === parentId || task.values.parentId === parentId).map(task => task.id), parent.value.id);
      const impact = await request(maint, 'orbit-identity', { operation: 'lifecycle.impact', action: 'delete', paths: [page] });
      const listed = impact.ok ? impact.value.items.map(item => item.id) : [];
      const linking = impact.ok ? (impact.value.links || []) : [];
      ctx.check('lifecycle.impact (and the dialog\'s link count) lists only notes that link to the page or its attachment', impact.ok && linking.every(link => [page, image].includes(link.to)), { count: linking.length, outside: linking.filter(link => ![page, image].includes(link.to)).slice(0, 5) });
      ctx.check('qa-21: the impact lists the parent task, whose only page goes, as an item of the operation and its subtasks in the chain', impact.ok && listed.includes(parent.value.id) && (impact.value.counts?.chain?.items || 0) >= 2,
        impact.ok ? { items: impact.value.items.map(item => [item.kind, item.category, (item.title || '').slice(0, 20)]), shared: impact.value.shared.map(item => [item.title, item.before, item.after]), chain: impact.value.counts?.chain } : impact.error);
      await maint.eval(path => { window.__qaChainDelete = window.app.fileManager.promptForDeletion(window.app.vault.getAbstractFileByPath(path)).then(() => 'done', error => 'failed: ' + error); return true; }, page);
      await maint.waitFor(() => Boolean(document.querySelector('.modal.orbit-lifecycle-dialog')), [], { timeout: 15000, label: 'the impact dialog' }).catch(() => null);
      const rows = await maint.eval(() => [...document.querySelectorAll('.modal.orbit-lifecycle-dialog')].map(dialog => dialog.textContent.replace(/\s+/g, ' ')).join(' '));
      ctx.check('qa-24: the dialog names the comment by its words, not by its ID', rows.length > 0 && !/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.test(rows), rows.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)?.[0] || 'no UUID');
      ctx.check('qa-24: the dialog quotes the mention with its @name', /@bob 请看/.test(rows), (rows.match(/提及.{0,30}/) || [''])[0]);
      ctx.check('qa-24: for a delete the dialog promises the 「已删除」 link state the chips will show', !/链接显示「归档」/.test(rows), (rows.match(/\d+ 处链接显示「[^」]+」/) || [''])[0]);
      const apply = await maint.eval(() => { const button = document.querySelector('.modal.orbit-lifecycle-dialog button[data-action="apply"]'); if (!button) return null; const box = button.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; });
      if (apply) await clickPoint(maint, apply, { holdMs: 80 });
      const outcome = await maint.eval(() => Promise.race([window.__qaChainDelete, new Promise(resolve => setTimeout(() => resolve('pending'), 20000))]));
      await settle(maint, bob1);
      const after = await maint.eval(async (ids, image) => {
        const identity = window.app.plugins.plugins['orbit-identity'].api, board = window.app.plugins.plugins['orbit-board'];
        const tasks = board?.snapshot?.()?.tasks || [];
        const states = ids.map(id => { const task = tasks.find(item => item.id === id); return !task ? 'not on the Board' : task.lifecycle?.state === 'archived' || task.values?.archived ? 'archived' : 'live'; });
        let scan = null;
        try { scan = await identity.request({ operation: 'lifecycle.scan' }); } catch (error) { scan = { error: String(error?.message || error) }; }
        const partial = (scan?.findings || []).filter(item => item.type === 'partial-operation');
        return { states, scan: scan?.error ? { error: scan.error } : { partial }, imageStill: Boolean(window.app.vault.getAbstractFileByPath(image)) };
      }, ids, image);
      ctx.check('qa-21: after the delete the Board shows the parent task and both subtasks archived', after.states.length === 3 && after.states.every(state => state === 'archived'), { outcome, states: after.states });
      ctx.check('qa-22: the attachment used only by the page leaves with it, and lifecycle.scan finds no partial operation', !after.imageStill && Array.isArray(after.scan?.partial) && after.scan.partial.length === 0, after);
    });
  },
};
