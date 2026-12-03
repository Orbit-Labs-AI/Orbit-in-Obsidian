import { syncNow, installNextBuild, reloadPlugins, buildOf, sleep, pollUntil, writeNote, runCommand } from '../lib.mjs';

const NOTE = '产品与研发/评论测试/新旧版本共存.md';
const AGENT = Object.freeze({ harness: 'E2E Harness', model: 'Model X' });
const request = (host, operation, body = {}) => host.eval(async (operation, body) => {
  const api = window.app.plugins.plugins['orbit-identity']?.api;
  try { return { ok: true, result: await api.request({ operation, ...body }) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, operation, body);
const health = host => host.eval(() => { const api = window.app.plugins.plugins['orbit-identity']?.api; let errors = []; try { errors = api.errors(); } catch (error) { errors = [String(error?.message || error)]; } return errors; });
const dialogOpen = host => host.eval(() => Boolean(document.querySelector('.modal-container')));

export default {
  name: 'comments-mixed-builds', title: 'With comment format 2 off, agent comments, replies and state changes written by this build reach a device that still runs the previous build without a journal error, shown as the operator\'s', devices: ['maint', 'bob1'], fixture: 'teamhub', upgrade: true, timeout: 600000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1, env = ctx.env;
    const previous = await buildOf(bob);
    if (!await dialogOpen(bob)) await runCommand(bob, 'command-palette:open');
    ctx.defer(async () => { for (let i = 0; i < 3 && await dialogOpen(bob); i++) await bob.key('Escape', 'Escape', 27); });
    ctx.require(await dialogOpen(bob), 'no dialog holds bob1 on the previous build');
    await writeNote(maint, NOTE, ['# 共存', '旧版本设备也要能读到的段落。', ''].join('\n'));
    for (let i = 0; i < 2; i++) { await syncNow(maint); await syncNow(bob); }
    await installNextBuild(maint, ctx.device('maint'), env);
    await reloadPlugins(maint, env.nextPlugins);
    await sleep(3000);
    const probe = { maint: await request(maint, 'comment.format.get'), bob: await request(bob, 'comment.format.get') };
    ctx.check('maint runs this build (it answers comment.format.get) and bob1 still runs the previous build (it does not)', probe.maint.ok && !probe.bob.ok, { maint: probe.maint.ok, bob: probe.bob.error });
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
    const format = await request(maint, 'comment.format.get');
    ctx.check('comment format 2 is off', format.ok && format.result.format === 1, format.ok ? { format: format.result.format, blocking: format.result.blocking.map(item => item.login) } : format);
    const posted = await request(maint, 'comment.post', { path: NOTE, selector: { quote: '旧版本设备也要能读到的段落。' }, text: '新版本的智能体评论。', agent: AGENT });
    const replied = posted.ok ? await request(maint, 'comment.reply', { threadId: posted.result.id, text: '新版本的智能体回复。', agent: AGENT, expectedHeads: posted.result.heads }) : posted;
    const resolved = replied.ok ? await request(maint, 'comment.state', { id: posted.result.id, resolved: true, agent: AGENT, expectedHeads: replied.result.heads }) : replied;
    ctx.check('this build writes an agent comment, a reply and a resolve in format 1 with provenance', resolved.ok && resolved.result.comments.every(comment => comment.format === 1 && comment.authors.join(',') === 'agent,maint'), resolved.ok ? resolved.result.comments.map(comment => [comment.format, comment.authors]) : resolved);
    for (let i = 0; i < 3; i++) { await syncNow(maint); await syncNow(bob); }
    const arrived = await pollUntil(async () => {
      await syncNow(bob);
      const answer = await request(bob, 'comment.query', { path: NOTE });
      const topics = answer.ok ? answer.result || [] : [];
      const topic = topics.find(item => item.id === posted.result?.id);
      return topic ? { topic: { id: topic.id, resolved: topic.resolved, authors: topic.authors, comments: (topic.comments || []).length } } : null;
    }, { tries: 15, waitMs: 1500 });
    ctx.check('the previous build on bob1 reads the thread, its reply and its resolved state', Boolean(arrived) && arrived.topic.resolved === true && arrived.topic.comments === 2 && arrived.topic.authors.includes('maint'), arrived);
    const errors = await health(bob);
    ctx.check('the previous build reports no journal error', errors.length === 0, errors.slice(0, 3));
    const still = await request(bob, 'comment.format.get');
    ctx.check('bob1 still runs the previous build at the end', !still.ok && (await buildOf(bob)) === previous, { bob: still.error });
    const consoleErrors = await ctx.consoleErrors(bob, /journal|comment|Unknown record field/i);
    ctx.check('no journal or comment console error on the previous build', consoleErrors.length === 0, consoleErrors.slice(0, 3));
  },
};
