import { waitSynced, writeNote, pluginRequest, sleep, pollUntil, syncNow } from '../lib.mjs';

const NOTE = '产品与研发/评论测试/两台设备同时编辑.md';
const AGENT = Object.freeze({ harness: 'E2E Harness', model: 'Model X' });
const FRONT = ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Author:', '  - maint', 'Owner: maint', 'Agent: []', 'Reviewer:', '  - maint', 'Types: []', '---', ''];
const line = (name, count) => `${name}：${Array.from({ length: count }, (_, index) => `${name.slice(0, 1)}${index + 1}项`).join('，')}。`;
const FIRST = line('甲行', 24), MIDDLE = line('乙行', 10), LAST = line('丙行', 24);
const BODY = [...FRONT, '# 同时编辑', '前面的段落。', '', FIRST, MIDDLE, LAST, '', '后面的段落。', ''].join('\n');
const request = (host, body) => pluginRequest(host, 'orbit-identity', body);
const scan = host => host.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
const sync = (host, on) => host.eval(async on => { const api = window.app.plugins.plugins['orbit-sync']?.api; if (on) await api?.resume?.(); else await api?.pause?.(0); return true; }, on);
const textOf = (host, path) => host.eval(async path => window.app.vault.adapter.read(path), path);
const threadsOf = async host => {
  const answer = await request(host, { operation: 'comment.threads', path: NOTE, state: 'all' });
  return answer.ok ? answer.value.threads.map(thread => ({ id: thread.id, status: thread.anchor.status, quote: thread.anchor.quote, comments: thread.comments.map(comment => comment.id) })) : answer;
};
const edit = (host, path, needle, offset, text) => host.eval(async (path, needle, offset, text) => {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path && item.view.getMode?.() === 'source');
  if (!leaf) return { error: 'no editor' };
  const editor = leaf.view.editor, lines = editor.getValue().split('\n'), at = lines.findIndex(value => value.startsWith(needle));
  if (at < 0) return { error: 'line not found' };
  editor.replaceRange(text, { line: at, ch: offset });
  await leaf.view.save?.();
  return { line: at };
}, path, needle, offset, text);
const openNote = host => host.eval(async path => {
  const file = window.app.vault.getAbstractFileByPath(path); if (!file) return false;
  const leaf = window.app.workspace.getLeaf('tab'); await leaf.openFile(file, { active: true, state: { mode: 'source' } });
  return true;
}, NOTE);

export default {
  name: 'comments-two-devices', fixture: 'teamhub', devices: ['maint', 'bob1'], timeout: 420000,
  title: 'Two devices edit inside the same commented passage at the same time: both converge on one text, the thread stays attached on both, once',
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    await waitSynced(maint);
    await writeNote(maint, NOTE, BODY);
    await syncNow(maint); await waitSynced(maint); await scan(maint);
    const posted = await request(maint, { operation: 'comment.post', path: NOTE, selector: { start: { quote: FIRST.slice(0, 12) }, end: { quote: LAST.slice(-12) } }, text: '这三行需要一起看。', agent: AGENT });
    ctx.require(posted.ok, `the thread could not be written: ${posted.error || ''}`);
    await syncNow(maint); await waitSynced(maint);
    const seen = await pollUntil(async () => { await syncNow(bob); await scan(bob); const threads = await threadsOf(bob); return Array.isArray(threads) && threads.some(thread => thread.id === posted.value.id && thread.status === 'attached') ? threads : null; }, { tries: 20, waitMs: 1500 });
    ctx.require(Boolean(seen), 'bob1 never received the thread');
    ctx.check('both devices start from one thread over the three lines', Array.isArray(seen) && seen.length === 1 && seen[0].status === 'attached', seen);
    await openNote(maint); await openNote(bob); await sleep(1200);
    await sync(maint, false); await sync(bob, false);
    const ours = await edit(maint, NOTE, '甲行', FIRST.length - 20, '〔甲方补充〕');
    const theirs = await edit(bob, NOTE, '丙行', 20, '〔乙方补充〕');
    ctx.check('each device edits a different line inside the commented passage while its sync is paused', !ours.error && !theirs.error, { ours, theirs });
    await sleep(2500);
    await sync(maint, true); await sync(bob, true);
    const converged = await pollUntil(async () => {
      await syncNow(maint); await syncNow(bob);
      const [a, b] = [await textOf(maint, NOTE), await textOf(bob, NOTE)];
      return a === b && a.includes('〔甲方补充〕') && a.includes('〔乙方补充〕') ? a : null;
    }, { tries: 20, waitMs: 2000 });
    ctx.check('the two devices converge on one text that holds both edits', Boolean(converged), converged ? converged.split('\n').filter(value => value.includes('补充')) : { maint: (await textOf(maint, NOTE)).slice(-300), bob: (await textOf(bob, NOTE)).slice(-300) });
    await scan(maint); await scan(bob);
    const both = await pollUntil(async () => {
      const [a, b] = [await threadsOf(maint), await threadsOf(bob)];
      return Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b) && a.length === 1 && ['attached', 'moved'].includes(a[0].status) ? { a, b } : null;
    }, { tries: 15, waitMs: 1500 });
    const thread = both?.a[0];
    ctx.check('on both devices the note keeps exactly one thread, still placed, whose passage holds both edits', Boolean(both) && thread.id === posted.value.id && thread.quote.includes('〔甲方补充〕') && thread.quote.includes('〔乙方补充〕') && thread.comments.length === 1,
      both || { maint: await threadsOf(maint), bob: await threadsOf(bob) });
    await ctx.shot(maint, 'comments-two-devices-maint-light');
    await ctx.shot(bob, 'comments-two-devices-bob-light');
    const errors = [...await ctx.consoleErrors(maint, /orbit-comments|comment/i), ...await ctx.consoleErrors(bob, /orbit-comments|comment/i)];
    ctx.check('no console error from comments on either device', errors.length === 0, errors.slice(0, 3));
  },
};
