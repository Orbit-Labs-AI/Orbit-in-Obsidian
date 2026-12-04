import { waitSynced, writeNote, syncNow, sleep, pollUntil } from '../lib.mjs';

const NOTE = '产品与研发/评论测试/历史跟踪.md', RENAMED = '产品与研发/评论测试/历史跟踪（改名）.md';
const FRONT = ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Author:', '  - maint', 'Owner: maint', 'Agent: []', 'Reviewer:', '  - maint', 'Types: []', '---', ''];
const PARA = 'The first version of the commented paragraph explains the plan in plain words.';
const LIST = ['- first item', '- second item'];
const TABLE = ['| Step | Owner |', '| --- | --- |', '| build | maint |'];
const body = ({ para = PARA, list = LIST, table = TABLE, paraAfterTable = false } = {}) => [...FRONT, '# History', '', 'An unchanged opening paragraph.', '', ...(paraAfterTable ? [] : para === null ? [] : [para, '']), ...list, '', ...table, '', ...(paraAfterTable && para !== null ? [para, ''] : []), 'An unchanged closing paragraph.', ''].join('\n');

async function commitNote(host, path, text) {
  await host.eval(async (path, text) => { const file = window.app.vault.getAbstractFileByPath(path); await window.app.vault.modify(file, text); return true; }, path, text);
  await sleep(400); await syncNow(host);
}

async function comment(host, path, needle, text) {
  return host.eval(async (path, needle, text) => {
    const vault = window.app.vault, file = vault.getAbstractFileByPath(path), api = window.app.plugins.plugins['orbit-comments'].api, identity = window.app.plugins.plugins['orbit-identity'].api;
    await identity.comments.refresh({ scan: true });
    const raw = await vault.read(file), from = raw.indexOf(needle), doc = identity.comments.document(path);
    const anchor = await api.capture({ path, expectedHash: doc.documentHash, from, to: from + needle.length, mode: 'structure' });
    const { id } = await api.add({ topicKind: 'document', anchor, text, expectedSourceHash: anchor.documentHash, expectedTopicHeads: [] });
    return id;
  }, path, needle, text);
}

async function places(host, ids) {
  return host.eval(async ids => {
    const comments = window.app.plugins.plugins['orbit-identity'].api.comments;
    await comments.refresh({ scan: true }); await comments.refresh();
    return Object.fromEntries(Object.entries(ids).map(([name, id]) => { const l = comments.location(id); return [name, { status: l.status, quote: String(l.quote || ''), follow: l.follow ? { state: l.follow.state, rule: l.follow.rule, changed: l.follow.changed, last: String(l.follow.last?.text || ''), endedAt: l.follow.endedAt || '' } : null }]; }));
  }, ids);
}

export default {
  name: 'comments-follow', fixture: 'teamhub', devices: ['maint'], timeout: 420000,
  title: 'Comment anchors follow the note through real commits: a paragraph rewritten completely, a list that grows, a moved block and a renamed note stay commented and say that they changed; a deleted block ends with its last text and comes back; a broken table ends and resumes when repaired',
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    await writeNote(maint, NOTE, body()); await sleep(500); await syncNow(maint);
    const ids = { para: await comment(maint, NOTE, PARA, 'On the paragraph.'), list: await comment(maint, NOTE, LIST.join('\n'), 'On the list.'), table: await comment(maint, NOTE, TABLE.join('\n'), 'On the table.') };
    await syncNow(maint);
    const provider = await maint.eval(() => Boolean(window.app[Symbol.for('orbit.history-sources.v1')]?.length));
    ctx.require(provider, 'Orbit Comments registered no history source');
    await commitNote(maint, NOTE, body({ para: 'The second version of the commented paragraph explains the plan in other words.' }));
    await commitNote(maint, NOTE, body({ para: 'A complete rewrite: nothing of the earlier sentence is left here at all, only new text.' }));
    await commitNote(maint, NOTE, body({ para: 'A complete rewrite: nothing of the earlier sentence is left here at all, only new text.', list: [...LIST, '- third item', '- fourth item'] }));
    await commitNote(maint, NOTE, body({ para: 'A complete rewrite: nothing of the earlier sentence is left here at all, only new text.', list: [...LIST, '- third item', '- fourth item'], paraAfterTable: true }));
    await maint.eval(async (from, to) => { await window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(from), to); return true; }, NOTE, RENAMED);
    await sleep(600); await syncNow(maint);
    const reopened = await pollUntil(async () => { const now = await places(maint, ids); return now.para.follow && now.list.follow !== undefined ? now : null; }, { tries: 10, waitMs: 800 });
    ctx.check('after a complete rewrite over several commits, a move below the table and a rename, the paragraph comment is on its rewritten paragraph and says that it changed', reopened?.para.status === 'attached' && reopened.para.quote.startsWith('A complete rewrite') && reopened.para.follow?.state === 'followed' && reopened.para.follow.changed, reopened?.para);
    ctx.check('the list comment covers the items added later', reopened?.list.status === 'attached' && reopened.list.quote.includes('- fourth item'), reopened?.list);
    ctx.check('the untouched table stays on its table after the rename', reopened?.table.status === 'attached' && reopened.table.quote.includes('| build | maint |'), reopened?.table);
    await commitNote(maint, RENAMED, body({ para: null, list: [...LIST, '- third item', '- fourth item'] }));
    const deleted = await places(maint, ids);
    ctx.check('a deleted block ends: detached, with its last text and the reason E1', deleted.para.status === 'detached' && deleted.para.follow?.state === 'ended' && deleted.para.follow.rule === 'E1' && deleted.para.follow.last.startsWith('A complete rewrite'), deleted.para);
    await commitNote(maint, RENAMED, body({ para: 'A complete rewrite: nothing of the earlier sentence is left here at all, only new text.', list: [...LIST, '- third item', '- fourth item'] }));
    const back = await places(maint, ids);
    ctx.check('the block brought back is commented again (R1)', back.para.status === 'attached' && back.para.quote.startsWith('A complete rewrite'), back.para);
    await commitNote(maint, RENAMED, body({ para: 'A complete rewrite: nothing of the earlier sentence is left here at all, only new text.', list: [...LIST, '- third item', '- fourth item'], table: [TABLE[0], TABLE[2]] }));
    const broken = await places(maint, ids);
    ctx.check('a table without its delimiter row ends as broken (E2)', broken.table.status === 'detached' && broken.table.follow?.rule === 'E2', broken.table);
    await commitNote(maint, RENAMED, body({ para: 'A complete rewrite: nothing of the earlier sentence is left here at all, only new text.', list: [...LIST, '- third item', '- fourth item'], table: [...TABLE, '| test | maint |'] }));
    const repaired = await places(maint, ids);
    ctx.check('the repaired table is followed again (R2)', repaired.table.status === 'attached' && repaired.table.quote.includes('| test | maint |'), repaired.table);
    await maint.eval(async path => { await window.app.plugins.plugins['orbit-comments'].api.openThread({ topicId: '', path }).catch(() => null); const leaf = window.app.workspace.getLeaf('tab'); await leaf.openFile(window.app.vault.getAbstractFileByPath(path)); await window.app.plugins.plugins['orbit-comments'].showSidebar({ path }); return true; }, RENAMED);
    await sleep(1200);
    const card = await maint.eval(() => [...document.querySelectorAll('.orbit-comments-card [data-follow]')].map(el => el.dataset.follow + ':' + el.textContent.trim()));
    ctx.check('the sidebar marks the changed passage', card.some(item => item.startsWith('followed:')), card);
    await ctx.shot(maint, 'history-sidebar-light');
    const errors = await ctx.consoleErrors(maint, /orbit-comments|comment|follow/i);
    ctx.check('no console error from comments', errors.length === 0, errors.slice(0, 3));
  },
};
