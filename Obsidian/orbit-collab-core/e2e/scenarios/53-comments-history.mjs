import { waitSynced, writeNote, pluginRequest, sleep, pollUntil, syncNow, clickElement } from '../lib.mjs';

const NOTE = '产品与研发/评论测试/修改记录中的评论.md';
const FRONT = ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Author:', '  - maint', 'Owner: maint', 'Agent: []', 'Reviewer:', '  - maint', 'Types: []', '---', ''];
const AGENT = Object.freeze({ harness: 'E2E Harness', model: 'Model X' });

function versionMarks(path) {
  const leaf = window.app.workspace.getLeavesOfType('orbit-changes').find(item => item.view?.path === path);
  const root = leaf?.view?.contentEl;
  if (!root) return null;
  return [...root.querySelectorAll('.orbit-changes-node-row')].map(row => Number((row.querySelector('.orbit-changes-comment-mark')?.getAttribute('aria-label') || '').match(/\d+/)?.[0] || 0));
}

function historyState(path) {
  const leaf = window.app.workspace.getLeavesOfType('orbit-changes').find(item => item.view?.path === path);
  const root = leaf?.view?.contentEl;
  if (!root) return null;
  return { rows: root.querySelectorAll('.orbit-changes-node-row').length, marks: [...root.querySelectorAll('.orbit-changes-comment-mark')].map(mark => mark.getAttribute('aria-label')),
    section: Boolean(root.querySelector('.orbit-changes-comments')), notes: [...root.querySelectorAll('.orbit-changes-comment-body')].map(node => node.textContent),
    quotes: [...root.querySelectorAll('.orbit-changes-comment-quote')].map(node => node.textContent), tags: root.querySelectorAll('.orbit-changes-comment .orbit-ui-agent-tags').length };
}

export default {
  name: 'comments-history', fixture: 'teamhub', devices: ['maint'], timeout: 240000,
  title: 'The edit history shows, on the version a comment was written against, a comment mark and the comments with the passage they were made on',
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    await writeNote(maint, NOTE, [...FRONT, '# 记录', '第一版的段落。', ''].join('\n'));
    await syncNow(maint); await waitSynced(maint);
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
    await sleep(1100);
    const posted = await pluginRequest(maint, 'orbit-identity', { operation: 'comment.post', path: NOTE, selector: { quote: '第一版的段落。' }, text: '这一版需要补充背景。', agent: AGENT });
    ctx.check('an agent comment is written on the committed version', posted.ok, posted.ok ? posted.value.anchor : posted);
    await syncNow(maint); await waitSynced(maint);
    await maint.eval(async path => { const leaf = window.app.workspace.getLeaf('tab'); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { active: true }); return true; }, NOTE);
    await sleep(900);
    await clickElement(maint, '.orbit-comments-margin [data-action="history"]');
    const state = await pollUntil(async () => { const found = await maint.eval(historyState, NOTE); return found && found.marks.length ? found : null; }, { tries: 15, waitMs: 700 });
    ctx.check('the history button opens the note\'s edit history, whose version carries a comment mark', Boolean(state) && state.rows >= 1 && state.marks.length === 1, state || await maint.eval(historyState, NOTE));
    await maint.eval(path => { const view = window.app.workspace.getLeavesOfType('orbit-changes').find(item => item.view?.path === path)?.view; const row = view?.contentEl.querySelector('.orbit-changes-comment-mark')?.closest('.orbit-changes-node-row'); row?.click(); return Boolean(row); }, NOTE);
    const shown = await pollUntil(async () => { const found = await maint.eval(historyState, NOTE); return found?.section ? found : null; }, { tries: 10, waitMs: 500 });
    ctx.check('the version shows the comment, its agent tags and the passage it was written against', Boolean(shown) && shown.notes.includes('这一版需要补充背景。') && shown.quotes.some(quote => quote.includes('第一版的段落')) && shown.tags === 1, shown);
    await ctx.shot(maint, 'comments-history-version-light');

    await maint.eval(async () => { await window.app.plugins.plugins['orbit-sync']?.api?.pause?.(0); return true; });
    await writeNote(maint, NOTE, [...FRONT, '# 记录', '第一版的段落。', '', '尚未提交的新段落。', ''].join('\n'));
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
    await sleep(1100);
    const fresh = await pluginRequest(maint, 'orbit-identity', { operation: 'comment.post', path: NOTE, selector: { quote: '尚未提交的新段落。' }, text: '这段还没有提交。', agent: AGENT });
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-sync']?.api?.resume?.(); return true; });
    await syncNow(maint); await waitSynced(maint);
    const marks = await pollUntil(async () => { const found = await maint.eval(versionMarks, NOTE); return found && found.filter(Boolean).length >= 2 ? found : null; }, { tries: 15, waitMs: 800 });
    ctx.check('a comment written on text that was not committed yet marks the version that first holds the text, not the version before it', fresh.ok && Boolean(marks) && marks.filter(Boolean).length === 2 && marks.every(count => count <= 1),
      { posted: fresh.ok || fresh.error, marks: marks || await maint.eval(versionMarks, NOTE) });
    await ctx.shot(maint, 'comments-history-uncommitted-light');
    const errors = await ctx.consoleErrors(maint, /orbit-comments|changes|comment/i);
    ctx.check('no console error from comments or the history', errors.length === 0, errors.slice(0, 3));
  },
};
