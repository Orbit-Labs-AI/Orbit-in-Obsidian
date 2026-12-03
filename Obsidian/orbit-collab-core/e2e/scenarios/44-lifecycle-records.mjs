import { waitSynced, writeNote, sleep, pollUntil } from '../lib.mjs';

const DIR = '产品与研发/生命周期记录';
const HOME = DIR + '/决策所在页.md', REVIEWED = DIR + '/待审阅页.md';
const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const decisions = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-decisions'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const until = (fn, tries = 30, waitMs = 1000) => pollUntil(fn, { tries, waitMs });

export default {
  name: 'lifecycle-records', fixture: 'teamhub', title: 'Document lifecycle with decisions, a review in flight and a comment thread: archive flags, kept threads, restore', devices: ['maint'], timeout: 900000,
  async run(ctx) {
    const { maint } = ctx.hosts;
    await waitSynced(maint);
    ctx.require(await maint.eval(() => window.app.plugins.plugins['orbit-identity']?.api?.references?.version === 1 && typeof window.app.plugins.plugins['orbit-decisions']?.api?.placements === 'function'), 'Identity offers api.references and Decisions api.placements');
    await writeNote(maint, HOME, '# 决策所在页\n\n第一段正文，评论锚点在这里。\n\n第二段。\n');
    await writeNote(maint, REVIEWED, '---\nAuthor: [maint]\nOwner: maint\nReviewer: [bob]\n---\n\n# 待审阅页\n\n请审阅。\n');
    await sleep(1500);
    const created = await decisions(maint, { operation: 'decision.create', values: { title: '生命周期 决策', options: ['甲方案', '乙方案'] }, start: false, insert: { path: HOME } });
    const decisionId = created.value?.id || created.value?.decision?.id || '';
    ctx.check('Decisions places a draft vote in the page', created.ok && Boolean(decisionId), created.ok ? created.value : created.error);
    const placed = await until(() => maint.eval((id, path) => (window.app.plugins.plugins['orbit-decisions'].api.placements()[path] || []).includes(id), decisionId, HOME), 30, 1000);
    ctx.check('Decisions reports the block placement of the vote through api.placements()', Boolean(placed));
    const capture = () => maint.eval(async path => {
      const api = window.app.plugins.plugins['orbit-identity'].api, file = window.app.vault.getAbstractFileByPath(path);
      const raw = await window.app.vault.read(file);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
      const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      try {
        const anchor = await api.request({ operation: 'comment.capture', path, expectedHash: hash });
        const added = await api.request({ operation: 'comment.add', topicKind: 'document', text: '生命周期 评论', anchor, expectedSourceHash: anchor.documentHash, expectedHeads: [] });
        return { id: added?.id || null };
      } catch (error) { return { error: String(error?.message || error) }; }
    }, HOME);
    let thread = await capture();
    for (let attempt = 0; attempt < 10 && !thread.id; attempt++) { await sleep(1000); thread = await capture(); }
    ctx.check('maint opens a comment thread on the page once Obsidian indexed the inserted vote', Boolean(thread.id), thread);
    const review = await request(maint, { operation: 'review.request', path: REVIEWED });
    ctx.check('maint asks bob to review the other page', review.ok, review.ok ? 'requested' : review.error);

    const impact = await until(async () => {
      const result = await request(maint, { operation: 'lifecycle.impact', paths: [HOME] });
      return result.ok && result.value.items.some(item => item.id === decisionId) && result.value.items.some(item => item.id === thread.id) ? result : null;
    }, 20, 1500) || await request(maint, { operation: 'lifecycle.impact', paths: [HOME] });
    const item = id => impact.value?.items?.find(entry => entry.id === id);
    ctx.check('the vote placed only in the page loses its last document; maint, its owner, may archive it', item(decisionId)?.reason === 'documents' && item(decisionId)?.locked === false, item(decisionId) || impact.error);
    ctx.check('the open thread lives in the page and may be kept', item(thread.id)?.reason === 'home' && item(thread.id)?.may?.rescue === true, item(thread.id));
    const archived = await request(maint, { operation: 'document.archive', paths: [HOME], dryRun: false, choices: { ['decision:' + decisionId]: 'archive', ['comment:' + thread.id]: 'keep' } });
    const step = archived.value?.operation?.items?.find(entry => entry.id === decisionId);
    ctx.check('archiving writes the vote\'s existing archive flag', archived.ok && step?.step === 'flag' && step.done && Boolean(step.ref), archived.ok ? step : archived.error);
    const flag = await maint.eval(id => window.app.plugins.plugins['orbit-identity'].api.get('decision', id)?.archived || null, decisionId);
    ctx.check('the vote reads as archived through the journal\'s own flag', Boolean(flag?.flag), flag);
    const kept = await maint.eval(id => window.app.plugins.plugins['orbit-identity'].api.references.recordState('comment', id), thread.id);
    ctx.check('the thread is kept by the operation', kept?.state === 'kept', kept);
    const restored = await request(maint, { operation: 'document.restore', path: HOME, dryRun: false });
    ctx.check('restoring the page writes a restore operation', restored.ok && restored.value.operations?.[0]?.action === 'restore', restored.ok ? restored.value.operations?.map(op => op.items.length) : restored.error);
    const unflagged = await until(() => maint.eval(id => !window.app.plugins.plugins['orbit-identity'].api.get('decision', id)?.archived, decisionId), 15, 1000);
    ctx.check('the restore removed the archive flag it had written', Boolean(unflagged));

    const reviewImpact = await until(async () => { const result = await request(maint, { operation: 'lifecycle.impact', paths: [REVIEWED] }); return result.ok && result.value.items.some(entry => entry.kind === 'review') ? result : null; }, 20, 1500);
    const reviewRow = reviewImpact?.value?.items?.find(entry => entry.kind === 'review');
    ctx.check('a review in flight settles with its page and cannot be kept on its own', reviewRow?.reason === 'home' && reviewRow?.fixed === true, reviewRow || 'no review row');
    ctx.check('its review decision is listed too', reviewImpact?.value?.items?.some(entry => entry.kind === 'decision' && entry.category === 'reviews'), reviewImpact?.value?.items?.map(entry => entry.kind + ':' + entry.category));
    const errors = ctx.consoleErrors(maint, /lifecycle|references/i);
    ctx.check('no console error from the lifecycle', !errors.length, errors.slice(0, 3));
  },
};
