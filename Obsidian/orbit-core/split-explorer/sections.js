'use strict';

const { AGENT, CORE_VIEW, MIDDLE_VIEW, AGENT_VIEW, FOLDED_ROW_HEIGHT, AGENT_FOLD_KEY, AGENT_HEIGHT_KEY } = require('./constants');

const SECTION_KEYS = Object.freeze(['upper', 'middle', AGENT]);
const VIEW_SECTIONS = Object.freeze([[CORE_VIEW, 'upper'], [MIDDLE_VIEW, 'middle'], [AGENT_VIEW, AGENT]]);
const SECTIONS_KEY = 'split-explorer-sections';
const SECTIONS_ACCOUNT_KEY = 'split-explorer-sections-account';
const ACCOUNT = /^[a-z\d](?:[a-z\d-]{0,38})$/;
const SECTIONS_VERSION = 1;
const MIN_SECTION_PX = 200;
const KEY_STEP_PX = 16;
const KEY_PAGE_PX = 96;
const SIZE_TOLERANCE = 0.05;
const MIN_HEAD_PX = 20;
const HEAD_BORDER_PX = 2;
const ANNOUNCE_MS = 500;
const MAX_DIMENSION = 99.99;
const MIN_DIMENSION = 0.01;

const SEPARATOR_KEYS = Object.freeze([[[], 'ArrowUp'], [[], 'ArrowDown'], [['Shift'], 'ArrowUp'], [['Shift'], 'ArrowDown'], [[], 'PageUp'], [[], 'PageDown'], [[], 'Home'], [[], 'End']]);

const sum = (values) => values.reduce((total, value) => total + value, 0);
const growOf = (dimension) => (Number.isFinite(dimension) && dimension > 0 && dimension < 100 ? dimension : 1);

function receiverOf(index, folded) {
  for (let at = index + 1; at < folded.length; at += 1) if (!folded[at]) return at;
  for (let at = index - 1; at >= 0; at -= 1) if (!folded[at]) return at;
  return -1;
}

function unfoldedSizes(grows, total) {
  const all = sum(grows);
  return grows.map((grow) => (all > 0 ? (total * grow) / all : 0));
}

function visibleSizes({ grows, folded, heads, total }) {
  const unfolded = unfoldedSizes(grows, total);
  const sizes = unfolded.slice();
  for (let at = 0; at < folded.length; at += 1) {
    if (!folded[at]) continue;
    sizes[at] = heads[at];
    const receiver = receiverOf(at, folded);
    if (receiver >= 0) sizes[receiver] += unfolded[at] - heads[at];
  }
  return sizes;
}

function receiverGrows({ grows, folded, heads, total }) {
  const out = grows.map(() => null);
  if (!(total > 0)) return out;
  const all = sum(grows);
  for (let at = 0; at < folded.length; at += 1) {
    if (!folded[at]) continue;
    const receiver = receiverOf(at, folded);
    if (receiver < 0) continue;
    out[receiver] = (out[receiver] ?? grows[receiver]) + grows[at] - (heads[at] * all) / total;
  }
  return out.map((grow) => (grow === null ? null : Math.max(0, grow)));
}

function moveBoundary({ sizes, folded, index, delta, min = MIN_SECTION_PX }) {
  const next = sizes.slice();
  const before = [];
  const after = [];
  for (let at = index; at >= 0; at -= 1) if (!folded[at]) before.push(at);
  for (let at = index + 1; at < sizes.length; at += 1) if (!folded[at]) after.push(at);
  if (!before.length || !after.length || !delta) return next;
  const shrinking = delta > 0 ? after : before;
  const growing = delta > 0 ? before[0] : after[0];
  let left = Math.abs(delta);
  let moved = 0;
  for (const at of shrinking) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, next[at] - min));
    next[at] -= take;
    left -= take;
    moved += take;
  }
  next[growing] += moved;
  return next;
}

function toDimensions(sizes) {
  const all = sum(sizes);
  if (!(all > 0)) return null;
  return sizes.map((size) => Math.min(MAX_DIMENSION, Math.max(MIN_DIMENSION, (100 * size) / all)));
}

function dimensionsFromVisible({ visible, folded, heads, grows, total }) {
  const remembered = unfoldedSizes(grows, total);
  const sizes = visible.slice();
  const held = new Map();
  for (let at = 0; at < folded.length; at += 1) {
    if (!folded[at]) continue;
    sizes[at] = remembered[at];
    const receiver = receiverOf(at, folded);
    if (receiver < 0) continue;
    sizes[receiver] -= remembered[at] - heads[at];
    held.set(receiver, [...(held.get(receiver) ?? []), at]);
  }
  for (const [receiver, sources] of held) {
    let short = heads[receiver] - sizes[receiver];
    if (short <= 0) continue;
    sizes[receiver] = heads[receiver];
    for (const at of sources.sort((a, b) => Math.abs(a - receiver) - Math.abs(b - receiver))) {
      const take = Math.min(short, Math.max(0, sizes[at] - heads[at]));
      sizes[at] -= take;
      short -= take;
      if (short <= 0) break;
    }
  }
  return toDimensions(sizes);
}

function unfoldDimensions({ grows, folded, index, total, head = 0, min = MIN_SECTION_PX }) {
  if (!(total > 0) || folded[index]) return null;
  const sizes = unfoldedSizes(grows, total);
  if (sizes[index] > head + 1) return null;
  const target = Math.max(min, total / Math.max(1, sizes.length));
  let left = target - sizes[index];
  const order = [];
  for (let at = index + 1; at < sizes.length; at += 1) if (!folded[at]) order.push(at);
  for (let at = index - 1; at >= 0; at -= 1) if (!folded[at]) order.push(at);
  let gained = 0;
  for (const at of order) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, sizes[at] - min));
    sizes[at] -= take;
    left -= take;
    gained += take;
  }
  if (gained <= 0) return null;
  sizes[index] += gained;
  return toDimensions(sizes);
}

function sharesOf(keys, grows) {
  const shares = {};
  let total = 0;
  keys.forEach((key, at) => {
    if (!key) return;
    shares[key] = grows[at];
    total += grows[at];
  });
  if (!(total > 0) || Object.keys(shares).length < 2) return null;
  for (const key of Object.keys(shares)) shares[key] = Math.round((10000 * shares[key]) / total) / 100;
  return shares;
}

function restoreDimensions({ keys, grows, stored }) {
  if (!stored) return null;
  const known = [];
  keys.forEach((key, at) => {
    if (key && Number.isFinite(stored[key]) && stored[key] > 0) known.push(at);
  });
  if (known.length < 2) return null;
  const all = sum(grows);
  const knownShare = sum(known.map((at) => grows[at])) / all;
  const storedTotal = sum(known.map((at) => stored[keys[at]]));
  const sizes = grows.map((grow) => (100 * grow) / all);
  for (const at of known) sizes[at] = (100 * knownShare * stored[keys[at]]) / storedTotal;
  return toDimensions(sizes);
}

function sameDimensions(left, right, tolerance = SIZE_TOLERANCE) {
  if (!left || !right || left.length !== right.length) return false;
  const a = toDimensions(left);
  const b = toDimensions(right);
  return Boolean(a && b) && a.every((value, at) => Math.abs(value - b[at]) <= tolerance);
}

function readRecord(raw) {
  let value = raw;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!value || typeof value !== 'object' || value.v !== SECTIONS_VERSION) return null;
  const sizes = {};
  for (const key of SECTION_KEYS) {
    const size = value.sizes?.[key];
    if (Number.isFinite(size) && size > 0 && size <= 100) sizes[key] = size;
  }
  const folded = new Set((Array.isArray(value.folded) ? value.folded : []).filter((key) => SECTION_KEYS.includes(key)));
  return { sizes: Object.keys(sizes).length >= 2 ? sizes : null, folded };
}

function legacyAgentFolded(load) {
  const folded = load(AGENT_FOLD_KEY);
  return folded === '1' || (folded == null && load(AGENT_HEIGHT_KEY) == null);
}

function mergeShares(stored, current) {
  if (!current) return stored;
  if (!stored) return current;
  const present = Object.keys(current);
  const kept = Object.keys(stored).filter((key) => !present.includes(key));
  const room = 100 - sum(kept.map((key) => stored[key]));
  if (!kept.length || room <= 0) return current;
  const merged = {};
  for (const key of SECTION_KEYS) {
    if (key in current) merged[key] = Math.round(current[key] * room) / 100;
    else if (key in stored) merged[key] = stored[key];
  }
  return merged;
}

function sameShares(current, stored) {
  if (!current || !stored) return false;
  const keys = SECTION_KEYS.filter((key) => key in current);
  return sameDimensions(keys.map((key) => current[key]), keys.map((key) => stored[key] ?? 0));
}

function rectOf(el) {
  try {
    const rect = el?.getBoundingClientRect?.();
    return rect && Number.isFinite(rect.top) && Number.isFinite(rect.height) ? rect : null;
  } catch {
    return null;
  }
}

function shown(el) {
  try { return Boolean(el?.isConnected) && (el.getClientRects?.().length ?? 0) > 0; } catch { return false; }
}

function keyScope(app, el, keys = SEPARATOR_KEYS) {
  let Scope = null;
  try { ({ Scope } = require('obsidian')); } catch { Scope = null; }
  const keymap = app?.keymap;
  if (typeof Scope !== 'function' || typeof keymap?.pushScope !== 'function' || !app.scope) return () => {};
  const scope = new Scope(app.scope);
  for (const [modifiers, key] of keys) scope.register(modifiers, key, () => true);
  let pushed = false;
  const push = () => {
    if (pushed) return;
    try { keymap.pushScope(scope); pushed = true; } catch { pushed = false; }
  };
  const pop = () => {
    if (!pushed) return;
    pushed = false;
    try { keymap.popScope(scope); } catch { pushed = false; }
  };
  el.addEventListener('focusin', push);
  el.addEventListener('focusout', pop);
  return () => {
    pop();
    el.removeEventListener('focusin', push);
    el.removeEventListener('focusout', pop);
  };
}

const MARK_KEYS = Object.freeze([[[], 'Enter'], [[], ' ']]);
const LAYERS = ':scope > .modal-container, :scope > .menu, :scope > .suggestion-container, :scope > .orbit-ui-overlay';
const BEHIND = '.workspace-leaf-resize-handle[data-action="resize-sections"], .split-explorer-pane-mark';

function layerOpen(doc) {
  try { return Boolean(doc?.body?.querySelector?.(LAYERS)); } catch { return false; }
}

function followLayers(doc, nodes = doc?.querySelectorAll?.(BEHIND) ?? []) {
  const behind = layerOpen(doc);
  for (const node of nodes) if (node.inert !== behind) node.inert = behind;
  return behind;
}

function markKeyScope(app, el) {
  return keyScope(app, el, MARK_KEYS);
}

class SectionLayout {
  constructor(plugin, { strings } = {}) {
    this.plugin = plugin;
    this.strings = strings;
    this.folded = new Set();
    this.sizes = null;
    this.key = null;
    this.lastAccount = '';
    this.seen = null;
    this.painted = new Set();
    this.separators = new Map();
    this.split = null;
    this.watchAbort = null;
    this.observer = null;
    this.drag = null;
    this.cancelFrame = null;
    this.live = null;
    this.announceTimer = null;
    this.disposed = false;
  }

  get app() {
    return this.plugin.app;
  }

  login() {
    const login = typeof this.plugin.login === 'string' ? this.plugin.login.toLowerCase() : '';
    return ACCOUNT.test(login) ? login : '';
  }

  storageKey() {
    const account = this.login() || this.lastAccount;
    return account ? `${SECTIONS_KEY}:${account}` : SECTIONS_KEY;
  }

  load() {
    const load = (name) => this.app.loadLocalStorage?.(name) ?? null;
    const last = load(SECTIONS_ACCOUNT_KEY);
    this.lastAccount = typeof last === 'string' && ACCOUNT.test(last) ? last : '';
    const key = this.storageKey();
    this.key = key;
    const record = readRecord(load(key)) ?? (key !== SECTIONS_KEY ? readRecord(load(SECTIONS_KEY)) : null);
    if (record) {
      this.sizes = record.sizes;
      this.folded = record.folded;
      return;
    }
    this.sizes = null;
    this.folded = new Set(legacyAgentFolded(load) ? [AGENT] : []);
  }

  save() {
    if (this.disposed) return;
    const record = { v: SECTIONS_VERSION, folded: [...this.folded].sort() };
    if (this.sizes) record.sizes = { ...this.sizes };
    const login = this.login();
    if (login && login !== this.lastAccount) {
      this.lastAccount = login;
      this.app.saveLocalStorage?.(SECTIONS_ACCOUNT_KEY, login);
    }
    this.key = this.storageKey();
    this.app.saveLocalStorage?.(this.key, record);
  }

  isFolded(key) {
    return this.folded.has(key);
  }

  foldedKeys() {
    return [...this.folded].sort();
  }

  active() {
    const plugin = this.plugin;
    return !this.disposed && !plugin.unloading && Boolean(plugin.splitActive) && !plugin.isUnified?.();
  }

  foldable(group, key) {
    if (!key || !this.plugin.isPanes?.()) return false;
    return key === 'upper' || (group?.children?.length ?? 1) === 1;
  }

  sectionGroups() {
    const workspace = this.app.workspace;
    const groups = new Map();
    for (const [type, key] of VIEW_SECTIONS) {
      for (const leaf of workspace?.getLeavesOfType?.(type) ?? []) {
        const group = leaf?.parent;
        if (group && !groups.has(group)) groups.set(group, key);
      }
    }
    return groups;
  }

  findSplit(groups) {
    for (const type of [AGENT, 'middle', 'upper']) {
      for (const [group, key] of groups) {
        if (key !== type) continue;
        const split = group.parent;
        if (Array.isArray(split?.children) && split.children.includes(group)) return split;
      }
    }
    return null;
  }

  read() {
    const groups = this.sectionGroups();
    const split = this.findSplit(groups);
    const children = Array.isArray(split?.children) ? split.children.slice() : [];
    if (children.length < 2) return null;
    const seen = new Set();
    const keys = children.map((group) => {
      const key = groups.get(group) ?? null;
      if (!key || seen.has(key)) return null;
      seen.add(key);
      return key;
    });
    if (keys.filter(Boolean).length < 2) return null;
    const grows = children.map((group) => growOf(group.dimension));
    const folded = children.map((group, at) => this.foldable(group, keys[at]) && this.folded.has(keys[at]));
    return { split, children, keys, grows, folded };
  }

  headOf(group) {
    const top = rectOf(group?.containerEl)?.top;
    if (!Number.isFinite(top)) return FOLDED_ROW_HEIGHT;
    const current = group.children?.[group.currentTab ?? 0] ?? group.children?.[0];
    const row = current?.view ? this.plugin.rows?.get?.(current.view) : null;
    let bottom = null;
    if (row && shown(row)) bottom = rectOf(row)?.bottom ?? null;
    if (bottom === null && shown(group.tabHeaderContainerEl)) bottom = rectOf(group.tabHeaderContainerEl)?.bottom ?? null;
    const height = bottom === null ? 0 : Math.ceil(bottom - top);
    return height >= MIN_HEAD_PX ? height + HEAD_BORDER_PX : FOLDED_ROW_HEIGHT;
  }

  measure(layout) {
    const heads = layout.children.map((group) => this.headOf(group));
    const heights = layout.children.map((group) => rectOf(group.containerEl)?.height ?? 0);
    const total = layout.folded.every(Boolean) ? 0 : Math.round(sum(heights) * 100) / 100;
    return { heads, total };
  }

  apply() {
    if (!this.active()) {
      this.clear();
      return;
    }
    if (this.key !== null && this.key !== this.storageKey()) {
      this.load();
      this.seen = null;
    }
    const layout = this.read();
    if (!layout) {
      this.clear();
      return;
    }
    this.watch(layout.split);
    if (!this.drag) this.settle(layout);
    this.paint(this.read() ?? layout);
  }

  settle(layout) {
    const same = this.seen && this.seen.length === layout.children.length && this.seen.every((group, at) => group === layout.children[at]);
    this.seen = layout.children.slice();
    const current = sharesOf(layout.keys, layout.grows);
    if (!this.sizes) {
      if (current) {
        this.sizes = current;
        this.save();
      }
      return;
    }
    if (same) {
      if (current && !sameShares(current, this.sizes)) {
        this.sizes = mergeShares(this.sizes, current);
        this.save();
      }
      return;
    }
    const next = restoreDimensions({ keys: layout.keys, grows: layout.grows, stored: this.sizes });
    if (next && !sameDimensions(layout.grows, next)) this.setDimensions(layout, next);
  }

  setDimensions(layout, dimensions) {
    layout.children.forEach((group, at) => {
      if (typeof group.setDimension === 'function') group.setDimension(dimensions[at]);
      else group.dimension = dimensions[at];
    });
    layout.grows = layout.children.map((group) => growOf(group.dimension));
    this.app.workspace?.requestSaveLayout?.();
  }

  remember(layout) {
    const shares = sharesOf(layout.keys, layout.grows);
    if (!shares) return;
    this.sizes = mergeShares(this.sizes, shares);
    this.save();
  }

  paint(layout) {
    const { heads, total } = this.measure(layout);
    const grows = receiverGrows({ grows: layout.grows, folded: layout.folded, heads, total });
    const visible = total > 0 ? visibleSizes({ grows: layout.grows, folded: layout.folded, heads, total }) : null;
    const live = new Set();
    layout.children.forEach((group, at) => {
      const el = group.containerEl;
      if (!el) return;
      live.add(el);
      this.painted.add(el);
      const key = layout.keys[at];
      if (el.dataset && key) el.dataset.splitSection = key;
      else if (el.dataset) delete el.dataset.splitSection;
      const folded = layout.folded[at];
      el.toggleClass?.('split-explorer-pane-folded', folded);
      if (folded) el.style?.setProperty?.('--split-explorer-folded-height', `${heads[at]}px`);
      else el.style?.removeProperty?.('--split-explorer-folded-height');
      const grow = grows[at];
      el.toggleClass?.('split-explorer-pane-receiver', grow !== null);
      if (grow !== null) el.style?.setProperty?.('--split-explorer-receiver-grow', String(Math.round(grow * 10000) / 10000));
      else el.style?.removeProperty?.('--split-explorer-receiver-grow');
    });
    for (const el of [...this.painted]) {
      if (live.has(el)) continue;
      this.strip(el);
      this.painted.delete(el);
    }
    this.paintSeparators(layout, visible);
  }

  strip(el) {
    el.removeClass?.('split-explorer-pane-folded', 'split-explorer-pane-receiver');
    el.style?.removeProperty?.('--split-explorer-folded-height');
    el.style?.removeProperty?.('--split-explorer-receiver-grow');
    if (el.dataset) delete el.dataset.splitSection;
  }

  nameOf(key) {
    return this.strings?.()?.sectionName?.[key] ?? key ?? '';
  }

  watchLayers() {
    if (this.layers || this.disposed) return;
    const doc = globalThis.document, Observer = globalThis.MutationObserver;
    if (!doc?.body || typeof Observer !== 'function') return;
    this.layers = new Observer(() => followLayers(doc));
    this.layers.observe(doc.body, { childList: true });
    followLayers(doc);
  }

  paintSeparators(layout, visible) {
    this.watchLayers();
    const live = new Set();
    for (let at = 0; at < layout.children.length - 1; at += 1) {
      const handle = layout.children[at].resizeHandleEl;
      if (!handle) continue;
      if (layout.folded[at] || layout.folded[at + 1]) continue;
      live.add(handle);
      if (!this.separators.has(handle)) {
        const onKey = (event) => this.onSeparatorKey(event, handle);
        handle.addEventListener('keydown', onKey);
        this.separators.set(handle, { onKey, release: keyScope(this.app, handle) });
        handle.setAttribute('tabindex', '0');
        handle.setAttribute('role', 'separator');
        handle.setAttribute('aria-orientation', 'horizontal');
        handle.setAttribute('data-action', 'resize-sections');
        followLayers(handle.ownerDocument, [handle]);
      }
      const t = this.strings?.();
      const above = this.nameOf(layout.keys[at]) || t?.sectionOther || '';
      const below = this.nameOf(layout.keys[at + 1]) || t?.sectionOther || '';
      handle.setAttribute('aria-label', t?.sectionResize?.(above, below) ?? `${above} / ${below}`);
      handle.setAttribute('aria-valuemin', '0');
      handle.setAttribute('aria-valuemax', '100');
      if (visible) {
        const all = sum(visible);
        const position = all > 0 ? Math.round((100 * sum(visible.slice(0, at + 1))) / all) : 0;
        handle.setAttribute('aria-valuenow', String(position));
        const text = t?.sectionSizes?.(above, Math.round(visible[at]), below, Math.round(visible[at + 1]));
        if (text) handle.setAttribute('aria-valuetext', text);
      }
      handle.dataset.splitBoundary = String(at);
    }
    for (const [handle, entry] of [...this.separators]) {
      if (live.has(handle)) continue;
      this.releaseSeparator(handle, entry);
    }
  }

  releaseSeparator(handle, { onKey, release }) {
    handle.removeEventListener('keydown', onKey);
    release();
    handle.inert = false;
    for (const name of ['tabindex', 'role', 'aria-orientation', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext', 'data-action']) handle.removeAttribute?.(name);
    if (handle.dataset) delete handle.dataset.splitBoundary;
    this.separators.delete(handle);
  }

  boundaryOf(layout, handle) {
    return layout.children.findIndex((group) => group.resizeHandleEl === handle);
  }

  resizeBy(layout, index, delta) {
    const { heads, total } = this.measure(layout);
    if (!(total > 0) || index < 0 || index >= layout.children.length - 1) return false;
    const visible = visibleSizes({ grows: layout.grows, folded: layout.folded, heads, total });
    const moved = moveBoundary({ sizes: visible, folded: layout.folded, index, delta });
    const dimensions = dimensionsFromVisible({ visible: moved, folded: layout.folded, heads, grows: layout.grows, total });
    if (!dimensions || sameDimensions(layout.grows, dimensions, 0.001)) return false;
    this.setDimensions(layout, dimensions);
    return true;
  }

  onSeparatorKey(event, handle) {
    if (!this.active() || event.altKey || event.ctrlKey || event.metaKey) return;
    const layout = this.read();
    if (!layout) return;
    const index = this.boundaryOf(layout, handle);
    if (index < 0) return;
    const step = event.shiftKey ? KEY_PAGE_PX : KEY_STEP_PX;
    const far = 100000;
    const delta = { ArrowUp: -step, ArrowDown: step, PageUp: -KEY_PAGE_PX, PageDown: KEY_PAGE_PX, Home: -far, End: far }[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (!this.resizeBy(layout, index, delta)) return;
    this.remember(this.read() ?? layout);
    this.paint(this.read() ?? layout);
    const text = handle.getAttribute?.('aria-valuetext');
    if (text) this.announce(text);
  }

  onPointerDown(event) {
    if (event.button !== 0 || this.drag || !this.active()) return;
    const layout = this.read();
    if (!layout) return;
    const handle = event.target;
    const index = this.boundaryOf(layout, handle);
    if (index < 0 || index >= layout.children.length - 1) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    if (layout.folded[index] || layout.folded[index + 1]) return;
    const { heads, total } = this.measure(layout);
    if (!(total > 0)) return;
    const visible = visibleSizes({ grows: layout.grows, folded: layout.folded, heads, total });
    const doc = handle.ownerDocument ?? globalThis.document;
    const win = doc?.defaultView ?? globalThis;
    const controller = new AbortController();
    const drag = { controller, layout, index, heads, total, visible, startY: event.clientY, lastY: event.clientY, grows: layout.grows.slice() };
    this.drag = drag;
    try { handle.setPointerCapture?.(event.pointerId); } catch { drag.captured = false; }
    handle.addClass?.('is-active');
    doc?.body?.addClass?.('is-grabbing');
    const step = () => {
      this.cancelFrame = null;
      if (this.drag !== drag) return;
      const moved = moveBoundary({ sizes: visible, folded: layout.folded, index, delta: drag.lastY - drag.startY });
      const dimensions = dimensionsFromVisible({ visible: moved, folded: layout.folded, heads, grows: drag.grows, total });
      if (!dimensions) return;
      layout.children.forEach((group, at) => group.setDimension?.(dimensions[at]));
      layout.grows = layout.children.map((group) => growOf(group.dimension));
      this.paint(layout);
    };
    const { frameScheduler } = require('../runtime/frame');
    const frames = frameScheduler(win);
    const move = (moveEvent) => {
      drag.lastY = moveEvent.clientY;
      moveEvent.preventDefault?.();
      if (!this.cancelFrame) this.cancelFrame = frames.write(step);
    };
    const end = () => {
      controller.abort();
      this.cancelFrame?.();
      this.cancelFrame = null;
      step();
      handle.removeClass?.('is-active');
      doc?.body?.removeClass?.('is-grabbing');
      this.drag = null;
      const settled = this.read() ?? layout;
      this.seen = settled.children.slice();
      this.remember(settled);
      this.app.workspace?.requestSaveLayout?.();
      this.paint(settled);
    };
    win.addEventListener('pointermove', move, { signal: controller.signal });
    win.addEventListener('pointerup', end, { signal: controller.signal });
    win.addEventListener('pointercancel', end, { signal: controller.signal });
  }

  watch(split) {
    const el = split?.containerEl;
    if (!el || this.split === el) return;
    this.unwatch();
    this.split = el;
    const controller = new AbortController();
    this.watchAbort = controller;
    el.addEventListener?.('pointerdown', (event) => this.onPointerDown(event), { capture: true, signal: controller.signal });
    const Observer = (el.ownerDocument?.defaultView ?? globalThis).ResizeObserver;
    if (typeof Observer === 'function') {
      this.observer = new Observer(() => {
        if (this.drag || !this.active()) return;
        const layout = this.read();
        if (layout) this.paint(layout);
      });
      this.observer.observe(el);
    }
  }

  unwatch() {
    this.watchAbort?.abort();
    this.watchAbort = null;
    this.observer?.disconnect();
    this.observer = null;
    this.split = null;
  }

  setFolded(key, folded) {
    if (!SECTION_KEYS.includes(key)) return false;
    const next = Boolean(folded);
    if (this.folded.has(key) === next) {
      this.apply();
      return false;
    }
    if (next) this.folded.add(key);
    else this.folded.delete(key);
    const layout = this.active() ? this.read() : null;
    if (!next && layout) {
      const index = layout.keys.indexOf(key);
      const { heads, total } = this.measure(layout);
      const dimensions = index >= 0 ? unfoldDimensions({ grows: layout.grows, folded: layout.folded, index, total, head: heads[index] }) : null;
      if (dimensions) {
        this.setDimensions(layout, dimensions);
        this.sizes = mergeShares(this.sizes, sharesOf(layout.keys, layout.grows));
      }
    }
    this.save();
    this.apply();
    const t = this.strings?.();
    const text = t?.sectionFoldedNotice?.[next ? 'fold' : 'unfold']?.(this.nameOf(key));
    if (text) this.announce(text);
    return true;
  }

  announce(text) {
    const doc = this.split?.ownerDocument ?? globalThis.document;
    if (!doc?.body || typeof doc.createElement !== 'function') return;
    if (!this.live || !this.live.isConnected) {
      this.live = doc.createElement('div');
      this.live.className = 'orbit-ui-sr split-explorer-sections-live';
      this.live.setAttribute('aria-live', 'polite');
      this.live.setAttribute('aria-atomic', 'true');
      doc.body.appendChild(this.live);
    }
    const live = this.live;
    const win = doc.defaultView ?? globalThis;
    win.clearTimeout?.(this.announceTimer);
    this.announceTimer = win.setTimeout?.(() => {
      this.announceTimer = null;
      live.textContent = text;
    }, ANNOUNCE_MS) ?? null;
  }

  clear() {
    for (const el of this.painted) this.strip(el);
    this.painted.clear();
    for (const [handle, entry] of [...this.separators]) this.releaseSeparator(handle, entry);
    this.unwatch();
    this.seen = null;
  }

  dispose() {
    this.drag?.controller?.abort();
    this.drag = null;
    this.cancelFrame?.();
    this.cancelFrame = null;
    this.clear();
    const win = globalThis;
    win.clearTimeout?.(this.announceTimer);
    this.announceTimer = null;
    this.live?.remove?.();
    this.live = null;
    this.layers?.disconnect?.();
    this.layers = null;
    for (const node of globalThis.document?.querySelectorAll?.(BEHIND) ?? []) node.inert = false;
    this.disposed = true;
  }
}

module.exports = {
  SECTION_KEYS,
  SECTIONS_KEY,
  SECTIONS_ACCOUNT_KEY,
  SECTIONS_VERSION,
  MIN_SECTION_PX,
  KEY_STEP_PX,
  KEY_PAGE_PX,
  SectionLayout,
  markKeyScope,
  followLayers,
  receiverOf,
  visibleSizes,
  receiverGrows,
  moveBoundary,
  dimensionsFromVisible,
  unfoldDimensions,
  restoreDimensions,
  sameDimensions,
  sharesOf,
  mergeShares,
  readRecord,
  legacyAgentFolded,
};
