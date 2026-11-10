// Orbit Split View, round Feature 11 (0.1.0-dev.5): new items land in the folder chosen last in a pane, members never
// create at the vault root or in a protected path (through the panes and through Obsidian's New folder command), the
// Agent pane starts folded without changing a stored pane size, the 待审阅 switch lists the pages waiting for the
// member's review, and the history is written in the collaboration store. Background hosts show no menus or modal
// dialogs, so the scenario calls the functions that the row's buttons and the menus call (createItem, createAbstractFile,
// setReview, saveSnapshot) and clicks rows with synthetic events on the real lists. Internal methods are feature-detected:
// a renamed one makes the scenario BLOCKED, not a false pass.
import { exists, readDisk, sleep, waitSynced } from '../lib.mjs';

const UPPER = 'file-explorer', MIDDLE = 'split-explorer-middle', AGENT = 'split-explorer-agent';
const PROJECT = '产品与研发/示例项目', CHOSEN = `${PROJECT}/设计`, OPENED = '公司/会议记录/2026-11-01-周会.md';
const WAITING = [`${PROJECT}/迭代记录/2026-11-01-Feature 1.md`, `${PROJECT}/Agent 调研/2026-11-02-竞品调研.md`];
const ADR = `${PROJECT}/迭代记录/2026-10-20-ADR 存储格式.md`;

// The children of a folder ('' for the vault root): { files, folders } as vault paths.
const children = (host, path) => host.eval(path => {
  const folder = path ? window.app.vault.getAbstractFileByPath(path) : window.app.vault.getRoot();
  const list = folder?.children ?? [];
  return { files: list.filter(item => !item.children).map(item => item.path).sort(), folders: list.filter(item => item.children).map(item => item.path).sort() };
}, path);
const added = (before, after) => ({ files: after.files.filter(path => !before.files.includes(path)), folders: after.folders.filter(path => !before.folders.includes(path)) });
// Whether the plugin offers the internals this scenario drives.
const internals = host => host.eval(() => {
  const plugin = window.app.plugins.plugins['orbit-split-explorer'];
  const names = ['createItem', 'setReview', 'reviewCount', 'createRefusal', 'saveSnapshot', 'setScope', 'targetFolder'];
  return plugin ? names.filter(name => typeof plugin[name] !== 'function') : ['the plugin'];
});
// Clicks the row of `path` in a pane's list (the capture listener that chooses the pane's folder sees it), opening the
// folders on the way first.
const clickRow = (host, type, path) => host.eval(async (type, path) => {
  const view = window.app.workspace.getLeavesOfType(type)[0]?.view;
  if (!view) return { error: `no ${type} view` };
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) await view.fileItems?.[parts.slice(0, i).join('/')]?.setCollapsed?.(false);
  await new Promise(r => setTimeout(r, 400));
  const row = view.containerEl.querySelector(`.nav-folder-title[data-path="${CSS.escape(path)}"], .nav-file-title[data-path="${CSS.escape(path)}"]`);
  if (!row) return { error: `no row for ${path}` };
  row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 500));
  return { ok: true };
}, type, path);
async function until(test, tries = 20, delay = 1000) {
  let last;
  for (let i = 0; i < tries; i++) { last = await test(); if (last) return last; await sleep(delay); }
  return last;
}

export default {
  name: 'split-view', title: 'Split View: new items where the member acts, member guard, Agent pane folded, 待审阅, history in the store', devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 300000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    await waitSynced(maint); await waitSynced(bob);
    const missing = [...await internals(maint), ...await internals(bob)];
    ctx.require(missing.length === 0, `Orbit Split View lacks ${missing.join(', ')}`);
    ctx.require(await maint.eval(type => window.app.workspace.getLeavesOfType(type).length === 1, MIDDLE), 'the middle pane is not open on maint');

    // 1. New note from the middle pane's row lands in the folder clicked last there, also after a note was opened from
    //    the upper pane. The middle pane shows 产品与研发 (its first folder).
    ctx.check('the middle pane shows 产品与研发', await maint.eval(type => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType(type)[0].view;
      if (plugin.targetFolder('middle')?.path !== '产品与研发') plugin.setScope(view, '产品与研发');
      return plugin.targetFolder('middle')?.path === '产品与研发';
    }, MIDDLE));
    const clicked = await clickRow(maint, MIDDLE, CHOSEN);
    ctx.check('clicked the folder row in the middle pane', clicked.ok, clicked);
    const opened = await clickRow(maint, UPPER, OPENED);
    ctx.check('opened a note from the upper pane', opened.ok, opened);
    await maint.eval(async path => { const file = window.app.vault.getAbstractFileByPath(path); if (file) await window.app.workspace.getLeaf(false).openFile(file, { active: true }); return true; }, OPENED);
    const beforeNote = await children(maint, CHOSEN);
    await maint.eval(type => { const view = window.app.workspace.getLeavesOfType(type)[0].view; window.app.plugins.plugins['orbit-split-explorer'].createItem(view, 'file'); return true; }, MIDDLE);
    const note = await until(async () => { const diff = added(beforeNote, await children(maint, CHOSEN)); return diff.files.length ? diff : null; }, 10);
    ctx.check('New note from the middle pane landed in the folder clicked there', Boolean(note?.files.length), note);
    ctx.check('it did not land next to the note opened in the upper pane', (await children(maint, '公司/会议记录')).files.length === 1);
    await ctx.shot(maint, 'new-note-in-chosen-folder');

    // 2. New folder from the empty area's menu (Obsidian passes the vault root) of a pane that shows one folder lands in
    //    that folder. Right-clicking the empty area resets the pane's folder; the scenario resets it the same way.
    const beforeFolder = await children(maint, '产品与研发');
    const rootBefore = await children(maint, '');
    await maint.eval(async type => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType(type)[0].view;
      delete plugin.targets?.middle;
      await view.createAbstractFile('folder', window.app.vault.getRoot(), false);
      return true;
    }, MIDDLE);
    const folder = await until(async () => { const diff = added(beforeFolder, await children(maint, '产品与研发')); return diff.folders.length ? diff : null; }, 10);
    ctx.check('New folder from the empty area landed in the pane\'s folder', Boolean(folder?.folders.length), folder);
    ctx.check('and not at the vault root', added(rootBefore, await children(maint, '')).folders.length === 0);

    // 3. bob, a member, never creates at the vault root or inside Guides/: through a pane and through Obsidian's command.
    const bobRoot = await children(bob, ''), bobGuides = await children(bob, 'Guides');
    const refusals = await bob.eval(() => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'];
      const guides = window.app.vault.getAbstractFileByPath('Guides');
      return { root: plugin.createRefusal('folder', window.app.vault.getRoot(), 'human', { quiet: true }), guides: plugin.createRefusal('file', guides, 'agent', { quiet: true }) };
    });
    ctx.check('bob may not create at the vault root (top)', refusals.root === 'top', refusals);
    ctx.check('bob may not create inside Guides/ (protected)', refusals.guides === 'protected' || String(refusals.guides).startsWith('access:'), refusals);
    await bob.eval(async types => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'], ws = window.app.workspace;
      const upper = ws.getLeavesOfType(types[0])[0]?.view, agent = ws.getLeavesOfType(types[1])[0]?.view;
      // The upper pane lists all of its folders: New folder from its empty area would ask for a folder, never use the root.
      if (upper) { plugin.setScope(upper, ''); await upper.createAbstractFile('folder', window.app.vault.getRoot(), false); }
      // Guides is listed in the Agent pane: its folder menu's New note passes the folder.
      const guides = window.app.vault.getAbstractFileByPath('Guides');
      if (agent && guides) await agent.createAbstractFile('file', guides, false);
      return true;
    }, [UPPER, AGENT]);
    await bob.eval(async path => { const file = window.app.vault.getAbstractFileByPath(path); if (file) await window.app.workspace.getLeaf(false).openFile(file, { active: true }); return true; }, OPENED);
    await bob.eval(() => { try { window.app.commands.executeCommandById('file-explorer:new-folder'); } catch {} return true; });
    await sleep(2000);
    const rootAfter = added(bobRoot, await children(bob, '')), guidesAfter = added(bobGuides, await children(bob, 'Guides'));
    ctx.check('bob created nothing at the vault root', rootAfter.folders.length === 0 && rootAfter.files.length === 0, rootAfter);
    ctx.check('bob created nothing inside Guides/', guidesAfter.folders.length === 0 && guidesAfter.files.length === 0, guidesAfter);
    await ctx.shot(bob, 'member-guard');

    // 4. The Agent pane starts folded on a fresh device, and folding stored no new pane size: the group keeps the
    //    dimension it had, which is the one remembered for unfolding.
    for (const [name, host] of [['maint', maint], ['bob1', bob]]) {
      const fold = await host.eval(type => {
        const leaf = window.app.workspace.getLeavesOfType(type)[0], group = leaf?.parent, plugin = window.app.plugins.plugins['orbit-split-explorer'];
        const siblings = (group?.parent?.children ?? []).map(child => child.dimension);
        return { folded: plugin.agentFolded, cls: Boolean(group?.containerEl?.classList.contains('split-explorer-pane-folded')),
          dimension: group?.dimension ?? null, kept: window.app.loadLocalStorage('split-explorer-agent-height'), key: window.app.loadLocalStorage('split-explorer-agent-folded'), siblings };
      }, AGENT);
      ctx.check(`${name}: the Agent pane started folded`, fold.folded === true && fold.cls, fold);
      ctx.check(`${name}: its stored dimension is the one remembered, unchanged by the fold`, fold.kept === null || Number(fold.kept) === fold.dimension, fold);
      ctx.check(`${name}: the sidebar's stored sizes still add up`, fold.siblings.every(Number.isFinite) ? Math.abs(fold.siblings.reduce((a, b) => a + b, 0) - 100) < 1 : true, fold.siblings);
    }

    // 5. 待审阅 on bob1 lists the two fixture pages that name bob as reviewer, and not the ADR page.
    const count = await until(() => bob.eval(type => {
      const view = window.app.workspace.getLeavesOfType(type)[0]?.view;
      return view ? window.app.plugins.plugins['orbit-split-explorer'].reviewCount(view) : 0;
    }, MIDDLE), 20);
    ctx.check('the 待审阅 switch counts two pages on bob1', count === 2, count);
    const listed = await bob.eval(async (type, paths) => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType(type)[0].view;
      if (plugin.targetFolder('middle')?.path !== '产品与研发') plugin.setScope(view, '产品与研发');
      plugin.setReview(view, true);
      await new Promise(r => setTimeout(r, 800));
      const row = path => Boolean(view.containerEl.querySelector(`[data-path="${CSS.escape(path)}"]`));
      const out = Object.fromEntries(paths.map(path => [path, row(path)]));
      const button = view.containerEl.querySelector('.split-explorer-review-button');
      out.count = button?.dataset.count ?? null;
      return out;
    }, MIDDLE, [...WAITING, ADR]);
    ctx.check('bob1 lists the iteration record that waits for bob', listed[WAITING[0]] === true, listed);
    ctx.check('bob1 lists the agent research that waits for bob', listed[WAITING[1]] === true, listed);
    ctx.check('bob1 does not list the ADR page', listed[ADR] === false, listed);
    ctx.check('the button shows the count', listed.count === '2', listed.count);
    await ctx.shot(bob, 'review-switch');
    const off = await bob.eval(async (type, path) => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType(type)[0].view;
      plugin.setReview(view, false);
      await new Promise(r => setTimeout(r, 800));
      return Boolean(view.containerEl.querySelector(`[data-path="${CSS.escape(path)}"]`));
    }, MIDDLE, WAITING[0]);
    ctx.check('turned off, the waiting log is folded away again', off === false);

    // 6. The history is written in the store, not in .split-explorer-history/.
    const saved = await maint.eval(async () => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'];
      const ok = await plugin.saveSnapshot('e2e');
      return { ok, device: plugin.deviceId, month: new Date().toISOString().slice(0, 7) };
    });
    ctx.check('a split was saved in the history', saved.ok === true, saved);
    const file = `Collaboration/log/explorer/${saved.month}/${saved.device}.jsonl`;
    const text = await until(() => readDisk(ctx.device('maint'), file), 10);
    ctx.check('the history file is in Collaboration/log/explorer/', Boolean(text && text.includes('"e2e"')), file);
    ctx.check('no .split-explorer-history/ folder was written', !(await exists(ctx.device('maint'), '.split-explorer-history')));
    ctx.check('no list shows the history file', await maint.eval((types, path) => !types.some(type => window.app.workspace.getLeavesOfType(type)[0]?.view?.containerEl.querySelector(`[data-path="${CSS.escape(path)}"]`)), [UPPER, MIDDLE, AGENT], file));
  },
};
