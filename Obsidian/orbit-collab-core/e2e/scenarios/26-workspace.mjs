// Workspace core, round Feature 11 (0.1.0-dev.5): one bad note is set aside without freezing the Board, an idle vault
// costs no revision and no redraw, old task history folds into packs in one commit, and a member's task file rolls its
// closed tasks into a period page and takes a reopened task back. Everything the scenario writes is synthetic.
// The steps go through what Identity's dialogs and commands call: its requests (task.create, task.update,
// workspace.scan, history.compact) and the workspace service that Identity's API exposes (api.workspace: revision,
// quarantined, history, tidyTaskFiles). tidyTaskFiles and the Board view's renderBody are internals: the scenario
// checks that they exist and reports BLOCKED otherwise, never a false pass.
import { randomUUID } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { syncNow, waitSynced, writeNote, sleep, diskPath, readDisk, git, commitOld, Blocked } from '../lib.mjs';

const BAD = '产品与研发/工作区测试/坏日期.md', OLD_NOTE = '产品与研发/工作区测试/旧记录.md';
const HISTORY = 'Collaboration/log/history', PACKS = 'Collaboration/log/packs/history';
const DAY = 86400000;

const request = (host, body) => host.eval(async body => {
  const api = window.app.plugins.plugins['orbit-identity']?.api;
  try { return { ok: true, value: await api.request(body) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, body);
// The workspace as a device sees it: its revision, the quarantined notes, whole-index diagnostics and Board's canWrite.
const state = host => host.eval(() => {
  const workspace = window.app.plugins.plugins['orbit-identity']?.api?.workspace, board = window.app.plugins.plugins['orbit-board'];
  return { revision: workspace?.revision, quarantined: typeof workspace?.quarantined === 'function' ? workspace.quarantined().map(item => item.path) : null,
    diagnostics: (workspace?.diagnostics || []).length, canWrite: board?.snapshot?.().canWrite === true };
});
// A task as a device's index holds it: { id, path, status, heads } or null.
const task = (host, id) => host.eval(id => {
  const record = window.app.plugins.plugins['orbit-identity']?.api?.get('task', id);
  return record ? { id: record.id, path: record.source?.path || '', status: record.values.status, heads: record.heads } : null;
}, id);
const titled = (host, title) => host.eval(title => window.app.plugins.plugins['orbit-identity'].api.list('task').some(record => record.values?.title === title), title);
// What a task's history says, as a reader sees it: the distinct changes of the task's own fields in observations, and the
// explicit actions. Compaction may drop a change that another device recorded again; it never changes what happened.
const historyOf = (host, id) => host.eval(async id => {
  const workspace = window.app.plugins.plugins['orbit-identity'].api.workspace, records = await workspace.history(id, 500);
  const find = side => Array.isArray(side) ? side.find(item => item?.id === id) : undefined, changes = new Set(), actions = [];
  for (const record of records) {
    if (!['source-observation', 'initial-index'].includes(record.action)) { actions.push(`${record.at} ${record.action}`); continue; }
    const before = find(record.before), after = find(record.after);
    if (!before || !after) continue;
    const fields = ['title', 'status', 'priority', 'due'].filter(key => before.values && after.values && key in before.values && key in after.values && before.values[key] !== after.values[key]);
    if (fields.length) changes.add(fields.map(key => `${key}: ${before.values[key]} → ${after.values[key]}`).join('; '));
  }
  return { records: records.length, changes: [...changes].sort(), actions: actions.sort() };
}, id);
async function until(test, tries = 20, delay = 1500) {
  let last;
  for (let i = 0; i < tries; i++) { last = await test(); if (last) return last; await sleep(delay); }
  return last;
}
// The bytes of every file below a folder of a device's clone (0 when it is missing).
async function folderBytes(device, rel) {
  let total = 0;
  const walk = async dir => {
    let entries = [];
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) { const full = path.join(dir, entry.name); if (entry.isDirectory()) await walk(full); else total += (await stat(full)).size; }
  };
  await walk(diskPath(device, rel));
  return total;
}
const head = async device => (await git(device, ['rev-parse', 'HEAD'])).trim();
// The commits after `base` that touch the given paths, and the files of one commit.
const commitsOf = async (device, base, paths) => (await git(device, ['log', '--format=%H', `${base}..HEAD`, '--', ...paths])).split('\n').map(line => line.trim()).filter(Boolean);
// Without rename detection: a removed record and an added one count as what they are, however alike their text is.
const filesOf = async (device, sha) => (await git(device, ['-c', 'core.quotepath=false', 'show', '--name-status', '--no-renames', '--format=', sha])).split('\n').map(line => line.trim()).filter(Boolean);

// An index item as builds of October 2026 stored it in every observation: whole, with hashes, lines and derived fields.
const fullItem = (id, { title = '合成任务', status = 'todo', churn = 0 } = {}) => ({
  id, kind: 'task', nativeKind: 'todo', assignees: ['bob'], parentId: '', depth: 0, heads: [`${String(churn).padStart(64, '0')}`], conflicts: {}, history: [], childIds: [], progress: { done: 0, total: 0 },
  values: { owner: 'maint', authors: ['maint'], documentReview: false, description: '', status, assignee: 'bob', priority: 'none', permission: 'team', editors: [], parentId: '', labels: [], project: '', cycle: '', due: '',
    note: OLD_NOTE, decisionId: '', blockedBy: [], archived: false, title, rank: 4 + churn },
  source: { path: OLD_NOTE, documentHash: String(churn).padStart(64, 'a'), editorHash: String(churn).padStart(64, 'b'), line: 4 + churn, primaryLine: 4 + churn, anchorLine: 4 + churn, endLine: 4 + churn, blockId: '',
    text: `- [${status === 'done' ? 'x' : ' '}] ${title} @bob`, hash: String(churn).padStart(64, 'c'), checkbox: status === 'done' ? 'x' : ' ', managed: false, stable: true, checkStatus: status === 'done' ? 'done' : 'todo',
    structure: 'list', headings: ['合成'], headingLink: '合成' } });
// Synthetic history in the old shape: four real changes of one task, each recorded by maint's device with thirty items
// that only moved a line, and again by bob's device ten minutes later; two explicit updates with their intents. Settled
// updates of other tasks (`filler` records at least) make the pass remove more loose files than Orbit Sync holds back as
// a mass deletion, as a store of many records does.
function oldHistory(filler) {
  const target = randomUUID(), others = Array.from({ length: 30 }, () => randomUUID()), files = {};
  const put = (observedBy, at, data) => {
    const id = randomUUID();
    files[`${HISTORY}/${at.slice(0, 7)}/${id}.json`] = `${JSON.stringify({ schema: 1, id, observedBy, at, ...data }, null, 2)}\n`;
    return id;
  };
  const steps = [['todo', 'in-progress', '2026-10-19T02:00:00.000Z'], ['in-progress', 'in-review', '2026-10-19T05:00:00.000Z'], ['in-review', 'in-progress', '2026-10-19T08:00:00.000Z'], ['in-progress', 'done', '2026-10-20T03:00:00.000Z']];
  steps.forEach(([from, to, at], index) => {
    for (const [observer, minutes] of [['maint', 0], ['bob', 10]]) {
      const time = new Date(Date.parse(at) + minutes * 60000).toISOString();
      put(observer, time, { action: 'source-observation', actor: null,
        before: [fullItem(target, { status: from, churn: index }), ...others.map(id => fullItem(id, { title: '只移动了行号', churn: index }))],
        after: [fullItem(target, { status: to, churn: index + 1 }), ...others.map(id => fullItem(id, { title: '只移动了行号', churn: index + 1 }))],
        note: 'Observed source state, not proof that the observing member authored external changes.' });
    }
  });
  for (const at of ['2026-10-21T01:00:00.000Z', '2026-10-22T01:00:00.000Z']) {
    const intent = put('maint', at, { action: 'source-edit-intent', actor: 'maint', taskId: target, before: fullItem(target).values, patch: { title: '合成任务' }, path: OLD_NOTE });
    put('maint', new Date(Date.parse(at) + 1000).toISOString(), { action: 'source-edit-completed', actor: 'maint', taskId: target, intent, path: OLD_NOTE });
  }
  for (let index = 0; index * 2 < filler; index++) {
    const taskId = randomUUID(), at = Date.parse('2026-10-05T00:00:00.000Z') + index * 3600000;
    const intent = put('maint', new Date(at).toISOString(), { action: 'source-edit-intent', actor: 'maint', taskId, before: fullItem(taskId).values, patch: { status: 'done' }, path: OLD_NOTE });
    put('maint', new Date(at + 1000).toISOString(), { action: 'source-edit-completed', actor: 'maint', taskId, intent, path: OLD_NOTE });
  }
  return { target, files, expected: steps.map(([from, to]) => `status: ${from} → ${to}`).sort() };
}
// Member task blocks as Board writes them (personal-tasks.js taskBlock): closed long ago, with a long description.
const stableJson = value => JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
function closedBlocks(count, login, at) {
  const filler = Array.from({ length: 90 }, (_, line) => `Synthetic padding for the rollover scenario, line ${String(line).padStart(2, '0')}.`).join('\n');
  return Array.from({ length: count }, (_, index) => {
    const id = randomUUID(), title = `已完成的填充任务 ${String(index + 1).padStart(2, '0')}`;
    const data = { version: 1, id, owner: login, title, status: 'done', assignees: [login], priority: 'none', permission: 'team', editors: [], parentId: '', labels: [], project: '', cycle: '', due: '', note: '',
      decisionId: '', blockedBy: [], rank: index + 1, archived: false, createdAt: at, createdBy: login, updatedAt: at, updatedBy: login };
    return { id, text: `<!-- orbit-task:${stableJson(data)} -->\n- [x] ${title} ^orbit-${id}\n\n负责：@${login} <!-- orbit-meta -->\n<!-- orbit-content:begin -->\n${filler}\n<!-- orbit-content:end -->\n<!-- orbit-task:end ${id} -->\n` };
  });
}

export default {
  name: 'workspace', title: 'Workspace: a bad note is set aside, idle costs nothing, history compacts in one commit, task files roll over', devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1, maintDevice = ctx.device('maint'), bobDevice = ctx.device('bob1');
    await waitSynced(maint); await waitSynced(bob);
    const opened = await Promise.all([maint, bob].map(host => host.eval(async () => Boolean(await window.app.plugins.plugins['orbit-board']?.openBoard?.()))));
    ctx.check('the Board opens on both devices', opened.every(Boolean), opened);
    const first = await state(maint);
    ctx.require(Array.isArray(first.quarantined) && typeof first.revision === 'number', 'this build has no workspace.quarantined() or workspace.revision');

    // 1. One bad note. It is indexed first, so that its last good item can stay while it is set aside.
    const note = due => ['---', `orbit_due: ${due}`, '---', '', '## 日期', '', '- [ ] @bob 这篇笔记的截止日期会被写错', ''].join('\n');
    await writeNote(maint, BAD, note('2026-11-01'));
    await syncNow(maint); await syncNow(bob);
    ctx.check('both devices index the note while its date is valid', Boolean(await until(async () => (await titled(maint, '这篇笔记的截止日期会被写错')) && (await titled(bob, '这篇笔记的截止日期会被写错')))));
    await writeNote(maint, BAD, note('2026/11/01'));
    await request(maint, { operation: 'workspace.scan' });
    const setAside = await until(async () => { const now = await state(maint); return now.quarantined.includes(BAD) ? now : null; }, 10, 1000);
    ctx.check('maint: the note with an invalid orbit_due is quarantined', Boolean(setAside), setAside || await state(maint));
    ctx.check('maint: no whole-index diagnostic, and the Board stays writable', setAside?.diagnostics === 0 && setAside?.canWrite === true, setAside);
    ctx.check('maint: the note\'s last good item stays listed', await titled(maint, '这篇笔记的截止日期会被写错'));
    await syncNow(maint); await syncNow(bob);
    const onBob = await until(async () => { const now = await state(bob); return now.quarantined.includes(BAD) ? now : null; });
    ctx.check('bob1: the same note is quarantined after a sync', Boolean(onBob), onBob || await state(bob));
    ctx.check('bob1: the Board stays writable', onBob?.diagnostics === 0 && onBob?.canWrite === true, onBob);
    const made = [await request(maint, { operation: 'task.create', values: { title: '隔离期间由 maint 创建', assignees: ['maint'] } }),
      await request(bob, { operation: 'task.create', values: { title: '隔离期间由 bob 创建', assignees: ['bob'] } })];
    ctx.check('a task can be created on both devices while the note is quarantined', made.every(item => item.ok), made.map(item => item.error || 'ok'));
    await ctx.shot(bob, 'quarantined');
    await writeNote(maint, BAD, note('2026-11-02'));
    await request(maint, { operation: 'workspace.scan' });
    ctx.check('maint: fixing the note lifts the quarantine', Boolean(await until(async () => !(await state(maint)).quarantined.length, 10, 1000)), await state(maint));
    await syncNow(maint); await syncNow(bob); await syncNow(maint);
    ctx.check('bob1: the quarantine is lifted after a sync', Boolean(await until(async () => !(await state(bob)).quarantined.length)), await state(bob));

    // 2. An idle minute: sync cycles and scans that find nothing new raise no revision and draw no list.
    const watch = host => host.eval(() => {
      const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view;
      if (typeof view?.renderBody !== 'function') return false;
      // Each draw keeps its callers, so that a failure names what asked for the draw.
      if (!view.__e2eBody) { view.__e2eBody = view.renderBody; view.renderBody = function (...args) { view.__e2eDraws = (view.__e2eDraws || 0) + 1; (view.__e2eCallers ||= []).push(String(new Error().stack || '').split('\n').slice(2, 8).map(line => line.trim().replace(/\(.*[\\/]/, '(')).join(' < ')); return view.__e2eBody.apply(this, args); }; }
      view.__e2eDraws = 0; view.__e2eCallers = []; return true;
    });
    const draws = host => host.eval(() => window.app.workspace.getLeavesOfType('orbit-board')[0]?.view?.__e2eDraws ?? null);
    const callers = host => host.eval(() => (window.app.workspace.getLeavesOfType('orbit-board')[0]?.view?.__e2eCallers || []).slice(0, 3));
    await sleep(5000); // The writes above settle (their history flush and the repair slot).
    for (const host of [maint, bob]) await syncNow(host);
    if (!(await watch(maint)) || !(await watch(bob))) throw new Blocked('the Board view has no renderBody to count list draws with');
    // The revision of every data source the Board draws, so that a draw names the source that moved.
    const sources = host => host.eval(() => { try { return window.app.plugins.plugins['orbit-board']?.revisions?.() || null; } catch { return null; } });
    const lastMoves = host => host.eval(() => { try { const list = window.app.plugins.plugins['orbit-identity']?.moves?.moves || []; return { count: list.length, last: list.slice(-4).map(move => `${move.sha ? move.sha.slice(0, 7) : 'session'} ${move.from} -> ${move.to}`) }; } catch { return null; } });
    const sourcesBefore = { maint: await sources(maint), bob: await sources(bob) };
    const before = { maint: (await state(maint)).revision, bob: (await state(bob)).revision };
    for (let cycle = 0; cycle < 6; cycle++) {
      await sleep(10000);
      for (const host of [maint, bob]) { await syncNow(host); await request(host, { operation: 'workspace.scan' }); }
    }
    const after = { maint: (await state(maint)).revision, bob: (await state(bob)).revision }, drawn = { maint: await draws(maint), bob: await draws(bob) };
    ctx.check('an idle minute of sync cycles and scans raises workspace.revision on neither device', after.maint === before.maint && after.bob === before.bob, { before, after });
    ctx.check('the Board draws its list on neither device in that minute', drawn.maint === 0 && drawn.bob === 0, drawn.maint || drawn.bob ? { ...drawn, callers: { maint: await callers(maint), bob: await callers(bob) }, sources: { before: sourcesBefore, after: { maint: await sources(maint), bob: await sources(bob) } }, lastMoves: { maint: await lastMoves(maint), bob: await lastMoves(bob) } } : drawn);

    // 3. History compaction. The old records arrive as an older build wrote them, in one commit of maint's. Orbit Sync
    // holds back a change that deletes more than MASS_DELETE tracked files until a person confirms it; it must not hold
    // the store's own removals, so the old history holds more records than that.
    const limit = createRequire(import.meta.url)('../../../orbit-sync/src/engine.js').MASS_DELETE;
    ctx.require(Number.isInteger(limit) && limit > 0, 'Orbit Sync exports no MASS_DELETE limit');
    const old = oldHistory(limit + 1);
    await commitOld(maint, maintDevice, old.files, 'docs(sync): synthetic task history of an older build', 20 * DAY);
    await syncNow(maint); await syncNow(bob); await syncNow(maint);
    const told = await until(async () => { const history = await historyOf(bob, old.target); return history.changes.length === old.expected.length ? history : null; });
    ctx.check('bob1 reads the old history of the task (four changes, two updates)', Boolean(told) && told.actions.length === 4, told || await historyOf(bob, old.target));
    await syncNow(maint);
    const loose = { before: await folderBytes(maintDevice, HISTORY) }, packs = { before: await folderBytes(maintDevice, PACKS) }, size = { before: loose.before + packs.before };
    const dry = await request(maint, { operation: 'history.compact', dryRun: true });
    ctx.check('history.compact with dryRun reports what it would do', dry.ok && dry.value?.dryRun === true && dry.value.records.loose >= Object.keys(old.files).length && dry.value.bytes.after < dry.value.bytes.before && dry.value.removed === 0,
      dry.ok ? { records: dry.value.records, bytes: dry.value.bytes } : dry.error);
    // A history flush of this device may add a record meanwhile; the dry run itself removes nothing and writes no pack.
    loose.afterDry = await folderBytes(maintDevice, HISTORY); packs.afterDry = await folderBytes(maintDevice, PACKS);
    ctx.check('the dry run changes no file', loose.afterDry >= loose.before && packs.afterDry === packs.before, { loose, packs });
    const refused = await request(bob, { operation: 'history.compact', dryRun: false });
    ctx.check('a member who is no maintainer cannot compact', refused.ok === false, refused.error || refused.value);
    await syncNow(maint);
    const base = await head(maintDevice);
    const applied = await request(maint, { operation: 'history.compact', dryRun: false });
    ctx.check('maint applies the compaction with Orbit Sync paused for the pass', applied.ok && applied.value?.removed === applied.value?.records.loose && applied.value.packs.length >= 1 && applied.value.sync === 'paused',
      applied.ok ? { records: applied.value.records, bytes: applied.value.bytes, packs: applied.value.packs.length, sync: applied.value.sync } : applied.error);
    await syncNow(maint);
    // One commit adds both files of every pack and the history-compacted record, and removes every loose record that Git
    // held before the pass: more files than Orbit Sync's limit, so a held mass deletion shows here.
    const commits = await commitsOf(maintDevice, base, [HISTORY, PACKS]), changed = commits.length === 1 ? await filesOf(maintDevice, commits[0]) : [];
    const under = (status, folder) => changed.filter(line => line.startsWith(`${status}\t${folder}/`)).map(line => line.slice(2)), record = file => /\/[0-9a-f-]{36}\.json$/.test(file);
    const tracked = (await git(maintDevice, ['-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', base, '--', HISTORY])).split('\n').filter(record);
    const removed = new Set(under('D', HISTORY)), packed = new Set(under('A', PACKS)), written = [];
    for (const file of under('A', HISTORY).filter(record)) written.push(JSON.parse(await git(maintDevice, ['show', `${commits[0]}:${file}`])).action);
    const left = tracked.filter(file => !removed.has(file)), unpacked = (applied.value?.packs || []).filter(id => !packed.has(`${PACKS}/${id}.json`) || !packed.has(`${PACKS}/${id}.index.json`));
    ctx.check('the packs, the history-compacted record and every removal land in one commit', commits.length === 1 && applied.ok && !unpacked.length && written.includes('history-compacted') && !left.length && removed.size > limit,
      { commits: commits.length, packFiles: packed.size, written, removed: removed.size, left: left.length, limit });
    // The saving is measured against what this scenario wrote: the store also holds the history of everything the
    // scenarios before it did (in a full run hundreds of kilobytes of fresh records with little to fold), so a ratio
    // of the whole folder says more about the run than about the compaction.
    size.after = (await folderBytes(maintDevice, HISTORY)) + (await folderBytes(maintDevice, PACKS));
    size.own = Object.values(old.files).reduce((sum, text) => sum + Buffer.byteLength(text), 0);
    ctx.check('the history takes less room than before: it shrank by more than three quarters of what this scenario\'s old records took', size.before - size.after > size.own * 0.75, size);
    await syncNow(bob);
    const retold = await until(async () => { const history = await historyOf(bob, old.target); return history.records < told.records ? history : null; }, 10, 1500) || await historyOf(bob, old.target);
    ctx.check('bob1, one sync later, lists the same changes and actions for the task', JSON.stringify(retold.changes) === JSON.stringify(told.changes) && JSON.stringify(retold.actions) === JSON.stringify(told.actions),
      { before: told, after: retold });
    ctx.check('bob1 reads them from fewer records, one per change and per action (the repeats of the second device are gone)', retold.records < told.records && retold.records === retold.changes.length + retold.actions.length,
      { before: told.records, after: retold.records, changes: retold.changes.length, actions: retold.actions.length });
    ctx.check('bob1 reports no workspace diagnostic after the compaction arrived', (await state(bob)).diagnostics === 0, await state(bob));

    // 4. Rollover. bob's task file is padded with closed tasks of 45 days ago until it passes the size limit.
    const seed = await request(bob, { operation: 'task.create', values: { title: '保持打开的任务', assignees: ['bob'] } });
    ctx.require(seed.ok && seed.value?.source?.path, `bob1 could not create a task: ${seed.error}`);
    const live = seed.value.source.path, folder = live.slice(0, live.lastIndexOf('/'));
    const raw = await bob.eval(async path => window.app.vault.read(window.app.vault.getAbstractFileByPath(path)), live);
    const section = /^## [^\n]* <!-- orbit-status-section:done -->\n\n?/m.exec(raw);
    ctx.require(Boolean(section), 'the member task file has no Done section to pad');
    const blocks = closedBlocks(70, 'bob', new Date(Date.now() - 45 * DAY).toISOString()), at = section.index + section[0].length;
    await writeNote(bob, live, raw.slice(0, at) + blocks.map(block => `${block.text}\n`).join('') + raw.slice(at));
    await request(bob, { operation: 'workspace.scan' });
    const padded = await until(async () => { const found = await task(bob, blocks[0].id); return found?.path === live ? found : null; }, 10, 1000);
    const bytes = Buffer.byteLength(await readDisk(bobDevice, live) || '');
    ctx.check('bob1 indexes the padded task file, now over 256 KiB', Boolean(padded) && bytes > 262144 && !(await state(bob)).quarantined.length, { bytes, state: await state(bob) });
    await syncNow(bob); await syncNow(maint); await syncNow(bob);
    const rollBase = await head(bobDevice);
    const tidy = () => bob.eval(async () => {
      const workspace = window.app.plugins.plugins['orbit-identity'].api.workspace;
      if (typeof workspace.tidyTaskFiles !== 'function') return { missing: true };
      workspace.tidyAfter = 0; // A pass that met a running sync cycle may be tried again at once here.
      return workspace.tidyTaskFiles();
    });
    let rolled = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      rolled = await tidy();
      if (rolled?.missing) throw new Blocked('this build has no workspace.tidyTaskFiles()');
      if (rolled?.rolled) break;
      await sleep(5000); await syncNow(bob);
    }
    // The relation-repair slot may have run the pass on its own a moment earlier; what counts is where the tasks are.
    const moved = await until(async () => { const found = await task(bob, blocks[0].id); return found && found.path !== live ? found : null; }, 10, 1000);
    ctx.check('bob1\'s device rolls the closed tasks out of the task file', Boolean(moved) && !rolled?.failed, { pass: rolled, first: moved });
    await syncNow(bob);
    const pages = (await readdir(diskPath(bobDevice, folder))).filter(name => /^已完成任务 \d{4} Q[1-4]\.md$/.test(name));
    ctx.check('one period page stands beside the task file', pages.length === 1, pages);
    const page = `${folder}/${pages[0]}`, added = await git(bobDevice, ['log', '--diff-filter=A', '--format=%H', `${rollBase}..HEAD`, '--', page]);
    const rollCommits = added.split('\n').map(line => line.trim()).filter(Boolean), rollFiles = rollCommits.length === 1 ? await filesOf(bobDevice, rollCommits[0]) : [];
    ctx.check('the period page and the shortened task file land in one commit', rollCommits.length === 1 && rollFiles.some(line => line.endsWith(live)) && rollFiles.some(line => line.endsWith(page)), { commits: rollCommits.length, files: rollFiles });
    // Small again is measured against the file before the padding: in a full run it already holds bob's open tasks from
    // the scenarios before this one (the Board's paging tasks alone take tens of kilobytes), which no rollover moves.
    const shortened = await readDisk(bobDevice, live) || '', sizes = { padded: bytes, before: Buffer.byteLength(raw), after: Buffer.byteLength(shortened), limit: 262144 };
    ctx.check('the task file is small again and keeps its open task: none of the padding is left, it is under the limit and at most 4 KiB larger than before the padding',
      !blocks.some(block => shortened.includes(`^orbit-${block.id}`)) && sizes.after < sizes.limit && sizes.after <= sizes.before + 4096 && (await task(bob, seed.value.id))?.path === live, sizes);
    const sample = [blocks[0].id, blocks[35].id, blocks[69].id];
    const resolved = async host => { const found = []; for (const id of sample) found.push(await task(host, id)); return found; };
    const onOwner = await until(async () => { const found = await resolved(bob); return found.every(item => item?.path === page) ? found : null; }, 10, 1000);
    ctx.check('bob1: the rolled IDs resolve, in the period page', Boolean(onOwner) && !(await state(bob)).quarantined.length, onOwner || await resolved(bob));
    await syncNow(maint);
    const onOther = await until(async () => { const found = await resolved(maint); return found.every(item => item?.path === page && item.status === 'done') ? found : null; });
    ctx.check('maint: the same IDs resolve after one sync, and nothing is quarantined', Boolean(onOther) && !(await state(maint)).quarantined.length, onOther || { found: await resolved(maint), state: await state(maint) });
    await ctx.shot(bob, 'rolled');

    // Reopening one rolled task: it is open in the period page at first, and the owner's device takes its block back.
    const again = await task(bob, sample[1]);
    const reopened = await request(bob, { operation: 'task.update', id: sample[1], patch: { status: 'todo' }, expectedHeads: again?.heads });
    ctx.check('bob1 reopens a rolled task', reopened.ok, reopened.error);
    const returned = await until(async () => {
      const found = await task(bob, sample[1]);
      if (found?.path === live) return found;
      await tidy(); return null;
    }, 10, 3000);
    ctx.check('the reopened task\'s block is back in the task file', returned?.path === live && returned.status === 'todo', returned || await task(bob, sample[1]));
    const text = { live: await readDisk(bobDevice, live) || '', page: await readDisk(bobDevice, page) || '' };
    ctx.check('the block stands in exactly one of the two files', text.live.includes(`^orbit-${sample[1]}`) && !text.page.includes(`^orbit-${sample[1]}`));
    await syncNow(bob); await syncNow(maint);
    const seen = await until(async () => { const found = await task(maint, sample[1]); return found?.path === live && found.status === 'todo' ? found : null; });
    ctx.check('maint sees the reopened task in the task file after a sync, with nothing quarantined', Boolean(seen) && !(await state(maint)).quarantined.length, seen || await task(maint, sample[1]));
    await ctx.shot(bob, 'returned');
  },
};
