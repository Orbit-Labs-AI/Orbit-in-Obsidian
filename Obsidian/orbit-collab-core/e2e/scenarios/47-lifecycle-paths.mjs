import { waitSynced, writeNote, sleep, pollUntil } from '../lib.mjs';

const HUMAN_VIEWS = ['file-explorer', 'split-explorer-middle'], ALL_VIEWS = [...HUMAN_VIEWS, 'split-explorer-agent'];
let DIR = '产品与研发/生命周期入口';
let ONE, TWO, THREE, DRAG, COMMAND, MENU, SPLIT;
const place = dir => { DIR = dir; ONE = DIR + '/单个删除.md'; TWO = DIR + '/多选甲.md'; THREE = DIR + '/多选乙.md'; DRAG = DIR + '/拖入归档.md'; COMMAND = DIR + '/命令删除.md'; MENU = DIR + '/菜单删除.md'; SPLIT = DIR + '/菜单归档.md'; };
const closeAll = host => host.eval(async () => {
  for (let i = 0; i < 6; i++) {
    const cancel = document.querySelector('.modal.orbit-lifecycle-dialog [data-action="cancel"]');
    const close = document.querySelector('.modal-container .modal-close-button');
    if (cancel) cancel.click(); else if (close) close.click(); else break;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  if (document.querySelector('.menu')) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 200));
  return document.querySelectorAll('.modal-container').length;
});

const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const until = (fn, tries = 20, waitMs = 500) => pollUntil(fn, { tries, waitMs });
const has = (host, path) => host.eval(path => Boolean(window.app.vault.getAbstractFileByPath(path)), path);
const dialog = host => until(() => host.eval(() => document.querySelector('.modal.orbit-lifecycle-dialog') ? document.querySelector('.modal.orbit-lifecycle-dialog .modal-title')?.textContent || 'shown' : null), 12, 500);
const press = (host, action) => host.eval(action => { const button = document.querySelector('.modal.orbit-lifecycle-dialog [data-action="' + action + '"]'); button?.click(); return Boolean(button); }, action);
const calls = host => host.eval(() => (window.__orbitCalls || []).splice(0));

const menuClick = (host, path, pattern) => host.eval(async (path, types, source) => {
  const ws = window.app.workspace, views = types.map(type => ws.getLeavesOfType(type)[0]?.view).filter(Boolean);
  const parts = path.split('/');
  for (const entry of views) for (let i = 1; i < parts.length; i++) entry.fileItems?.[parts.slice(0, i).join('/')]?.setCollapsed?.(false);
  await new Promise(resolve => setTimeout(resolve, 300));
  let view = null, row = null;
  for (const entry of views) {
    try { window.app.workspace.leftSplit?.expand?.(); await window.app.workspace.revealLeaf?.(entry.leaf); } catch {}
    try { entry.revealInFolder?.(window.app.vault.getAbstractFileByPath(path)); } catch {}
    await new Promise(resolve => setTimeout(resolve, 300));
    const own = entry.fileItems?.[path]?.selfEl;
    const el = own && own.isConnected ? own : [...document.querySelectorAll('[data-path="' + CSS.escape(path) + '"]')].find(node => node.getClientRects().length > 0) || null;
    if (el) { view = entry; row = el; break; }
  }
  if (!row) return { error: 'no row for ' + path };
  const box = row.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 20, clientY: box.top + box.height / 2 }));
  await new Promise(resolve => setTimeout(resolve, 500));
  const items = [...document.querySelectorAll('.menu .menu-item')];
  const titles = items.map(entry => entry.querySelector('.menu-item-title')?.textContent?.trim() || '');
  const wanted = new RegExp(source, 'i'), hit = items.find(entry => wanted.test(entry.querySelector('.menu-item-title')?.textContent?.trim() || ''));
  if (!hit) return { titles, clicked: false, view: view.getViewType() };
  hit.click();
  return { titles, clicked: true, view: view.getViewType() };
}, path, ALL_VIEWS, pattern);

async function probe(host) {
  return host.eval(() => {
    const fm = window.app.fileManager, vault = window.app.vault, log = window.__orbitCalls = [], undo = window.__orbitProbeUndo = [];
    const describe = value => Array.isArray(value) ? '[' + value.length + ' files]' : value?.path !== undefined ? (value.children ? 'folder' : 'file') : typeof value;
    const wrap = (owner, name, label) => {
      const original = owner[name];
      if (typeof original !== 'function') return;
      const probe = function (...args) { log.push(label + '.' + name + '(' + args.map(describe).join(', ') + ')'); return original.apply(this, args); };
      owner[name] = probe;
      undo.push(() => { if (owner[name] === probe) owner[name] = original; });
    };
    for (const name of ['promptForDeletion', 'promptForFileDeletion', 'promptForFolderDeletion', 'trashFile', 'renameFile']) wrap(fm, name, 'fileManager');
    for (const name of ['trash', 'delete', 'rename']) wrap(vault, name, 'vault');
    return true;
  });
}

async function select(host, paths) {
  return host.eval(async (paths, types) => {
    const ws = window.app.workspace, views = types.map(type => ws.getLeavesOfType(type)[0]?.view).filter(Boolean);
    for (const view of views) { const parts = paths[0].split('/'); for (let i = 1; i < parts.length; i++) view.fileItems?.[parts.slice(0, i).join('/')]?.setCollapsed?.(false); }
    await new Promise(resolve => setTimeout(resolve, 400));
    const view = views.find(item => paths.every(path => item.fileItems?.[path]));
    if (!view) return { error: 'no explorer lists ' + paths.join(', ') };
    const tree = view.tree;
    tree.clearSelectedDoms?.();
    for (const path of paths) tree.selectItem(view.fileItems[path]);
    tree.setFocusedItem?.(view.fileItems[paths[0]]);
    return { view: view.getViewType(), selected: tree.selectedDoms?.size ?? null, wrapped: !/handleDeleteSelectedItems\s*\(/.test(String(Object.getPrototypeOf(tree).handleDeleteSelectedItems)) || tree.hasOwnProperty('handleDeleteSelectedItems') };
  }, paths, HUMAN_VIEWS);
}

async function deleteSelected(host, paths) {
  return host.eval((paths, types) => {
    const ws = window.app.workspace, view = types.map(type => ws.getLeavesOfType(type)[0]?.view).filter(Boolean).find(item => paths.every(path => item.fileItems?.[path]));
    view.containerEl.focus?.();
    void view.tree.handleDeleteSelectedItems(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    return true;
  }, paths, HUMAN_VIEWS);
}

async function drag(host, from, onto) {
  return host.eval(async (from, onto, types) => {
    const ws = window.app.workspace, views = types.map(type => ws.getLeavesOfType(type)[0]?.view).filter(Boolean);
    const expand = (view, path) => { const parts = path.split('/'); for (let i = 1; i <= parts.length; i++) view.fileItems?.[parts.slice(0, i).join('/')]?.setCollapsed?.(false); };
    for (const view of views) expand(view, from.split('/').slice(0, -1).join('/'));
    await new Promise(resolve => setTimeout(resolve, 400));
    const rowIn = async (view, path) => {
      try { window.app.workspace.leftSplit?.expand?.(); await window.app.workspace.revealLeaf?.(view.leaf); } catch {}
      try { view.revealInFolder?.(window.app.vault.getAbstractFileByPath(path)); } catch {}
      await new Promise(resolve => setTimeout(resolve, 300));
      const item = view.fileItems?.[path], own = item?.selfEl;
      const el = own && own.isConnected ? own : [...document.querySelectorAll('[data-path="' + CSS.escape(path) + '"]')].find(node => node.getClientRects().length > 0) || null;
      return el;
    };
    const find = async path => { for (const view of views) { const el = await rowIn(view, path); if (el) return { view, el }; } return null; };
    const sourceHit = await find(from), targetHit = await find(onto);
    const sourceView = sourceHit?.view, targetView = targetHit?.view, source = sourceHit?.el, target = targetHit?.el;
    if (!source || !target) return { error: 'rows: source ' + Boolean(source) + ', target ' + Boolean(target), views: views.map(view => [view.getViewType(), Boolean(view.fileItems?.[from]), Boolean(view.fileItems?.[onto]), Object.keys(view.fileItems || {}).length]), leaves: ws.getLeavesOfType('file-explorer').length, modals: document.querySelectorAll('.modal-container').length, file: Boolean(window.app.vault.getAbstractFileByPath(from)) };
    const data = new DataTransfer(), opts = { bubbles: true, cancelable: true, dataTransfer: data };
    const at = el => { const r = el.getBoundingClientRect(); return { clientX: r.left + 20, clientY: r.top + r.height / 2 }; };
    source.dispatchEvent(new DragEvent('dragstart', { ...opts, ...at(source) }));
    await new Promise(resolve => setTimeout(resolve, 100));
    for (const type of ['dragenter', 'dragover', 'dragover']) { target.dispatchEvent(new DragEvent(type, { ...opts, ...at(target) })); await new Promise(resolve => setTimeout(resolve, 150)); }
    target.dispatchEvent(new DragEvent('drop', { ...opts, ...at(target) }));
    source.dispatchEvent(new DragEvent('dragend', { ...opts, ...at(source) }));
    return { ok: true, from: sourceView.getViewType(), onto: targetView.getViewType() };
  }, from, onto, ALL_VIEWS);
}

export default {
  name: 'lifecycle-paths', title: 'Every way to delete or archive a page in Split View reaches the impact dialog; the calls each one makes', devices: ['maint'], timeout: 600000,
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    place(await maint.eval(() => Boolean(window.app.vault.getAbstractFileByPath('项目'))) ? '项目/生命周期入口' : '产品与研发/生命周期入口');
    ctx.note('pages in ' + DIR);
    for (const path of [ONE, TWO, THREE, DRAG, COMMAND, MENU, SPLIT]) await writeNote(maint, path, '# ' + path.split('/').pop().replace(/\.md$/, '') + '\n\n正文。\n');
    for (const path of [ONE, TWO, THREE, DRAG, COMMAND, MENU, SPLIT]) {
      const made = await request(maint, { operation: 'task.create', values: { title: '入口 ' + path.split('/').pop(), links: [path] } });
      ctx.check('a task links ' + path.split('/').pop(), made.ok, made.error);
    }
    await request(maint, { operation: 'workspace.scan' });
    const native = await maint.eval(() => { const tree = window.app.workspace.getLeavesOfType('file-explorer')[0]?.view?.tree; return tree ? String(Object.getPrototypeOf(tree).handleDeleteSelectedItems).replace(/\s+/g, ' ').slice(0, 600) : 'no tree'; });
    ctx.note('Obsidian\'s file explorer handleDeleteSelectedItems: ' + native);
    await probe(maint);
    const seen = {};

    await ctx.step('Delete on one selected page in Split View', async () => {
      const picked = await select(maint, [ONE]);
      await deleteSelected(maint, [ONE]);
      const shown = await dialog(maint);
      seen.single = await calls(maint);
      ctx.note('single: ' + JSON.stringify({ picked, calls: seen.single }));
      ctx.check('the impact dialog opens for one selected page', Boolean(shown), { picked, calls: seen.single });
      await press(maint, 'cancel');
      await sleep(400);
      ctx.check('Cancel leaves the page where it was', await has(maint, ONE));
    });

    await ctx.step('Delete on two selected pages in Split View', async () => {
      await closeAll(maint);
      const picked = await select(maint, [TWO, THREE]);
      await deleteSelected(maint, [TWO, THREE]);
      const shown = await dialog(maint);
      seen.multiple = await calls(maint);
      ctx.note('multiple: ' + JSON.stringify({ picked, calls: seen.multiple, title: shown }));
      ctx.check('the impact dialog opens once for both selected pages', Boolean(shown) && /2/.test(String(shown)), { picked, calls: seen.multiple, title: shown });
      await press(maint, 'cancel');
      await sleep(1200);
      const extra = await maint.eval(() => document.querySelectorAll('.modal.orbit-lifecycle-dialog, .modal-container .modal').length);
      seen.multipleAfter = await calls(maint);
      ctx.check('Cancel leaves both pages and no second dialog follows', await has(maint, TWO) && await has(maint, THREE) && extra === 0, { extra });
    });

    await ctx.step('Dragging a page onto Archive in Split View', async () => {
      await closeAll(maint);
      const moved = await drag(maint, DRAG, 'Archive');
      const shown = await dialog(maint);
      seen.drag = await calls(maint);
      ctx.note('drag: ' + JSON.stringify({ moved, calls: seen.drag }));
      ctx.check('the impact dialog opens for a page dropped on Archive', Boolean(shown), { moved, calls: seen.drag });
      await press(maint, 'apply');
      const archived = await until(() => maint.eval(path => !window.app.vault.getAbstractFileByPath(path), DRAG), 20, 500);
      const ops = await maint.eval(path => window.app.plugins.plugins['orbit-identity'].api.references.operations().filter(op => op.documents.some(doc => doc.path === path)).map(op => ({ action: op.action, state: op.state, to: op.documents[0].to })), DRAG);
      ctx.check('Archive in the dialog archives it as one operation', Boolean(archived) && ops.length === 1 && ops[0].state === 'applied', ops);
      seen.dragApply = await calls(maint);
    });

    await ctx.step('The command "Delete current file"', async () => {
      await closeAll(maint);
      await maint.eval(async path => { await window.app.workspace.getLeaf(true).openFile(window.app.vault.getAbstractFileByPath(path)); return true; }, COMMAND);
      await sleep(500);
      await maint.eval(() => { void window.app.commands.executeCommandById('app:delete-file'); return true; });
      const shown = await dialog(maint);
      seen.command = await calls(maint);
      ctx.note('command: ' + JSON.stringify(seen.command));
      ctx.check('the impact dialog opens for the command', Boolean(shown), seen.command);
      await press(maint, 'cancel');
      await sleep(400);
      ctx.check('Cancel leaves the page', await has(maint, COMMAND));
    });

    await ctx.step('Delete in the page menu in Split View', async () => {
      await closeAll(maint);
      const item = await maint.eval(async (path, types) => {
        const ws = window.app.workspace, views = types.map(type => ws.getLeavesOfType(type)[0]?.view).filter(Boolean);
        const view = views.find(entry => entry.containerEl.querySelector('[data-path="' + CSS.escape(path) + '"]'));
        const row = view?.containerEl.querySelector('[data-path="' + CSS.escape(path) + '"]');
        if (!row) return { error: 'no row for ' + path };
        const box = row.getBoundingClientRect();
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 20, clientY: box.top + box.height / 2 }));
        await new Promise(resolve => setTimeout(resolve, 500));
        const items = [...document.querySelectorAll('.menu .menu-item')];
        const titles = items.map(entry => entry.querySelector('.menu-item-title')?.textContent?.trim() || '');
        const remove = items.find(entry => /^(删除(文件)?|Delete( file)?)$/.test(entry.querySelector('.menu-item-title')?.textContent?.trim() || ''));
        if (!remove) return { titles, clicked: false, view: view.getViewType() };
        remove.click();
        return { titles, clicked: true, view: view.getViewType() };
      }, MENU, ALL_VIEWS);
      const shown = item.clicked ? await dialog(maint) : null;
      seen.menu = await calls(maint);
      ctx.note('menu: ' + JSON.stringify({ item, calls: seen.menu }));
      ctx.check('Delete in the page menu opens the impact dialog', item.clicked && Boolean(shown), { item, calls: seen.menu });
      await closeAll(maint);
      ctx.check('Cancel leaves the page', await has(maint, MENU));
    });

    await ctx.step('Archive (keep the folder structure) in Split View\'s page menu', async () => {
      await closeAll(maint);
      const item = await menuClick(maint, SPLIT, '保留原目录结构|folder structure');
      const shown = item.clicked ? await dialog(maint) : null;
      seen.splitArchive = await calls(maint);
      ctx.note('split archive: ' + JSON.stringify({ clicked: item.clicked, view: item.view, calls: seen.splitArchive }));
      ctx.check('Split View\'s own Archive item opens the impact dialog', item.clicked && Boolean(shown), { item, calls: seen.splitArchive });
      await closeAll(maint);
      ctx.check('Cancel leaves the page', await has(maint, SPLIT));
    });

    const own = await maint.eval(() => Object.keys(window.app.plugins.plugins['orbit-split-explorer'] || {}).filter(key => /delete|trash/i.test(key)));
    ctx.note('Split View members named like delete or trash: ' + JSON.stringify(own));
    ctx.note('calls per path: ' + JSON.stringify(seen));
    await maint.eval(() => { for (const step of (window.__orbitProbeUndo || []).splice(0).reverse()) step(); return true; });
  },
};
