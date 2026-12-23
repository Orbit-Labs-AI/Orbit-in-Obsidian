import { syncNow, pauseSync, resumeSync, waitSynced, writeNote, readDisk, pollUntil, sleep } from '../lib.mjs';
import { REL, START, help, state, value } from './92-open-canvas.mjs';

const NOTE = '产品与研发/协作测试/并发编辑.md';

export default {
  name: 'open-canvas-writing', fixture: 'teamhub', title: 'A member writes in a card of a canvas while a colleague changes, removes or rewrites that card, and after a restart', devices: ['maint', 'bob1'], timeout: 600000,
  async run(ctx) {
    const { maint, bob1: bob } = ctx.hosts, md = ctx.device('maint'), bd = ctx.device('bob1');
    const both = async () => { for (let i = 0; i < 2; i++) { await syncNow(maint); await syncNow(bob); } await syncNow(maint); };
    const same = async label => {
      const isSame = await pollUntil(async () => { await both(); const [m, b] = [await state(maint), await state(bob)], [dm, db] = [await readDisk(md, REL), await readDisk(bd, REL)]; return new Set([m.text, b.text, dm, db].map(value)).size === 1 && !m.dirty && !b.dirty; }, { tries: 8, waitMs: 1500 });
      const b = await state(bob); ctx.check(label + ': both screens and both files hold one canvas', isSame, isSame ? '' : { maint: await state(maint), bob: b }); return b;
    };
    const edit = async id => { await bob.eval(id => { const { canvas } = window.__cv.views()[0], node = canvas.nodes.get(id); canvas.selectOnly(node); node.startEditing(); }, id); await sleep(600); await bob.eval(id => { const editor = window.__cv.editor(id); editor.focus(); editor.setCursor({ line: 0, ch: editor.getLine(0).length }); }, id); };
    const change = async (host, id, more) => { await host.eval((id, more) => { const { canvas } = window.__cv.views()[0], node = canvas.nodes.get(id); if (more === null) canvas.removeNode(node); else node.setData({ ...node.getData(), ...more }); canvas.requestSave(); }, id, more); await sleep(2500); await syncNow(host); };
    ctx.defer(async () => { for (const host of [maint, bob]) await host.eval(() => { window.__cv?.closeAll(); }).catch(() => {}); });
    await waitSynced(maint); await waitSynced(bob);
    await writeNote(maint, REL, JSON.stringify({ ...JSON.parse(START), nodes: [...JSON.parse(START).nodes, { id: 'n', type: 'file', file: NOTE, x: 800, y: 0, width: 400, height: 400 }, { id: 'c', type: 'text', text: '卡片 c', x: 0, y: -200, width: 260, height: 80 }] })); await both();
    for (const host of [maint, bob]) { await help(host); await host.eval(() => window.__cv.open('tab')); await host.eval(() => window.__cv.fit()); }
    await sleep(1500);

    await ctx.step('a colleague rewrites the card a member is writing in', async () => {
      await edit('b'); await pauseSync(bob); await change(maint, 'b', { text: '卡片 b，maint 改写' });
      await bob.type('，鲍勃刚打的字'); await sleep(200); await resumeSync(bob); await syncNow(bob); await sleep(200);
      const shown = await bob.eval(() => window.__cv.editor('b')?.getValue()), data = (await state(bob)).texts;
      ctx.check('the words just typed are still in the card', shown?.includes('鲍勃刚打的字'), { shown, data });
      await sleep(2500); const end = await same('after both wrote in one card'), kept = await bob.eval(async rel => { const { api } = window.app.plugins.plugins['orbit-sync'], out = []; for (const { id } of api.conflicts().filter(c => c.path === rel)) { const box = document.body.createDiv(); await api.renderConflict(box, id, { compact: false }); await new Promise(r => setTimeout(r, 300)); out.push(box.innerText); box.remove(); } return out.join('\n'); }, REL);
      ctx.check('the typed words are in the canvas, the colleague\'s are on a conflict card', end.text.includes('鲍勃刚打的字') && kept.includes('maint 改写'), { texts: end.texts, kept });
      await bob.key('Escape', 'Escape', 27);
    });

    await ctx.step('a colleague removes the card a member is writing in', async () => {
      await edit('c'); await pauseSync(bob); await change(maint, 'c', null);
      await bob.type('，还在写'); await sleep(200); await resumeSync(bob); await syncNow(bob); await sleep(200);
      const shown = await bob.eval(() => window.__cv.editor('c')?.getValue());
      ctx.check('the card with the words just typed is still open', shown?.includes('还在写'), { shown, ids: (await state(bob)).ids });
      await sleep(2500); const end = await same('after the removal'); ctx.check('the card with the typed words is in the canvas', end.text.includes('还在写'), end.texts);
      await bob.key('Escape', 'Escape', 27);
    });

    await ctx.step('a note shown in a card is written while the canvas changes', async () => {
      await bob.eval(() => { const { canvas } = window.__cv.views()[0], node = canvas.nodes.get('n'); canvas.selectOnly(node); canvas.zoomToSelection(); node.startEditing(); }); await sleep(1500);
      const focused = await bob.eval(() => { const editor = window.__cv.editor('n'); editor?.focus(); editor?.setCursor({ line: editor.lastLine(), ch: 0 }); return Boolean(editor); });
      ctx.check('the note is in edit mode in its card', focused);
      if (focused) {
        await maint.eval(() => window.__cv.draw('beside-note', 0, 700)); await sleep(2500); await syncNow(maint);
        await bob.type('画布里写的一句。'); await syncNow(bob); await bob.type('再写一句。'); await sleep(2600); await both();
        ctx.check('both sentences are in the note, on both devices', [await readDisk(bd, NOTE), await readDisk(md, NOTE)].every(text => text.includes('画布里写的一句。再写一句。')), await readDisk(bd, NOTE));
        ctx.check('the card is still in edit mode', (await state(bob)).editing.includes('n'), (await state(bob)).editing);
      }
      await same('after the note in the card');
    });

    await ctx.step('Obsidian starts again with the canvas open, in front and in the background', async () => {
      for (const kind of ['front', 'background']) {
        if (kind === 'background') await bob.eval(async rel => { const leaf = window.app.workspace.getLeaf('tab'); await leaf.openFile(window.app.vault.getAbstractFileByPath(rel), { active: true }); }, NOTE);
        await bob.eval(() => { window.app.workspace.requestSaveLayout.run?.(); return true; }); await sleep(2500);
        await bob.reload(); await waitSynced(bob); await help(bob);
        const loaded = await bob.eval(() => window.__cv.views().length);
        if (kind === 'background') await bob.eval(async () => { const leaf = window.app.workspace.getLeavesOfType('canvas')[0]; window.app.workspace.setActiveLeaf(leaf, { focus: true }); await leaf.loadIfDeferred?.(); await new Promise(r => setTimeout(r, 1000)); });
        const theirs = await maint.eval(kind => window.__cv.draw('maint-' + kind, 2000, kind === 'front' ? 0 : 200), kind); await sleep(2500); await syncNow(maint);
        const mine = await bob.eval(kind => window.__cv.draw('bob-' + kind, 2300, kind === 'front' ? 0 : 200), kind); await syncNow(bob); const now = await state(bob);
        ctx.check(kind + ': the card just drawn and the colleague\'s are both there', now?.ids.includes(theirs) && now.ids.includes(mine), { loaded, now: now?.ids.length }); await same(kind);
      }
    });
    for (const host of [maint, bob]) { const errors = await host.eval(() => window.__cv.errors); ctx.check(host.name + ': no error on the page', errors.length === 0, errors.slice(0, 5)); }
  },
};
