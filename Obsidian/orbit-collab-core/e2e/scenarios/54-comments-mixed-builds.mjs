import { syncNow, installNextBuild, reloadPlugins, sleep, pollUntil, writeNote, runCommand } from '../lib.mjs';

const NOTE = '产品与研发/评论测试/新旧版本共存.md';
const AGENT = Object.freeze({ harness: 'E2E Harness', model: 'Model X' });
const UNKNOWN = 'Unknown record field';
const request = (host, operation, body = {}) => host.eval(async (operation, body) => {
  const api = window.app.plugins.plugins['orbit-identity']?.api;
  try { return { ok: true, result: await api.request({ operation, ...body }) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, operation, body);
const errorsOf = host => host.eval(() => {
  const api = window.app.plugins.plugins['orbit-identity']?.api;
  try { return (api.errors() || []).map(item => ({ path: String(item?.path || ''), message: String(item?.message || item) })); } catch (error) { return [{ path: '', message: String(error?.message || error) }]; }
});
const dialogOpen = host => host.eval(() => Boolean(document.querySelector('.modal-container')));
const commentOnPreviousBuild = (host, path, quote, text) => host.eval(async (path, quote, text) => {
  const plugin = window.app.plugins.plugins['orbit-identity'], api = plugin?.api;
  try {
    const doc = plugin.workspaceService?.documents?.get(path);
    if (!doc) return { ok: false, error: 'the note is not indexed yet' };
    const raw = await window.app.vault.adapter.read(path), from = raw.indexOf(quote);
    const anchor = await api.request({ operation: 'comment.capture', path, expectedHash: doc.source.documentHash, from, to: from + quote.length });
    const added = await api.request({ operation: 'comment.add', topicKind: 'document', anchor, text, expectedSourceHash: anchor.documentHash });
    return { ok: true, id: added.id };
  } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, path, quote, text);
const threadsOf = async host => {
  const answer = await request(host, 'comment.threads', { path: NOTE, state: 'all', limit: 100 });
  if (!answer.ok) return answer;
  return answer.result.threads.map(thread => ({ id: thread.id, state: thread.state, comments: thread.comments.map(comment => ({ id: comment.id, authors: comment.authors.join(','), agent: comment.agent?.harness || '' })) }))
    .sort((a, b) => a.id.localeCompare(b.id));
};
const eventsOnDisk = (host, id) => host.eval(async id => {
  const adapter = window.app.vault.adapter, root = 'Collaboration/log/events', found = [];
  const walk = async folder => {
    const listing = await adapter.list(folder);
    for (const file of listing.files) if (file.endsWith('.json')) { try { const value = JSON.parse(await adapter.read(file)); if (value.entityId === id) found.push(Array.isArray(value.patch?.authors)); } catch { found.push(false); } }
    for (const sub of listing.folders) await walk(sub);
  };
  if (await adapter.exists(root)) await walk(root);
  return found;
}, id);

export default {
  name: 'comments-mixed-builds', title: 'A device on a build before 0.1.0-dev.18 stops its journal at the first comment record of this build and reports the unknown field; once it loads this build, every comment written on both sides during the gap is there, once', devices: ['maint', 'bob1'], fixture: 'teamhub', upgrade: true, timeout: 600000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1, env = ctx.env;
    if (!await dialogOpen(bob)) await runCommand(bob, 'command-palette:open');
    ctx.defer(async () => { for (let i = 0; i < 3 && await dialogOpen(bob); i++) await bob.key('Escape', 'Escape', 27); });
    ctx.require(await dialogOpen(bob), 'no dialog holds bob1 on the previous build');
    await writeNote(maint, NOTE, ['# 共存', '旧版本设备写下的段落。', '', '新版本设备写下的段落。', '', '更新前最后写下的段落。', ''].join('\n'));
    for (let i = 0; i < 2; i++) { await syncNow(maint); await syncNow(bob); }
    const before = await pollUntil(async () => { const made = await commentOnPreviousBuild(bob, NOTE, '旧版本设备写下的段落。', '旧版本写下的评论。'); return made.ok ? made : null; }, { tries: 12, waitMs: 1500 });
    ctx.require(Boolean(before), 'bob1 could not comment on the previous build');
    for (let i = 0; i < 2; i++) { await syncNow(bob); await syncNow(maint); }

    await installNextBuild(maint, ctx.device('maint'), env);
    await reloadPlugins(maint, env.nextPlugins);
    await sleep(3000);
    const probe = { maint: await request(maint, 'comment.threads', { path: NOTE }), bob: await request(bob, 'comment.threads', { path: NOTE }) };
    ctx.check('maint runs this build (it answers comment.threads) and bob1 still runs the previous build (it does not)', probe.maint.ok && !probe.bob.ok, { maint: probe.maint.ok ? probe.maint.result.total : probe.maint.error, bob: probe.bob.error });
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
    const posted = await request(maint, 'comment.post', { path: NOTE, selector: { quote: '新版本设备写下的段落。' }, text: '新版本的智能体评论。', agent: AGENT });
    const oldThread = await pollUntil(async () => { const answer = await request(maint, 'comment.thread', { id: before.id }); return answer.ok ? answer : null; }, { tries: 12, waitMs: 1500 });
    ctx.check('this build reads the previous build\'s comment as written by its member alone', Boolean(oldThread) && oldThread.result.comments[0].authors.length === 1 && oldThread.result.comments[0].agent === null, oldThread ? oldThread.result.comments[0].authors : 'not seen');
    const replied = oldThread ? await request(maint, 'comment.reply', { threadId: before.id, text: '新版本的智能体回复旧评论。', agent: AGENT, expectedHeads: oldThread.result.heads }) : { ok: false, error: 'the old thread is not on maint' };
    const resolved = posted.ok ? await request(maint, 'comment.state', { id: posted.result.id, resolved: true, agent: AGENT, expectedHeads: posted.result.heads }) : posted;
    ctx.check('with nothing prepared, this build writes an agent thread, an agent reply on the old thread and a resolve, each with its authors in the record', posted.ok && replied.ok && resolved.ok && resolved.result.comments[0].authors.join(',') === 'agent,maint'
      && resolved.result.comments[0].changes.some(change => change.to === 'resolved' && change.authors.join(',') === 'agent,maint') && replied.result.comments.some(comment => comment.depth === 1 && comment.authors.join(',') === 'agent,maint'),
      { posted: posted.ok || posted.error, replied: replied.ok || replied.error, resolved: resolved.ok ? resolved.result.comments[0].changes : resolved.error });
    const gap = await commentOnPreviousBuild(bob, NOTE, '更新前最后写下的段落。', '旧版本在间隙中写下的评论。');
    ctx.check('bob1, still on the previous build and not yet synced, comments during the gap', gap.ok, gap);

    for (let i = 0; i < 3; i++) { await syncNow(maint); await syncNow(bob); }
    const stopped = await pollUntil(async () => { await syncNow(bob); const errors = await errorsOf(bob); return errors.some(item => item.message.includes(UNKNOWN)) ? errors : null; }, { tries: 15, waitMs: 1500 });
    ctx.check('the previous build meets a record of this build and reports the unknown field instead of dropping it', Boolean(stopped), stopped ? stopped.slice(0, 3) : await errorsOf(bob));
    const kept = posted.ok ? await eventsOnDisk(bob, posted.result.id) : [];
    ctx.check('the records of this build stay on the previous build\'s disk exactly as they arrived', kept.length >= 2 && kept.every(Boolean), kept);
    const onMaint = await pollUntil(async () => { await syncNow(maint); const threads = await threadsOf(maint); return Array.isArray(threads) && threads.some(thread => thread.id === gap.id) ? threads : null; }, { tries: 15, waitMs: 1500 });
    const gapThread = onMaint?.find(thread => thread.id === gap.id);
    ctx.check('this build reads the comment written on the previous build during the gap, by its member alone', Boolean(gapThread) && gapThread.comments.length === 1 && !gapThread.comments[0].authors.includes('agent') && gapThread.comments[0].authors.split(',').length === 1, onMaint);

    for (let i = 0; i < 3 && await dialogOpen(bob); i++) await bob.key('Escape', 'Escape', 27);
    await syncNow(bob);
    await reloadPlugins(bob, env.nextPlugins);
    let upgraded = await pollUntil(async () => { const answer = await request(bob, 'comment.threads', { path: NOTE }); return answer.ok ? answer : null; }, { tries: 8, waitMs: 1500 });
    if (!upgraded) {
      await installNextBuild(bob, ctx.device('bob1'), env);
      await reloadPlugins(bob, env.nextPlugins);
      upgraded = await pollUntil(async () => { const answer = await request(bob, 'comment.threads', { path: NOTE }); return answer.ok ? answer : null; }, { tries: 10, waitMs: 1500 });
    }
    ctx.require(Boolean(upgraded), 'bob1 did not load this build');
    const clean = await pollUntil(async () => ((await errorsOf(bob)).length === 0 ? true : null), { tries: 10, waitMs: 1500 });
    ctx.check('once bob1 runs this build it reads the journal without an error and without any repair', clean === true, await errorsOf(bob));
    const both = await pollUntil(async () => {
      await syncNow(bob); await syncNow(maint);
      const a = await threadsOf(maint), b = await threadsOf(bob);
      return Array.isArray(a) && Array.isArray(b) && a.length === 3 && JSON.stringify(a) === JSON.stringify(b) ? { a, b } : null;
    }, { tries: 15, waitMs: 2000 });
    const ids = both ? both.a.flatMap(thread => thread.comments.map(comment => comment.id)) : [];
    const old = both?.a.find(thread => thread.id === before.id), agentThread = both?.a.find(thread => thread.id === posted.result?.id);
    ctx.check('both devices show the same three threads: the two from the previous build by their member, the agent thread resolved, and the agent reply on the old thread; nothing lost, nothing twice',
      Boolean(both) && ids.length === 4 && new Set(ids).size === 4 && old?.comments.length === 2 && old.comments[1].authors === 'agent,maint' && agentThread?.state === 'resolved' && agentThread.comments[0].authors === 'agent,maint',
      both ? both.a : { maint: await threadsOf(maint), bob: await threadsOf(bob) });
  },
};
