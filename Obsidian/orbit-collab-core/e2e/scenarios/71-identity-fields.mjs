import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sleep, clickElement, clickPoint, syncNow, waitSynced } from '../lib.mjs';

const FOLDER = '团队/身份字段测试';
const EXISTING = `${FOLDER}/现有页面.md`;
const SHARED = `${FOLDER}/两台设备.md`;
const BARE = `${FOLDER}/缺少作者.md`;
const page = (author, extra = []) => ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Author:', `  - ${author}`, `Owner: ${author}`, 'Agent: []', 'Reviewer: []', 'Types:', '  - Note', ...extra, '---', '', '用于端到端测试的合成正文。', ''].join('\n');
const PEOPLE = ['author', 'owner', 'reviewer'];
const QUIET_MS = 1500;
const SETTLE_LIMIT_MS = 8000;

const VIEWS = Object.freeze([['light', 1360], ['light', 600], ['dark', 1360], ['dark', 600]]);
const peopleLook = host => host.eval(() => {
  const leaf = document.querySelector('.workspace-leaf.mod-active');
  const rowOf = key => [...(leaf?.querySelectorAll('.metadata-property') || [])].find(item => (item.dataset.propertyKey || '').toLowerCase() === key);
  const rect = node => { const box = node.getBoundingClientRect(); return { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) }; };
  const author = rowOf('author'), reviewer = rowOf('reviewer');
  if (!author) return null;
  const chips = [...author.querySelectorAll('.orbit-author-control > .orbit-author-chip')];
  const removes = [...author.querySelectorAll('button.orbit-author-remove')];
  const add = author.querySelector('.orbit-author-control > button.orbit-person-add');
  const probe = document.createElement('span'); probe.style.color = 'var(--background-modifier-border-hover)'; document.body.appendChild(probe);
  const themeBorder = getComputedStyle(probe).color; probe.remove();
  const removeLook = node => { const style = getComputedStyle(node), badge = getComputedStyle(node, '::before'); return { ...rect(node), opacity: style.opacity, pointer: style.pointerEvents, background: style.backgroundColor, shadow: style.boxShadow, badge: badge.width + ' x ' + badge.height, label: node.getAttribute('aria-label') }; };
  const addStyle = add ? getComputedStyle(add) : null;
  return {
    dark: document.body.classList.contains('theme-dark'), width: window.innerWidth, author: rect(author), reviewer: reviewer ? rect(reviewer) : null, chips: chips.map(rect),
    removes: removes.map(removeLook), add: add ? { ...rect(add), border: addStyle.borderTopColor, borderStyle: addStyle.borderTopStyle, background: addStyle.backgroundColor, shadow: addStyle.boxShadow } : null, themeBorder,
  };
});
const mouseTo = (host, point) => host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none' });
const centre = box => ({ x: box.x + Math.round(box.w / 2), y: box.y + Math.round(box.h / 2) });
async function closeUp(ctx, host, name, box) {
  if (!host.shots || !box) return null;
  const clip = { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: Math.min(560, box.w + 16), height: box.h + 16, scale: 2 };
  const file = path.join(host.shots, `identity-fields-${host.name}-${name}-closeup.png`);
  const { data } = await host.cdp.send('Page.captureScreenshot', { format: 'png', clip });
  await mkdir(host.shots, { recursive: true });
  await writeFile(file, Buffer.from(data, 'base64'));
  ctx.note(`close-up ${file}`);
  return file;
}

const watch = (host, path) => host.eval((path, keys) => {
  window.__people?.stop?.();
  const file = window.app.vault.getAbstractFileByPath(path);
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file === file);
  const root = leaf?.view?.containerEl;
  const container = root?.querySelector('.metadata-container');
  if (!container) return { error: 'no Properties panel for ' + path };
  const state = { t0: performance.now(), frames: 0, plain: [], missing: [], mutations: 0, writes: 0, decorations: 0, strays: 0, modified: new Set(), stopped: false, cause: null, pending: [], round: null, rounds: [], direct: [] };
  const now = () => Math.round(performance.now() - state.t0);
  const observer = new MutationObserver(records => { state.mutations += records.length; });
  observer.observe(container, { subtree: true, childList: true, attributes: true, characterData: true });
  const ref = window.app.vault.on('modify', item => { state.modified.add(item.path); if (item.path === path) state.writes += 1; });
  const extension = window.app.plugins.plugins['orbit-identity']?.extension;
  state.leaves = window.app.workspace.getLeavesOfType('markdown').map(item => item.view?.file?.path === path ? 'page' : item.view?.file?.path || '');
  const named = view => view?.file?.path === path ? 'page' : view?.file?.path || '';
  const restores = [];
  const wrap = (target, key, make) => { if (!target || typeof target[key] !== 'function') return; const own = Object.hasOwn(target, key), before = target[key]; target[key] = make(before); restores.push(() => { if (own) target[key] = before; else delete target[key]; }); };
  for (const source of [window.app.workspace, window.app.metadataCache, window.app.vault]) wrap(source, 'trigger', before => function (name, ...args) { const prev = state.cause; state.cause = name + (args[0]?.path ? ' ' + args[0].path : ''); try { return before.call(this, name, ...args); } finally { state.cause = prev; } });
  wrap(extension, 'queueDecorate', before => function (...args) { state.pending.push(state.cause || new Error().stack.split('\n').slice(2, 3).map(line => line.trim().replace(/^at (async )?/, '').replace(/ \(.*$/, '')).join('')); return before.apply(this, args); });
  wrap(extension, 'decorate', before => function (...args) { const round = { t: now(), causes: state.pending.splice(0), views: [] }; state.round = round; try { return before.apply(this, args); } finally { state.round = null; state.rounds.push(round); } });
  wrap(extension?.drawing || extension, 'decorateView', before => function (view, ...rest) { state.decorations += 1; if (named(view) !== 'page' && !state.modified.has(view?.file?.path)) state.strays += 1; (state.round ? state.round.views : state.direct).push(named(view)); return before.call(this, view, ...rest); });
  const tick = () => {
    if (state.stopped) return;
    state.frames += 1;
    for (const key of keys) {
      const value = root.querySelector(`.metadata-property[data-property-key="${key}" i] .metadata-property-value`);
      if (!value) continue;
      if ([...value.children].some(child => !child.classList.contains('orbit-author-control') && child.getClientRects().length > 0)) state.plain.push([now(), key]);
      if (!value.querySelector(':scope > .orbit-author-control')) state.missing.push([now(), key]);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  state.stop = () => { state.stopped = true; observer.disconnect(); window.app.vault.offref(ref); for (const restore of restores.splice(0).reverse()) restore(); };
  window.__people = state;
  return { ok: true };
}, path, PEOPLE);

const counts = host => host.eval(() => { const s = window.__people; return s ? { frames: s.frames, plain: s.plain.length, missing: s.missing.length, mutations: s.mutations, writes: s.writes, decorations: s.decorations, strays: s.strays, plainAt: s.plain.slice(0, 4), missingAt: s.missing.slice(0, 4), trace: { leaves: s.leaves, rounds: s.rounds, direct: s.direct } } : null; });

async function settle(host) {
  const start = Date.now();
  let last = await counts(host), stableSince = Date.now();
  while (Date.now() - start < SETTLE_LIMIT_MS) {
    await sleep(250);
    const next = await counts(host);
    if (next.mutations !== last.mutations || next.writes !== last.writes || next.decorations !== last.decorations) { last = next; stableSince = Date.now(); continue; }
    if (Date.now() - stableSince >= QUIET_MS) return { ...next, settledMs: stableSince - start, settled: true };
  }
  return { ...(await counts(host)), settled: false };
}

const open = (host, path) => host.eval(async path => {
  const file = window.app.vault.getAbstractFileByPath(path);
  if (!file) return false;
  const leaf = window.app.workspace.getLeaf(false);
  await leaf.openFile(file, { active: true });
  window.app.workspace.setActiveLeaf(leaf, { focus: true });
  return true;
}, path);

const create = (host, path, text) => host.eval(async (path, text) => {
  const vault = window.app.vault, folder = path.split('/').slice(0, -1).join('/');
  if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder).catch(() => {});
  if (!vault.getAbstractFileByPath(path)) await vault.create(path, text);
  return true;
}, path, text);

const read = (host, path) => host.eval(async path => { const file = window.app.vault.getAbstractFileByPath(path); return file ? window.app.vault.read(file) : null; }, path);
const keysOf = text => (/^---\n([\s\S]*?)\n---/.exec(text || '')?.[1] || '').split('\n').filter(line => /^[^\s-][^:]*:/.test(line)).map(line => line.slice(0, line.indexOf(':')));
const pickerOpen = host => host.eval(() => Boolean(document.querySelector('.orbit-member-picker')));

const TEXT_OF = Object.freeze({ Enter: '\r', ' ': ' ' });
async function key(host, name, code, keyCode, modifiers = 0) {
  const text = TEXT_OF[name];
  await host.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: keyCode, modifiers, ...(text ? { text, unmodifiedText: text } : {}) });
  await host.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode, modifiers });
  await sleep(90);
}

async function pickByMouse(host, field, who, multi) {
  const clicked = await clickElement(host, `.workspace-leaf.mod-active .metadata-property[data-property-key="${field}" i] .orbit-author-control button.orbit-person:last-of-type`);
  await sleep(500);
  const chosen = await host.eval((who, multi) => {
    const row = [...document.querySelectorAll('.orbit-member-picker .orbit-member-row')].find(item => item.textContent.includes('@' + who));
    if (!row) return false;
    if (!multi) { row.click(); return true; }
    const box = row.querySelector('input');
    if (!box.checked) box.click();
    [...document.querySelectorAll('.orbit-member-picker .orbit-ui-modal-footer button')].pop()?.click();
    return true;
  }, who, multi);
  return { clicked, chosen };
}

async function pickByKeyboard(host, field, who, multi) {
  const focused = await host.eval(field => {
    const button = [...document.querySelectorAll(`.workspace-leaf.mod-active .metadata-property[data-property-key="${field}" i] .orbit-author-control button.orbit-person`)].pop();
    button?.focus();
    return document.activeElement === button;
  }, field);
  await key(host, 'Enter', 'Enter', 13);
  await sleep(400);
  await host.cdp.send('Input.insertText', { text: who });
  await sleep(250);
  if (multi) {
    await key(host, 'ArrowDown', 'ArrowDown', 40);
    await key(host, ' ', 'Space', 32);
  }
  await key(host, 'Enter', 'Enter', 13);
  return { focused };
}

const focusIn = (host, field) => host.eval(field => {
  const active = document.activeElement;
  const control = active?.closest?.('.orbit-author-control');
  const row = control?.closest('.metadata-property');
  return { inControl: Boolean(control), key: row?.dataset.propertyKey ?? null, button: active?.tagName === 'BUTTON', label: active?.getAttribute?.('aria-label') ?? null, active: active?.className || active?.tagName };
}, field);

function steady(ctx, label, result, { writes = 1 } = {}) {
  ctx.check(`${label}: no frame shows Obsidian's plain value or an empty identity field`, result.plain === 0 && result.missing === 0, result);
  ctx.check(`${label}: ${writes} front-matter write${writes === 1 ? '' : 's'}, a bounded number of DOM changes, and everything stops`, result.settled && result.writes === writes && result.mutations < 400 && result.decorations < 12, result);
  ctx.check(`${label}: no other open page is decorated`, result.strays === 0, result);
}

export default {
  name: 'identity-fields', title: 'Identity fields: Author, Owner and Reviewer change without flicker, by mouse and keyboard, on one and two devices', devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    for (let press = 0; press < 3 && await bob.eval(() => Boolean(document.querySelector('.modal-container'))); press += 1) { await bob.key('Escape', 'Escape', 27); await sleep(300); }
    for (let round = 0; round < 8; round += 1) {
      await syncNow(bob); await syncNow(maint);
      if (await maint.eval(() => (window.app.plugins.plugins['orbit-identity']?.api?.getMembers?.() || []).some(member => member.id === 'bob'))
        && await bob.eval(() => (window.app.plugins.plugins['orbit-identity']?.api?.getMembers?.() || []).some(member => member.id === 'maint'))) break;
      await sleep(2000);
    }
    ctx.require(await bob.eval(() => { const extension = window.app.plugins.plugins['orbit-identity']?.extension; return typeof (extension?.drawing || extension)?.decorateView === 'function'; }), 'this build has no per-view decoration');

    await ctx.step('existing page, mouse', async () => {
      await create(bob, EXISTING, page('bob'));
      await open(bob, EXISTING);
      await sleep(1500);
      ctx.require(!(await watch(bob, EXISTING)).error, 'no Properties panel on bob1');
      await sleep(600);
      const idle = await counts(bob);
      ctx.check('an open page with identity fields changes nothing by itself', idle.writes === 0 && idle.mutations === 0 && idle.plain === 0 && idle.missing === 0, idle);
      await bob.eval(() => { window.app.workspace.trigger('layout-change'); window.app.plugins.plugins['orbit-identity'].extension.decorate(); return true; });
      await sleep(600);
      const unchanged = await counts(bob);
      ctx.check('a layout change and a decoration round while nothing changed decorate nothing and write nothing to the page', unchanged.decorations === 0 && unchanged.mutations === 0 && unchanged.writes === 0, unchanged);
      for (const [field, multi] of [['Author', true], ['Reviewer', true], ['Owner', false]]) {
        await watch(bob, EXISTING);
        const action = await pickByMouse(bob, field, 'maint', multi);
        ctx.require(action.clicked && action.chosen, `the ${field} picker did not open or offer maint on bob1`);
        steady(ctx, `bob1 adds maint to ${field} by mouse on an existing page`, await settle(bob));
      }
      const text = await read(bob, EXISTING);
      ctx.check('the page holds the three changes and its seven properties only', /Author:\n  - bob\n  - maint/.test(text) && /Reviewer:\n  - maint/.test(text) && /Owner: maint/.test(text)
        && JSON.stringify(keysOf(text)) === JSON.stringify(['added', 'updated', 'Author', 'Owner', 'Agent', 'Reviewer', 'Types']), text);
      await ctx.shot(bob, 'people-light');
    });

    await ctx.step('keyboard and focus', async () => {
      await watch(maint, EXISTING).catch(() => null);
      await syncNow(bob); await syncNow(maint);
      await open(maint, EXISTING);
      await sleep(1500);
      ctx.require(!(await watch(maint, EXISTING)).error, 'no Properties panel on maint');
      const owner = await pickByKeyboard(maint, 'Owner', 'bob', false);
      const ownerResult = await settle(maint);
      steady(ctx, 'maint gives Owner back to bob by keyboard', ownerResult);
      const back = await focusIn(maint, 'owner');
      ctx.check('after the keyboard choice the focus is back on the Owner field\'s control, not lost', owner.focused && back.inControl && back.key?.toLowerCase() === 'owner' && back.button, back);
      await watch(maint, EXISTING);
      const reviewer = await pickByKeyboard(maint, 'Reviewer', 'bob', true);
      steady(ctx, 'maint adds bob to Reviewer by keyboard', await settle(maint));
      const again = await focusIn(maint, 'reviewer');
      ctx.check('and the focus is back on the Reviewer field\'s control', reviewer.focused && again.inControl && again.key?.toLowerCase() === 'reviewer', again);
      const tree = await maint.eval(() => [...document.querySelectorAll('.workspace-leaf.mod-active .orbit-author-control button.orbit-person')].map(button => button.getAttribute('aria-label')));
      ctx.check('every people control is a button with a name', tree.length >= 3 && tree.every(Boolean), tree);
    });

    await ctx.step('keyboard only, from the row', async () => {
      const KEYS = `${FOLDER}/只用键盘.md`;
      const authorsIn = text => (/^Author:\n((?:[ \t]+- .*\n)*)/m.exec(text || '')?.[1] || '').split('\n').map(line => line.replace(/^[ \t]+- /, '').trim()).filter(Boolean);
      await create(maint, KEYS, page('maint'));
      await open(maint, KEYS);
      await sleep(1500);
      ctx.require(!(await watch(maint, KEYS)).error, 'no Properties panel for the keyboard page');
      const start = await maint.eval(() => { const row = [...document.querySelectorAll('.workspace-leaf.mod-active .metadata-property')].find(item => (item.dataset.propertyKey || '').toLowerCase() === 'updated'); row?.focus(); return document.activeElement === row; });
      ctx.require(start, 'the updated row does not take the focus');
      await key(maint, 'Tab', 'Tab', 9);
      await sleep(150);
      const onRow = await maint.eval(() => (document.activeElement?.dataset?.propertyKey || '').toLowerCase());
      ctx.check('Tab from the row above lands on the Author row', onRow === 'author', onRow);
      await key(maint, 'Enter', 'Enter', 13);
      await sleep(150);
      const entered = await focusIn(maint, 'author');
      ctx.check('Enter on the Author row puts the focus on its choose button', entered.inControl && /选择文档作者|Choose document authors/.test(entered.label || ''), entered);
      await key(maint, 'Enter', 'Enter', 13);
      await sleep(400);
      ctx.check('Enter on the choose button opens the member picker', await pickerOpen(maint));
      await maint.cdp.send('Input.insertText', { text: 'bob' });
      await sleep(250);
      await key(maint, 'ArrowDown', 'ArrowDown', 40);
      await key(maint, ' ', 'Space', 32);
      await key(maint, 'Enter', 'Enter', 13);
      steady(ctx, 'maint adds bob to Author with the keyboard only', await settle(maint));
      const afterAdd = await focusIn(maint, 'author');
      ctx.check('the picker closes, bob is an author and the focus is back in the Author field', !(await pickerOpen(maint)) && authorsIn(await read(maint, KEYS)).includes('bob') && afterAdd.inControl && afterAdd.key?.toLowerCase() === 'author', afterAdd);
      await key(maint, 'Tab', 'Tab', 9, 8);
      await sleep(150);
      const onRemove = await maint.eval(() => { const node = document.activeElement, box = node?.getBoundingClientRect(), style = node ? getComputedStyle(node) : null; return { label: node?.getAttribute('aria-label') ?? null, width: Math.round(box?.width || 0), height: Math.round(box?.height || 0), visible: Boolean(style && style.opacity !== '0' && style.visibility !== 'hidden') }; });
      ctx.check('Shift+Tab reaches the remove button of the last person, a visible target of at least 24 x 24 px', /bob/.test(onRemove.label || '') && onRemove.width >= 24 && onRemove.height >= 24 && onRemove.visible, onRemove);
      await watch(maint, KEYS);
      await key(maint, 'Enter', 'Enter', 13);
      steady(ctx, 'maint removes bob from Author with the keyboard only', await settle(maint));
      const afterRemove = await focusIn(maint, 'author');
      const authors = authorsIn(await read(maint, KEYS));
      ctx.check('bob is no longer an author and the focus stays in the Author field', !authors.includes('bob') && authors.includes('maint') && afterRemove.inControl && afterRemove.key?.toLowerCase() === 'author', { authors, afterRemove });
      await key(maint, 'Tab', 'Tab', 9);
      await sleep(150);
      const left = await maint.eval(() => ({ key: (document.activeElement?.closest?.('.metadata-property')?.dataset?.propertyKey || '').toLowerCase(), inControl: Boolean(document.activeElement?.closest?.('.orbit-author-control')) }));
      ctx.check('Tab from the last button leaves the field for the next property', Boolean(left.key) && left.key !== 'author' && !left.inControl, left);
    });

    await ctx.step('new page', async () => {
      const made = await bob.eval(async folder => {
        const vault = window.app.vault;
        if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder).catch(() => {});
        const agentLeaf = window.app.workspace.getLeavesOfType('split-explorer-agent')[0];
        if (agentLeaf) window.app.workspace.setActiveLeaf(agentLeaf, { focus: true });
        const file = await window.app.fileManager.createNewMarkdownFile(vault.getAbstractFileByPath(folder), '新页面');
        const leaf = window.app.workspace.getLeaf(false);
        await leaf.openFile(file, { active: true });
        return file.path;
      }, FOLDER);
      await sleep(2500);
      const text = await read(bob, made);
      ctx.check('a page made the way New note makes it carries exactly the seven properties, also after the Agent pane was the last explorer clicked', JSON.stringify(keysOf(text)) === JSON.stringify(['added', 'updated', 'Author', 'Owner', 'Agent', 'Reviewer', 'Types']), text);
      ctx.require(!(await watch(bob, made)).error, 'no Properties panel on the new page');
      const action = await pickByMouse(bob, 'Reviewer', 'maint', true);
      ctx.require(action.clicked && action.chosen, 'the Reviewer picker did not work on the new page');
      steady(ctx, 'bob1 adds maint to Reviewer on a new page', await settle(bob));
    });

    await ctx.step('two devices, picker open during a pull', async () => {
      await create(maint, SHARED, page('maint'));
      await syncNow(maint);
      let arrived = false;
      for (let round = 0; round < 10 && !arrived; round += 1) {
        await syncNow(bob);
        arrived = await bob.eval(path => Boolean(window.app.vault.getAbstractFileByPath(path)), SHARED);
        if (!arrived) await sleep(1000);
      }
      ctx.require(arrived, 'the shared page did not reach bob1 within ten sync rounds');
      const panelOn = async host => {
        await host.eval(async SHARED => {
          const path = SHARED;
          const leaf = window.app.workspace.getLeaf('tab');
          await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { active: true, state: { mode: 'source', source: false } });
          window.app.workspace.setActiveLeaf(leaf, { focus: true });
          return true;
        }, SHARED);
        for (let wait = 0; wait < 40; wait += 1) {
          const ready = await host.eval(path => {
            const container = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path)?.view?.containerEl?.querySelector('.metadata-container');
            const rows = container ? [...container.querySelectorAll('.metadata-property')].filter(row => /^(author|owner|reviewer)$/i.test(row.dataset.propertyKey || '')) : [];
            return rows.length >= 3 && rows.every(row => row.querySelector('.metadata-property-value > .orbit-author-control'));
          }, SHARED);
          if (ready) break;
          await sleep(250);
        }
        await sleep(1000);
        if (!(await watch(host, SHARED)).error) return true;
        return host.eval(path => ({ file: Boolean(window.app.vault.getAbstractFileByPath(path)), leaves: window.app.workspace.getLeavesOfType('markdown').filter(item => item.view?.file?.path === path).map(leaf => ({ mode: leaf.view.getMode?.(), panel: Boolean(leaf.view.containerEl.querySelector('.metadata-container')) })), props: window.app.vault.getConfig?.('propertiesInDocument') ?? null }), SHARED);
      };
      const others = await maint.eval(async (folder, text) => {
        const vault = window.app.vault, opened = [];
        for (let n = 1; n <= 4; n += 1) {
          const path = `${folder}/其他打开的页面-${n}.md`;
          if (!vault.getAbstractFileByPath(path)) await vault.create(path, text);
          await window.app.workspace.getLeaf('tab').openFile(vault.getAbstractFileByPath(path), { active: false });
          opened.push(path);
        }
        return opened.length;
      }, FOLDER, page('maint'));
      ctx.require(others === 4, 'maint did not open the four other pages');
      await sleep(1500);
      const panelBob = await panelOn(bob), panelMaint = await panelOn(maint);
      ctx.require(panelBob === true && panelMaint === true, 'no Properties panel on the shared page: ' + JSON.stringify({ bob: panelBob, maint: panelMaint }));
      const opened = await clickElement(bob, '.workspace-leaf.mod-active .metadata-property[data-property-key="Author" i] .orbit-author-control button.orbit-person:last-of-type');
      await sleep(400);
      const maintPick = await pickByMouse(maint, 'Reviewer', 'bob', true);
      const maintResult = await settle(maint);
      steady(ctx, 'maint adds bob to Reviewer while bob has the page open', maintResult);
      await syncNow(maint);
      await syncNow(bob);
      await sleep(800);
      const during = await counts(bob);
      ctx.check('the pull re-draws bob1\'s fields while his picker is open, without a frame of plain values, and the picker stays open', opened && maintPick.chosen && during.plain === 0 && during.missing === 0 && await pickerOpen(bob), { during, open: await pickerOpen(bob) });
      await bob.eval(() => {
        const row = [...document.querySelectorAll('.orbit-member-picker .orbit-member-row')].find(item => item.textContent.includes('@bob'));
        const box = row?.querySelector('input'); if (box && !box.checked) box.click();
        [...document.querySelectorAll('.orbit-member-picker .orbit-ui-modal-footer button')].pop()?.click();
        return true;
      });
      const bobResult = await settle(bob);
      ctx.check('bob1 then applies his own choice: no plain frame and everything stops', bobResult.plain === 0 && bobResult.missing === 0 && bobResult.settled, bobResult);
      for (let round = 0; round < 2; round += 1) { await syncNow(bob); await syncNow(maint); }
      const [onBob, onMaint] = [await read(bob, SHARED), await read(maint, SHARED)];
      ctx.check('both devices end with the same page holding both changes', onBob === onMaint && /Reviewer:\n  - bob/.test(onBob) && /Author:\n  - maint\n  - bob/.test(onBob), { onBob, onMaint });
      const quietBob = await settle(bob), quietMaint = await settle(maint);
      ctx.check('after the sync rounds nothing is written again on either device (no ping-pong)', quietBob.settled && quietMaint.settled && quietBob.writes <= 3 && quietMaint.writes <= 3, { quietBob, quietMaint });
    });

    await ctx.step('the other properties', async () => {
      await watch(bob, EXISTING);
      await open(bob, EXISTING);
      await sleep(1000);
      await watch(bob, EXISTING);
      await bob.eval(async path => { const file = window.app.vault.getAbstractFileByPath(path); await window.app.fileManager.processFrontMatter(file, fm => { fm.Types = ['Guide']; }); return true; }, EXISTING);
      const result = await settle(bob);
      ctx.check('a change of Types draws the identity fields without a plain frame and stops after one write', result.settled && result.plain === 0 && result.missing === 0 && result.writes === 1, result);
    });

    await ctx.step('the people controls: a small remove badge and a calm add button, light and dark, narrow and wide', async () => {
      await open(bob, EXISTING);
      await sleep(1000);
      const zone = async () => {
        const look = await peopleLook(bob);
        return look ? { x: look.author.x, y: look.author.y - 4, w: look.author.w, h: (look.reviewer ? look.reviewer.y + look.reviewer.h : look.author.y + look.author.h) - look.author.y + 8 } : null;
      };
      for (const [theme, width] of VIEWS) {
        const name = `${theme}-${width < 1000 ? 'narrow' : 'wide'}`;
        await bob.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, theme === 'dark');
        await bob.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 860, deviceScaleFactor: 1, mobile: false });
        await sleep(500);
        await bob.eval(() => { document.querySelector('.workspace-leaf.mod-active .metadata-property[data-property-key="Author" i]')?.scrollIntoView({ block: 'center' }); return true; });
        await mouseTo(bob, { x: 2, y: 2 });
        await sleep(300);
        const rest = await peopleLook(bob);
        ctx.require(rest && rest.chips.length >= 2 && rest.removes.length >= 2 && rest.add, 'the Author field of the page shows no two removable people and an add button: ' + JSON.stringify(rest));
        ctx.check(`${name}: at rest the remove controls are invisible, take no pointer and carry no box or shadow of Obsidian's buttons`, rest.removes.every(item => item.opacity === '0' && item.pointer === 'none' && item.background === 'rgba(0, 0, 0, 0)' && item.shadow === 'none'), rest.removes);
        ctx.check(`${name}: the add button is a dashed circle in the theme's border colour with no fill and no shadow, not the pink ring`, rest.add.border === rest.themeBorder && rest.add.borderStyle === 'dashed' && rest.add.background === 'rgba(0, 0, 0, 0)' && rest.add.shadow === 'none' && rest.add.w === 26 && rest.add.h === 26, rest.add);
        await mouseTo(bob, centre(rest.chips[0]));
        await sleep(350);
        const hover = await peopleLook(bob);
        const first = hover.removes[0];
        ctx.check(`${name}: hovering a person shows only its remove badge, a 14 px circle in a 24 x 24 px target named for the person`, first.opacity === '1' && first.pointer === 'auto' && first.w === 24 && first.h === 24 && first.badge === '14px x 14px' && /\S/.test(first.label || '') && hover.removes.slice(1).every(item => item.opacity === '0'), hover.removes);
        ctx.check(`${name}: showing the badge moves nothing: the chips, the add button and the rows keep their places`, JSON.stringify([hover.chips, hover.author, hover.reviewer, hover.add.x, hover.add.y]) === JSON.stringify([rest.chips, rest.author, rest.reviewer, rest.add.x, rest.add.y]), { rest: [rest.chips, rest.author, rest.add.x], hover: [hover.chips, hover.author, hover.add.x] });
        await ctx.shot(bob, `people-${name}`);
        await closeUp(ctx, bob, `people-${name}`, await zone());
      }
      await bob.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 860, deviceScaleFactor: 1, mobile: false });
      await bob.eval(() => { document.body.classList.remove('theme-dark'); document.body.classList.add('theme-light'); return true; });
      await sleep(400);
      const before = await peopleLook(bob);
      const last = before.chips.length - 1;
      await watch(bob, EXISTING);
      await mouseTo(bob, centre(before.chips[last]));
      await sleep(300);
      const target = centre((await peopleLook(bob)).removes[last]);
      await mouseTo(bob, target);
      await sleep(200);
      const armed = (await peopleLook(bob)).removes[last];
      ctx.check('moving from the person onto its badge keeps the badge shown and under the pointer', armed.opacity === '1' && armed.pointer === 'auto', armed);
      await clickPoint(bob, target, { holdMs: 80 });
      steady(ctx, 'bob1 removes the last author with the mouse on the badge', await settle(bob));
      const removed = await peopleLook(bob);
      ctx.check('the removal takes that one person away and the rows keep their height and place', removed.chips.length === before.chips.length - 1 && removed.author.h === before.author.h && removed.author.y === before.author.y && removed.reviewer?.y === before.reviewer?.y, { before: [before.chips.length, before.author, before.reviewer], after: [removed.chips.length, removed.author, removed.reviewer] });
      await mouseTo(bob, { x: 2, y: 2 });
      await watch(bob, EXISTING);
      const action = await pickByMouse(bob, 'Author', 'maint', true);
      ctx.require(action.clicked && action.chosen, 'the Author picker did not open again on bob1');
      steady(ctx, 'bob1 adds the person back by mouse', await settle(bob));
      const back = await peopleLook(bob);
      ctx.check('adding the person back restores the chips and the rows keep their height and place', back.chips.length === before.chips.length && back.author.h === before.author.h && back.author.y === before.author.y && back.reviewer?.y === before.reviewer?.y, { before: [before.chips.length, before.author], after: [back.chips.length, back.author] });
      await bob.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    });

    await ctx.step('Add property by keyboard', async () => {
      await maint.eval(async path => {
        const adapter = window.app.vault.adapter;
        await adapter.write(path, ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Owner: maint', 'Agent: []', 'Reviewer: []', 'Types:', '  - Note', '---', '', '用于端到端测试的合成正文。', ''].join('\n'));
        return true;
      }, BARE);
      await sleep(1500);
      await open(maint, BARE);
      await sleep(1500);
      const types = await maint.eval(() => window.app.metadataTypeManager?.getPropertyInfo?.('author')?.name ?? null);
      ctx.check('Obsidian knows the property as Author, so Add property suggests Author', types === 'Author', types);
      ctx.require(!(await watch(maint, BARE)).error, 'no Properties panel on the page without Author');
      const add = await maint.eval(() => { const button = document.querySelector('.workspace-leaf.mod-active .metadata-add-button'); button?.focus(); return document.activeElement === button; });
      await key(maint, 'Enter', 'Enter', 13);
      await sleep(300);
      await maint.cdp.send('Input.insertText', { text: 'Author' });
      await sleep(400);
      const suggested = await maint.eval(() => [...document.querySelectorAll('.suggestion-container .suggestion-item')].map(item => item.textContent.trim()).slice(0, 5));
      await key(maint, 'Enter', 'Enter', 13);
      await sleep(300);
      if (await maint.eval(() => document.activeElement?.classList?.contains('metadata-property-key-input'))) await key(maint, 'Tab', 'Tab', 9);
      const result = await settle(maint);
      const text = await read(maint, BARE);
      const focus = await focusIn(maint, 'author');
      ctx.check('Add property, "Author" and Enter by keyboard add the property as Author', add && /\nAuthor:/.test(text) && !/\nauthor:/.test(text), { add, suggested, text });
      ctx.check('Tab from the new Author key moves the focus onto its people control instead of a hidden input', focus.inControl && focus.key?.toLowerCase() === 'author', { focus, result });
    });

    await ctx.step('dark theme', async () => {
      await bob.eval(() => { document.body.classList.add('theme-dark'); document.body.classList.remove('theme-light'); return true; });
      await open(bob, EXISTING);
      await sleep(800);
      await ctx.shot(bob, 'people-dark');
    });
    for (const host of [maint, bob]) await host.eval(() => { window.__people?.stop?.(); return true; });
    const errors = [...await ctx.consoleErrors(bob, /identity|people|orbit/i), ...await ctx.consoleErrors(maint, /identity|people|orbit/i)];
    ctx.check('no console error from the identity fields', !errors.length, errors);
  },
};
