// Editing hold (brief §1.5, §2.2): maint types in one section over several sync cycles; every cycle reaches bob1 in
// real time, but bob1 gets no notification while the session is open, then exactly one row (and at most one banner) for
// the net change. A mention typed and deleted again before the end never notifies. The sender's commits carry
// `Orbit-Editing:` trailers for the note. Takes HOLD_MS (4 min) after the last commit, plus polling.
import { createRequire } from 'node:module';
import { syncNow, readNote, notifyList, notifyRefresh, banners, openAndPlaceCursor, openInbox, log, sleep } from '../lib.mjs';

const { HOLD_MS, parseTrailers } = createRequire(import.meta.url)('../../editing.js');
const REL = '项目/协作测试/编辑保持.md';
const mine = row => JSON.stringify(row).includes(REL);

async function bobView(bob) {
  await syncNow(bob); await notifyRefresh(bob);
  const list = await notifyList(bob) || {};
  const shown = (list.activity || []).filter(mine);
  const sent = (await banners(bob)).filter(b => `${b.title} ${b.body}`.includes('编辑保持'));
  return { shown, sent, text: await readNote(bob, REL) };
}

export default {
  name: 'editing-hold', title: 'A types over several sync cycles → B gets exactly one notification after the session', devices: ['maint', 'bob1'], timeout: HOLD_MS + 360000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    const before = (await log(ctx.device('maint'), 'HEAD', 1))[0].sha;
    const placed = await openAndPlaceCursor(maint, REL, '这里是草稿区。');
    ctx.check('maint has the note open with the cursor in 草稿', Boolean(placed), placed);
    const steps = ['第一轮：补充背景。', '第二轮：@bob 临时提及', null, '第三轮：结论写在这里，@bob 请看。'];
    const during = [];
    for (const [i, step] of steps.entries()) {
      if (step === null) {
        // Delete the transient mention through the editor (an editor change, as a user would).
        await maint.eval(rel => { const editor = window.app.workspace.activeEditor?.editor; const text = editor.getValue(), at = text.indexOf('第二轮：@bob 临时提及');
          if (at < 0) return false; const from = editor.offsetToPos(at), to = editor.offsetToPos(at + '第二轮：@bob 临时提及'.length); editor.replaceRange('', from, to); return true; }, REL);
      } else { await maint.type(i ? ` ${step}` : `\n${step}`); }
      await sleep(4000);
      const pushed = await syncNow(maint);
      const view = await bobView(bob);
      during.push({ round: i + 1, pushed: pushed?.state, bobHasText: Boolean(step && view.text?.includes(step)), rows: view.shown.length, banners: view.sent.length });
    }
    ctx.check('each cycle reached bob1 in real time', during.filter(d => d.bobHasText).length >= 2, during);
    ctx.check('no row and no banner on bob1 while maint is typing', during.every(d => d.rows === 0 && d.banners === 0), during);
    const commits = (await log(ctx.device('maint'), `${before}..HEAD`, 50)).filter(c => c.email === 'maint@users.noreply.github.com' && !c.subject.startsWith('Merge'));
    const trailers = commits.flatMap(c => parseTrailers(`${c.subject}\n\n${c.body}`)).filter(t => t.path === REL);
    ctx.check('maint\'s sync commits carry Orbit-Editing trailers for the note', trailers.length >= 1, { commits: commits.length, trailers: trailers.map(t => `${t.session} ${t.section || ''}`) });
    ctx.check('one editing session for the whole typing run', new Set(trailers.map(t => t.session)).size === 1, [...new Set(trailers.map(t => t.session))]);
    // End the session: move away from the note; the receiver then holds until HOLD_MS after the last commit.
    await maint.eval(async () => { const leaf = window.app.workspace.getLeaf(false); await leaf.setViewState({ type: 'empty' }); return true; });
    await sleep(4000); await syncNow(maint);
    const lastCommit = Date.now();
    ctx.note(`waiting up to ${Math.round((HOLD_MS + 120000) / 1000)} s for the hold to end`);
    let view, arrived = 0;
    while (Date.now() - lastCommit < HOLD_MS + 120000) {
      view = await bobView(bob);
      if (view.shown.length) { arrived = Date.now(); break; }
      await sleep(15000);
    }
    await sleep(20000); view = await bobView(bob);
    ctx.check('exactly one row on bob1 for the finished change', view.shown.length === 1, view.shown.map(r => ({ id: r.id, kind: r.kind, reason: r.reason })));
    ctx.check('the row arrived only after the hold', arrived && arrived - lastCommit >= HOLD_MS - 30000, arrived ? `${Math.round((arrived - lastCommit) / 1000)} s after the last commit` : 'never');
    ctx.check('at most one banner on bob1 for the change', view.sent.length <= 1, view.sent);
    ctx.check('the transient mention never notified', !JSON.stringify(view.sent).includes('临时提及') && !view.shown.some(r => JSON.stringify(r).includes('临时提及')));
    ctx.check('the final text has the persistent mention, not the transient one', view.text?.includes('@bob 请看') && !view.text?.includes('临时提及'));
    await openInbox(bob); await ctx.shot(bob, 'inbox-after-hold');
  },
};
