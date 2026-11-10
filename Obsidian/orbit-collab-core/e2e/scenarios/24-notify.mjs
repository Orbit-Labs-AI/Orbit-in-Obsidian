// Orbit Notify, round Feature 11 (0.1.0-dev.5), on the TeamHub-shaped vault.
// Part A: the Read pane draws 30 rows and more once its end comes into view; a click on an edit row whose note was
// renamed afterwards opens the renamed note and marks the row read; with "When you click a notification" set to a new
// tab, a row click opens a second tab.
// Part B, the team activity board (团队动态): after maint creates one page and edits another, bob1's board lists both
// under maint and not bob's own edit; 全部标为已看 on bob1 writes the visit marks, and after one sync bob2's board shows
// nothing new; the board writes no file other than bob1's Notify account-state file.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { syncNow, commitOld, notifyList, notifyRefresh, openInbox, writeNote, readNote, pauseSync, resumeSync, git, sleep } from '../lib.mjs';

const { STALE_MS } = createRequire(import.meta.url)('../../editing.js');

const OWNED = '产品与研发/示例项目/设计/接口设计.md', RENAMED = '产品与研发/示例项目/设计/接口设计（第二版）.md';
const CREATED = '产品与研发/示例项目/新页面.md', EDITED = '市场与增长/推广计划.md', OWN = '团队/分工.md';
const ROWS = 80;
const sha = text => createHash('sha256').update(text).digest('hex');
// The inbox's Read pane on a device: how many rows it draws, after `scroll` scrolled it to its end.
async function readPane(host, scroll = false) {
  return host.eval(async scroll => {
    const plugin = window.app.plugins.plugins['orbit-notify'];
    const view = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view;
    if (!view) return { error: 'no inbox' };
    const pane = view.containerEl.querySelector('.orbit-notify-pane[data-pane="read"]'), body = pane?.querySelector('.orbit-ui-pane-body');
    if (!body) return { error: 'no Read pane', tab: plugin.tab() };
    if (scroll) { body.scrollTop = body.scrollHeight; await new Promise(r => setTimeout(r, 1200)); }
    return { rows: body.querySelectorAll('.orbit-notify-row').length, sentinel: Boolean(body.querySelector('.orbit-ui-sentinel:not([hidden])')) };
  }, scroll);
}
// The open Markdown leaves of the main area: their files.
async function mainTabs(host) {
  return host.eval(() => window.app.workspace.getLeavesOfType('markdown').filter(leaf => leaf.getRoot() === window.app.workspace.rootSplit).map(leaf => leaf.view?.file?.path || ''));
}
// Paths whose working-tree state differs from HEAD (staged, unstaged or untracked).
async function dirty(device) {
  return (await git(device, ['status', '--porcelain', '-uall', '-z'])).split('\0').filter(Boolean).map(line => line.slice(3));
}

export default {
  name: 'notify', fixture: 'teamhub', title: 'Notify 0.1.0-dev.5: paged panes, exact clicks, open-in setting, team activity board', devices: ['maint', 'bob1', 'bob2'], timeout: 600000,
  async run(ctx) {
    const { maint, bob1, bob2 } = ctx.hosts;
    // ---------- Part A: 80 read rows; the Read pane pages them ----------
    const actor = await bob1.eval(() => window.app.plugins.plugins['orbit-identity']?.api?.getActor?.());
    ctx.require(actor === 'bob', `bob1 runs as ${actor}`);
    const now = Date.now(), ids = Array.from({ length: ROWS }, (_, index) => sha(`e2e-read-${index}-${now}`));
    // Synthetic edit rows go straight into bob1's delivery state (quiet: no banners), each in its own group so none fold.
    const rows = ids.map((id, index) => ({ id, group: `e2e:read:${index}`, kind: 'edit', reason: 'edited-your-page', sender: 'maint', senders: ['maint'], path: OWNED, line: 0, at: now - (index + 1) * 60000, count: 1 }));
    const ingested = await bob1.eval(async rows => {
      const plugin = window.app.plugins.plugins['orbit-notify'], api = window.app.plugins.plugins['orbit-identity'].api;
      const result = await plugin.delivery.ingest(api.getActor(), { rows, quiet: true }, api);
      await plugin.api.markRead(rows.map(row => row.id), true);
      plugin.setTab('activity'); plugin.setPaneOpen('activity', 'read', true);
      return result;
    }, rows);
    ctx.check('bob1 took the 80 synthetic rows', ingested?.status === 'ingested', ingested);
    await openInbox(bob1); await sleep(1500);
    const first = await readPane(bob1);
    ctx.check('the Read pane draws 30 rows when opened', first.rows >= 30 && first.rows < 40, first);
    const later = await readPane(bob1, true);
    ctx.check('the Read pane draws more once its end comes into view', later.rows > first.rows, later);
    await ctx.shot(bob1, 'read-pane');

    // ---------- Part A: a click on an edit row of a note renamed afterwards ----------
    // The fixture's seed commit is maint's, so Git attributes every fixture line to maint. bob writes a paragraph of his
    // own first (through bob1's vault and a sync), and maint then changes that paragraph in the note as it synced, so the
    // row stands on bob's own text as well as on the page's Author.
    const PARAGRAPH = 'bob 写的段落：返回值说明。';
    const owned = await readNote(bob1, OWNED);
    ctx.require(typeof owned === 'string', `bob1 cannot read ${OWNED}`);
    await writeNote(bob1, OWNED, `${owned.replace(/\n*$/, '\n')}\n${PARAGRAPH}\n`);
    await syncNow(bob1); await syncNow(maint);
    const synced = await readNote(maint, OWNED);
    ctx.require(synced?.includes(PARAGRAPH), 'maint did not receive bob\'s paragraph');
    // maint's change is dated older than STALE_MS, so it is finished on arrival. maint created the page seconds ago (the
    // fixture's commit) and that change is still open; the earlier date keeps this commit out of it (activity.js
    // groupChanges), so it is analyzed on its own, from bob's paragraph, instead of as part of maint's creation of the page.
    const editDate = await commitOld(maint, ctx.device('maint'), { [OWNED]: synced.replace(PARAGRAPH, 'bob 写的段落：返回值说明，maint 补充了错误码。') },
      'docs: maint edits bob\'s paragraph', STALE_MS + 5 * 60000);
    ctx.note(`edit commit dated ${editDate}`);
    await syncNow(maint); await syncNow(bob1);
    let edit = null, list = null;
    for (let i = 0; i < 30 && !edit; i++) {
      await notifyRefresh(bob1);
      list = await notifyList(bob1);
      edit = (list?.activity || []).find(row => row.kind === 'edit' && row.sender === 'maint' && (row.path === OWNED || row.change?.path === OWNED) && row.change);
      if (!edit) await sleep(2000);
    }
    // The 80 synthetic rows above are maint's edit rows of the same page too (without a change): the evidence lists only
    // the feed's own rows of the page.
    const synthetic = new Set(ids);
    const near = (list?.activity || []).filter(row => !synthetic.has(row.id) && (row.path === OWNED || row.change?.path === OWNED)).map(row => ({ kind: row.kind, reason: row.reason, sender: row.sender, change: Boolean(row.change) }));
    ctx.require(edit, `bob1 has no edit row for maint's change of bob's paragraph (feed ${JSON.stringify(list?.feed || list?.error || null)}; the feed's rows of the page ${JSON.stringify(near.slice(0, 5))})`);
    const renamed = await maint.eval(async (from, to) => { const file = window.app.vault.getAbstractFileByPath(from); if (!file) return false; await window.app.fileManager.renameFile(file, to); return true; }, OWNED, RENAMED);
    ctx.require(renamed, 'maint could not rename the page');
    await syncNow(maint); await syncNow(bob1); await sleep(3000);
    // Unread, so the click's read mark can be seen (an old row may count as read through the account's feed start).
    await bob1.eval(id => window.app.plugins.plugins['orbit-notify'].api.markRead([id], false), edit.id);
    await openInbox(bob1); await sleep(1500);
    const clicked = await bob1.eval(async id => {
      const view = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view;
      const row = [...(view?.containerEl.querySelectorAll('.orbit-notify-row') || [])].find(item => item.dataset.id === id);
      if (!row) return { error: 'row not drawn' };
      row.click(); await new Promise(r => setTimeout(r, 2500));
      return { active: window.app.workspace.getActiveFile()?.path || '', error: row.querySelector('.orbit-notify-row-error')?.textContent || '' };
    }, edit.id);
    ctx.check('the click opened the renamed note', clicked.active === RENAMED, clicked);
    const after = ((await notifyList(bob1))?.activity || []).find(row => row.id === edit.id);
    ctx.check('the row is read after the click', Boolean(after && (after.read === true || after.readAt)), after ? { read: after.read } : 'row missing');

    // ---------- Part A: "When you click a notification" set to a new tab ----------
    const tabsBefore = await mainTabs(bob1);
    const second = await bob1.eval(async id => {
      const plugin = window.app.plugins.plugins['orbit-notify'];
      plugin.saveDevice({ openIn: 'tab' }, { quiet: true }); plugin.setPaneOpen('activity', 'read', true); plugin.changed();
      await new Promise(r => setTimeout(r, 1500));
      const view = window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view;
      const row = [...(view?.containerEl.querySelectorAll('.orbit-notify-row') || [])].find(item => item.dataset.id === id);
      if (!row) return { error: 'row not drawn' };
      row.click(); await new Promise(r => setTimeout(r, 2500));
      plugin.saveDevice({ openIn: 'reuse' }, { quiet: true });
      return { ok: true };
    }, edit.id);
    const tabsAfter = await mainTabs(bob1);
    ctx.check('with openIn "tab" a row click opens a second tab', !second.error && tabsAfter.length === tabsBefore.length + 1 && tabsAfter.filter(path => path === RENAMED).length >= 2, { second, before: tabsBefore, after: tabsAfter });

    // ---------- Part B: the team activity board ----------
    // A visit now, so the board's range holds only what follows (the fixture's own commits are older).
    const visited = await bob1.eval(async () => { try { await window.app.plugins.plugins['orbit-notify'].markVisit(); return true; } catch (error) { return String(error?.message || error); } });
    ctx.require(visited === true, `bob1 could not record a visit: ${visited}`);
    await sleep(2000); await syncNow(bob1);
    await writeNote(maint, CREATED, '---\nadded: 2026-11-11\nupdated: 2026-11-11\nAuthor:\n  - maint\n---\n\n## 新页面\n\nmaint 新建的页面。\n');
    await writeNote(maint, EDITED, '---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - bob\n---\n\n## 渠道\n\n- 社区\n- 公众号\n- 播客（maint 补充）\n');
    await syncNow(maint);
    await writeNote(bob1, OWN, '---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - maint\n---\n\n- @maint：维护者\n- @bob：成员（bob 自己改的）\n');
    await syncNow(bob1); await syncNow(bob2);
    // bob1's sync waits while the board is used, so whatever it writes stays visible in the working tree.
    await pauseSync(bob1);
    const dirtyBefore = await dirty(ctx.device('bob1'));
    const board = await bob1.eval(async () => {
      const plugin = window.app.plugins.plugins['orbit-notify'];
      const data = await plugin.bulletinData('visit');
      const pages = data.items.filter(item => item.kind === 'page');
      await plugin.bodyChanged(pages.filter(item => item.check));
      const view = await plugin.openBulletin({ focus: true }); await new Promise(r => setTimeout(r, 3000));
      return { head: data.head, pages: pages.map(item => ({ login: item.login, path: item.path, action: item.action, body: item.body })), text: view?.containerEl?.innerText?.slice(0, 4000) || '' };
    });
    const byMaint = path => board.pages.find(item => item.login === 'maint' && item.path === path);
    ctx.check('the board lists the page maint created under maint', byMaint(CREATED)?.action === 'created', board.pages.filter(item => item.path === CREATED));
    ctx.check('the board lists the page maint edited under maint, as a body change', byMaint(EDITED)?.action === 'edited' && byMaint(EDITED)?.body !== false, board.pages.filter(item => item.path === EDITED));
    ctx.check('the board leaves out bob\'s own edit', !board.pages.some(item => item.login === 'bob'), board.pages.filter(item => item.login === 'bob'));
    ctx.check('the board tab shows both page names', board.text.includes('新页面') && board.text.includes('推广计划'), board.text.slice(0, 600));
    await ctx.shot(bob1, 'bulletin');
    const marked = await bob1.eval(async () => {
      const leaf = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0];
      const button = leaf?.view?.containerEl.querySelector('[data-action="seen"]');
      if (!button) return { error: 'no 全部标为已看 button' };
      button.click(); await new Promise(r => setTimeout(r, 2500));
      const store = window.app.plugins.plugins['orbit-notify'].store();
      return { head: store.get('visit:head'), at: store.get('visit:at'), text: leaf.view.containerEl.innerText.slice(0, 400) };
    });
    ctx.check('全部标为已看 wrote the visit marks', marked.head === board.head && Number.isSafeInteger(marked.at), marked);
    await sleep(2500); // the account state writes after its debounce
    const written = (await dirty(ctx.device('bob1'))).filter(path => !dirtyBefore.includes(path) && !/^Collaboration\/log\/diagnostics\//i.test(path));
    ctx.check('the board wrote no file other than bob1\'s Notify account state', written.every(path => /^Collaboration\/state\/accounts\/bob\/notify--[^/]+\.json$/i.test(path)), written);
    await resumeSync(bob1);
    await syncNow(bob1); await syncNow(bob2); await sleep(3000);
    const other = await bob2.eval(async () => {
      const plugin = window.app.plugins.plugins['orbit-notify'];
      try { const data = await plugin.bulletinData('visit'); return { items: data.items.map(item => ({ kind: item.kind, login: item.login, path: item.path || item.title })), head: plugin.store().get('visit:head') }; }
      catch (error) { return { error: String(error?.message || error) }; }
    });
    ctx.check('after one sync bob2\'s board shows nothing new', !other.error && other.items.length === 0, other);
    ctx.check('bob2 reads bob1\'s visit head', other.head === board.head, { bob2: other.head, bob1: board.head });
  },
};
