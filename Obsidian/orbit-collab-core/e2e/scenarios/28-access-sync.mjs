// Orbit Sync, round Feature 12 (0.1.0-dev.6): commit-time edit rules on the TeamHub-shaped vault, a maintainer (maint)
// and a member (bob1) in real Obsidian instances.
// 1. With `enforce` on, bob's edit of a ruled note written outside the editor is held: not pushed, the note keeps bob's
//    text, maint never receives it, and the sync status lists it with its owner.
// 2. What the suite writes on bob's behalf into such notes is published: a vote's block and the ballot, a comment, a
//    review step, and the link update Obsidian makes when bob renames a note he may change.
// 3. Granting bob the right publishes the held change by itself; so does turning `enforce` off.
// 4. Discarding restores the team's text and keeps bob's version in .git/orbit-sync/kept/.
// 5. A local edit of access.json on bob's device grants nothing; a commit made outside the check (an older build, or Git
//    by hand) reaches maint's list of commits that crossed the rules and nothing is reverted.
// 6. A broken rules file fails open with a status problem that names the file.
// Between 2 and 3 (0.1.0-dev.6 review): a pull into a held note open in a tab, where maint changed the same paragraph and
// another one, merges maint's other change in, keeps bob's paragraph and keeps one conflict record on bob's device only
// (published with the note once the rules allow it, in 3); a pull that deletes a held note open in a tab leaves bob's
// file where it is, as a new held file, without a conflict copy, and the status says so.
// The scenario calls the functions behind the dialogs (Orbit Sync's sync.access request, Decisions' and Identity's
// requests, Identity's review service) with the values a person would confirm.
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { syncNow, waitSynced, writeNote, readDisk, diskPath, git, sleep } from '../lib.mjs';

const FOLDER = '产品与研发/权限测试/';
const N = name => `${FOLDER}${name}.md`;
const HELD = N('规则说明'), VOTE = N('投票与评论'), REVIEW = N('审阅页'), LINKS = N('链接页'), OFF = N('关闭规则'), LOCAL = N('本地规则'), DISCARD = N('放弃修改'), CROSS = N('旧版本');
const SAME = N('冲突合并'), GONE = N('团队删除');
const RENAME_FROM = '市场与增长/可改名的笔记.md', RENAME_TO = '市场与增长/改名后的笔记.md', RULES = 'Tools/obsidian/access.json';
const dated = 'added: 2026-11-01\nupdated: 2026-11-01';
const note = (title, body) => `---\n${dated}\nAuthor:\n  - maint\n---\n\n## ${title}\n\n${body}\n`;
const REVIEW_TEXT = `---\n${dated}\nAuthor: []\nAgent:\n  - e2e:synthetic\norigin: agent\nstatus: review\norbit_reviewers:\n  - bob\ntags:\n  - orbit/agent\n---\n\n> [!danger] Agent 撰写 · 待 bob 审阅\n\n## 结论\n\n合成的审阅页。\n`;
const until = async (fn, tries = 20, wait = 1500) => { let last = null; for (let i = 0; i < tries; i++) { last = await fn(); if (last) return last; await sleep(wait); } return null; };
// The requests of Identity, Decisions and Orbit Sync on a device: { ok, value } or { ok: false, error }.
const ask = (host, plugin, input) => host.eval(async (plugin, input) => {
  try { return { ok: true, value: await window.app.plugins.plugins[plugin].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, plugin, input);
const identity = (host, input) => ask(host, 'orbit-identity', input);
const access = (host, input = {}) => ask(host, 'orbit-sync', { operation: 'sync.access', ...input });
const heldPaths = async host => (await access(host)).value?.held?.map(item => item.path) || [];
// A note's text on a device's disk after Orbit Sync's last cycle; the remote branch as maint's clone fetched it.
const appendDisk = async (device, rel, text) => { const file = diskPath(device, rel); await writeFile(file, `${await readFile(file, 'utf8')}${text}`); };
const remoteText = async (device, rel) => { try { return await git(device, ['show', `origin/collab:${rel}`]); } catch { return null; } };

export default {
  name: 'access-sync', fixture: 'teamhub', title: 'Orbit Sync 0.1.0-dev.6: commit-time edit rules (held in place, exempt writes, grant, discard, trust, fail open)', devices: ['maint', 'bob1'], timeout: 900000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts, md = ctx.device('maint'), bd = ctx.device('bob1');
    await waitSynced(maint); await waitSynced(bob1);
    const probe = await access(bob1);
    ctx.require(probe.ok && Array.isArray(probe.value?.held), `Orbit Sync answers sync.access (${probe.error || 'no list'})`);

    // ---------- Setup: notes, a rule for the folder, enforce on ----------
    await writeNote(maint, HELD, note('规则说明', '第一段原文。\n\n第二段原文。'));
    await writeNote(maint, VOTE, note('投票与评论', '这里讨论是否采用新流程。'));
    await writeNote(maint, REVIEW, REVIEW_TEXT);
    await writeNote(maint, LINKS, note('链接页', '参见 [[可改名的笔记]]。'));
    for (const [rel, title] of [[OFF, '关闭规则'], [LOCAL, '本地规则'], [DISCARD, '放弃修改'], [CROSS, '旧版本']]) await writeNote(maint, rel, note(title, '团队的原文。'));
    await writeNote(maint, RENAME_FROM, note('可改名的笔记', 'bob 可以改名的笔记。'));
    const set = await identity(maint, { operation: 'access.set', path: FOLDER, rule: { owners: ['maint'], editors: [], duty: '权限测试' } });
    ctx.check('maint writes a rule for the folder (owners only)', set.ok, set.error);
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.access.setEnforce(true); return true; });
    await sleep(2500); await syncNow(maint);
    const armed = await until(async () => { await syncNow(bob1); const answer = await access(bob1); return answer.value?.enforce ? answer.value : null; });
    ctx.check('bob1 believes the rules with enforce on after one sync', Boolean(armed), armed);

    // ---------- 1. A held edit written outside the editor ----------
    await appendDisk(bd, HELD, '\nbob 在编辑器之外的修改。\n');
    await sleep(2500); await syncNow(bob1);
    const held = (await access(bob1)).value?.held || [];
    const entry = held.find(item => item.path === HELD);
    ctx.check('the edit is held and listed with its owner', entry?.action === 'edit' && JSON.stringify(entry.owners) === '["maint"]' && typeof entry.since === 'number', held);
    const status = await ask(bob1, 'orbit-sync', { operation: 'sync.status' });
    ctx.check('sync.status lists heldAccess', status.value?.heldAccess?.some(item => item.path === HELD), status.value?.heldAccess);
    const bar = await bob1.eval(() => document.querySelector('.orbit-sync-status')?.getAttribute('aria-label') || '');
    ctx.check('the status bar says how many changes have no permission', /1 处修改没有权限，未同步/.test(bar), bar);
    ctx.check('the note keeps bob\'s text', (await readDisk(bd, HELD) || '').includes('bob 在编辑器之外的修改'));
    ctx.check('the note stays modified in bob\'s working tree', /^ M /.test(await git(bd, ['status', '--porcelain', '--', HELD])));
    await syncNow(maint);
    ctx.check('maint never receives it', !(await readDisk(md, HELD) || '').includes('bob 在编辑器之外的修改') && !(await remoteText(md, HELD) || '').includes('bob 在编辑器之外的修改'));
    await bob1.eval(() => { window.app.plugins.plugins['orbit-sync'].openPanel(); return true; });
    await sleep(600); await ctx.shot(bob1, 'held-panel');
    await bob1.eval(() => { document.querySelectorAll('.modal-close-button').forEach(button => button.click()); return true; });

    // ---------- 2. What the suite writes on bob's behalf goes out ----------
    const created = await ask(bob1, 'orbit-decisions', { operation: 'decision.create', values: { title: '是否采用新流程', options: ['采用', '不采用'] }, insert: { path: VOTE } });
    ctx.check('bob puts a vote into a ruled note (decision.create with insert)', created.ok && created.value?.decision?.id, created.error || created.value?.path);
    const decisionId = created.value?.decision?.id;
    const ballot = await bob1.eval(async id => { try { return { ok: true, value: await window.app.plugins.plugins['orbit-decisions'].api.vote(id, ['option-1']) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; } }, decisionId);
    ctx.check('bob votes', ballot.ok, ballot.error);
    await identity(bob1, { operation: 'workspace.scan' });
    const hash = await bob1.eval(async rel => {
      const raw = await window.app.vault.read(window.app.vault.getAbstractFileByPath(rel));
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
      return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }, VOTE);
    const anchor = await identity(bob1, { operation: 'comment.capture', path: VOTE, expectedHash: hash });
    const comment = anchor.ok ? await identity(bob1, { operation: 'comment.add', topicKind: 'document', text: 'bob 对规则页的评论', anchor: anchor.value, expectedSourceHash: anchor.value.documentHash, expectedHeads: [] }) : anchor;
    ctx.check('bob comments on the ruled note', comment.ok, comment.error);
    const reviewed = await bob1.eval(async rel => {
      const service = window.app.plugins.plugins['orbit-identity']?.reviewService;
      if (typeof service?.transition !== 'function') return { blocked: true };
      try { await service.transition(rel, 'approved', { expected: 'pending' }); return { ok: true }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
    }, REVIEW);
    ctx.require(!reviewed.blocked, 'Identity has no review service to drive');
    ctx.check('bob approves the ruled review page (his review step)', reviewed.ok, reviewed.error);
    const renamed = await bob1.eval(async (from, to) => { const file = window.app.vault.getAbstractFileByPath(from); if (!file) return false; await window.app.fileManager.renameFile(file, to); return true; }, RENAME_FROM, RENAME_TO);
    ctx.check('bob renames a note he may change', renamed);
    const relinked = await until(async () => ((await readDisk(bd, LINKS)) || '').includes('[[改名后的笔记]]'), 10, 1000);
    ctx.check('Obsidian updated the link in the ruled note', Boolean(relinked), await readDisk(bd, LINKS));
    await sleep(2500); await syncNow(bob1);
    const stillHeld = await heldPaths(bob1);
    ctx.check('only the earlier edit is held', JSON.stringify(stillHeld) === JSON.stringify([HELD]), stillHeld);
    await syncNow(maint);
    ctx.check('the vote\'s block reached maint', /```orbit-decision\n\{"id":"[0-9a-f-]{36}"\}\n```/.test(await readDisk(md, VOTE) || ''));
    const seen = await until(async () => { await syncNow(bob1); await syncNow(maint); return maint.eval((id, text) => { const api = window.app.plugins.plugins['orbit-identity'].api; return Boolean(api.get('ballot', `${id}--bob`)) && api.list('comment').some(record => record.values.text === text); }, decisionId, 'bob 对规则页的评论'); }, 15, 2000);
    ctx.check('bob\'s ballot and comment reached maint', Boolean(seen));
    const page = await readDisk(md, REVIEW) || '';
    ctx.check('bob\'s review step reached maint', /orbit_review: approved/.test(page) && page.includes('> [!danger] Agent 撰写 · bob 已审阅通过') && !/^status: review$/m.test(page), page.slice(0, 400));
    ctx.check('the rename and its link update reached maint', (await readDisk(md, LINKS) || '').includes('[[改名后的笔记]]') && Boolean(await readDisk(md, RENAME_TO)));

    // ---------- 2b. Pulls into held notes open in tabs: both changed one paragraph (B1), the team deletes one (S9) ----------
    await writeNote(maint, SAME, note('冲突合并', '第一段原文。\n\n第二段原文。\n\n第三段原文。'));
    await writeNote(maint, GONE, note('团队删除', '团队的原文。'));
    await sleep(2500); await syncNow(maint);
    ctx.check('bob1 has both new notes', Boolean(await until(async () => { await syncNow(bob1); return Boolean(await readDisk(bd, SAME)) && Boolean(await readDisk(bd, GONE)); })));
    await writeFile(diskPath(bd, SAME), (await readDisk(bd, SAME)).replace('第二段原文。', '第二段由 bob 改写。'));
    await appendDisk(bd, GONE, '\nbob 对将被删除的笔记的修改。\n');
    await sleep(2500); await syncNow(bob1);
    const heldTwo = await heldPaths(bob1);
    ctx.check('both edits are held', [SAME, GONE].every(rel => heldTwo.includes(rel)), heldTwo);
    const opened = await bob1.eval(async (a, b) => {
      for (const rel of [a, b]) { const file = window.app.vault.getAbstractFileByPath(rel); if (!file) return false; await window.app.workspace.getLeaf('tab').openFile(file); }
      return window.app.workspace.getLeavesOfType('markdown').filter(leaf => [a, b].includes(leaf.view?.file?.path)).length;
    }, SAME, GONE);
    ctx.check('bob has both held notes open in tabs', opened === 2, opened);
    await writeFile(diskPath(md, SAME), (await readDisk(md, SAME)).replace('第二段原文。', '第二段由 maint 改写。').replace('第三段原文。', '第三段原文。maint 的补充。'));
    const deleted = await maint.eval(async rel => { const file = window.app.vault.getAbstractFileByPath(rel); if (!file) return false; await window.app.vault.delete(file); return true; }, GONE);
    ctx.check('maint deletes the other note', deleted);
    await sleep(2500); await syncNow(maint);
    const pulled = await until(async () => { await syncNow(bob1); return ((await readDisk(bd, SAME)) || '').includes('maint 的补充'); });
    const mergedText = (await readDisk(bd, SAME)) || '';
    ctx.check('the open held note took maint\'s addition and kept bob\'s paragraph', Boolean(pulled) && mergedText.includes('第二段由 bob 改写') && !mergedText.includes('第二段由 maint 改写'), mergedText);
    const editorText = await bob1.eval(rel => window.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(view => view?.file?.path === rel)?.editor?.getValue() ?? null, SAME);
    ctx.check('the open editor holds the merged text', editorText === mergedText, { editor: editorText?.slice(0, 200), disk: mergedText.slice(0, 200) });
    const sameEntry = ((await access(bob1)).value?.held || []).find(item => item.path === SAME);
    ctx.check('one conflict record keeps maint\'s rewrite, counted in the held entry', sameEntry?.conflicts === 1, sameEntry);
    const localRecords = (await readdir(path.join(bd.vault, '.git', 'orbit-sync', 'held-conflicts')).catch(() => [])).filter(name => name.endsWith('.json'));
    const records = await Promise.all(localRecords.map(async name => JSON.parse(await readFile(path.join(bd.vault, '.git', 'orbit-sync', 'held-conflicts', name), 'utf8'))));
    const sameRecords = records.filter(item => item.path === SAME);
    ctx.check('the record stays in .git/orbit-sync/held-conflicts/ on bob\'s device', sameRecords.length === 1 && (sameRecords[0].theirs || '').includes('maint 改写'), records.map(item => `${item.kind} ${item.path}`));
    ctx.check('the team\'s deletion of the other note is kept there as a "deleted" record (published with bob\'s version)', records.some(item => item.kind === 'deleted' && item.path === GONE && item.deletedBy === 'theirs'), records.map(item => `${item.kind} ${item.path}`));
    const cards = (await ask(bob1, 'orbit-sync', { operation: 'sync.status' })).value?.conflicts || [];
    ctx.check('no conflict card in the store while the change is held', !cards.some(item => item.path === SAME), cards.map(item => item.path));
    ctx.check('the note the team deleted stays at its path with bob\'s text', ((await readDisk(bd, GONE)) || '').includes('bob 对将被删除的笔记的修改'));
    ctx.check('it is a new, untracked file now (the team\'s deletion arrived)', /^\?\? /.test(await git(bd, ['status', '--porcelain', '--untracked-files=all', '--', GONE])));
    const copies = (await git(bd, ['status', '--porcelain', '--untracked-files=all', '--', FOLDER])).split('\n').filter(line => /conflict/.test(line));
    ctx.check('no conflict copy was made', !copies.length, copies);
    const orphan = await until(async () => {
      await syncNow(bob1);
      const value = (await access(bob1)).value, item = value?.held?.find(entry => entry.path === GONE);
      return item?.orphan && item.action === 'create' && value.notes?.some(entry => entry.kind === 'orphan' && entry.path === GONE) ? item : null;
    }, 5, 1500);
    ctx.check('it is held as a new file, and the status says the team deleted the note', Boolean(orphan), (await access(bob1)).value?.notes);
    await syncNow(maint);
    ctx.check('maint does not get the deleted note back', !(await readDisk(md, GONE)) && !(await remoteText(md, GONE)));

    // ---------- 3. A grant publishes the held change by itself; so does enforce off ----------
    const grant = await identity(maint, { operation: 'access.set', path: HELD, rule: { owners: ['maint'], editors: ['bob'] } });
    ctx.check('maint lets bob edit that note', grant.ok, grant.error);
    await syncNow(maint);
    const granted = await until(async () => { await syncNow(bob1); return !(await heldPaths(bob1)).includes(HELD); });
    await syncNow(maint);
    ctx.check('the held change went out with the next cycles, without bob doing anything', Boolean(granted) && (await readDisk(md, HELD) || '').includes('bob 在编辑器之外的修改'));
    await appendDisk(bd, OFF, '\nbob 在规则开启时的修改。\n');
    await sleep(2500); await syncNow(bob1);
    ctx.check('a second edit is held', (await heldPaths(bob1)).includes(OFF));
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.access.setEnforce(false); return true; });
    await sleep(1000); await syncNow(maint);
    const released = await until(async () => { await syncNow(bob1); const paths = await heldPaths(bob1); return ![OFF, SAME, GONE].some(rel => paths.includes(rel)); });
    await syncNow(maint);
    ctx.check('turning enforce off published it', Boolean(released) && (await readDisk(md, OFF) || '').includes('bob 在规则开启时的修改'));
    // The note held with a conflict went out with its record, which maint now sees as a conflict card.
    ctx.check('the merged note reached maint with bob\'s paragraph', ((await readDisk(md, SAME)) || '').includes('第二段由 bob 改写') && ((await readDisk(md, SAME)) || '').includes('maint 的补充'));
    const maintCards = await until(async () => { await syncNow(maint); const list = (await ask(maint, 'orbit-sync', { operation: 'sync.status' })).value?.conflicts || []; return list.some(item => item.path === SAME) ? list : null; }, 6, 1500);
    ctx.check('its conflict record was published with it (maint has the card)', Boolean(maintCards), maintCards?.map?.(item => item.path));
    ctx.check('nothing stays in bob\'s held-conflicts folder', !(await readdir(path.join(bd.vault, '.git', 'orbit-sync', 'held-conflicts')).catch(() => [])).some(name => name.endsWith('.json')));
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.access.setEnforce(true); return true; });
    await sleep(1000); await syncNow(maint);
    ctx.check('enforce is on again on bob1', Boolean(await until(async () => { await syncNow(bob1); return (await access(bob1)).value?.enforce; })));

    // ---------- 4. Discard ----------
    await appendDisk(bd, DISCARD, '\nbob 想放弃的修改。\n');
    await sleep(2500); await syncNow(bob1);
    ctx.check('the change to discard is held', (await heldPaths(bob1)).includes(DISCARD));
    const discarded = await access(bob1, { action: 'discard', path: DISCARD });
    ctx.check('sync.access discards it', discarded.ok && /^\.git\/orbit-sync\/kept\//.test(discarded.value?.result?.kept || ''), discarded.error || discarded.value?.result);
    ctx.check('the team\'s text is back', (await readDisk(bd, DISCARD)) === (await readDisk(md, DISCARD)) && !(await readDisk(bd, DISCARD)).includes('bob 想放弃的修改'));
    const kept = discarded.value?.result?.kept ? await readFile(path.join(bd.vault, ...discarded.value.result.kept.split('/'), ...DISCARD.split('/')), 'utf8').catch(() => null) : null;
    ctx.check('bob\'s version is in .git/orbit-sync/kept/', (kept || '').includes('bob 想放弃的修改'), discarded.value?.result?.kept);
    ctx.check('nothing is held any more', !(await heldPaths(bob1)).includes(DISCARD));

    // ---------- 5. A local access.json grants nothing; a commit outside the check is listed for maint ----------
    await appendDisk(bd, LOCAL, '\nbob 在本地放宽规则后的修改。\n');
    await writeFile(diskPath(bd, RULES), `${JSON.stringify({ schema: 1, enforce: false, rules: { [FOLDER]: { owners: ['bob'], editors: ['*'] } } }, null, 2)}\n`);
    await sleep(2500); await syncNow(bob1); await syncNow(bob1);
    ctx.check('the local access.json granted nothing: the change stays held', (await heldPaths(bob1)).includes(LOCAL), await heldPaths(bob1));
    await syncNow(maint);
    ctx.check('maint did not receive it', !(await readDisk(md, LOCAL) || '').includes('放宽规则后的修改'));
    let team = null;
    try { team = JSON.parse(await readDisk(md, RULES)); } catch { team = null; }
    ctx.check('bob\'s local access.json was not published', team?.enforce === true && !(team.rules?.[FOLDER]?.owners || []).includes('bob'), team?.rules?.[FOLDER]);
    ctx.check('on bob1 the team\'s access.json is back (protected path, kept aside)', (await readDisk(bd, RULES)) === (await readDisk(md, RULES)));
    await bob1.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.pause(0); return true; });
    await appendDisk(bd, CROSS, '\n旧版本设备推送的修改。\n');
    await git(bd, ['add', '--', CROSS]);
    await git(bd, ['commit', '-q', '-m', 'docs: a commit made outside Orbit Sync', '--', CROSS]);
    await bob1.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.resume(); return true; });
    await syncNow(bob1);
    const crossed = await until(async () => { await syncNow(maint); const list = (await access(maint)).value?.crossed || []; return list.find(item => item.path === CROSS) || null; }, 10, 1500);
    ctx.check('maint lists the commit that crossed the rules, with author and path', crossed?.author === 'bob' && /^[0-9a-f]{40}$/.test(crossed.commit || ''), crossed);
    const listed = (await access(maint)).value?.crossed || [];
    ctx.check('only that commit is listed: the others were exempt, or made while the rules were off', listed.length > 0 && listed.every(item => item.path === CROSS), listed.map(item => `${item.author} ${item.action} ${item.path}`));
    ctx.check('nothing was reverted on maint', (await readDisk(md, CROSS) || '').includes('旧版本设备推送的修改'));
    const mainBar = await maint.eval(() => document.querySelector('.orbit-sync-status')?.getAttribute('aria-label') || '');
    ctx.check('maint\'s status names the crossed commits', /个提交越过了编辑规则/.test(mainBar), mainBar);
    const cleared = await access(maint, { action: 'clear' });
    ctx.check('maint clears the list', cleared.ok && !cleared.value.crossed.length, cleared.error);

    // ---------- 6. A broken rules file fails open ----------
    await writeFile(diskPath(md, RULES), '{ "schema": 1, "enforce": tr');
    await sleep(1500); await syncNow(maint);
    const open = await until(async () => { await syncNow(bob1); return !(await heldPaths(bob1)).includes(LOCAL); });
    ctx.check('with a broken rules file the held change goes out', Boolean(open));
    await syncNow(maint);
    ctx.check('maint received it', (await readDisk(md, LOCAL) || '').includes('放宽规则后的修改'));
    const problem = (await access(bob1)).value?.problem || '';
    ctx.check('bob1\'s status names the broken file', problem.includes('access.json'), problem);
    const sync = await ask(bob1, 'orbit-sync', { operation: 'sync.status' });
    ctx.check('sync.status carries the problem', (sync.value?.access?.problem || '').includes('access.json'), sync.value?.access);

    // The fixture is left without rules and with enforce off for later scenarios.
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.access.setEnforce(false); return true; });
    await sleep(1000); await syncNow(maint); await syncNow(bob1);
  },
};
