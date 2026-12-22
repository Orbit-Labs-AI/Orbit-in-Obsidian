import { utimes, mkdir, writeFile } from 'node:fs/promises';
import { syncNow, waitSynced, writeNote, readDisk, exists, diskPath, git, sleep, clickElement } from '../lib.mjs';

const FOLDER = '产品与研发/示例项目/', NOTE = '产品与研发/示例项目/属性示例.md', LOCKED = '产品与研发/示例项目/项目说明.md';
const BODY = '\n## 说明\n\n正文在规范属性前后保持一字不差。\n\n- 第一条\n- 第二条\n';
const RAW = `---\nAuthor: [maint]\nupdated: '2026-11-02'\nadded: 2026-11-01\ntags: [orbit/log]\n---\n${BODY}`;
const BACKUP = '.obsidian/plugins/.orbit-board-backup.x';
const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const until = async (fn, tries = 20, wait = 1500) => { for (let i = 0; i < tries; i++) { const value = await fn(); if (value) return value; await sleep(wait); } return null; };
const bodyOf = text => { const match = /^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/.exec(text || ''); return match ? text.slice(match[0].length) : text; };
const editorState = (host, path) => host.eval(async path => {
  const file = window.app.vault.getAbstractFileByPath(path); if (!file) return null;
  let leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file === file);
  if (!leaf) { leaf = window.app.workspace.getLeaf(false); await leaf.openFile(file, { active: true }); }
  await new Promise(resolve => setTimeout(resolve, 800));
  const view = leaf.view, cm = view.editor?.cm;
  return { readOnly: Boolean(cm?.state?.readOnly), bar: Boolean(view.containerEl.querySelector('.orbit-access-bar')), barText: view.containerEl.querySelector('.orbit-access-bar')?.textContent || '' };
}, path);

export default {
  name: 'identity', fixture: 'teamhub', title: 'Identity shows the first-run guide, normalizes properties and enforces folder permissions', devices: ['maint', 'bob1'], timeout: 900000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob1);
    const api = await maint.eval(() => { const a = window.app.plugins.plugins['orbit-identity']?.api; return { access: a?.access?.version ?? null, guide: typeof window.app.plugins.plugins['orbit-identity']?.guide?.status === 'function' }; });
    ctx.require(api.access === 1 && api.guide, `Identity offers api.access and the guide (${JSON.stringify(api)})`);

    const bobs = ctx.env.devices.filter(device => device.login === 'bob').map(device => device.name), started = name => ctx.setup?.[name]?.start?.guide || null;
    ctx.check('the guide opened by itself on a device of bob\'s (bob joined in this run), as a dialog in the main window',
      bobs.some(name => started(name)?.opened === true && started(name).dialog) && bobs.every(name => ['shown', 'done', 'dismissed'].includes(started(name)?.value)), Object.fromEntries(bobs.map(name => [name, started(name)])));
    ctx.check('the guide did not open on maint', started('maint')?.opened === false && started('maint').value === 'existing' && !started('maint').dialog, started('maint'));
    if (await clickElement(bob1, '.modal.orbit-guide .orbit-ui-modal-footer button.mod-primary')) {
      const closed = await until(() => bob1.eval(() => { const status = window.app.plugins.plugins['orbit-identity'].guide.status(); return !document.querySelector('.modal.orbit-guide') && status.value !== 'shown' ? status : null; }), 10, 500);
      ctx.check('its closing button closes the guide on bob1 and records how it ended', ['done', 'dismissed'].includes(closed?.value), closed || await bob1.eval(() => ({ ...window.app.plugins.plugins['orbit-identity'].guide.status(), dialog: Boolean(document.querySelector('.modal.orbit-guide')) })));
    } else ctx.note(`the guide no longer shows on bob1 (${JSON.stringify(await bob1.eval(() => window.app.plugins.plugins['orbit-identity'].guide.status()))}): an earlier scenario closed it or reloaded Identity`);

    await writeNote(maint, NOTE, RAW);
    await sleep(2500); await syncNow(maint); await syncNow(bob1);
    ctx.check('the non-canonical note is on maint\'s disk as written', (await readDisk(ctx.device('maint'), NOTE)) === RAW);
    const headBefore = (await git(ctx.device('maint'), ['rev-parse', 'HEAD'])).trim();
    const dry = await request(maint, { operation: 'document.normalizeAll', dryRun: true });
    const row = dry.value?.rows?.find(item => item.path === NOTE);
    ctx.check('the dry run reports the non-canonical note', dry.ok && Boolean(row?.changes?.length), dry.ok ? { totals: dry.value.totals, row } : dry.error);
    ctx.check('the dry run changes no file', (await readDisk(ctx.device('maint'), NOTE)) === RAW && (await git(ctx.device('maint'), ['status', '--porcelain', '--', NOTE])).trim() === '');
    const refused = await request(bob1, { operation: 'document.normalizeAll', dryRun: false });
    ctx.check('bob (a member) may not apply', !refused.ok && /maintainer|维护者/.test(refused.error), refused);
    const applied = await request(maint, { operation: 'document.normalizeAll', dryRun: false });
    ctx.check('maint applies', applied.ok && applied.value.totals.written >= 1, applied.ok ? applied.value.totals : applied.error);
    await syncNow(maint);
    const after = await readDisk(ctx.device('maint'), NOTE);
    ctx.check('the note\'s front matter is canonical', /^---\nadded: 2026-11-01\nupdated: 2026-11-02\nAuthor:\n {2}- maint\ntags:\n {2}- orbit\/log\n---\n/.test(after || ''), after?.slice(0, 160));
    const was = Buffer.from(bodyOf(RAW), 'utf8'), now = Buffer.from(bodyOf(after) ?? '', 'utf8');
    let differs = 0; while (differs < Math.min(was.length, now.length) && was[differs] === now[differs]) differs++;
    ctx.check('the body is byte for byte the same', was.equals(now), { before: was.length, after: now.length, firstDifference: was.equals(now) ? null : differs });
    const written = (applied.value?.rows || []).filter(item => item.written).map(item => item.path);
    const commits = (await git(ctx.device('maint'), ['log', '--no-merges', '--format=%H', `${headBefore}..HEAD`, '--', ...written])).split('\n').filter(Boolean);
    ctx.check('the apply landed as one commit', commits.length === 1, { commits: commits.length, written: written.length });
    const again = await request(maint, { operation: 'document.normalizeAll', dryRun: true });
    ctx.check('a second dry run reports no change', again.ok && again.value.totals.changed === 0, again.ok ? again.value.totals : again.error);

    const maintDevice = ctx.device('maint'), backup = diskPath(maintDevice, BACKUP);
    await mkdir(backup, { recursive: true }); await writeFile(`${backup}/main.js`, '// previous build (synthetic)\n');
    const old = new Date(Date.now() - 8 * 86400000); await utimes(`${backup}/main.js`, old, old); await utimes(backup, old, old);
    const status = await request(maint, { operation: 'maintenance.status' });
    ctx.check('maintenance.status lists the old installer backup', status.ok && status.value.device.some(item => item.action === 'delete' && item.path === BACKUP), status.ok ? status.value.device.filter(item => item.action === 'delete') : status.error);
    const dirtyBefore = (await git(maintDevice, ['status', '--porcelain'])).trim();
    const cleaned = await until(async () => { const result = await request(maint, { operation: 'maintenance.clean', dryRun: false }); return result.ok ? result : null; }, 10, 2000);
    ctx.check('maintenance.clean removes the backup and nothing else', Boolean(cleaned) && JSON.stringify(cleaned.value.removed.map(item => item.path)) === JSON.stringify([BACKUP]) && !cleaned.value.failed.length, cleaned?.value || 'refused');
    ctx.check('the backup folder is gone', !(await exists(maintDevice, BACKUP)));
    ctx.check('cleaning up changed no tracked file', (await git(maintDevice, ['status', '--porcelain'])).trim() === dirtyBefore);

    const set = await request(maint, { operation: 'access.set', path: FOLDER, rule: { owners: ['maint'], editors: [], duty: '示例项目文档' } });
    ctx.check('maint writes a rule for the example project', set.ok, set.error);
    await syncNow(maint);
    const check = () => request(bob1, { operation: 'access.check', action: 'edit', path: LOCKED });
    const arrived = await until(async () => { await syncNow(bob1); await sleep(800); const answer = await check(); return answer.ok && answer.value.ok === false ? answer.value : null; }, 10, 1000);
    ctx.check('after one sync, access.check on bob1 answers not ok with maint as owner', Boolean(arrived) && arrived.owners.includes('maint') && arrived.reason === 'folder', arrived);
    ctx.check('bob cannot change the rules', !(await request(bob1, { operation: 'access.set', path: FOLDER, rule: { owners: ['bob'] } })).ok);
    const soft = await editorState(bob1, LOCKED);
    ctx.check('with enforce off the bar shows on bob1', soft?.bar === true, soft);
    ctx.check('with enforce off the editor on bob1 is writable', soft?.readOnly === false, soft);
    const typed = await bob1.eval(async locked => {
      const file = window.app.vault.getAbstractFileByPath(locked);
      if (!file) return { error: 'no file' };
      const leaf = window.app.workspace.getLeaf('tab');
      await leaf.openFile(file, { active: true, state: { mode: 'source' } });
      await new Promise(resolve => setTimeout(resolve, 400));
      const view = leaf.view, editor = view?.editor, mode = view?.getMode?.() ?? null;
      if (!editor || mode !== 'source') return { error: 'no source editor', mode };
      const lines = editor.getValue().split('\n'), at = lines.findIndex(line => line.includes('验证通知')), line = at >= 0 ? at : lines.length - 1;
      editor.focus(); editor.setCursor({ line, ch: editor.getLine(line).length });
      editor.replaceSelection('\n- bob 补充的一条');
      await view.save?.();
      return { ok: editor.getValue().includes('bob 补充的一条'), mode };
    }, LOCKED);
    ctx.check('bob can still type in the note', typed?.ok === true, typed);
    const bobDevice = ctx.device('bob1');
    const saved = await until(async () => ((await readDisk(bobDevice, LOCKED)) || '').includes('bob 补充的一条') || null, 20, 500);
    ctx.check('bob\'s line reaches the note on bob1\'s disk', Boolean(saved));
    const committed = await until(async () => { await syncNow(bob1); const line = (await git(bobDevice, ['log', '-1', '--format=%ae', '--', LOCKED])).trim(); return line.startsWith('bob@') || line.includes('+bob@') ? line : null; }, 10, 1000);
    ctx.check('Orbit Sync on bob1 commits bob\'s change of the note', Boolean(committed), committed || await bob1.eval(() => window.app.plugins.plugins['orbit-sync']?.api?.status?.() ?? null));
    const enforced = await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.access.setEnforce(true); return window.app.plugins.plugins['orbit-identity'].api.access.enforce(); });
    ctx.check('maint turns enforce on', enforced === true);
    await syncNow(maint);
    const locked = await until(async () => { await syncNow(bob1); await sleep(800); const state = await editorState(bob1, LOCKED); return state?.readOnly ? state : null; }, 10, 1000);
    ctx.check('with enforce on the editor of that note is read-only on bob1', Boolean(locked), locked);
    ctx.check('the bar still shows on bob1', locked?.bar === true, locked);
    const own = await editorState(maint, LOCKED);
    ctx.check('the same note is writable on maint', own?.readOnly === false && own.bar === false, own);
    const readHistory = () => maint.eval(async folder => { const page = await window.app.plugins.plugins['orbit-identity'].api.access.history(folder); return page.sessions.map(session => ({ login: session.login, access: session.access, notes: session.notes.map(note => note.path) })); }, FOLDER);
    let history = await readHistory();
    for (let round = 0; round < 10 && !history.some(session => session.login === 'bob' && session.notes.includes(LOCKED)); round += 1) { await syncNow(bob1); await syncNow(maint); await sleep(1000); history = await readHistory(); }
    ctx.check('the folder\'s history lists maint\'s editing sessions', history.some(session => session.login === 'maint' && !session.access), history.slice(0, 6));
    ctx.check('the folder\'s history lists bob\'s editing session', history.some(session => session.login === 'bob' && session.notes.includes(LOCKED)), history.slice(0, 6));
    ctx.check('the rule change shows as a permission change', history.some(session => session.access), history.slice(0, 6));
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.access.setEnforce(false); return true; });
    await syncNow(maint);
  },
};
