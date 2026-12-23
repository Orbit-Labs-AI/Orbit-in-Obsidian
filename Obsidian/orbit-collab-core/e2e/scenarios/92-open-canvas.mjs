import { syncNow, waitSynced, writeNote, readNote, readDisk, clickPoint, pollUntil, sleep } from '../lib.mjs';

export const REL = '产品与研发/协作测试/白板.canvas';
const card = (id, x, y, more = {}) => ({ id, type: 'text', text: '卡片 ' + id, x, y, width: 260, height: 80, ...more });
export const START = JSON.stringify({ nodes: [card('a', 0, 0), card('b', 400, 0), { id: 'g', type: 'group', label: '一组', x: 0, y: 300, width: 300, height: 200 }], edges: [{ id: 'ab', fromNode: 'a', fromSide: 'right', toNode: 'b', toSide: 'left', label: '线' }] });
const STEP_MS = 700, STEPS = 40;

export async function help(host) {
  await host.eval(rel => {
    const app = window.app, file = () => app.vault.getAbstractFileByPath(rel);
    const views = () => app.workspace.getLeavesOfType('canvas').map(leaf => leaf.view).filter(view => view.file?.path === rel && view.canvas);
    window.__cv = {
      errors: [],
      views,
      async open(kind) { const leaf = app.workspace.getLeaf(kind || 'tab'); await leaf.openFile(file(), { active: true }); await new Promise(r => setTimeout(r, 500)); return views().length; },
      closeAll() { for (const view of views()) view.leaf.detach(); },
      draw(id, x, y, at = 0) { const { canvas } = views()[at], node = canvas.createTextNode({ pos: { x, y }, size: { width: 260, height: 80 }, text: '卡片 ' + id, save: true, focus: false }); return node.id; },
      state(at = 0) {
        const view = views()[at]; if (!view) return null;
        const { canvas } = view, data = JSON.parse(view.getViewData() || '{}');
        return { ids: (data.nodes || []).map(node => node.id).sort(), texts: (data.nodes || []).map(node => node.text || node.label || node.file || '').sort(), drawn: [...canvas.nodes.keys()].sort(), edges: (data.edges || []).map(edge => edge.id + ':' + (edge.label || '')).sort(), dirty: view.dirty, editing: [...canvas.nodes.values()].filter(node => node.isEditing).map(node => node.id), undo: canvas.history.current, steps: canvas.history.data.length, text: view.getViewData(), saved: view.lastSavedData };
      },
      point(id, at = 0) { const box = views()[at].canvas.nodes.get(id).nodeEl.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), width: box.width }; },
      wrapper(at = 0) { const box = views()[at].canvas.wrapperEl.getBoundingClientRect(); return { left: box.left, top: box.top, width: box.width, height: box.height }; },
      fit(at = 0) { views()[at].canvas.zoomToFit(); return true; },
      editor(id, at = 0) { return views()[at].canvas.nodes.get(id)?.child?.editMode?.editor || null; },
    };
    window.addEventListener('error', event => window.__cv.errors.push(String(event.message)));
    window.addEventListener('unhandledrejection', event => window.__cv.errors.push(String(event.reason?.stack || event.reason).slice(0, 300)));
  }, REL);
}
export const state = (host, at = 0) => host.eval(at => window.__cv.state(at), at);
const mouse = (host, type, { x, y }, clickCount = 1) => host.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount });
const mod = async (host, key, code, vk, shift = false) => { for (const type of ['rawKeyDown', 'keyUp']) await host.cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers: 4 + (shift ? 8 : 0) }); };
async function doubleClick(host, point) { for (const clickCount of [1, 2]) { await mouse(host, 'mousePressed', point, clickCount); await mouse(host, 'mouseReleased', point, clickCount); } }
export const value = text => { const { nodes = [], edges = [] } = JSON.parse(text || '{}'), by = list => Object.fromEntries(list.map(item => [item.id, JSON.stringify(Object.entries(item).sort())]).sort()); return JSON.stringify([by(nodes), by(edges)]); };

export default {
  name: 'open-canvas', fixture: 'teamhub', title: 'Two members draw and write in one canvas at the same time: nothing is lost, on both screens and in the file', devices: ['maint', 'bob1'], timeout: 900000,
  async run(ctx) {
    const { maint, bob1: bob } = ctx.hosts, md = ctx.device('maint'), bd = ctx.device('bob1');
    const both = async () => { for (let i = 0; i < 2; i++) { await syncNow(maint); await syncNow(bob); } await syncNow(maint); };
    const same = async label => {
      const isSame = await pollUntil(async () => { await both(); const [m, b] = [await state(maint), await state(bob)], [dm, db] = [await readDisk(md, REL), await readDisk(bd, REL)]; return new Set([m.text, b.text, dm, db].map(value)).size === 1 && !m.dirty && !b.dirty; }, { tries: 8, waitMs: 1500 });
      const [m, b] = [await state(maint), await state(bob)];
      ctx.check(label + ': both screens and both files hold one canvas, nothing left to save', isSame, isSame ? '' : { maint: m, bob: b, dm: await readDisk(md, REL), db: await readDisk(bd, REL) });
      return b;
    };
    ctx.defer(async () => { for (const host of [maint, bob]) await host.eval(() => { window.__cv?.closeAll(); }).catch(() => {}); });
    await waitSynced(maint); await waitSynced(bob);
    await writeNote(maint, REL, START); await both();
    for (const host of [maint, bob]) { await help(host); await host.eval(() => window.__cv.open('tab')); await host.eval(() => window.__cv.fit()); }
    await sleep(1500);
    const guarded = await bob.eval(() => ['loadFileInternal', 'writeData', 'setData'].filter(name => Object.hasOwn(Object.getPrototypeOf(window.__cv.views()[0]), name)));
    ctx.check('the real canvas view is guarded', guarded.length === 3, guarded);

    await ctx.step('a card just drawn with the mouse and typed into, while a pull lands', async () => {
      await maint.eval(() => window.__cv.draw('maint-1', 0, -300)); await sleep(2600); await syncNow(maint);
      const box = await bob.eval(() => window.__cv.wrapper()), spot = { x: Math.round(box.left + 60), y: Math.round(box.top + box.height - 70) };
      await doubleClick(bob, spot); await sleep(350); await bob.type('鲍勃刚写的');
      const before = await state(bob);
      ctx.check('a double click makes a card in edit mode', before.editing.length === 1, before);
      ctx.note('typed text is in the canvas data ' + (before.texts.some(text => text.includes('鲍勃刚写的')) ? 'at once' : 'after the card\'s own delay of two seconds'));
      await syncNow(bob); const after = await state(bob), typed = await bob.eval(id => window.__cv.editor(id)?.getValue(), before.editing[0]);
      ctx.check('the colleague\'s card has arrived beside the unsaved one', after.texts.includes('卡片 maint-1') && typed === '鲍勃刚写的', { typed, after });
      ctx.check('the card stays in edit mode', after.editing.join() === before.editing.join(), after.editing);
      await bob.type('，接着写'); await sleep(2300);
      ctx.check('typing goes on in the same card', (await state(bob)).texts.includes('鲍勃刚写的，接着写'), (await state(bob)).texts);
      await ctx.shot(bob, 'edit-while-pull');
      await bob.key('Escape', 'Escape', 27); await same('after drawing');
    });

    await ctx.step('the cursor in the middle of a card while other cards change', async () => {
      await bob.eval(() => { const { canvas } = window.__cv.views()[0], node = canvas.nodes.get('b'); canvas.selectOnly(node); node.startEditing(); });
      await sleep(500); await bob.eval(() => { const editor = window.__cv.editor('b'); editor.focus(); editor.setCursor({ line: 0, ch: 2 }); });
      for (let i = 0; i < 4; i++) {
        await maint.eval(i => { const { canvas } = window.__cv.views()[0], node = canvas.nodes.get('a'); node.moveTo({ x: -40 * (i + 1), y: 20 * i }); canvas.requestSave(); }, i); await sleep(2300); await syncNow(maint);
        await bob.type(String(i)); await syncNow(bob); await bob.type('x');
      }
      const got = await bob.eval(() => { const editor = window.__cv.editor('b'); return editor && { text: editor.getValue(), cursor: editor.getCursor(), focus: editor.hasFocus() }; });
      ctx.check('text, cursor and focus of the card stay with the typing', got?.text === '卡片0x1x2x3x b' && got.cursor.ch === 10 && got.focus, got);
      await bob.key('Escape', 'Escape', 27); const end = await same('after typing in the middle');
      ctx.check('the colleague\'s moves arrived', JSON.parse(end.text).nodes.find(node => node.id === 'a').x === -160, end.text);
    });

    await ctx.step('both draw without a pause', async () => {
      const busy = host => host.eval((ms, steps, who) => { window.__busy = (async () => { const ids = []; for (let i = 0; i < steps; i++) { ids.push(window.__cv.draw(who + '-r' + i, (i % 8) * 280, (who === 'maint' ? 700 : 1400) + Math.floor(i / 8) * 100)); await new Promise(r => setTimeout(r, ms * (0.4 + Math.random() * 1.2))); } return ids; })(); }, STEP_MS, STEPS, host.name);
      await Promise.all([busy(maint), busy(bob)]); const end = Date.now() + STEP_MS * STEPS;
      let rounds = 0; while (Date.now() < end) { await Promise.all([syncNow(maint, { tries: 1 }), syncNow(bob, { tries: 1 })]); rounds++; await sleep(300); }
      const drawn = [...await maint.eval(() => window.__busy), ...await bob.eval(() => window.__busy)], b = await same('after drawing at the same time');
      const lost = drawn.filter(id => !b.ids.includes(id));
      ctx.check('all ' + drawn.length + ' cards of both are there', lost.length === 0, { rounds, lost: lost.length });
      const conflicts = await bob.eval(rel => window.app.plugins.plugins['orbit-sync'].api.conflicts().filter(c => c.path === rel).length, REL);
      ctx.check('no conflict card for different cards', conflicts === 0, conflicts);
      for (const host of [maint, bob]) await host.eval(() => window.__cv.fit()); await sleep(800); await ctx.shot(bob, 'both-drew');
    });

    await ctx.step('undo and redo from the keyboard', async () => {
      const mine = []; for (const i of [1, 2]) { mine.push(await bob.eval(i => window.__cv.draw('undo-' + i, 2600, i * 120), i)); await sleep(600); }
      const theirs = await maint.eval(() => window.__cv.draw('maint-undo', 2600, 600)); await sleep(2500); await syncNow(maint); await syncNow(bob);
      ctx.check('the colleague\'s card is there before the undo', (await state(bob)).ids.includes(theirs));
      await bob.eval(() => { const { canvas } = window.__cv.views()[0]; canvas.deselectAll(); canvas.wrapperEl.focus(); });
      const seen = []; for (const shift of [false, false, true, true]) { await mod(bob, 'z', 'KeyZ', 90, shift); await sleep(300); const { ids } = await state(bob); seen.push([...mine, theirs].map(id => Number(ids.includes(id))).join('')); }
      ctx.check('Undo takes back only the member\'s own cards, redo brings them again', seen.join(' ') === '101 001 101 111', seen);
      await same('after undo and redo');
    });

    await ctx.step('a drag with the mouse', async () => {
      await bob.eval(() => { const { canvas } = window.__cv.views()[0], node = canvas.nodes.get('b'); canvas.selectOnly(node); canvas.zoomToSelection(); }); await sleep(900);
      await bob.eval(() => window.__cv.views()[0].canvas.deselectAll()); const from = await bob.eval(() => window.__cv.point('b')), x0 = JSON.parse((await state(bob)).text).nodes.find(node => node.id === 'b').x;
      await mouse(bob, 'mousePressed', from); for (let i = 1; i <= 5; i++) { await mouse(bob, 'mouseMoved', { x: from.x + 20 * i, y: from.y + 8 * i }); await sleep(60); }
      ctx.check('the canvas is dragging', await bob.eval(() => window.__cv.views()[0].canvas.isDragging));
      const theirs = await maint.eval(() => window.__cv.draw('maint-drag', 0, -600)); await sleep(2500); await syncNow(maint); await syncNow(bob);
      ctx.check('the file has the colleague\'s card during the drag', (await readDisk(bd, REL)).includes(theirs));
      await mouse(bob, 'mouseMoved', { x: from.x + 120, y: from.y + 50 }); await mouse(bob, 'mouseReleased', { x: from.x + 120, y: from.y + 50 }); await sleep(2600);
      const end = await same('after the drag'), b = JSON.parse(end.text).nodes.find(node => node.id === 'b');
      ctx.check('the card is where it was dropped, the colleague\'s card is there', b.x > x0 && end.ids.includes(theirs), { x0, b });
    });

    await ctx.step('two tabs of one canvas', async () => {
      ctx.check('two views of the canvas', (await bob.eval(() => window.__cv.open('split'))) === 2);
      const first = await bob.eval(() => window.__cv.draw('tab-one', 3000, 0, 0)), second = await bob.eval(() => window.__cv.draw('tab-two', 3000, 200, 1));
      const theirs = await maint.eval(() => window.__cv.draw('maint-tabs', 3000, 400)); await sleep(2500); await syncNow(maint); await syncNow(bob); await sleep(2500);
      const both2 = [await state(bob, 0), await state(bob, 1)];
      ctx.check('both tabs show the cards of both tabs and the colleague\'s', both2.every(({ ids }) => [first, second, theirs].every(id => ids.includes(id))), both2.map(({ ids }) => [first, second, theirs].map(id => ids.includes(id))));
      await bob.eval(id => { const { canvas } = window.__cv.views()[1]; canvas.removeNode(canvas.nodes.get(id)); canvas.requestSave(); }, first); await sleep(2600); await syncNow(bob);
      ctx.check('a card removed in one tab leaves the other tab too', !(await state(bob, 0)).ids.includes(first) && !(await state(bob, 1)).ids.includes(first));
      await bob.eval(() => window.__cv.views()[1].leaf.detach()); await sleep(500);
      const end = await same('after closing the second tab'); ctx.check('the removed card stays removed', !end.ids.includes(first) && end.ids.includes(second));
    });

    await ctx.step('labels of a group and an arrow, being written while a pull lands', async () => {
      const theirs = await maint.eval(() => window.__cv.draw('maint-label', 0, -900)); await sleep(2500); await syncNow(maint);
      await bob.eval(() => { const node = window.__cv.views()[0].canvas.nodes.get('g'); node.attach?.(); node.focusLabel(); }); await bob.type('新组名');
      await syncNow(bob); const during = await bob.eval(() => { const { labelEl } = window.__cv.views()[0].canvas.nodes.get('g'); return { text: labelEl.getText(), active: labelEl.isActiveElement() }; });
      ctx.check('the group name being written stays in its field', during.active && during.text.includes('新组名'), during);
      await bob.key('Enter', 'Enter', 13); await bob.eval(() => window.__cv.views()[0].canvas.nodes.get('g').blurLabel());
      const end = await same('after the label'); ctx.check('the group has the new name and the colleague\'s card is there', end.text.includes('新组名') && end.ids.includes(theirs));
    });

    await ctx.step('the same card written by both', async () => {
      await maint.eval(() => { const { canvas } = window.__cv.views()[0], node = canvas.nodes.get('a'); node.setText('maint 的说法'); canvas.requestSave(); }); await sleep(2500); await syncNow(maint);
      await bob.eval(() => { const { canvas } = window.__cv.views()[0], node = canvas.nodes.get('a'); node.setText('bob 的说法'); canvas.requestSave(); }); await syncNow(bob);
      const end = await same('after the same card'), open = await bob.eval(rel => window.app.plugins.plugins['orbit-sync'].api.conflicts().filter(c => c.path === rel).map(c => ({ id: c.id, logins: c.logins, quote: c.quote, kind: c.kind })), REL);
      ctx.check('bob\'s version stays, one conflict card keeps maint\'s', end.texts.includes('bob 的说法') && open.length === 1, { open, texts: end.texts.slice(0, 4) });
      if (open[0]) {
        const shown = await bob.eval(async id => { const box = document.body.createDiv({ cls: 'e2e-overlay' }); Object.assign(box.style, { position: 'fixed', top: '60px', left: '30%', width: '520px', zIndex: 9999, background: 'var(--background-primary)', padding: '16px' }); await window.app.plugins.plugins['orbit-sync'].api.renderConflict(box, id, { compact: false }); await new Promise(r => setTimeout(r, 400)); return box.innerText; }, open[0].id);
        ctx.check('the conflict card shows both texts', shown.includes('maint 的说法') && shown.includes('bob 的说法'), shown); await ctx.shot(bob, 'conflict-card');
        const late = await bob.eval(() => { document.querySelectorAll('.e2e-overlay').forEach(el => el.remove()); return window.__cv.draw('while-choosing', 3300, 0); });
        await bob.eval(async id => window.app.plugins.plugins['orbit-sync'].api.resolveConflict(id, 'theirs'), open[0].id);
        const done = await same('after choosing the other version'); ctx.check('the other version is in the card, the card drawn meanwhile stays', done.texts.includes('maint 的说法') && done.ids.includes(late), done.texts.slice(0, 4));
      }
    });

    await ctx.step('closing right after drawing', async () => {
      const theirs = await maint.eval(() => window.__cv.draw('maint-close', 3300, 300)); await sleep(2500); await syncNow(maint);
      const mine = await bob.eval(() => { const id = window.__cv.draw('bob-close', 3300, 600); window.app.plugins.plugins['orbit-sync'].api.syncNow(); window.__cv.views()[0].leaf.detach(); return id; });
      await sleep(2500); await both(); const text = await readDisk(md, REL);
      ctx.check('the card drawn just before closing reached the colleague', text.includes(mine) && text.includes(theirs)); await bob.eval(() => window.__cv.open('tab')); await same('after opening again');
    });

    await ctx.step('a window of its own', async () => {
      const count = await bob.eval(async rel => { const leaf = window.app.workspace.openPopoutLeaf(); await leaf.openFile(window.app.vault.getAbstractFileByPath(rel)); await new Promise(r => setTimeout(r, 1200)); return window.__cv.views().length; }, REL);
      ctx.check('the canvas is open in a tab and in a window', count === 2, count);
      const mine = await bob.eval(() => window.__cv.draw('in-window', 3600, 0, 1)), theirs = await maint.eval(() => window.__cv.draw('maint-window', 3600, 300)); await sleep(2500); await syncNow(maint); await syncNow(bob); await sleep(2500);
      const seen = [await state(bob, 0), await state(bob, 1)]; ctx.check('both show the two new cards', seen.every(({ ids }) => ids.includes(mine) && ids.includes(theirs)));
      await bob.eval(() => window.__cv.views()[1].leaf.detach()); await sleep(800); await same('after closing the window');
    });

    await ctx.step('Orbit Sync switched off and on again', async () => {
      const off = await bob.eval(async () => { const before = window.__cv.draw('before-off', 3900, 0); await window.app.plugins.disablePlugin('orbit-sync'); const view = window.__cv.views()[0], own = ['loadFileInternal', 'writeData', 'setData', 'save', 'onDelete', 'onInternalDataChange'].filter(name => Object.hasOwn(Object.getPrototypeOf(view), name)); const during = window.__cv.draw('while-off', 3900, 200); return { before, during, own }; });
      await sleep(3000); const text = await readDisk(bd, REL);
      ctx.check('Obsidian\'s canvas view is its own again and saves by itself', off.own.length === 0 && text.includes(off.before) && text.includes(off.during), off.own);
      await bob.eval(async () => { window.__late = window.__cv.draw('before-on', 3900, 400); await window.app.plugins.enablePlugin('orbit-sync'); }); await waitSynced(bob);
      const end = await same('after switching on again'), late = await bob.eval(() => window.__late); ctx.check('what was drawn before the start is there', end.ids.includes(late) && end.ids.includes(off.during));
      const theirs = await maint.eval(() => window.__cv.draw('maint-after-on', 3900, 600)); await sleep(2500); await syncNow(maint); const mine = await bob.eval(() => window.__cv.draw('bob-after-on', 3900, 800)); await syncNow(bob);
      const last = await state(bob); ctx.check('the guard works again', last.ids.includes(theirs) && last.ids.includes(mine)); await same('at the end');
    });

    for (const host of [maint, bob]) {
      const errors = [...await host.eval(() => window.__cv.errors), ...ctx.consoleErrors(host, /canvas|open-notes|orbit-sync|TypeError/i)];
      ctx.check(host.name + ': no error on the page', errors.length === 0, errors.slice(0, 5));
    }
  },
};
