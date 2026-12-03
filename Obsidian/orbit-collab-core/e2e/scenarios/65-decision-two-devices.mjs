import { syncNow, waitSynced, sleep, pollUntil, pluginRequest, writeNote, afterFrames } from '../lib.mjs';

const PAGE = '产品与研发/对照测试/双设备投票.md';
const VOTE = '双设备投票 65';
const voteTodos = host => host.eval(title => {
  const plugin = window.app.plugins.plugins['orbit-notify'];
  return plugin.api.query().then(rows => rows.filter(row => row.kind === 'decision' && row.title === title).map(row => row.category));
}, VOTE);
const archivedRow = host => host.eval(title => [...document.querySelectorAll('.orbit-notify-pane[data-pane="archived"] .orbit-notify-row')]
  .filter(row => row.textContent.includes(title)).map(row => ({ text: row.textContent.replace(/\s+/g, ' ').trim().slice(0, 100), restore: Boolean(row.querySelector('[data-action="restore"]')) })), VOTE);
const decisionsCount = host => host.eval(async () => { const notify = window.app.plugins.plugins['orbit-notify']; await notify.renderCount(); return notify.api.sections()?.todo?.decisions ?? null; });
const openTodo = host => host.eval(async () => {
  const plugin = window.app.plugins.plugins['orbit-notify'];
  plugin.setTab('todo'); await plugin.api.open(); plugin.setPaneOpen('todo', 'archived', true);
  await window.app.workspace.getLeavesOfType('orbit-notify-inbox')[0]?.view?.render(true);
  return true;
});

export default {
  name: 'decision-two-devices', title: 'A vote that ends while two devices of its voter show its to-do settles on both, without Restore, and both numbers drop',
  devices: ['maint', 'bob1', 'bob2'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const { maint, bob1, bob2 } = ctx.hosts;
    for (const host of [maint, bob1, bob2]) await waitSynced(host);
    await writeNote(maint, PAGE, '---\nAuthor:\n  - maint\n---\n\n## 双设备\n\n这里需要投票。\n');
    const vote = await pluginRequest(maint, 'orbit-decisions', { operation: 'decision.create', values: { title: VOTE, options: ['甲', '乙'], mode: 'single', allowOther: false, eligible: ['maint', 'bob'] }, insert: { path: PAGE } });
    ctx.check('maint opens a vote that bob may answer', vote.ok, JSON.stringify(vote).slice(0, 160));
    await syncNow(maint);
    for (const host of [bob1, bob2]) { await syncNow(host); await openTodo(host); }
    const shown = await pollUntil(async () => {
      const both = await Promise.all([bob1, bob2].map(voteTodos));
      return both.every(list => list.includes('vote')) ? both : null;
    }, { tries: 30, waitMs: 1000 });
    ctx.check('both of bob\'s devices show the vote as a to-do', Boolean(shown), JSON.stringify(shown));
    const before = await Promise.all([bob1, bob2].map(decisionsCount));
    const id = vote.value?.decision?.id;
    const cast = await maint.eval(async id => {
      const record = window.app.plugins.plugins['orbit-identity'].api.get('decision', id), option = record?.values?.options?.[0]?.id;
      try { await window.app.plugins.plugins['orbit-decisions'].api.vote(id, [option]); return { ok: true, option }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
    }, id);
    ctx.check('maint votes, so the vote may end', cast.ok, JSON.stringify(cast));
    await sleep(500);
    const end = async () => {
      const heads = await maint.eval(id => window.app.plugins.plugins['orbit-identity'].api.get('decision', id)?.heads || [], id);
      return pluginRequest(maint, 'orbit-decisions', { operation: 'decision.end', id, expectedHeads: heads });
    };
    let ended = await end();
    if (!ended.ok) { await sleep(1500); ended = await end(); }
    ctx.check('maint ends the vote', ended.ok, JSON.stringify(ended).slice(0, 160));
    await syncNow(maint);
    for (const host of [bob1, bob2]) await syncNow(host);
    const settled = await pollUntil(async () => {
      const both = await Promise.all([bob1, bob2].map(voteTodos));
      return both.every(list => !list.includes('vote')) ? both : null;
    }, { tries: 30, waitMs: 1000 });
    ctx.check('on both devices the vote leaves the open to-dos by itself', Boolean(settled), JSON.stringify(settled));
    const after = await Promise.all([bob1, bob2].map(decisionsCount));
    ctx.check('on both devices the Decisions number drops by one', before.every((value, index) => value !== null && after[index] === value - 1), { before, after });
    for (const host of [bob1, bob2]) { await openTodo(host); await afterFrames(host, 4); }
    const rows = await Promise.all([bob1, bob2].map(archivedRow));
    ctx.check('on both devices it waits under Archived as ended, without Restore', rows.every(list => list.length === 1 && !list[0].restore), JSON.stringify(rows));
    await ctx.shot(bob1, 'archived-bob1');
    await ctx.shot(bob2, 'archived-bob2');
  },
};
