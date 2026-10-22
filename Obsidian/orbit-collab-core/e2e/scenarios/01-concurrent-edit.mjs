// Two members edit one note between syncs: edits to different paragraphs merge silently; only the paragraph both changed
// becomes one conflict (the receiving side keeps its own text), and Orbit Sync's conflict card (brief §2.5,
// api.renderConflict) renders readable Chinese text without raw JSON, hashes or paths.
import { syncNow, pauseSync, resumeSync, readNote, notifyList, hasMarkers } from '../lib.mjs';

const REL = '项目/协作测试/并发编辑.md';
const edit = (host, pairs) => host.eval(async (rel, pairs) => {
  const file = window.app.vault.getAbstractFileByPath(rel);
  await window.app.vault.process(file, text => pairs.reduce((t, [from, to]) => t.replace(from, to), text));
  return true;
}, REL, pairs);

export default {
  name: 'concurrent-edit', title: 'Two members edit one note: merged, one conflict for the same words, card rendered', devices: ['maint', 'bob1'], timeout: 240000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    ctx.check('both devices paused before editing', (await pauseSync(maint)) === 'paused' && (await pauseSync(bob)) === 'paused');
    await edit(maint, [['讨论第一段的内容。', '讨论第一段的内容（maint 修改）。'], ['planned for Friday', 'planned for Thursday']]);
    await edit(bob, [['下一步计划。', '下一步计划（bob 补充）。'], ['planned for Friday', 'planned for Monday']]);
    await resumeSync(maint); const a = await syncNow(maint);
    ctx.check('maint pushes first', a?.state === 'synced' && !a.unpushed, { state: a?.state, message: a?.message });
    await resumeSync(bob); const b = await syncNow(bob);
    ctx.check('bob1 merges and pushes', b?.state === 'synced' && !b.unpushed, { state: b?.state, message: b?.message, conflicts: b?.conflicts });
    await syncNow(maint);
    const [ta, tb] = [await readNote(maint, REL), await readNote(bob, REL)];
    ctx.check('both devices end with the same text', ta === tb, ta === tb ? '' : { maint: ta, bob: tb });
    ctx.check('different paragraphs merged (maint p1 + bob p2)', tb?.includes('（maint 修改）') && tb?.includes('（bob 补充）'));
    ctx.check('no conflict markers in the note', !hasMarkers(tb));
    ctx.check('the receiving side kept its own words in the shared paragraph', tb?.includes('planned for Monday') && !tb?.includes('Thursday'));
    const conflicts = await bob.eval(rel => (window.app.plugins.plugins['orbit-sync'].api.conflicts() || []).filter(c => c.path === rel), REL);
    ctx.check('exactly one conflict, for the paragraph both changed', conflicts.length === 1, conflicts.map(c => ({ line: c.line, logins: c.logins, quote: (c.quote || '').slice(0, 60), kind: c.kind })));
    ctx.check('the conflict names the other member', conflicts[0]?.logins?.includes?.('maint'), conflicts[0]?.logins);
    const todo = (await notifyList(bob))?.todo || [];
    ctx.check('Notify lists the conflict as a to-do on bob1', todo.some(row => /conflict/i.test(`${row.kind} ${row.category || ''}`)), todo.map(row => `${row.kind}/${row.category || ''}`));
    await ctx.shot(bob, 'after-merge');
    const has = await bob.eval(() => typeof window.app.plugins.plugins['orbit-sync'].api.renderConflict === 'function');
    ctx.require(has, 'orbit-sync api.renderConflict(container, id, { compact }) is not in this build (W-SYNC, brief §2.5)');
    // Render the full and the compact card into a temporary overlay, read its text, screenshot, then remove it.
    for (const compact of [false, true]) {
      const card = await bob.eval(async (id, compact) => {
        const overlay = document.body.createDiv({ cls: 'e2e-overlay' });
        Object.assign(overlay.style, { position: 'fixed', top: '60px', left: '50%', transform: 'translateX(-50%)', width: compact ? '360px' : '560px', zIndex: 9999, background: 'var(--background-primary)', padding: '16px', boxShadow: '0 8px 30px rgba(0,0,0,.25)', borderRadius: '12px' });
        await window.app.plugins.plugins['orbit-sync'].api.renderConflict(overlay, id, { compact });
        await new Promise(r => setTimeout(r, 300));
        return { text: overlay.innerText, buttons: [...overlay.querySelectorAll('button')].map(b => b.innerText.trim()).filter(Boolean) };
      }, conflicts[0].id, compact);
      const label = compact ? 'compact card' : 'card';
      ctx.check(`${label}: title 同步冲突 with the note name`, /同步冲突/.test(card.text) && card.text.includes('并发编辑'), card.text.slice(0, 200));
      ctx.check(`${label}: names @maint`, card.text.includes('@maint'));
      ctx.check(`${label}: actions 保留我的 · 用 @maint 的 · 两者都保留`, ['保留我的', '两者都保留'].every(x => card.text.includes(x)) && /用 ?@maint ?的/.test(card.text), card.buttons);
      ctx.check(`${label}: no raw JSON, hashes or store paths`, !/[{}"]|\b[0-9a-f]{12,}\b|Agent\/collaboration/.test(card.text), card.text.slice(0, 300));
      await ctx.shot(bob, compact ? 'card-compact' : 'card');
      await bob.eval(() => document.querySelectorAll('.e2e-overlay').forEach(el => el.remove()));
    }
    // Resolving with "both" keeps both versions and clears the conflict on every device.
    await bob.eval(async id => window.app.plugins.plugins['orbit-sync'].api.resolveConflict(id, 'both'), conflicts[0].id);
    await syncNow(bob); await syncNow(maint);
    const final = await readNote(maint, REL);
    ctx.check('"both" keeps both versions of the paragraph', final?.includes('Thursday') && final?.includes('Monday'));
    ctx.check('no open conflict for the note after resolving', !(await bob.eval(rel => window.app.plugins.plugins['orbit-sync'].api.conflicts().some(c => c.path === rel), REL)));
  },
};
