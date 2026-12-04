import { waitSynced, writeNote, pluginRequest, sleep, pollUntil, syncNow, runCommand } from '../lib.mjs';

const NOTE = '产品与研发/评论测试/生命周期评论.md', RENAMED = '产品与研发/评论测试/生命周期评论-改名.md';
const AGENT = Object.freeze({ harness: 'E2E Harness', model: 'Model X' });
const FRONT = ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Author:', '  - maint', 'Owner: maint', 'Agent: []', 'Reviewer:', '  - maint', 'Types: []', '---', ''];
const BODY = [...FRONT, '# 生命周期', '会被改名、归档、恢复和删除的段落。', ''].join('\n');
const request = (host, body) => pluginRequest(host, 'orbit-identity', body);
const scan = host => host.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
const both = async (maint, bob) => { for (let i = 0; i < 2; i++) { await syncNow(maint); await syncNow(bob); } await scan(maint); await scan(bob); };
const find = async (host, id, filters = {}) => {
  const answer = await request(host, { operation: 'comment.threads', state: 'all', limit: 100, ...filters });
  if (!answer.ok) return { error: answer.error || answer };
  const thread = answer.value.threads.find(item => item.id === id);
  return thread ? { path: thread.path, status: thread.anchor.status, document: thread.document } : null;
};
const marginHas = (host, path, id) => host.eval(async (path, id) => {
  const file = window.app.vault.getAbstractFileByPath(path); if (!file) return { error: 'missing note' };
  const leaf = window.app.workspace.getLeaf('tab'); await leaf.openFile(file, { active: true, state: { mode: 'source' } });
  for (let i = 0; i < 40; i++) {
    const rail = leaf.view.editor?.cm?.scrollDOM?.querySelector('.orbit-comments-margin');
    if (rail?.querySelector(`.orbit-comments-note[data-topic-id="${id}"]`)) return { shown: true };
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  return { shown: false };
}, path, id);

export default {
  name: 'comments-lifecycle', fixture: 'teamhub', devices: ['maint', 'bob1'], timeout: 480000,
  title: 'A thread follows its page on two devices: a rename moves it, an archive takes it out of the list with its state, a restore brings it back with the Restored chip, a delete leaves no orphan',
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    await waitSynced(maint);
    await writeNote(maint, NOTE, BODY);
    await syncNow(maint); await waitSynced(maint); await scan(maint);
    const posted = await request(maint, { operation: 'comment.post', path: NOTE, selector: { quote: '会被改名、归档、恢复和删除的段落。' }, text: '这段要跟着页面走。', agent: AGENT });
    ctx.require(posted.ok, `the thread could not be written: ${posted.error || ''}`);
    const id = posted.value.id;
    await both(maint, bob);
    const start = await pollUntil(async () => { await both(maint, bob); const seen = await find(bob, id, { path: NOTE }); return seen?.status === 'attached' ? seen : null; }, { tries: 12, waitMs: 1500 });
    ctx.check('both devices start with the thread on its page, live', Boolean(start) && start.document.state === 'live', start);

    await maint.eval(async (from, to) => { await window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(from), to); return true; }, NOTE, RENAMED);
    const renamed = await pollUntil(async () => {
      await both(maint, bob);
      const [a, b] = [await find(maint, id, { path: RENAMED }), await find(bob, id, { path: RENAMED })];
      return a && b && a.path === RENAMED && b.path === RENAMED ? { a, b } : null;
    }, { tries: 15, waitMs: 1500 });
    const oldPath = { maint: await find(maint, id, { path: NOTE }), bob: await find(bob, id, { path: NOTE }) };
    ctx.check('after a rename the thread is listed under the new path on both devices, and a query by the old path finds it through the move at the new path', Boolean(renamed) && renamed.a.document.state === 'live' && renamed.b.document.state === 'live' && oldPath.maint?.path === RENAMED && oldPath.bob?.path === RENAMED, { renamed, oldPath });
    const margin = await marginHas(bob, RENAMED, id);
    ctx.check('the other device opens the renamed page and its margin shows the thread', margin.shown === true, margin);

    const archived = await request(maint, { operation: 'document.archive', paths: [RENAMED], dryRun: false });
    ctx.check('the page is archived through the lifecycle operation', archived.ok, archived.ok ? { operation: archived.value?.operation?.id || archived.value?.operation || '' } : archived);
    const gone = await pollUntil(async () => {
      await both(maint, bob);
      const [a, b] = [await find(maint, id), await find(bob, id)], [x, y] = [await find(maint, id, { document: 'any' }), await find(bob, id, { document: 'any' })];
      return !a && !b && x?.document.state === 'archived' && y?.document.state === 'archived' ? { maint: x, bob: y } : null;
    }, { tries: 15, waitMs: 1500 });
    ctx.check('an archived page\'s thread leaves the default list on both devices and is listed with document any as archived, at its archive path, on the archiving device too', Boolean(gone) && gone.maint.document.path !== RENAMED && gone.maint.path === gone.maint.document.path && gone.bob.path === gone.bob.document.path, gone || { maint: await find(maint, id, { document: 'any' }), bob: await find(bob, id, { document: 'any' }) });

    const restored = await request(maint, { operation: 'document.restore', path: RENAMED, dryRun: false });
    ctx.check('the page is restored through the lifecycle operation', restored.ok, restored.ok ? 'restored' : restored);
    const back = await pollUntil(async () => {
      await both(maint, bob);
      const [a, b] = [await find(maint, id, { path: RENAMED }), await find(bob, id, { path: RENAMED })];
      return a && b && ['restored', 'live'].includes(a.document.state) && ['restored', 'live'].includes(b.document.state) ? { a, b } : null;
    }, { tries: 15, waitMs: 1500 });
    ctx.check('after a restore the thread is back on both devices, at its page, in the default list', Boolean(back), back || { maint: await find(maint, id, { document: 'any' }), bob: await find(bob, id, { document: 'any' }) });
    const reattached = await pollUntil(async () => {
      await both(maint, bob);
      const b = await find(bob, id, { path: RENAMED });
      const writable = await bob.eval(id => Boolean(window.app.plugins.plugins['orbit-identity']?.api?.comments?.canWrite?.('document', id)), id);
      return b && ['attached', 'moved'].includes(b.status) && writable ? { status: b.status, writable } : null;
    }, { tries: 10, waitMs: 1500 });
    ctx.check('after a restore the other device attaches the thread again and its member can reply', Boolean(reattached), reattached || { bob: await find(bob, id, { document: 'any' }) });
    await bob.eval(async path => { const leaf = window.app.workspace.getLeaf('tab'); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { active: true, state: { mode: 'source' } }); return true; }, RENAMED);
    await runCommand(bob, 'orbit-comments:show-sidebar'); await sleep(1200);
    const chip = await bob.eval(id => {
      const view = window.app.workspace.getLeavesOfType('orbit-comments-sidebar')[0]?.view, card = view?.contentEl.querySelector(`.orbit-comments-card[data-topic-id="${id}"]`);
      const state = card?.querySelector('.orbit-document-state');
      return { card: Boolean(card), chip: state?.dataset.documentState || '', label: state?.getAttribute('aria-label') || '' };
    }, id);
    ctx.check('the sidebar card of the restored page shows the shared Restored chip', chip.card && chip.chip === 'restored', chip);
    await ctx.shot(bob, 'comments-lifecycle-restored-light');

    const deleted = await request(maint, { operation: 'document.delete', paths: [RENAMED], dryRun: false });
    ctx.check('the page is deleted through the lifecycle operation', deleted.ok, deleted.ok ? 'deleted' : deleted);
    const after = await pollUntil(async () => {
      await both(maint, bob);
      const [a, b] = [await find(maint, id), await find(bob, id)], [x, y] = [await find(maint, id, { document: 'any' }), await find(bob, id, { document: 'any' })];
      const receipts = await request(bob, { operation: 'journal.receipts' });
      const purged = receipts.ok && (receipts.value || []).some(receipt => (receipt.entities || []).some(entity => entity.id === id));
      return !a && !b && (x || purged) && (y || purged) ? { maint: x, bob: y, purged } : null;
    }, { tries: 15, waitMs: 1500 });
    ctx.check('after a delete the thread leaves the default list on both devices and is either listed as deleted or held by a deletion receipt, never an orphan', Boolean(after), after || { maint: await find(maint, id, { document: 'any' }), bob: await find(bob, id, { document: 'any' }) });
    const errors = [...await ctx.consoleErrors(maint, /orbit-comments|comment/i), ...await ctx.consoleErrors(bob, /orbit-comments|comment/i)];
    ctx.check('no console error from comments on either device', errors.length === 0, errors.slice(0, 3));
  },
};
