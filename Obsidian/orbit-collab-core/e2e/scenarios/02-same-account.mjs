// Two devices of one GitHub account (bob1, bob2) see identical Notify state (brief §1.3b, §2.1): the same activity rows
// with the same IDs, and a row read or a to-do archived on one device is read or archived on the other after one sync.
// Acts through Notify's public API (api.markRead, api.archive); a build without them reports BLOCKED.
import { createRequire } from 'node:module';
import { syncNow, commitOld, notifyList, notifyRefresh, openInbox, sleep } from '../lib.mjs';

const { STALE_MS } = createRequire(import.meta.url)('../../editing.js');

const MENTION = '项目/示例项目/同账号提及.md', REVIEW = '项目/示例项目/待审阅页面.md';
const isRead = row => row.read === true || Boolean(row.readAt);
async function rowsFor(host) {
  await notifyRefresh(host);
  const list = await notifyList(host) || {};
  return { activity: (list.activity || []).filter(r => r.path === MENTION || r.page === MENTION || JSON.stringify(r).includes(MENTION)),
    todo: (list.todo || []).filter(r => JSON.stringify(r).includes(REVIEW)), all: list };
}

export default {
  name: 'same-account', title: 'Two devices of one login: read a row and archive a to-do on A → B identical', devices: ['maint', 'bob1', 'bob2'], timeout: 300000,
  async run(ctx) {
    const { maint, bob1, bob2 } = ctx.hosts;
    // A commit without an editing session is held until GROUP_GAP_MS after it arrived; one dated older than STALE_MS
    // is a finished change on arrival, so the rows appear at once (no 5-minute wait).
    const date = await commitOld(maint, ctx.device('maint'), {
      [MENTION]: '# 同账号提及\n\n@bob 请确认第二段的数据。\n',
      [REVIEW]: '---\norigin: agent\nstatus: review\norbit_reviewers: [bob]\n---\n\n# 待审阅页面\n\n智能体写的页面，请 bob 审阅。\n',
    }, 'docs: mention bob and ask for a review', STALE_MS + 5 * 60000);
    ctx.note(`mention commit dated ${date}`);
    await syncNow(maint);
    await syncNow(bob1); await syncNow(bob2);
    let a, b;
    for (let i = 0; i < 30; i++) { [a, b] = [await rowsFor(bob1), await rowsFor(bob2)]; if (a.activity.length && b.activity.length && a.todo.length && b.todo.length) break; await sleep(2000); }
    ctx.check('bob1 has the mention row and the review to-do', a.activity.length >= 1 && a.todo.length >= 1, { activity: a.activity.map(r => r.kind), todo: a.todo.map(r => r.kind), feed: a.all.feed, error: a.all.error });
    ctx.check('bob2 has the mention row and the review to-do', b.activity.length >= 1 && b.todo.length >= 1, { activity: b.activity.map(r => r.kind), todo: b.todo.map(r => r.kind), feed: b.all.feed, error: b.all.error });
    const ids = list => list.map(r => r.id).sort().join(',');
    ctx.check('both devices show the same activity row IDs (deterministic rows)', a.activity.length && ids(a.activity) === ids(b.activity), { bob1: ids(a.activity), bob2: ids(b.activity) });
    if (!a.activity.length || !a.todo.length) return;
    const row = a.activity[0], todo = a.todo[0];
    const acted = await bob1.eval(async (rowId, todoId) => {
      const api = window.app.plugins.plugins['orbit-notify']?.api, out = {};
      if (typeof api?.markRead === 'function') out.read = await api.markRead([rowId]);
      if (typeof api?.archive === 'function') out.archived = await api.archive([todoId]);
      return out;
    }, row.id, todo.id);
    ctx.require(acted.read && acted.archived, `Notify api.markRead/api.archive missing (markRead: ${Boolean(acted.read)}, archive: ${Boolean(acted.archived)})`);
    // markRead may update nothing: a row older than the account's feed:readBefore is already read.
    ctx.check('api.archive archived the to-do on bob1', acted.archived.updated >= 1, acted);
    const own = (await rowsFor(bob1)).activity.find(x => x.id === row.id);
    ctx.check('the row is read on bob1 after api.markRead', Boolean(own && isRead(own)), { markRead: acted.read, read: own?.read });
    await sleep(1500);
    const stateFile = await bob1.eval(() => window.app.vault.adapter.list('Agent/collaboration/accounts/bob').then(l => l.files).catch(() => []));
    ctx.check('bob1 wrote its Notify account state file', stateFile.some(f => /\/notify--[^/]+\.json$/.test(f)), stateFile);
    await syncNow(bob1); await syncNow(bob2);
    let after;
    for (let i = 0; i < 20; i++) { after = await rowsFor(bob2); const r = after.activity.find(x => x.id === row.id), t = after.todo.find(x => x.id === todo.id); if (r && isRead(r) && (!t || t.archived)) break; await sleep(1500); }
    const r2 = after.activity.find(x => x.id === row.id), t2 = after.todo.find(x => x.id === todo.id);
    ctx.check('the row read on bob1 is read on bob2', Boolean(r2 && isRead(r2)), r2 ? { read: r2.read } : 'row missing on bob2');
    ctx.check('the to-do archived on bob1 is archived on bob2', Boolean(!t2 || t2.archived), t2 ? { archived: t2.archived } : 'not listed');
    const final1 = await rowsFor(bob1);
    const view = list => JSON.stringify(list.all.activity?.map(r => [r.id, isRead(r)]).sort());
    ctx.check('the whole activity list (IDs and read flags) is identical on both devices', view(final1) === view(after), { bob1: final1.all.activity?.length, bob2: after.all.activity?.length });
    await openInbox(bob1); await openInbox(bob2);
    await ctx.shot(bob1, 'inbox'); await ctx.shot(bob2, 'inbox');
  },
};
