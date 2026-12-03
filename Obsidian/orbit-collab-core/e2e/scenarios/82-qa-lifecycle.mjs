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
  let threads = [];
  try { threads = await identity.request({ operation: 'comment.query' }); } catch { threads = []; }
  const thread = (Array.isArray(threads) ? threads : []).find(item => item.id === ids.comment || JSON.stringify(item).includes(ids.comment)) || null;
  const boardText = JSON.stringify(window.app.plugins.plugins['orbit-board']?.snapshot?.() ?? null);
  let notify = null;
  try { notify = await window.app.plugins.plugins['orbit-notify'].api.request({ operation: 'notify.list' }); } catch { notify = null; }
  const notifyRows = notify ? [...(notify.activity || []), ...(notify.todo || [])] : [];
  const has = (text, path) => typeof text === 'string' && text.includes(path);
  return {
    file: Object.fromEntries(paths.map(path => [path, Boolean(window.app.vault.getAbstractFileByPath(path))])),
    task: task ? { note: task.values.note, links: task.values.links || [], state: recordState('task', ids.task) || task.values.noteState || task.values.state || null } : null,
    comment: comment ? { anchorPath: comment.values.anchor?.path || null, deleted: Boolean(comment.values.deleted), state: recordState('comment', ids.comment) || comment.values.state || comment.values.lifecycle || null } : null,
    thread: thread ? { paths: [...new Set((JSON.stringify(thread).match(/"path":"[^"]*"/g) || []).map(item => item.slice(8, -1)))], state: thread.state || thread.lifecycle || thread.archived || null } : null,
    decision: decision?.error ? { error: decision.error } : { reference: decision?.reference ?? decision?.decision?.reference ?? null, archived: decision?.archived ?? decision?.decision?.archived ?? null, documentDeleted: decision?.documentDeleted ?? decision?.decision?.documentDeleted ?? null },
    board: Object.fromEntries(paths.map(path => [path, has(boardText, path)])),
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
      if (operation === 'trash') return window.app.fileManager.trashFile(file);
      const folder = to.split('/').slice(0, -1).join('/');
      if (folder && !window.app.vault.getAbstractFileByPath(folder)) await window.app.vault.createFolder(folder).catch(() => {});
      return window.app.fileManager.renameFile(file, to);
    })().then(() => 'done', error => 'failed: ' + String(error?.message || error));
    return true;
  }, operation, from, to);
  let dialog = false;
  for (let attempt = 0; attempt < 10; attempt++) {
    await sleep(500);
    const apply = await host.eval(() => { const button = document.querySelector('.modal.orbit-lifecycle-dialog button[data-action="apply"]'); if (!button) return null; const box = button.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; });
    if (apply) { dialog = true; await clickPoint(host, apply, { holdMs: 80 }); break; }
    if (await host.eval(() => window.__qaLifecycleOperation && Promise.race([window.__qaLifecycleOperation, new Promise(resolve => setTimeout(() => resolve(null), 50))]))) break;
  }
  const outcome = await host.eval(() => Promise.race([window.__qaLifecycleOperation, new Promise(resolve => setTimeout(() => resolve('pending after 20 s'), 20000))]));
  return { dialog, outcome };
}
async function settle(maint, bob1) { await sleep(2500); await syncNow(maint); await sleep(800); await syncNow(bob1); await sleep(2500); await syncNow(bob1); await notifyRefresh(bob1); }

export default {
  name: 'qa-lifecycle', fixture: 'teamhub', title: 'QA: references follow a rename, an archive and a delete across tasks, votes, comments, Board, Notify and links (qa-7)', devices: ['maint', 'bob1'], timeout: 600000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob1);

    await ctx.step('a rename moves every reference to the new path', async () => {
      const s = await seed(ctx, maint, 'rename');
      await settle(maint, bob1);
      const renamed = s.page.replace(/\.md$/, '-改名.md');
      await maint.eval(async (from, to) => { await window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(from), to); return true; }, s.page, renamed);
      await settle(maint, bob1);
      const linkerText = await readNote(maint, s.linker);
      ctx.check('Obsidian moves both links of the other page to the new name', linkerText.includes('[[' + renamed.split('/').pop().replace(/\.md$/, '') + ']]') && !linkerText.includes('[[' + s.base + ']]'), linkerText.slice(-140));
      for (const [label, host] of [['maint', maint], ['bob1', bob1]]) {
        const refs = await host.raw('(' + REFERENCES.toString() + ')(' + JSON.stringify(s.ids) + ', ' + JSON.stringify([s.page, renamed]) + ')');
        ctx.check(label + ': the task\'s note and links follow the rename', refs.task?.note === renamed && refs.task.links.includes(renamed) && !refs.task.links.includes(s.page), refs.task);
        ctx.check(label + ': the vote\'s reference follows the rename', refs.decision?.reference === renamed, refs.decision);
        ctx.check('qa-7 ' + label + ': the comment\'s anchor follows the rename', refs.comment?.anchorPath === renamed, refs.comment);
        ctx.check('qa-7 ' + label + ': comment.query names only the new path for the thread', Boolean(refs.thread) && refs.thread.paths.length > 0 && refs.thread.paths.every(path => path === renamed), refs.thread);
        ctx.check('qa-7 ' + label + ': the Board keeps nothing under the old path', refs.board[s.page] === false, refs.board);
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
      const refs = await bob1.raw('(' + REFERENCES.toString() + ')(' + JSON.stringify(s.ids) + ', ' + JSON.stringify([s.page, archived]) + ')');
      ctx.note('after the archive on bob1: ' + JSON.stringify(refs).slice(0, 600));
      ctx.check('qa-7 bob1: the task carries the archived state of its page (or follows it into Archive/)', refs.task?.note === archived || ['archived', 'archive'].includes(String(refs.task?.state || '').toLowerCase()), refs.task);
      ctx.check('qa-7 bob1: the comment thread carries the archived state of its page (or went with it)', !refs.comment || refs.comment.deleted || refs.comment.anchorPath === archived || /archiv/i.test(JSON.stringify(refs.comment.state || refs.thread?.state || '')), { comment: refs.comment, thread: refs.thread });
      ctx.check('qa-7 bob1: the Board shows no live row for the archived page', refs.board[s.page] === false && refs.board[archived] === false, refs.board);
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
      ctx.check('the delete completes (through the impact dialog when the build shows one)', trashed.outcome === 'done', trashed);
      await settle(maint, bob1);
      for (const [label, host] of [['maint', maint], ['bob1', bob1]]) {
        const refs = await host.raw('(' + REFERENCES.toString() + ')(' + JSON.stringify(s.ids) + ', ' + JSON.stringify([s.page]) + ')');
        ctx.check(label + ': the vote records that its page was deleted', Boolean(refs.decision?.documentDeleted) || refs.decision?.archived === true, refs.decision);
        ctx.check('qa-7 ' + label + ': the task no longer points at the deleted page as a live note', refs.task && (refs.task.note !== s.page || /delet|archiv|missing|gone/i.test(String(refs.task.state || ''))), refs.task);
        ctx.check('qa-7 ' + label + ': the comment is either listed with its page\'s state or gone, never an orphan that only the store knows', !refs.comment || Boolean(refs.thread), { comment: refs.comment, thread: refs.thread });
        ctx.check('qa-7 ' + label + ': Notify keeps no live row for the deleted page', (refs.notify[s.page] || []).every(row => /delet|archiv/i.test(String(row.state || ''))), refs.notify);
      }
    });
  },
};
