import { sleep, waitForPanes, clickElement, syncNow } from '../lib.mjs';

const TYPES = ['file-explorer', 'split-explorer-middle', 'split-explorer-agent'];
const KEYS = ['upper', 'middle', 'agent'];
const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const ROUNDS = 20;
const PX = 1.01;

const snapshot = host => host.eval(() => {
  const plugin = window.app.plugins.plugins['orbit-split-explorer'];
  const groups = [...document.querySelectorAll('.workspace-tabs[data-split-section]')];
  const sections = groups.map(el => {
    const rect = el.getBoundingClientRect();
    return { key: el.dataset.splitSection, top: Math.round(rect.top * 10) / 10, bottom: Math.round(rect.bottom * 10) / 10, height: Math.round(rect.height * 10) / 10,
      folded: el.classList.contains('split-explorer-pane-folded'), receiver: el.classList.contains('split-explorer-pane-receiver') };
  });
  const dims = (window.app.workspace.leftSplit?.children ?? []).map(child => child.dimension ?? null);
  return { sections, boundaries: sections.slice(0, -1).map(section => section.bottom), dims, folded: plugin?.sections?.foldedKeys?.() ?? null,
    stored: (() => { const key = Object.keys(localStorage).find(name => /split-explorer-sections:maint$/.test(name)); return key ? localStorage.getItem(key) : null; })(),
    viewport: [window.innerWidth, window.innerHeight] };
});

const setFolded = (host, key, folded) => host.eval(async (key, folded) => {
  window.app.plugins.plugins['orbit-split-explorer'].setSectionFolded(key, folded);
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return true;
}, key, folded);

const sameLines = (a, b, tolerance = PX) => a.length === b.length && a.every((value, at) => Math.abs(value - b[at]) <= tolerance);

async function drag(host, index, dy) {
  const point = await host.eval(index => {
    const handle = window.app.workspace.leftSplit?.children?.[index]?.resizeHandleEl;
    if (!handle || !handle.getClientRects().length) return null;
    const rect = handle.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
  }, index);
  if (!point) return false;
  const send = params => host.cdp.send('Input.dispatchMouseEvent', params);
  await send({ type: 'mouseMoved', x: point.x, y: point.y, button: 'none' });
  await send({ type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
  for (let step = 1; step <= 8; step += 1) {
    await send({ type: 'mouseMoved', x: point.x, y: Math.round(point.y + (dy * step) / 8), button: 'left', buttons: 1 });
    await sleep(25);
  }
  await send({ type: 'mouseReleased', x: point.x, y: point.y + dy, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(300);
  return true;
}

async function key(host, name, code, keyCode, modifiers = 0) {
  for (const type of ['keyDown', 'keyUp']) await host.cdp.send('Input.dispatchKeyEvent', { type, key: name, code, windowsVirtualKeyCode: keyCode, modifiers });
  await sleep(120);
}

async function cycles(host) {
  return host.eval(async (orders, rounds, keys) => {
    const plugin = window.app.plugins.plugins['orbit-split-explorer'];
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const read = () => {
      const groups = keys.map(key => document.querySelector(`.workspace-tabs[data-split-section="${key}"]`));
      return groups.map(el => el.getBoundingClientRect().bottom).slice(0, -1);
    };
    const receiver = (index, folded) => {
      for (let at = index + 1; at < folded.length; at += 1) if (!folded[at]) return at;
      for (let at = index - 1; at >= 0; at -= 1) if (!folded[at]) return at;
      return -1;
    };
    const receivers = folded => folded.map((on, at) => (on ? receiver(at, folded) : null));
    const states = new Map();
    const failures = [];
    let ops = 0;
    for (const key of keys) plugin.setSectionFolded(key, false);
    await frame();
    const start = read();
    const step = async (index, fold) => {
      const before = read();
      const was = keys.map(key => plugin.sections.isFolded(key));
      const now = was.slice();
      now[index] = fold;
      const before_ = receivers(was), after_ = receivers(now);
      const affected = new Set([index, fold ? after_[index] : before_[index]]);
      now.forEach((_, at) => {
        if (before_[at] === after_[at]) return;
        affected.add(at);
        affected.add(before_[at]);
        affected.add(after_[at]);
      });
      const bounds = [...affected].filter(at => Number.isInteger(at) && at >= 0);
      const low = Math.min(...bounds), high = Math.max(...bounds);
      plugin.setSectionFolded(keys[index], fold);
      await frame();
      ops += 1;
      const after = read();
      const moved = new Set(Array.from({ length: Math.max(0, high - low) }, (_, at) => low + at));
      after.forEach((value, at) => {
        if (!moved.has(at) && Math.abs(value - before[at]) > 1.01) failures.push({ op: `${fold ? 'fold' : 'unfold'} ${keys[index]}`, boundary: at, before: before[at], after: value, state: was });
      });
      const signature = keys.map(key => (plugin.sections.isFolded(key) ? 1 : 0)).join('');
      const known = states.get(signature);
      if (!known) states.set(signature, after);
      else if (known.some((value, at) => Math.abs(value - after[at]) > 1.01)) failures.push({ op: 'repeat', signature, known, after });
    };
    for (let round = 0; round < rounds; round += 1) {
      for (let at = 0; at < orders.length; at += 1) {
        const folding = orders[at], unfolding = orders[(at + round + 1) % orders.length];
        for (const index of folding) await step(index, true);
        for (const index of unfolding) await step(index, false);
      }
    }
    const end = read();
    return { ops, failures: failures.slice(0, 12), failureCount: failures.length, start, end, states: Object.fromEntries(states) };
  }, ORDERS, ROUNDS, KEYS);
}

async function axSections(host) {
  await host.cdp.send('Accessibility.enable').catch(() => {});
  const { nodes = [] } = await host.cdp.send('Accessibility.getFullAXTree').catch(() => ({ nodes: [] }));
  const value = field => (field && 'value' in field ? field.value : null);
  const props = node => Object.fromEntries((node.properties ?? []).map(item => [item.name, value(item.value)]));
  return {
    separators: nodes.filter(node => value(node.role) === 'separator' && !node.ignored && value(node.name)).map(node => ({ name: value(node.name), value: value(node.value), focusable: props(node).focusable ?? null })),
    marks: nodes.filter(node => value(node.role) === 'button' && !node.ignored && props(node).expanded !== undefined && /栏|pane/i.test(value(node.name) ?? '')).map(node => ({ name: value(node.name), expanded: props(node).expanded })),
  };
}

export default {
  name: 'split-sections', title: 'Split View panes: sizes kept per device and account, folding without drift, keyboard resizing, team layouts', devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const host = ctx.hosts.maint;
    ctx.require(await waitForPanes(host, TYPES), 'the three panes did not open');
    ctx.require(await host.eval(() => typeof window.app.plugins.plugins['orbit-split-explorer']?.setSectionFolded === 'function'), 'this build has no per-pane folding');
    await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
    ctx.defer(() => host.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {}));
    await sleep(800);
    const first = await snapshot(host);
    ctx.check('a new device starts with the Agent pane folded and the middle pane holding its space', JSON.stringify(first.folded) === '["agent"]' && first.sections[1]?.receiver === true, first);

    await ctx.step('fold drift', async () => {
      await setFolded(host, 'agent', false);
      ctx.require(await drag(host, 1, -110), 'the boundary above the Agent pane cannot be dragged');
      const sized = await snapshot(host);
      ctx.check('dragging the boundary above the Agent pane makes it taller', sized.sections[2].height > 330, sized.sections.map(section => section.height));
      ctx.check('the drag is stored for this device and account', /"agent"/.test(sized.stored || '') && /"sizes"/.test(sized.stored || ''), sized.stored);
      await ctx.shot(host, 'sized-light');
      await clickElement(host, '.split-explorer-pane-mark[data-section="agent"]');
      await sleep(400);
      const folded = await snapshot(host);
      ctx.check('folding the Agent pane by its mark leaves the upper pane and the top of the middle pane where they were (no drift)',
        Math.abs(folded.boundaries[0] - sized.boundaries[0]) <= PX && folded.sections[1].top === sized.sections[1].top, { before: sized.boundaries, after: folded.boundaries });
      ctx.check('the folded Agent pane keeps only its header and the middle pane takes its space',
        folded.sections[2].folded && folded.sections[2].height < 60 && Math.abs(folded.sections[1].bottom - folded.sections[2].top) <= PX, folded.sections);
      ctx.check('folding changes no stored pane size', JSON.stringify(folded.dims) === JSON.stringify(sized.dims), { before: sized.dims, after: folded.dims });
      await ctx.shot(host, 'folded-light');
      ctx.require(await drag(host, 0, 40), 'the boundary between the upper and the middle pane cannot be dragged while the Agent pane is folded');
      const moved = await snapshot(host);
      ctx.check('a drag while the Agent pane is folded moves only the boundary dragged', Math.abs(moved.boundaries[0] - (sized.boundaries[0] + 40)) <= 2 && moved.sections[2].folded, moved.boundaries);
      await clickElement(host, '.split-explorer-pane-mark[data-section="agent"]');
      await sleep(400);
      const back = await snapshot(host);
      ctx.check('unfolding gives the Agent pane back the height the member gave it, to the pixel, after a drag elsewhere while it was folded',
        Math.abs(back.sections[2].height - sized.sections[2].height) <= PX, { before: sized.sections[2].height, after: back.sections[2].height });
      ctx.check('and the upper pane keeps the height of that drag', Math.abs(back.boundaries[0] - moved.boundaries[0]) <= PX, { dragged: moved.boundaries[0], after: back.boundaries[0] });
    });

    await ctx.step('every order twenty times', async () => {
      const result = await cycles(host);
      ctx.check(`${result.ops} folds and unfolds of the three panes in every order move only the boundary between the pane and the one that takes its space`, result.failureCount === 0, result.failures);
      ctx.check('the same panes folded always give the same boundaries, and all unfolded gives the start again', sameLines(result.start, result.end), { start: result.start, end: result.end, states: result.states });
    });

    await ctx.step('window and sidebar sizes', async () => {
      for (const height of [620, 1180]) {
        await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height, deviceScaleFactor: 1, mobile: false });
        await sleep(500);
        const open = await snapshot(host);
        await setFolded(host, 'agent', true);
        const folded = await snapshot(host);
        await setFolded(host, 'agent', false);
        const again = await snapshot(host);
        ctx.check(`at a window ${height} px tall folding the Agent pane moves only its own boundary and unfolding restores every boundary`,
          Math.abs(folded.boundaries[0] - open.boundaries[0]) <= PX && sameLines(open.boundaries, again.boundaries), { open: open.boundaries, folded: folded.boundaries, again: again.boundaries });
      }
      await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      const wide = await snapshot(host);
      const narrowSize = await host.eval(async () => { const split = window.app.workspace.leftSplit; const before = split.size; split.setSize(200); await new Promise(resolve => setTimeout(resolve, 400)); return { before, after: split.size }; });
      const narrow = await snapshot(host);
      ctx.check('narrowing the sidebar to its minimum changes no pane height', sameLines(wide.boundaries, narrow.boundaries), { sidebar: narrowSize, wide: wide.boundaries, narrow: narrow.boundaries });
      await setFolded(host, 'middle', true);
      await setFolded(host, 'middle', false);
      const after = await snapshot(host);
      ctx.check('at the narrowest sidebar folding and unfolding the middle pane restores every boundary', sameLines(narrow.boundaries, after.boundaries), { narrow: narrow.boundaries, after: after.boundaries });
      await host.eval(async size => { window.app.workspace.leftSplit.setSize(size); await new Promise(resolve => setTimeout(resolve, 300)); return true; }, narrowSize.before || 300);
    });

    await ctx.step('keyboard and accessibility', async () => {
      const before = await snapshot(host);
      const focused = await host.eval(() => {
        const handle = document.querySelector('.workspace-leaf-resize-handle[role="separator"][data-split-boundary="0"]');
        handle?.focus();
        return { focused: document.activeElement === handle, label: handle?.getAttribute('aria-label') ?? null, text: handle?.getAttribute('aria-valuetext') ?? null };
      });
      ctx.check('the boundary between two panes is a focusable separator with a name and its sizes', focused.focused && Boolean(focused.label) && Boolean(focused.text), focused);
      for (let press = 0; press < 3; press += 1) await key(host, 'ArrowDown', 'ArrowDown', 40);
      const down = await snapshot(host);
      ctx.check('three presses of the down arrow move that boundary 48 px down', Math.abs(down.boundaries[0] - before.boundaries[0] - 48) <= 2, { before: before.boundaries[0], after: down.boundaries[0] });
      await key(host, 'ArrowUp', 'ArrowUp', 38, 8);
      const up = await snapshot(host);
      ctx.check('Shift and the up arrow move it 96 px up', Math.abs(down.boundaries[0] - up.boundaries[0] - 96) <= 2, { before: down.boundaries[0], after: up.boundaries[0] });
      await sleep(700);
      const spoken = await host.eval(() => ({ live: document.querySelector('.split-explorer-sections-live')?.textContent ?? null, politeness: document.querySelector('.split-explorer-sections-live')?.getAttribute('aria-live') ?? null,
        text: document.querySelector('.workspace-leaf-resize-handle[data-split-boundary="0"]')?.getAttribute('aria-valuetext') ?? null }));
      ctx.check('the new sizes are announced politely', spoken.politeness === 'polite' && Boolean(spoken.live) && spoken.live === spoken.text, spoken);
      const tree = await axSections(host);
      ctx.check('the accessibility tree has the separators with names and values and the pane marks with their expanded state',
        tree.separators.length >= 2 && tree.separators.every(node => node.value !== null && node.focusable === true) && tree.marks.length >= 3 && tree.marks.every(node => typeof node.expanded === 'boolean'), tree);
      const marked = await host.eval(() => { const mark = document.querySelector('.split-explorer-pane-mark[data-section="middle"]'); mark?.focus(); return document.activeElement === mark; });
      await key(host, 'Enter', 'Enter', 13);
      const viaKey = await snapshot(host);
      const state = await host.eval(() => document.querySelector('.split-explorer-pane-mark[data-section="middle"]')?.getAttribute('aria-expanded'));
      ctx.check('Enter on a pane mark folds the pane and the mark says it is collapsed', marked && viaKey.sections[1].folded && state === 'false', { marked, state, sections: viaKey.sections });
      const collapsed = await axSections(host);
      ctx.check('the accessibility tree says the folded pane is collapsed and offers no separator next to it', collapsed.marks.some(node => node.expanded === false) && collapsed.separators.length === 0, collapsed);
      await key(host, 'Enter', 'Enter', 13);
      const reopened = await snapshot(host);
      ctx.check('Enter again unfolds it and every boundary is back', sameLines(reopened.boundaries, up.boundaries), { up: up.boundaries, reopened: reopened.boundaries });
    });

    await ctx.step('reload, restart and a second window', async () => {
      await setFolded(host, 'agent', true);
      const before = await snapshot(host);
      await sleep(2500);
      await host.reload();
      await waitForPanes(host, TYPES);
      await sleep(2500);
      const reloaded = await snapshot(host);
      ctx.check('after a reload every pane has the same height and the same panes are folded', sameLines(before.boundaries, reloaded.boundaries) && JSON.stringify(before.folded) === JSON.stringify(reloaded.folded),
        { before: before.boundaries, after: reloaded.boundaries, folded: [before.folded, reloaded.folded] });
      await host.relaunch();
      await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitForPanes(host, TYPES);
      await sleep(3000);
      const restarted = await snapshot(host);
      ctx.check('after a restart every pane has the same height and the same panes are folded', sameLines(before.boundaries, restarted.boundaries) && JSON.stringify(before.folded) === JSON.stringify(restarted.folded),
        { before: before.boundaries, after: restarted.boundaries, folded: [before.folded, restarted.folded] });
      const popout = await host.eval(async () => {
        const leaf = window.app.workspace.openPopoutLeaf?.();
        await new Promise(resolve => setTimeout(resolve, 1500));
        const opened = Boolean(leaf);
        leaf?.detach();
        await new Promise(resolve => setTimeout(resolve, 800));
        return opened;
      });
      const after = await snapshot(host);
      ctx.check('opening and closing a second window changes no pane', sameLines(restarted.boundaries, after.boundaries), { popout, before: restarted.boundaries, after: after.boundaries });
    });

    await ctx.step('team layout', async () => {
      const bob = ctx.hosts.bob1;
      ctx.require(await waitForPanes(bob, TYPES), 'the panes did not open on bob1');
      for (let press = 0; press < 3 && await bob.eval(() => Boolean(document.querySelector('.modal-container'))); press += 1) {
        await bob.key('Escape', 'Escape', 27);
        await sleep(300);
      }
      ctx.require(!(await bob.eval(() => Boolean(document.querySelector('.modal-container')))), 'a dialog stays open on bob1');
      await bob.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
      ctx.defer(() => bob.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {}));
      await sleep(600);
      await setFolded(bob, 'agent', false);
      ctx.require(await drag(bob, 1, -150), 'the boundary above the Agent pane cannot be dragged on bob1');
      ctx.require(await drag(bob, 0, -40), 'the boundary below the upper pane cannot be dragged on bob1');
      const own = await snapshot(bob);
      const captured = await host.eval(async () => {
        const upper = window.app.workspace.getLeavesOfType('file-explorer')[0]?.parent;
        const bookmarks = (upper?.children ?? []).find(leaf => leaf.view?.getViewType?.() === 'bookmarks');
        bookmarks?.detach();
        const sync = window.app.plugins.plugins['orbit-sync'];
        sync.layoutSync.startedAt = 0;
        sync.layoutSync.ownApply = 0;
        await sync.layoutSync.capture();
        return Boolean(bookmarks);
      });
      const file = await host.eval(async () => {
        const path = window.app.plugins.plugins['orbit-sync'].layoutSync.layoutPath();
        const text = await window.app.vault.adapter.read(path).catch(() => null);
        const team = text ? JSON.parse(text) : null;
        const dims = [];
        const walk = node => { if (!node || typeof node !== 'object') return; if (node.dimension !== undefined) dims.push(node.dimension); (node.children ?? []).forEach(walk); };
        walk(team?.left);
        return { path, by: team?.by ?? null, sizes: dims };
      });
      ctx.note(`the team layout file ${file.path} written by ${file.by} carries ${file.sizes.length} pane sizes of the maintainer's sidebar (Orbit Sync's capture; see the shell report)`);
      ctx.require(captured && file.by === 'maint', 'maint did not capture a team layout');
      await syncNow(host);
      await syncNow(bob);
      const pending = await bob.eval(async () => { const sync = window.app.plugins.plugins['orbit-sync']; await sync.layoutSync.refreshTeam(); return sync.layoutSync.pendingTeam; });
      ctx.check('bob1 sees the team layout that differs from its sidebar', pending === true, pending);
      await bob.relaunch();
      await bob.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitForPanes(bob, TYPES);
      await sleep(3000);
      const started = await snapshot(bob);
      const preloaded = await bob.eval(() => window.app.plugins.plugins['orbit-sync']?.layoutSync?.preloaded ?? null);
      ctx.check('after a restart Orbit Sync merges the team layout into bob1\'s sidebar and bob\'s own pane heights stay', preloaded?.team === true && sameLines(own.boundaries, started.boundaries, 2),
        { preloaded, own: own.boundaries, after: started.boundaries });
      const live = await bob.eval(async () => {
        const layout = JSON.parse(JSON.stringify(window.app.workspace.getLayout()));
        const team = { left: layout.left, right: layout.right };
        const groups = team.left.children ?? [];
        groups.forEach((group, at) => { group.dimension = [70, 15, 15][at] ?? 10; });
        const upper = groups.find(group => (group.children ?? []).some(leaf => leaf.state?.type === 'file-explorer'));
        if (upper) { upper.children = upper.children.filter(leaf => leaf.state?.type !== 'search'); upper.currentTab = 0; }
        const changed = await window.app.plugins.plugins['orbit-sync'].layoutSync.apply(team);
        await new Promise(resolve => setTimeout(resolve, 1500));
        return { changed, tabs: (window.app.workspace.getLeavesOfType('file-explorer')[0]?.parent?.children ?? []).map(leaf => leaf.view?.getViewType?.()) };
      });
      const applied = await snapshot(bob);
      ctx.check('a team layout that Orbit Sync applies while bob works, with other pane sizes, keeps bob\'s pane heights', live.changed === true && sameLines(own.boundaries, applied.boundaries, 2),
        { live, own: own.boundaries, after: applied.boundaries });
      const mine = await snapshot(host);
      ctx.check('maint keeps its own pane heights, different from bob\'s', !sameLines(mine.boundaries, applied.boundaries, 2), { maint: mine.boundaries, bob: applied.boundaries });
      await ctx.shot(bob, 'team-layout-bob');
    });

    await ctx.step('dialogs keep the focus', async () => {
      const behind = () => host.eval(() => [...document.querySelectorAll('.workspace-leaf-resize-handle[data-action="resize-sections"], .split-explorer-pane-mark')].map((node) => node.inert));
      const walk = async (label) => {
        const count = await host.eval(() => {
          const modal = [...document.querySelectorAll('.modal-container .modal')].pop();
          const stops = modal ? [...modal.querySelectorAll('button, input, select, textarea, summary, a[href], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]')].filter((node) => node.getClientRects().length > 0) : [];
          stops[0]?.focus();
          return stops.length;
        });
        const covered = await behind();
        const outside = [];
        for (let press = 0; press < count + 3; press += 1) {
          await key(host, 'Tab', 'Tab', 9);
          const where = await host.eval(() => { const node = document.activeElement; return { inside: Boolean(node?.closest?.('.modal-container')), what: node ? node.tagName.toLowerCase() + ' ' + (node.getAttribute('aria-label') || node.className || '') : 'none' }; });
          if (!where.inside) outside.push(where.what);
        }
        ctx.check(`Tab cycles inside ${label} and never reaches Split View's dividers or pane marks behind it`, count > 0 && outside.length === 0 && covered.length > 0 && covered.every(Boolean), { count, outside, covered });
      };
      await host.eval(() => { window.app.commands.executeCommandById('orbit-board:new-task'); return true; });
      await sleep(1200);
      await walk('the New task dialog');
      for (let press = 0; press < 3 && await host.eval(() => Boolean(document.querySelector('.modal-container'))); press += 1) { await key(host, 'Escape', 'Escape', 27); await sleep(300); }
      const page = '产品与研发/焦点测试/归档焦点.md';
      await host.eval(async (page) => {
        const vault = window.app.vault;
        for (const folder of ['产品与研发/焦点测试', 'Archive/产品与研发/焦点测试']) if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder).catch(() => {});
        if (!vault.getAbstractFileByPath(page)) await vault.create(page, '# 归档焦点\n\n正文。\n');
        await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'task.create', values: { title: '焦点 归档', links: [page] } }).catch(() => null);
        return true;
      }, page);
      await sleep(1500);
      await host.eval((page) => { void window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(page), 'Archive/' + page); return true; }, page);
      let shown = false;
      for (let wait = 0; wait < 20 && !shown; wait += 1) { await sleep(250); shown = await host.eval(() => Boolean(document.querySelector('.modal.orbit-lifecycle-dialog'))); }
      ctx.require(shown, 'the archive dialog did not open');
      await walk('the archive dialog');
      await host.eval(() => { document.querySelector('.modal.orbit-lifecycle-dialog [data-action="cancel"]')?.click(); return true; });
      await sleep(600);
      const back = await behind();
      ctx.check('once the dialogs are closed the dividers and the pane marks are in the tab order again', back.length > 0 && back.every((inert) => !inert), back);
    });

    await ctx.step('dark theme', async () => {
      await host.eval(() => { document.body.classList.add('theme-dark'); document.body.classList.remove('theme-light'); return true; });
      await sleep(300);
      await ctx.shot(host, 'folded-dark');
      await setFolded(host, 'agent', false);
      await ctx.shot(host, 'unfolded-dark');
      await setFolded(host, 'upper', true);
      await ctx.shot(host, 'upper-folded-dark');
      await setFolded(host, 'upper', false);
    });
    const errors = await ctx.consoleErrors(host, /split|section|Split View/i);
    ctx.check('no console error from Split View', !errors.length, errors);
  },
};
