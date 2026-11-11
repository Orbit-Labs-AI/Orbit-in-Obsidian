// Orbit Notify on the TeamHub-shaped vault: rounds Feature 11 (0.1.0-dev.5) and Feature 12 (0.1.0-dev.6).
// Start: a normal start logs no notify.failed on any device (the first refresh waits for Identity's reminders).
// Part A: the Read pane draws 30 rows and more once its end comes into view; a click on an edit row whose note was
// renamed afterwards opens the renamed note and marks the row read; with "When you click a notification" set to a new
// tab, a row click opens a second tab.
// Part B, team activity (团队动态): after maint creates one page and edits another, bob1's board lists both under maint
// and not bob's own edit; 全部标为已看 on bob1 writes the visit marks, and after one sync bob2's board shows nothing new;
// the board writes no file other than bob1's Notify account-state file.
// Part C, the redesign on the UI kit: three days of activity by alice, carol and maint (Git commits dated over three
// days, page moves and deletions, a comment, a vote, a closed decision and a completed task), at least 40 rows. The feed
// is newest first across members; eight answer.md files in sibling folders are one row that unfolds to them; a page
// named index shows its folder; a moved page shows where it lives now and an archived page is absent; the comment, the
// vote and the completed task each say what happened and open their place (the page, the decision, the task); the member
// and type filters work and stay after the view is opened again; groups fold and stay folded. The view is photographed
// at 1,000 and 600 px, light and dark, and its grid is measured: one 36 px toolbar row, one time column edge, rows of at
// most two lines, no sideways overflow.
// Part D: after a change of properties only, the start check (would the board show a row?) agrees with the view, which
// shows its empty message when nothing is left.
// Part E, fixes after the documentation pass: 包括我自己的 adds the reader's own rows while members are chosen; a reload of
// Notify marks nothing as seen, and a real look still does; a deleted page is listed once, as its deletion; at a start
// only a failure that passes by itself retries quietly; in the inbox at 280 px no wrapped meta line starts with its
// separator dot, and a section ends where its rows end (no blank area below a vote's option buttons).
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { syncNow, commitOld, notifyList, notifyRefresh, openInbox, writeNote, readNote, pauseSync, resumeSync, git, diskPath, sleep } from '../lib.mjs';

const { STALE_MS } = createRequire(import.meta.url)('../../editing.js');

const OWNED = '产品与研发/示例项目/设计/接口设计.md', RENAMED = '产品与研发/示例项目/设计/接口设计（第二版）.md';
const CREATED = '产品与研发/示例项目/新页面.md', EDITED = '市场与增长/推广计划.md', OWN = '团队/分工.md';
const ROWS = 80;
const sha = text => createHash('sha256').update(text).digest('hex');
// Part C's pages. alice and carol exist only as Git authors (no device), maint is the maintainer's device.
const C = '产品与研发/动态测试', MEMBERS = ['alice', 'carol', 'maint'], DAY_MS = 86400000;
const EDIT = (login, day, i) => `${C}/${login}/编辑-${day}-${i}.md`, NEW = (login, day, i) => `${C}/${login}/新建-${day}-${i}.md`;
const MOVE_FROM = `${C}/草稿/待移动.md`, MOVE_TO = `${C}/定稿/已移动.md`, ARCHIVED = `${C}/草稿/待归档.md`, ARCHIVE_TO = `Archive/${ARCHIVED}`;
const GONE = [`${C}/旧/删除一.md`, `${C}/旧/删除二.md`], COMMENTED = `${C}/评论页.md`, DECIDED = `${C}/决策页.md`, GENERIC = '市场与增长/渠道调研/index.md';
const ANSWERS = Array.from({ length: 8 }, (_, i) => `${C}/raw-results/r1-00${i + 1}/answer.md`), IMAGES = [1, 2, 3].map(n => `Attachments/渠道/海报-${n}.png`);
const PASSAGE = '这里的口径需要统一。', COMMENT = '这里的口径要统一，按季度算。', TASK = '整理渠道调研的结论', VOTE = '渠道调研用哪一版？';
// A 1×1 PNG (one byte after its end tells the copies apart).
const PNG = n => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5f0000000049454e44ae426082', 'hex'), Buffer.from([n])]);
const page = (login, title, body) => `---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - ${login}\n---\n\n## ${title}\n\n${body}\n`;
const noreply = login => `${login}@users.noreply.github.com`;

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
// Writes files (text or bytes) into a device's clone and commits them as `login`, dated `at` (ms). Orbit Sync must be
// paused; its next cycle pushes the commit.
async function commitAs(device, login, at, files, message) {
  for (const [rel, content] of Object.entries(files)) { const file = diskPath(device, rel); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, content); }
  const date = new Date(at).toISOString();
  await git(device, ['add', '--', ...Object.keys(files)]);
  await git(device, ['commit', '-q', '-m', message, '--', ...Object.keys(files)],
    { GIT_AUTHOR_NAME: login, GIT_AUTHOR_EMAIL: noreply(login), GIT_COMMITTER_NAME: login, GIT_COMMITTER_EMAIL: noreply(login), GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
}
// Identity's (or another plugin's) request API on a device: { ok, value } or { ok: false, error }.
const request = (host, body, plugin = 'orbit-identity') => host.eval(async (body, plugin) => {
  try { return { ok: true, value: await window.app.plugins.plugins[plugin].api.request(body) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, body, plugin);
async function until(test, { tries = 40, wait = 1000 } = {}) {
  let last = null;
  for (let i = 0; i < tries; i++) { try { last = await test(); } catch (error) { last = { error: String(error?.message || error) }; } if (last && !last.error) return last; await sleep(wait); }
  return null;
}
// The team activity view on a device, read once it has drawn everything it has (scrolled to its end page by page):
// its top-level rows with their stable hooks, the groups and the active filter chips.
const board = host => host.eval(async () => {
  const view = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view;
  if (!view) return { error: 'no team activity view' };
  for (let i = 0; i < 60 && (!view.data || view.containerEl.querySelector('.orbit-notify-bulletin-loading')); i++) await new Promise(r => setTimeout(r, 250));
  for (let i = 0; i < 20 && view.queue && view.cursor < view.queue.length; i++) { view.contentEl.scrollTop = view.contentEl.scrollHeight; await new Promise(r => setTimeout(r, 500)); }
  view.contentEl.scrollTop = 0; await new Promise(r => setTimeout(r, 300));
  const text = (row, selector) => row.querySelector(selector)?.textContent || '';
  return {
    rows: [...view.containerEl.querySelectorAll('.orbit-notify-feed-row:not(.is-sub)')].map(row => ({ kind: row.dataset.kind, login: row.dataset.login, path: row.dataset.path || '', id: row.dataset.id || '',
      at: Number(row.dataset.at), text: text(row, '.orbit-notify-feed-title'), item: text(row, '.orbit-notify-feed-item'), detail: text(row, '.orbit-notify-feed-detail'), visible: row.getClientRects().length > 0 })),
    groups: [...view.containerEl.querySelectorAll('.orbit-notify-feed > .orbit-ui-group')].map(group => ({ key: group.dataset.key, open: group.classList.contains('is-open') })),
    chips: [...view.containerEl.querySelectorAll('.orbit-ui-filter-chip')].map(chip => chip.dataset.filter || ''), drawn: view.cursor, queued: view.queue?.length ?? -1,
    empty: Boolean(view.containerEl.querySelector('.orbit-notify-bulletin-end .orbit-ui-empty')),
  };
});
// Opens the view again (a new view: its filters and folds come from the device's state). It starts at "since your last
// visit", which closing the old tab just recorded (it was in front for more than five seconds), so `range` then picks
// another range through the range control's options (data-range).
const reopen = (host, range = '') => host.eval(async range => {
  const plugin = window.app.plugins.plugins['orbit-notify'];
  for (const leaf of window.app.workspace.getLeavesOfType('orbit-notify-bulletin')) leaf.detach();
  const view = await plugin.openBulletin({ focus: true });
  for (let i = 0; i < 60 && !view?.data; i++) await new Promise(r => setTimeout(r, 250));
  const chips = [...view.containerEl.querySelectorAll('.orbit-ui-filter-chip')].map(chip => chip.dataset.filter || '');
  if (!range) return { chips };
  view.containerEl.querySelector('.orbit-notify-bulletin-head [data-action="range"]').click(); await new Promise(r => setTimeout(r, 300));
  const options = [...document.querySelectorAll('.orbit-ui-popover .orbit-ui-pop-row[data-range]')].map(row => row.dataset.range);
  const option = document.querySelector(`.orbit-ui-popover .orbit-ui-pop-row[data-range="${range}"]`);
  if (!option) return { chips, options, error: `no range option ${range}` };
  option.click(); await new Promise(r => setTimeout(r, 300));
  return { chips, options, range: view.range };
}, range);
// Clicks a toolbar control of the view, then one row of the popover it opens (by its data-value), and closes it.
const pick = (host, action, value) => host.eval(async (action, value) => {
  const view = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view, button = view?.containerEl.querySelector(`.orbit-notify-bulletin-head [data-action="${action}"]`);
  if (!button) return { error: `no ${action} control` };
  button.click(); await new Promise(r => setTimeout(r, 300));
  const row = document.querySelector(`.orbit-ui-popover .orbit-ui-pop-row[data-value="${value}"]`);
  if (!row) { const rows = [...document.querySelectorAll('.orbit-ui-popover .orbit-ui-pop-row')].map(item => item.dataset.value); button.click(); return { error: `no ${value} in the ${action} popover`, rows }; }
  row.click(); await new Promise(r => setTimeout(r, 300));
  if (document.querySelector('.orbit-ui-popover')) button.click();
  await new Promise(r => setTimeout(r, 600));
  return { ok: true };
}, action, value);
// The window size that gives the view `width` CSS pixels (both sidebars folded).
async function boardWidth(host, width, height = 900) {
  const content = () => host.eval(() => window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view?.contentEl?.clientWidth || 0);
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + 100, height, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  const extra = await host.eval(() => window.innerWidth) - await content();
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: width + extra, height, deviceScaleFactor: 1, mobile: false });
  await sleep(600);
  return content();
}
// The grid as drawn: the toolbar's height and folded controls, the right edges of the visible time cells, the tallest
// row and any sideways overflow.
const grid = host => host.eval(() => {
  const view = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view, bar = view.containerEl.querySelector('.orbit-notify-bulletin-head > .orbit-ui-toolbar:not(.mod-sub)');
  const rows = [...view.containerEl.querySelectorAll('.orbit-notify-feed-row:not(.is-sub)')].filter(row => row.getClientRects().length && row.getBoundingClientRect().bottom > 0 && row.getBoundingClientRect().top < window.innerHeight);
  return { toolbar: Math.round(bar.getBoundingClientRect().height), folded: bar.querySelectorAll('.is-folded').length, rows: rows.length,
    timeEdges: [...new Set(rows.map(row => Math.round(row.querySelector('.orbit-notify-feed-time').getBoundingClientRect().right)))],
    folderEdges: [...new Set(rows.map(row => Math.round(row.querySelector('.orbit-notify-feed-folder').getBoundingClientRect().right)))],
    tallest: Math.max(0, ...rows.map(row => Math.round(row.getBoundingClientRect().height))), overflow: view.contentEl.scrollWidth - view.contentEl.clientWidth };
});
const theme = (host, dark) => host.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);

export default {
  name: 'notify', fixture: 'teamhub', title: 'Notify 0.1.0-dev.6: quiet start, paged panes, exact clicks, open-in setting, team activity on the UI kit', devices: ['maint', 'bob1', 'bob2'], timeout: 900000,
  async run(ctx) {
    const { maint, bob1, bob2 } = ctx.hosts;
    // ---------- Start: no notify.failed on a normal start ----------
    // The start is what the harness kept for each device, from its launch until its Notify got through the first cycle
    // (ctx.setup.<device>.start, complete while the ring held fewer than its 500 records). This scenario may run long
    // after the start, after scenarios that log Notify's warning on purpose: split-view turns Identity off on bob1, and
    // Notify then rightly reports that it cannot work without Identity.
    const started = await until(async () => {
      const states = await Promise.all([maint, bob1, bob2].map(host => host.eval(() => Boolean(window.app.plugins.plugins['orbit-notify']?.cycled))));
      return states.every(Boolean) ? { states } : null;
    }, { tries: 90, wait: 1000 });
    const start = ['maint', 'bob1', 'bob2'].map(name => ctx.setup?.[name]?.start || null);
    const failures = start.map(entry => (entry?.records || []).filter(record => record.plugin === 'orbit-notify' && record.event === 'notify.failed').map(record => record.data?.error || ''));
    ctx.check('every device finished a Notify cycle and logged no notify.failed on start', Boolean(started) && start.every(entry => entry?.notify === 'cycled' && entry.ring < 500) && failures.every(list => !list.length),
      { started, start: start.map(entry => entry && { notify: entry.notify, ring: entry.ring, warnings: entry.records.length }), failures });
    // For the record: the warnings logged after the start, with their times (none when this scenario runs first).
    const since = Math.min(...start.map(entry => entry?.at || Date.now()));
    const afterStart = await Promise.all([maint, bob1, bob2].map(host => host.eval(since => (window.app.orbitDiagnostics?.recent?.(500) || [])
      .filter(record => record.plugin === 'orbit-notify' && record.event === 'notify.failed' && Date.parse(record.ts) > since).map(record => `${record.ts} ${record.data?.error || ''}`), since)));
    if (afterStart.some(list => list.length)) ctx.note(`notify.failed after the start (maint, bob1, bob2): ${JSON.stringify(afterStart)}`);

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
    const inboxRows = await bob1.eval(() => [...document.querySelectorAll('.workspace-leaf-content[data-type="orbit-notify-inbox"] .orbit-notify-pane[data-pane="read"] .orbit-notify-row')].slice(0, 5).map(row => row.dataset.kind || ''));
    const header = await bob1.eval(() => { const root = document.querySelector('.workspace-leaf-content[data-type="orbit-notify-inbox"]'), bar = root?.querySelector('.orbit-notify-header > .orbit-ui-toolbar');
      return { toolbar: Math.round(bar?.getBoundingClientRect().height || 0), tabs: [...(root?.querySelectorAll('.orbit-ui-segmented button[data-tab]') || [])].map(button => button.dataset.tab), actions: bar?.querySelectorAll('.orbit-ui-icon-btn').length || 0 }; });
    ctx.check('the inbox header is one kit toolbar row with the 动态 and 待办 switch, and its rows carry data-kind', header.toolbar === 36 && header.tabs.join() === 'activity,todo' && header.actions >= 4 && inboxRows.length > 0 && inboxRows.every(kind => kind === 'edit'), { header, inboxRows });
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
    const read = await bob1.eval(async () => {
      const plugin = window.app.plugins.plugins['orbit-notify'];
      const data = await plugin.bulletinData('visit'), pages = data.events.filter(item => ['created', 'edited'].includes(item.type)), checks = new Map();
      await plugin.checkBulletinRows(plugin.bulletinPending(pages, checks), checks);
      await plugin.openBulletin({ focus: true });
      return { head: data.head, pages: pages.map(item => ({ login: item.login, path: item.path, type: item.type, shown: Boolean(plugin.settleBulletinRow(item, checks)) })) };
    });
    const drawn = await board(bob1);
    const byMaint = path => read.pages.find(item => item.login === 'maint' && item.path === path);
    ctx.check('the board lists the page maint created under maint', byMaint(CREATED)?.type === 'created' && drawn.rows?.some(row => row.login === 'maint' && row.path === CREATED && row.kind === 'created'), read.pages.filter(item => item.path === CREATED));
    ctx.check('the board lists the page maint edited under maint, as a body change', byMaint(EDITED)?.type === 'edited' && byMaint(EDITED)?.shown && drawn.rows?.some(row => row.path === EDITED && row.kind === 'edited'), read.pages.filter(item => item.path === EDITED));
    ctx.check('the board leaves out bob\'s own edit', !drawn.rows?.some(row => row.login === 'bob'), drawn.rows?.filter(row => row.login === 'bob'));
    ctx.check('the board tab shows both page names', drawn.rows?.some(row => row.item.includes('新页面')) && drawn.rows?.some(row => row.item.includes('推广计划')), drawn.rows?.map(row => row.item));
    await ctx.shot(bob1, 'bulletin');
    const marked = await bob1.eval(async () => {
      const leaf = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0];
      const button = leaf?.view?.containerEl.querySelector('[data-action="seen"]');
      if (!button) return { error: 'no 全部标为已看 button' };
      button.click(); await new Promise(r => setTimeout(r, 2500));
      const store = window.app.plugins.plugins['orbit-notify'].store();
      return { head: store.get('visit:head'), at: store.get('visit:at'), empty: Boolean(leaf.view.containerEl.querySelector('.orbit-ui-empty')) };
    });
    ctx.check('全部标为已看 wrote the visit marks and the view says nothing is new', marked.head === read.head && Number.isSafeInteger(marked.at) && marked.empty, marked);
    await sleep(2500); // the account state writes after its debounce
    const written = (await dirty(ctx.device('bob1'))).filter(path => !dirtyBefore.includes(path) && !/^Collaboration\/log\/diagnostics\//i.test(path));
    ctx.check('the board wrote no file other than bob1\'s Notify account state', written.every(path => /^Collaboration\/state\/accounts\/bob\/notify--[^/]+\.json$/i.test(path)), written);
    await resumeSync(bob1);
    await syncNow(bob1); await syncNow(bob2); await sleep(3000);
    const other = await bob2.eval(async () => {
      const plugin = window.app.plugins.plugins['orbit-notify'];
      try { const data = await plugin.bulletinData('visit'); return { events: data.events.filter(item => item.login !== data.actor).map(item => ({ type: item.type, login: item.login, path: item.path || item.title })), head: plugin.store().get('visit:head') }; }
      catch (error) { return { error: String(error?.message || error) }; }
    });
    ctx.check('after one sync bob2\'s board shows nothing new', !other.error && other.events.length === 0, other);
    ctx.check('bob2 reads bob1\'s visit head', other.head === read.head, { bob2: other.head, bob1: read.head });

    // ---------- Part C: three days of activity by three members ----------
    const device = ctx.device('maint'), midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const dayAt = (daysAgo, hour, minute = 0) => midnight.getTime() - daysAgo * DAY_MS + (hour * 60 + minute) * 60000;
    const minutesAgo = minutes => Date.now() - minutes * 60000;
    // 1. The pages the range edits, committed by maint before bob1's next visit.
    await pauseSync(maint);
    const seed = { [ARCHIVED]: page('alice', '待归档', '草稿。'), [GONE[0]]: page('maint', '删除一', '旧内容一。'), [GONE[1]]: page('maint', '删除二', '旧内容二。'),
      [COMMENTED]: page('maint', '评论页', `第一段。${PASSAGE}\n\n第二段。`), [DECIDED]: page('maint', '决策页', '第一段。\n\n## 待决定\n') };
    for (const login of MEMBERS) for (const day of [2, 1, 0]) for (const i of [1, 2]) seed[EDIT(login, day, i)] = page(login, `编辑 ${day}-${i}`, '初始内容。');
    await commitAs(device, 'maint', dayAt(3, 9), seed, 'docs: pages for team activity');
    await resumeSync(maint);
    await syncNow(maint); await syncNow(bob1); await syncNow(bob2);
    const visit = await bob1.eval(async () => { try { await window.app.plugins.plugins['orbit-notify'].markVisit(); return true; } catch (error) { return String(error?.message || error); } });
    ctx.require(visit === true, `bob1 could not record its visit before part C: ${visit}`);
    // 2. Git activity, dated over three days in commit order: alice's eight answer.md files in sibling folders (one
    //    commit), carol's page named index, alice's draft that maint moves later and the one maint archives, carol's three
    //    images, and two new pages and two edits a day by each member.
    await pauseSync(maint);
    const daily = async (day, hour) => {
      for (const [n, login] of MEMBERS.entries()) {
        const created = day ? dayAt(day, hour, n * 20) : minutesAgo(100 - n * 20), edited = day ? dayAt(day, hour + 3, n * 20) : minutesAgo(90 - n * 20);
        await commitAs(device, login, created, { [NEW(login, day, 1)]: page(login, `新建 ${day}-1`, `${login} 新建的页面。`), [NEW(login, day, 2)]: page(login, `新建 ${day}-2`, `${login} 的第二个页面。`) }, `docs: ${login}'s pages`);
        const edits = {};
        for (const i of [1, 2]) edits[EDIT(login, day, i)] = page(login, `编辑 ${day}-${i}`, `初始内容。\n\n${login} 补充了第 ${i} 条结论。`);
        await commitAs(device, login, edited, edits, `docs: ${login}'s edits`);
      }
    };
    await commitAs(device, 'alice', dayAt(2, 10), Object.fromEntries(ANSWERS.map((path, i) => [path, `# answer\n\n第 ${i + 1} 组原始结果。\n`])), 'research: raw results');
    await commitAs(device, 'carol', dayAt(2, 10, 30), { [GENERIC]: page('carol', '渠道调研', '渠道调研的入口页。') }, 'docs: channel research index');
    await daily(2, 11);
    await commitAs(device, 'alice', dayAt(1, 9, 30), { [MOVE_FROM]: page('alice', '待移动', '移动前的草稿。') }, 'docs: a draft to move');
    await commitAs(device, 'alice', dayAt(1, 9, 40), { [ARCHIVED]: page('alice', '待归档', '草稿，后来归档。') }, 'docs: a draft to archive');
    await commitAs(device, 'carol', dayAt(1, 10), Object.fromEntries(IMAGES.map((path, i) => [path, PNG(i)])), 'assets: channel images');
    await daily(1, 11);
    await daily(0, 0);
    await resumeSync(maint);
    await syncNow(maint);
    // 3. maint today: moves one draft, archives the other, deletes two pages (Obsidian's own file operations).
    const moved = await maint.eval(async (from, to, archived, archiveTo, gone) => {
      const vault = window.app.vault, folder = async path => { const parent = path.slice(0, path.lastIndexOf('/')); if (parent && !vault.getAbstractFileByPath(parent)) await vault.createFolder(parent).catch(() => {}); };
      for (let i = 0; i < 20 && ![from, archived, ...gone].every(path => vault.getAbstractFileByPath(path)); i++) await new Promise(r => setTimeout(r, 250));
      await folder(to); await window.app.fileManager.renameFile(vault.getAbstractFileByPath(from), to);
      await folder(archiveTo); await window.app.fileManager.renameFile(vault.getAbstractFileByPath(archived), archiveTo);
      for (const path of gone) await vault.delete(vault.getAbstractFileByPath(path));
      return [to, archiveTo].every(path => vault.getAbstractFileByPath(path)) && !gone.some(path => vault.getAbstractFileByPath(path));
    }, MOVE_FROM, MOVE_TO, ARCHIVED, ARCHIVE_TO, GONE);
    ctx.require(moved, 'maint could not move, archive and delete the pages');
    await syncNow(maint);
    // 4. maint's records today: a comment on a page, a decision with maint's vote, closed with its result, a completed task.
    const comment = await maint.eval(async (path, passage, text) => {
      const api = window.app.plugins.plugins['orbit-identity'].api, comments = api.comments;
      if (!comments) return { error: 'no comments service' };
      for (let i = 0; i < 20 && !comments.document(path); i++) { await comments.refresh({ scan: true }); await new Promise(r => setTimeout(r, 500)); }
      const doc = comments.document(path), raw = await window.app.vault.read(window.app.vault.getAbstractFileByPath(path)), from = raw.indexOf(passage);
      if (!doc || from < 0) return { error: 'the page is not ready for comments' };
      const anchor = await comments.capture({ path, expectedHash: doc.documentHash, from, to: from + passage.length });
      return { id: (await comments.add({ topicKind: 'document', text, anchor, expectedSourceHash: doc.documentHash })).id };
    }, COMMENTED, PASSAGE, COMMENT);
    ctx.require(comment?.id, `maint could not comment: ${JSON.stringify(comment)}`);
    const created = await request(maint, { operation: 'decision.create', values: { title: VOTE, options: ['第一版', '第二版'], allowOther: false }, insert: { path: DECIDED, heading: '待决定' } }, 'orbit-decisions');
    const decisionId = created.value?.decision?.id || created.value?.decision || created.value?.id;
    ctx.require(created.ok && decisionId, `maint could not create the decision: ${created.error || JSON.stringify(created.value)?.slice(0, 200)}`);
    await maint.eval(async id => { await window.app.plugins.plugins['orbit-decisions'].api.vote(id, ['option-2']); return true; }, decisionId);
    const heads = await maint.eval(id => window.app.plugins.plugins['orbit-identity'].api.get('decision', id)?.heads || [], decisionId);
    const concluded = await request(maint, { operation: 'decision.conclude', id: decisionId, outcome: 'option-2', expectedHeads: heads }, 'orbit-decisions');
    ctx.require(concluded.ok, `maint could not close the decision: ${concluded.error}`);
    const task = await request(maint, { operation: 'task.create', values: { title: TASK, assignees: ['maint'] } });
    ctx.require(task.ok && task.value?.id, `maint could not create the task: ${task.error}`);
    const taskHeads = await maint.eval(id => window.app.plugins.plugins['orbit-identity'].api.get('task', id)?.heads || [], task.value.id);
    const done = await request(maint, { operation: 'task.update', id: task.value.id, patch: { status: 'done' }, expectedHeads: taskHeads });
    ctx.require(done.ok, `maint could not complete the task: ${done.error}`);
    await syncNow(maint); await syncNow(maint);
    // 5. bob1 receives everything; its Identity knows the records.
    const arrived = await until(async () => {
      await syncNow(bob1);
      return bob1.eval((comment, decision, task) => {
        const api = window.app.plugins.plugins['orbit-identity'].api;
        return api.get('comment', comment) && api.get('decision', decision)?.values?.status === 'closed' && api.get('task', task)?.values?.status === 'done' ? { ok: true } : null;
      }, comment.id, decisionId, task.value.id);
    }, { tries: 30, wait: 2000 });
    ctx.require(arrived, 'bob1 did not receive maint\'s comment, decision and task');
    await bob1.eval(async () => { window.app.workspace.leftSplit?.collapse?.(); window.app.workspace.rightSplit?.collapse?.(); await window.app.plugins.plugins['orbit-notify'].openBulletin({ focus: true }); return true; });
    const feed = await board(bob1);
    ctx.require(feed.rows, `bob1 shows no team activity: ${feed.error}`);
    ctx.note(`part C: ${feed.rows.length} rows (${[...new Set(feed.rows.map(row => row.kind))].join(', ')}), ${feed.groups.length} groups`);
    ctx.check('the feed holds at least 40 rows over three days from alice, carol and maint', feed.rows.length >= 40 && feed.groups.length >= 3 && ['alice', 'carol', 'maint'].every(login => feed.rows.some(row => row.login === login)),
      { rows: feed.rows.length, groups: feed.groups, logins: [...new Set(feed.rows.map(row => row.login))] });
    const order = feed.rows.map(row => row.at);
    ctx.check('the feed is newest first across members', order.every((at, index) => !index || order[index - 1] >= at), feed.rows.slice(0, 8).map(row => [row.login, row.kind, new Date(row.at).toISOString()]));
    const answers = feed.rows.filter(row => row.path.endsWith('/answer.md')), bulk = feed.rows.filter(row => row.kind === 'files' && row.login === 'alice');
    ctx.check('eight answer.md files in sibling folders are one row', bulk.length === 1 && /8/.test(bulk[0].text) && !answers.length, { bulk, answers: answers.length });
    const unfolded = await bob1.eval(async () => {
      const view = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view, row = view.containerEl.querySelector('.orbit-notify-feed-row[data-kind="files"][data-login="alice"]');
      row.click(); await new Promise(r => setTimeout(r, 500));
      const files = [...(row.nextElementSibling?.querySelectorAll('.orbit-notify-feed-row.is-sub') || [])].map(sub => sub.querySelector('.orbit-notify-feed-item')?.textContent || '');
      row.click(); await new Promise(r => setTimeout(r, 300));
      return files;
    });
    ctx.check('the row unfolds to its eight files, each with its folder', unfolded.length === 8 && unfolded.every(name => /r1-00\d \/ answer$/.test(name)), unfolded);
    const generic = feed.rows.find(row => row.path === GENERIC);
    ctx.check('a page named index shows its folder', generic?.item === '渠道调研 / index', generic);
    ctx.check('a moved page shows where it lives now, and the archived page is absent', feed.rows.some(row => row.path === MOVE_TO && row.login === 'alice') && !feed.rows.some(row => row.path === MOVE_FROM || row.path.includes('待归档')),
      feed.rows.filter(row => row.path.includes('草稿') || row.path.includes('定稿')));
    const deletion = feed.rows.find(row => row.kind === 'deleted' && row.login === 'maint'), images = feed.rows.find(row => row.kind === 'attachment' && row.login === 'carol');
    ctx.check('maint\'s two deletions are one row, carol\'s three images are one row', /2/.test(deletion?.text || '') && /3/.test(images?.text || ''), { deletion, images });
    const actions = await bob1.eval(() => { const rows = [...document.querySelectorAll('.workspace-leaf.mod-active .orbit-notify-feed-row[data-kind="edited"]')];
      return { edited: rows.length, changes: rows.filter(row => row.querySelector('[data-action="changes"]')).length }; });
    ctx.check('every edited page row keeps 查看改动', actions.edited > 0 && actions.changes === actions.edited, actions);
    const said = kind => feed.rows.find(row => row.kind === kind && row.login === 'maint');
    const thread = said('thread'), voted = said('vote'), finished = said('completed');
    ctx.check('the comment, the vote and the completed task each say what happened', thread?.path === COMMENTED && thread.detail.includes(COMMENT) && thread.text.includes('评论了')
      && voted?.id === decisionId && voted.text.includes('「第二版」') && voted.text.includes(VOTE) && finished?.id === task.value.id && finished.text.includes('完成了任务') && finished.text.includes(TASK), { thread, voted, finished });
    // 6. Screenshots at 1,000 and 600 px in the light and the dark theme, and the grid measured in each.
    await bob1.eval(() => { window.app.workspace.leftSplit?.collapse?.(); window.app.workspace.rightSplit?.collapse?.(); return true; });
    const darkBefore = await bob1.eval(() => document.body.classList.contains('theme-dark'));
    try {
      for (const dark of [false, true]) {
        await theme(bob1, dark);
        for (const width of [1000, 600]) {
          const got = await boardWidth(bob1, width);
          // The pointer rests on the toolbar's empty middle, away from rows, tabs and tooltips; nothing keeps focus.
          const rest = await bob1.eval(() => { document.activeElement?.blur?.(); const box = document.querySelector('.workspace-leaf.mod-active .orbit-notify-bulletin-head .orbit-ui-spacer')?.getBoundingClientRect(); return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) } : { x: 4, y: 300 }; });
          await bob1.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...rest, button: 'none', clickCount: 0 }).catch(() => {});
          await sleep(400);
          const measured = await grid(bob1);
          ctx.check(`${dark ? 'dark' : 'light'} at ${width} px: one 36 px toolbar row, one time column, one folder column, rows of at most two lines, no sideways overflow`,
            measured.toolbar === 36 && measured.timeEdges.length === 1 && measured.folderEdges.length === 1 && measured.tallest <= 56 && measured.overflow <= 0 && measured.rows >= 8, { width: got, ...measured });
          await ctx.shot(bob1, `activity-${dark ? 'dark' : 'light'}-${width}`);
          if (!dark && width === 1000) {
            await bob1.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view; view.contentEl.scrollTop = 900; return true; });
            await sleep(500); await ctx.shot(bob1, 'activity-light-1000-older');
            await bob1.eval(() => { const view = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view; view.contentEl.scrollTop = 0; view.containerEl.querySelector('[data-action="members"]').click(); return true; });
            await sleep(500); await ctx.shot(bob1, 'activity-members-popover');
            await bob1.eval(() => { window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view.containerEl.querySelector('[data-action="members"]').click(); document.activeElement?.blur?.(); return true; });
            await sleep(300);
          }
        }
      }
    } finally {
      await theme(bob1, darkBefore);
      await bob1.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await sleep(500);
    }
    // Each opens its place: the comment its page (Orbit Comments reveals the thread there); the vote the decision and
    // the task the task dialog, through Notify's own openDecision and openTask, whose calls are recorded here instead of
    // opening the two dialogs (the sweep scenario opens and measures both).
    const opened = await bob1.eval(async (decision, task, page) => {
      const plugin = window.app.plugins.plugins['orbit-notify'], view = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view, calls = [];
      plugin.openDecision = async (...args) => { calls.push(['decision', ...args]); }; plugin.openTask = async (...args) => { calls.push(['task', ...args]); };
      const click = async selector => { const row = view.containerEl.querySelector(selector); if (!row) return false; row.click(); await new Promise(r => setTimeout(r, 2000)); return true; };
      try {
        const out = { vote: await click(`.orbit-notify-feed-row[data-kind="vote"][data-id="${decision}"]`), completed: await click(`.orbit-notify-feed-row[data-kind="completed"][data-id="${task}"]`) };
        out.page = await click(`.orbit-notify-feed-row[data-path="${page}"]`); out.pageActive = window.app.workspace.getActiveFile()?.path || '';
        out.thread = await click('.orbit-notify-feed-row[data-kind="thread"]');
        return { ...out, calls, active: window.app.workspace.getActiveFile()?.path || '' };
      } finally { delete plugin.openDecision; delete plugin.openTask; await plugin.openBulletin({ focus: true }); }
    }, decisionId, task.value.id, GENERIC);
    ctx.check('the vote opens its decision, the task its dialog, a page row its page and the comment its page', opened.calls.some(call => call[0] === 'decision' && call[1] === decisionId) && opened.calls.some(call => call[0] === 'task' && call[1] === task.value.id) && opened.pageActive === GENERIC && opened.active === COMMENTED, opened);
    // Orbit Comments keeps the revealed thread's card open; Escape closes it.
    await bob1.key('Escape', 'Escape', 27); await sleep(300);
    // 7. The member filter and the type filter, also after the view is opened again; a group folds and stays folded.
    const memberPick = await pick(bob1, 'members', 'alice');
    let filtered = await board(bob1);
    const onlyAlice = rows => rows?.length > 0 && rows.every(row => row.login === 'alice');
    let reopened = await reopen(bob1, 'week');
    let again = await board(bob1);
    ctx.check('the range control offers since your last visit, today, 7 and 30 days', reopened.options?.join() === 'visit,today,week,month', reopened.options);
    ctx.check('the member filter shows only alice\'s rows and stays after the view is opened again', memberPick.ok && onlyAlice(filtered.rows) && filtered.chips.includes('members') && reopened.chips?.includes('members') && reopened.range === 'week' && onlyAlice(again.rows),
      { memberPick, filtered: filtered.rows?.length, logins: [...new Set(filtered.rows?.map(row => row.login) || [])], reopened, again: [...new Set(again.rows?.map(row => row.login) || [])] });
    await bob1.eval(() => { window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view.containerEl.querySelector('[data-action="clear"]')?.click(); return true; });
    await sleep(800);
    const typePicks = [await pick(bob1, 'types', 'edited'), await pick(bob1, 'types', 'created')];
    filtered = await board(bob1);
    const noPages = rows => rows?.length > 0 && !rows.some(row => ['edited', 'created', 'files'].includes(row.kind));
    reopened = await reopen(bob1, 'week');
    again = await board(bob1);
    ctx.check('the type filter leaves out new pages and edits and stays after the view is opened again', typePicks.every(item => item.ok) && noPages(filtered.rows) && filtered.chips.includes('types') && reopened.chips?.includes('types') && noPages(again.rows),
      { typePicks, kinds: [...new Set(filtered.rows?.map(row => row.kind) || [])], reopened, again: [...new Set(again.rows?.map(row => row.kind) || [])] });
    await bob1.eval(() => { window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view.containerEl.querySelector('[data-action="clear"]')?.click(); return true; });
    await sleep(800);
    const fold = await bob1.eval(async () => {
      const view = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view, group = view.containerEl.querySelector('.orbit-notify-feed > .orbit-ui-group');
      if (!group) return { error: 'no group' };
      group.querySelector('.orbit-ui-group-toggle').click(); await new Promise(r => setTimeout(r, 500));
      return { key: group.dataset.key, height: group.querySelector('.orbit-ui-group-body').getBoundingClientRect().height, open: group.classList.contains('is-open') };
    });
    await reopen(bob1, 'week');
    again = await board(bob1);
    const kept = again.groups?.find(group => group.key === fold.key);
    ctx.check('a group folds to its header and stays folded after the view is opened again', fold.height === 0 && !fold.open && kept && !kept.open, { fold, kept });
    await bob1.eval(key => { const group = window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view.containerEl.querySelector(`.orbit-ui-group[data-key="${key}"] .orbit-ui-group-toggle`); group?.click(); return true; }, fold.key);
    await sleep(500);

    // ---------- Part D: a change of properties only ----------
    await bob1.eval(async () => { await window.app.plugins.plugins['orbit-notify'].markVisit(); return true; });
    await sleep(1500);
    const touched = EDIT('maint', 0, 1), text = await readNote(maint, touched);
    await pauseSync(maint);
    await commitAs(device, 'maint', Date.now() - 60000, { [touched]: text.replace(/^updated: .*$/m, 'updated: 2026-11-12') }, 'docs: properties only');
    await resumeSync(maint);
    await syncNow(maint); await syncNow(bob1); await sleep(2000);
    const quiet = await bob1.eval(async path => {
      const plugin = window.app.plugins.plugins['orbit-notify'], data = await plugin.bulletinData('visit');
      return { events: data.events.filter(item => item.login !== data.actor).map(item => ({ type: item.type, login: item.login, path: item.path || '' })), shows: await plugin.bulletinShows(data), touched: data.events.some(item => item.path === path) };
    }, touched);
    await reopen(bob1);
    const last = await board(bob1);
    ctx.check('after a change of properties only, the page has no row, and the start check agrees with the view (empty message when nothing is left)',
      quiet.touched && !last.rows?.some(row => row.path === touched) && quiet.shows === (last.rows?.length > 0) && (last.rows?.length > 0 || last.empty), { quiet, rows: last.rows?.map(row => [row.kind, row.login, row.path]), empty: last.empty });
    await bob1.eval(() => { window.app.workspace.rightSplit?.expand?.(); window.app.workspace.leftSplit?.expand?.(); return true; });

    // ---------- Part E: fixes after the documentation pass ----------
    // E1. With 包括我自己的 on, the last 7 days list bob's own rows (Part A's paragraph, Part B's edit). bob's paragraph is in
    // the page maint renamed afterwards: its row still says what bob added (his commit is read at the path it had then).
    // The switch also adds them while members are chosen: with alice chosen, alice's rows and bob's, no one else's.
    await reopen(bob1, 'week');
    const ownPick = await pick(bob1, 'members', 'own');
    const mine = await board(bob1), paragraphRow = (mine.rows || []).find(row => row.login === 'bob' && row.path === RENAMED);
    ctx.check('bob\'s row of the page renamed after his edit says what he added', ownPick.ok && paragraphRow?.kind === 'edited' && paragraphRow.detail.includes('返回值说明'),
      { ownPick, row: paragraphRow || null, bob: (mine.rows || []).filter(row => row.login === 'bob').map(row => [row.kind, row.path, row.text, row.detail]) });
    // Identity wrote each member folder's marker (orbit-member-folder.json) from its member's device: Orbit's own file,
    // which is no one's attachment.
    const markers = (mine.rows || []).filter(row => row.kind === 'attachment' && row.text.includes('orbit-member-folder.json'));
    ctx.check('a member folder\'s marker file is no one\'s attachment', mine.rows?.length > 0 && !markers.length, markers.map(row => [row.login, row.text]));
    const alicePick = await pick(bob1, 'members', 'alice');
    const withOwn = await board(bob1), ownLogins = [...new Set((withOwn.rows || []).map(row => row.login))].sort();
    ctx.check('with alice chosen, 包括我自己的 adds bob\'s own rows and no one else\'s', ownPick.ok && alicePick.ok && ownLogins.join() === 'alice,bob' && withOwn.chips?.includes('members'),
      { alicePick, logins: ownLogins, chips: withOwn.chips, bob: (withOwn.rows || []).filter(row => row.login === 'bob').map(row => [row.kind, row.path]) });
    await bob1.eval(() => { window.app.workspace.getLeavesOfType('orbit-notify-bulletin')[0]?.view.containerEl.querySelector('[data-action="clear"]')?.click(); return true; });
    await sleep(800);
    // E2. A reload of Notify marks nothing as seen, also after the board was the active tab on 自上次查看 for longer than a
    // visit needs: the old view closes while the plugin unloads (unloading set) and asks for no visit, the visit marks stay,
    // and the reloaded Notify gets through its first cycle without notify.failed.
    const reload = await bob1.eval(async () => {
      const plugins = window.app.plugins, old = plugins.plugins['orbit-notify'], wait = ms => new Promise(r => setTimeout(r, ms));
      for (const leaf of window.app.workspace.getLeavesOfType('orbit-notify-bulletin')) leaf.detach();
      const view = await old.openBulletin({ focus: true });
      for (let i = 0; i < 40 && !view?.data; i++) await wait(250);
      await wait(6000);
      const store = old.store(), before = { head: store.get('visit:head'), at: store.get('visit:at') };
      const seen = { range: view.range, shownHead: Boolean(view.shownHead), activeMs: view.activeMs + (view.activeSince ? Date.now() - view.activeSince : 0) };
      const calls = [], closes = [], markVisit = old.markVisit, onClose = view.onClose, started = Date.now();
      old.markVisit = async function (...args) {
        const call = { active: this.active, unloading: this.unloading === true }; calls.push(call);
        try { return await markVisit.apply(this, args); } catch (error) { call.error = `${error?.name}: ${error?.message}`; throw error; }
      };
      view.onClose = async function (...args) { closes.push({ active: old.active, unloading: old.unloading === true }); return onClose.apply(this, args); };
      await plugins.disablePlugin('orbit-notify');
      await wait(500);
      await plugins.enablePlugin('orbit-notify');
      const fresh = plugins.plugins['orbit-notify'];
      for (let i = 0; i < 80 && !fresh?.cycled; i++) await wait(250);
      await wait(1500);
      const after = { head: fresh?.store?.().get('visit:head'), at: fresh?.store?.().get('visit:at') };
      const failed = (window.app.orbitDiagnostics?.recent?.(500) || []).filter(record => record.plugin === 'orbit-notify' && record.event === 'notify.failed' && Date.parse(record.ts) >= started).map(record => record.data?.error || '');
      return { seen, before, after, calls, closes, cycled: Boolean(fresh?.cycled), failed };
    });
    ctx.check('a reload of Notify asks for no visit and leaves the visit marks as they were', reload.seen.range === 'visit' && reload.seen.shownHead && reload.seen.activeMs >= 5000 && reload.closes.length > 0 && reload.closes.every(close => close.unloading)
      && !reload.calls.length && reload.after.head === reload.before.head && reload.after.at === reload.before.at && reload.cycled && !reload.failed.length, reload);
    // E3. The member's own close of the board after a real look still records the visit (the rule kept from 0.1.0-dev.5).
    const looked = await bob1.eval(async () => {
      const plugin = window.app.plugins.plugins['orbit-notify'], wait = ms => new Promise(r => setTimeout(r, ms));
      for (const leaf of window.app.workspace.getLeavesOfType('orbit-notify-bulletin')) leaf.detach();
      const view = await plugin.openBulletin({ focus: true });
      for (let i = 0; i < 40 && !view?.data; i++) await wait(250);
      await wait(6000);
      const before = plugin.store().get('visit:at');
      view.leaf.detach();
      await wait(1500);
      return { range: view.range, before, after: plugin.store().get('visit:at') };
    });
    ctx.check('closing the board after six seconds in front records the visit', looked.range === 'visit' && Number(looked.after) > Number(looked.before || 0), looked);
    // E4. A deleted page is listed once, as its deletion, never as an edit: alice edits two pages and deletes one of them;
    // maint deletes the other in Obsidian. bob1's board since the visit just recorded lists each page once, as deleted.
    const P = EDIT('carol', 2, 1), Q = EDIT('alice', 2, 2);
    const [pText, qText] = [await readNote(maint, P), await readNote(maint, Q)];
    ctx.require(typeof pText === 'string' && typeof qText === 'string', 'maint cannot read the two pages to edit');
    await pauseSync(maint);
    await commitAs(device, 'alice', Date.now() - 120000, { [P]: `${pText.replace(/\n*$/, '\n')}\nalice 补充的一句。\n`, [Q]: `${qText.replace(/\n*$/, '\n')}\nalice 补充的另一句。\n` }, 'docs: alice edits two pages');
    const removed = new Date(Date.now() - 60000).toISOString();
    await git(device, ['rm', '-q', '--', Q]);
    await git(device, ['commit', '-q', '-m', 'docs: alice deletes her page', '--', Q],
      { GIT_AUTHOR_NAME: 'alice', GIT_AUTHOR_EMAIL: noreply('alice'), GIT_COMMITTER_NAME: 'alice', GIT_COMMITTER_EMAIL: noreply('alice'), GIT_AUTHOR_DATE: removed, GIT_COMMITTER_DATE: removed });
    await resumeSync(maint);
    await syncNow(maint);
    const dropped = await maint.eval(async path => {
      for (let i = 0; i < 20 && !window.app.vault.getAbstractFileByPath(path); i++) await new Promise(r => setTimeout(r, 250));
      const file = window.app.vault.getAbstractFileByPath(path); if (!file) return false;
      await window.app.vault.delete(file); return !window.app.vault.getAbstractFileByPath(path);
    }, P);
    ctx.require(dropped, 'maint could not delete the page alice edited');
    await syncNow(maint); await syncNow(bob1); await sleep(2000);
    await reopen(bob1);
    const gone = await board(bob1);
    const rowsOf = path => (gone.rows || []).filter(row => row.path === path).map(row => [row.kind, row.login]);
    ctx.check('a deleted page is listed once, as its deletion: maint\'s of the page alice edited, alice\'s of the page she edited and deleted',
      JSON.stringify(rowsOf(P)) === JSON.stringify([['deleted', 'maint']]) && JSON.stringify(rowsOf(Q)) === JSON.stringify([['deleted', 'alice']]), { P: rowsOf(P), Q: rowsOf(Q), rows: gone.rows?.map(row => [row.kind, row.login, row.path]) });
    // E5. At a start, only a failure that passes by itself (Identity, its actor or its reminders not ready yet) retries
    // quietly; any other failure is logged at once. Checked on bob1's running Notify with its start window opened again
    // and its logger's warnings caught (nothing reaches the diagnostics); everything is put back afterwards.
    const retry = await bob1.eval(async () => {
      const plugin = window.app.plugins.plugins['orbit-notify'], logger = plugin.logger, warn = logger.warn, provider = plugin.provider, wait = ms => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && plugin.refreshing; i++) await wait(250);
      const saved = { cycled: plugin.cycled, readySince: plugin.readySince, lastError: plugin.lastError }, logged = [], out = {};
      const timer = () => { const set = Boolean(plugin.startTimer); clearTimeout(plugin.startTimer); plugin.startTimer = null; return set; };
      logger.warn = event => { logged.push(event); };
      try {
        plugin.cycled = false; plugin.readySince = Date.now(); timer();
        await plugin.run(() => { throw new TypeError('e2e: a fault that does not pass'); }, false);
        out.fault = { logged: logged.splice(0), retry: timer() };
        await plugin.run(() => { throw Object.assign(new Error('Local reminders are not ready.'), { notReady: true }); }, false);
        out.waiting = { logged: logged.splice(0), retry: timer() };
        plugin.provider = () => null;
        try { await plugin.refresh(); out.identity = { error: '' }; } catch (error) { out.identity = { error: error?.message || '', notReady: error?.notReady === true }; }
      } finally { plugin.provider = provider; logger.warn = warn; timer(); Object.assign(plugin, saved); plugin.changed(); }
      return out;
    });
    ctx.check('at a start, a failure that passes (Identity not ready yet) retries quietly and any other is logged at once', retry.fault?.logged.includes('notify.failed') && !retry.fault.retry
      && !retry.waiting?.logged.length && retry.waiting.retry && retry.identity?.notReady === true, retry);
    // E6. The inbox at a narrow sidebar width (280 px) in a 1,300 px tall window, with a vote waiting for bob (three
    // options answered on the card, and a closing date): a meta line that wraps never starts a line with its separator
    // dot, in Activity and in To-do (Orbit Sync's conflict card in its To-do row too); and an open section ends where its
    // rows end, so the next section's header follows at the panes' spacing (the row's bottom padding, the pane's bottom
    // padding and the 1 px divider) instead of after a blank area.
    const day = offset => { const date = new Date(); date.setDate(date.getDate() + offset); return date.toISOString().slice(0, 10); };
    const ballot = await request(maint, { operation: 'decision.create', values: { title: '1.4 什么时候提审？', options: ['周五照常提审', '等推送文案改完，下周二提审', '先提审，文案在 1.4.1 再改'], closesAt: day(2), allowOther: false }, start: true }, 'orbit-decisions');
    const ballotId = ballot.value?.decision?.id || ballot.value?.decision || ballot.value?.id;
    ctx.require(ballot.ok && ballotId, `maint could not start the vote: ${ballot.error || JSON.stringify(ballot.value)?.slice(0, 200)}`);
    await syncNow(maint);
    const voteTodo = await until(async () => {
      await syncNow(bob1); await notifyRefresh(bob1);
      return ((await notifyList(bob1))?.todo || []).find(row => row.kind === 'decision' && row.targetId === ballotId && !row.archived) || null;
    }, { tries: 20, wait: 2000 });
    ctx.require(voteTodo, 'bob1 has no to-do for maint\'s vote');
    // Orbit Comments keeps the card of the thread opened in part C; Escape closes it. The window grows to 1,300 px.
    await bob1.key('Escape', 'Escape', 27); await sleep(300);
    const tall = await bob1.eval(() => window.innerWidth);
    await bob1.cdp.send('Emulation.setDeviceMetricsOverride', { width: tall, height: 1300, deviceScaleFactor: 1, mobile: false });
    await sleep(600);
    const narrow = await bob1.eval(async () => {
      const plugin = window.app.plugins.plugins['orbit-notify'], ws = window.app.workspace, wait = ms => new Promise(r => setTimeout(r, ms));
      if (ws.rightSplit.collapsed) ws.rightSplit.expand();
      const before = Math.round(ws.rightSplit.containerEl.getBoundingClientRect().width);
      if (typeof ws.rightSplit.setSize === 'function') ws.rightSplit.setSize(280); else ws.rightSplit.containerEl.style.width = '280px';
      await plugin.openInbox();
      const root = () => document.querySelector('.workspace-leaf-content[data-type="orbit-notify-inbox"]');
      const read = () => {
        const box = root(), metas = [...box.querySelectorAll('.orbit-notify-row .orbit-ui-meta')].filter(meta => meta.getClientRects().length), starts = [];
        let wrapped = 0;
        for (const meta of metas) {
          const items = [...meta.children].filter(child => child.getClientRects().length);
          let bottom = -Infinity, lines = 0;
          for (const item of items) {
            const rect = item.getBoundingClientRect();
            if ((rect.top + rect.bottom) / 2 > bottom) {
              lines++; bottom = rect.bottom;
              if (lines > 1 && /·/.test(getComputedStyle(item, '::before').content)) starts.push(`${meta.closest('.orbit-notify-row')?.dataset.kind}: ${item.textContent.slice(0, 24)}`);
            } else bottom = Math.max(bottom, rect.bottom);
          }
          if (lines > 1) wrapped++;
        }
        // Each open section that shows all its rows, and the next section's header below it.
        // A section that scrolls, has no row or is the last one has no such gap to measure: it is named in `skipped`.
        const gaps = [], skipped = [];
        for (const pane of box.querySelectorAll('.orbit-notify-pane:not(.is-folded)')) {
          const body = pane.querySelector('.orbit-ui-pane-body'), rows = [...pane.querySelectorAll('.orbit-notify-row')];
          let next = pane.nextElementSibling; while (next && !next.classList.contains('orbit-ui-pane')) next = next.nextElementSibling;
          if (!rows.length || !next || body.scrollHeight > body.clientHeight + 1) { skipped.push({ pane: pane.dataset.pane, rows: rows.length, last: !next, scrolls: body.scrollHeight > body.clientHeight + 1 }); continue; }
          // The last row's last line: its buttons (the vote's options), else its excerpt or meta line.
          const last = rows.at(-1), bottom = last.querySelector('.orbit-notify-main').getBoundingClientRect().bottom, divider = pane.nextElementSibling, style = getComputedStyle(divider);
          const spacing = parseFloat(getComputedStyle(last).paddingBottom) + parseFloat(getComputedStyle(body).paddingBottom) + divider.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
          gaps.push({ pane: pane.dataset.pane, rows: rows.length, gap: Math.round(next.querySelector('.orbit-ui-pane-header').getBoundingClientRect().top - bottom), spacing: Math.round(spacing) });
        }
        return { metas: metas.length, wrapped, starts, gaps, skipped };
      };
      const out = { before, width: Math.round(ws.rightSplit.containerEl.getBoundingClientRect().width) };
      for (const tab of ['activity', 'todo']) {
        plugin.setTab(tab); if (tab === 'todo') plugin.setPaneOpen('todo', 'decisions', true); plugin.changed();
        await wait(1500);
        out[tab] = read();
      }
      return out;
    });
    await ctx.shot(bob1, 'inbox-todo-narrow');
    const metaStarts = [...(narrow.activity?.starts || []), ...(narrow.todo?.starts || [])], wraps = (narrow.activity?.wrapped || 0) + (narrow.todo?.wrapped || 0);
    ctx.check('at 280 px no line of a row\'s meta line starts with its separator dot (Activity and To-do)', narrow.width <= 290 && wraps > 0 && !metaStarts.length, narrow);
    // The vote's section is measured when it shows all its rows. In a full run earlier scenarios leave it more to-dos
    // than fit, so it scrolls and has no gap to measure: then it must be named as scrolling, and the other sections count.
    const gapsAll = [...(narrow.activity?.gaps || []), ...(narrow.todo?.gaps || [])], votePane = (narrow.todo?.gaps || []).find(item => item.pane === 'decisions');
    const voteScrolls = (narrow.todo?.skipped || []).some(item => item.pane === 'decisions' && item.scrolls && item.rows > 0);
    ctx.check('a section ends where its rows end: the next header follows the last row (the vote\'s option buttons when its section fits) at the panes\' spacing', gapsAll.length >= 2 && (Boolean(votePane) || voteScrolls) && gapsAll.every(item => Math.abs(item.gap - item.spacing) <= 3), { gaps: gapsAll, skipped: narrow.todo?.skipped, vote: votePane ? 'measured' : voteScrolls ? 'scrolls' : 'missing' });
    await bob1.eval(async () => { const plugin = window.app.plugins.plugins['orbit-notify']; plugin.setTab('activity'); plugin.changed(); await new Promise(r => setTimeout(r, 1200)); return true; });
    await ctx.shot(bob1, 'inbox-activity-narrow');
    await bob1.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await bob1.eval(previous => { const ws = window.app.workspace; if (previous && typeof ws.rightSplit.setSize === 'function') ws.rightSplit.setSize(previous); return true; }, narrow.before);
  },
};
