'use strict';

const { AGENT, CORE_VIEW, MIDDLE_VIEW, AGENT_VIEW, FOLDED_ROW_HEIGHT } = require('./constants');

const KEYS = Object.freeze(['upper', 'middle', AGENT]);
const VIEWS = Object.freeze([[CORE_VIEW, 'upper'], [MIDDLE_VIEW, 'middle'], [AGENT_VIEW, AGENT]]);
const SECTIONS_KEY = 'split-explorer-sections';
const SECTIONS_ACCOUNT_KEY = 'split-explorer-sections-account';
const ACCOUNT = /^[a-z\d](?:[a-z\d-]{0,38})$/;
const SEP_KEYS = Object.freeze([[[], 'ArrowUp'], [[], 'ArrowDown'], [['Shift'], 'ArrowUp'], [['Shift'], 'ArrowDown'], [[], 'PageUp'], [[], 'PageDown'], [[], 'Home'], [[], 'End']]);
const MARK_KEYS = Object.freeze([[[], 'Enter'], [[], ' ']]);
const OVERLAYS = ['modal-container', 'menu', 'suggestion-container', 'orbit-ui-overlay'];
const LAYERS = OVERLAYS.map((c) => `:scope > .${c}`).join(', ');
const BEHIND = '.workspace-leaf-resize-handle[data-action="resize-sections"], .split-explorer-pane-mark';
const SEP_ATTRS = 'tabindex role aria-orientation aria-label aria-valuemin aria-valuemax aria-valuenow aria-valuetext data-action'.split(' ');

const sum = (vs) => vs.reduce((a, b) => a + b, 0);
const growOf = (d) => (Number.isFinite(d) && d > 0 && d < 100 ? d : 1);
const unfolded = (g, tot) => {
  const a = sum(g);
  return g.map((v) => (a > 0 ? (tot * v) / a : 0));
};
const toDims = (sz) => {
  const a = sum(sz);
  return a > 0 ? sz.map((v) => Math.min(99.99, Math.max(0.01, (100 * v) / a))) : null;
};
const rectOf = (el) => {
  try {
    const r = el?.getBoundingClientRect?.();
    return r && Number.isFinite(r.top) && Number.isFinite(r.height) ? r : null;
  } catch {
    return null;
  }
};
const shown = (el) => {
  try { return Boolean(el?.isConnected) && (el.getClientRects?.().length ?? 0) > 0; }
  catch { return false; }
};
const setVar = (el, name, val) => {
  if (val != null) el.style?.setProperty?.(name, val);
  else el.style?.removeProperty?.(name);
};

function neighbors(f, idx) {
  const ord = [];
  for (let i = idx + 1; i < f.length; i++) if (!f[i]) ord.push(i);
  for (let i = idx - 1; i >= 0; i--) if (!f[i]) ord.push(i);
  return ord;
}

const receiverOf = (idx, f) => neighbors(f, idx)[0] ?? -1;

function visibleSizes({ grows, folded, heads, total }) {
  const u = unfolded(grows, total);
  const sz = u.slice();
  folded.forEach((fd, i) => {
    if (!fd) return;
    sz[i] = heads[i];
    const r = receiverOf(i, folded);
    if (r >= 0) sz[r] += u[i] - heads[i];
  });
  return sz;
}

function receiverGrows({ grows, folded, heads, total }) {
  const out = grows.map(() => null);
  const all = sum(grows);
  if (!(total > 0)) return out;
  folded.forEach((fd, i) => {
    const r = fd ? receiverOf(i, folded) : -1;
    if (r >= 0) out[r] = (out[r] ?? grows[r]) + grows[i] - (heads[i] * all) / total;
  });
  return out.map((g) => (g === null ? null : Math.max(0, g)));
}

function takeFrom(sz, order, need, min) {
  let left = need;
  let moved = 0;
  for (const i of order) {
    if (left <= 0) break;
    const t = Math.min(left, Math.max(0, sz[i] - min));
    sz[i] -= t;
    left -= t;
    moved += t;
  }
  return moved;
}

function moveBoundary({ sizes, folded, index, delta, min = 200 }) {
  const next = sizes.slice();
  const bef = [];
  const aft = [];
  for (let i = index; i >= 0; i--) if (!folded[i]) bef.push(i);
  for (let i = index + 1; i < sizes.length; i++) if (!folded[i]) aft.push(i);
  if (bef.length && aft.length && delta) {
    next[delta > 0 ? bef[0] : aft[0]] += takeFrom(next, delta > 0 ? aft : bef, Math.abs(delta), min);
  }
  return next;
}

function dimensionsFromVisible({ visible, folded, heads, grows, total }) {
  const mem = unfolded(grows, total);
  const sz = visible.slice();
  const held = new Map();
  folded.forEach((fd, i) => {
    if (!fd) return;
    sz[i] = mem[i];
    const r = receiverOf(i, folded);
    if (r >= 0) {
      sz[r] -= mem[i] - heads[i];
      (held.get(r) ?? held.set(r, []).get(r)).push(i);
    }
  });
  for (const [r, srcs] of held) {
    let sh = heads[r] - sz[r];
    if (sh <= 0) continue;
    sz[r] = heads[r];
    for (const i of srcs.sort((a, b) => Math.abs(a - r) - Math.abs(b - r))) {
      const t = Math.min(sh, Math.max(0, sz[i] - heads[i]));
      sz[i] -= t;
      if ((sh -= t) <= 0) break;
    }
  }
  return toDims(sz);
}

function unfoldDimensions({ grows, folded, index, total, head = 0, min = 200 }) {
  if (!(total > 0) || folded[index]) return null;
  const sz = unfolded(grows, total);
  if (sz[index] > head + 1) return null;
  const g = takeFrom(sz, neighbors(folded, index), Math.max(min, total / Math.max(1, sz.length)) - sz[index], min);
  if (!(g > 0)) return null;
  sz[index] += g;
  return toDims(sz);
}

function sharesOf(keys, grows) {
  const out = {};
  let tot = 0;
  keys.forEach((k, i) => {
    if (k) {
      out[k] = grows[i];
      tot += grows[i];
    }
  });
  if (!(tot > 0) || Object.keys(out).length < 2) return null;
  for (const k of Object.keys(out)) out[k] = Math.round((10000 * out[k]) / tot) / 100;
  return out;
}

function restoreDimensions({ keys, grows, stored }) {
  if (!stored) return null;
  const kn = [];
  keys.forEach((k, i) => { if (k && Number.isFinite(stored[k]) && stored[k] > 0) kn.push(i); });
  if (kn.length < 2) return null;
  const all = sum(grows);
  const ks = sum(kn.map((i) => grows[i])) / all;
  const st = sum(kn.map((i) => stored[keys[i]]));
  const sz = grows.map((g) => (100 * g) / all);
  for (const i of kn) sz[i] = (100 * ks * stored[keys[i]]) / st;
  return toDims(sz);
}

function sameDimensions(l, r, tol = 0.05) {
  if (!l || !r || l.length !== r.length) return false;
  const a = toDims(l);
  const b = toDims(r);
  return Boolean(a && b) && a.every((v, i) => Math.abs(v - b[i]) <= tol);
}

function readRecord(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!v || typeof v !== 'object' || v.v !== 1) return null;
  const sizes = {};
  for (const k of KEYS) {
    const s = v.sizes?.[k];
    if (Number.isFinite(s) && s > 0 && s <= 100) sizes[k] = s;
  }
  const folded = new Set((Array.isArray(v.folded) ? v.folded : []).filter((k) => KEYS.includes(k)));
  return { sizes: Object.keys(sizes).length >= 2 ? sizes : null, folded };
}

function mergeShares(stored, cur) {
  if (!cur || !stored) return cur ?? stored;
  const kept = Object.keys(stored).filter((k) => !(k in cur));
  const room = 100 - sum(kept.map((k) => stored[k]));
  if (!kept.length || room <= 0) return cur;
  const out = {};
  for (const k of KEYS) {
    if (k in cur) out[k] = Math.round(cur[k] * room) / 100;
    else if (k in stored) out[k] = stored[k];
  }
  return out;
}

function sameShares(c, s) {
  if (!c || !s) return false;
  const ks = KEYS.filter((k) => k in c);
  return sameDimensions(ks.map((k) => c[k]), ks.map((k) => s[k] ?? 0));
}

function keyScope(app, el, keys = SEP_KEYS) {
  let Scope;
  try { ({ Scope } = require('obsidian')); } catch {}
  const km = app?.keymap;
  if (typeof Scope !== 'function' || typeof km?.pushScope !== 'function' || !app.scope) return () => {};
  const sc = new Scope(app.scope);
  for (const [m, k] of keys) sc.register(m, k, () => true);
  let on = false;
  const push = () => { if (!on) try { km.pushScope(sc); on = true; } catch { on = false; } };
  const pop = () => { if (on) { on = false; try { km.popScope(sc); } catch {} } };
  el.addEventListener('focusin', push);
  el.addEventListener('focusout', pop);
  return () => {
    pop();
    el.removeEventListener('focusin', push);
    el.removeEventListener('focusout', pop);
  };
}

const markKeyScope = (app, el) => keyScope(app, el, MARK_KEYS);

function followLayers(doc, nodes = doc?.querySelectorAll?.(BEHIND) ?? []) {
  let behind = false;
  try { behind = Boolean(doc?.body?.querySelector?.(LAYERS)); } catch {}
  for (const n of nodes) if (n.inert !== behind) n.inert = behind;
  return behind;
}

const hasOverlay = (ms) => !Array.isArray(ms) || !ms.length
  || ms.some((m) => [...(m.addedNodes ?? []), ...(m.removedNodes ?? [])].some((n) => n?.classList && OVERLAYS.some((c) => n.classList.contains(c))));

class SectionLayout {
  constructor(plugin, { strings } = {}) {
    this.plugin = plugin;
    this.strings = strings;
    this.folded = new Set();
    this.painted = new Set();
    this.separators = new Map();
    for (const k of 'sizes key seen split watchAbort observer drag cancelFrame live announceTimer announceWin layers'.split(' ')) this[k] = null;
    this.lastAccount = '';
    this.disposed = false;
  }

  get app() { return this.plugin.app; }
  login() {
    const l = typeof this.plugin.login === 'string' ? this.plugin.login.toLowerCase() : '';
    return ACCOUNT.test(l) ? l : '';
  }
  storageKey() {
    const a = this.login() || this.lastAccount;
    return a ? `${SECTIONS_KEY}:${a}` : SECTIONS_KEY;
  }
  isFolded(k) { return this.folded.has(k); }
  foldedKeys() { return [...this.folded].sort(); }
  active() { return !this.disposed && !this.plugin.unloading && Boolean(this.plugin.splitActive) && !this.plugin.isUnified?.(); }
  foldable(g, k) { return Boolean(k && this.plugin.isPanes?.()) && (k === 'upper' || (g?.children?.length ?? 1) === 1); }
  nameOf(k) { return this.strings?.()?.sectionName?.[k] ?? k ?? ''; }

  load() {
    const get = (n) => this.app.loadLocalStorage?.(n) ?? null;
    const last = get(SECTIONS_ACCOUNT_KEY);
    this.lastAccount = typeof last === 'string' && ACCOUNT.test(last) ? last : '';
    this.key = this.storageKey();
    const rec = readRecord(get(this.key)) ?? (this.key !== SECTIONS_KEY ? readRecord(get(SECTIONS_KEY)) : null);
    this.sizes = rec ? rec.sizes : null;
    this.folded = rec ? rec.folded : new Set([AGENT]);
  }

  save() {
    if (this.disposed) return;
    const rec = { v: 1, folded: this.foldedKeys(), ...(this.sizes ? { sizes: { ...this.sizes } } : {}) };
    const l = this.login();
    if (l && l !== this.lastAccount) {
      this.lastAccount = l;
      this.app.saveLocalStorage?.(SECTIONS_ACCOUNT_KEY, l);
    }
    this.app.saveLocalStorage?.((this.key = this.storageKey()), rec);
  }

  read() {
    const ws = this.app.workspace;
    const groups = new Map();
    for (const [type, k] of VIEWS) {
      for (const l of ws?.getLeavesOfType?.(type) ?? []) if (l?.parent && !groups.has(l.parent)) groups.set(l.parent, k);
    }
    let split = null;
    for (const tgt of [AGENT, 'middle', 'upper']) {
      for (const [g, k] of groups) {
        if (k === tgt && Array.isArray(g.parent?.children) && g.parent.children.includes(g)) {
          split = g.parent;
          break;
        }
      }
      if (split) break;
    }
    const ch = Array.isArray(split?.children) ? split.children.slice() : [];
    if (ch.length < 2) return null;
    const seen = new Set();
    const keys = ch.map((g) => {
      const k = groups.get(g) ?? null;
      return !k || seen.has(k) ? null : (seen.add(k), k);
    });
    if (keys.filter(Boolean).length < 2) return null;
    return {
      split,
      children: ch,
      keys,
      grows: ch.map((g) => growOf(g.dimension)),
      folded: ch.map((g, i) => this.foldable(g, keys[i]) && this.folded.has(keys[i])),
    };
  }

  headOf(g) {
    const top = rectOf(g?.containerEl)?.top;
    if (!Number.isFinite(top)) return FOLDED_ROW_HEIGHT;
    const cur = g.children?.[g.currentTab ?? 0] ?? g.children?.[0];
    const row = cur?.view ? this.plugin.rows?.get?.(cur.view) : null;
    const bot = (row && shown(row) ? rectOf(row)?.bottom : null)
      ?? (shown(g.tabHeaderContainerEl) ? rectOf(g.tabHeaderContainerEl)?.bottom : null);
    const h = bot == null ? 0 : Math.ceil(bot - top);
    return h >= 20 ? h + 2 : FOLDED_ROW_HEIGHT;
  }

  measure(l) {
    return {
      heads: l.children.map((g) => this.headOf(g)),
      total: l.folded.every(Boolean) ? 0 : Math.round(sum(l.children.map((g) => rectOf(g.containerEl)?.height ?? 0)) * 100) / 100,
    };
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
    const l = this.read();
    if (!l) {
      this.clear();
      return;
    }
    this.watch(l.split);
    if (!this.drag) {
      const same = this.seen?.length === l.children.length && this.seen.every((g, i) => g === l.children[i]);
      this.seen = l.children.slice();
      const cur = sharesOf(l.keys, l.grows);
      if (!this.sizes) {
        if (cur) {
          this.sizes = cur;
          this.save();
        }
      } else if (same) {
        if (cur && !sameShares(cur, this.sizes)) {
          this.sizes = mergeShares(this.sizes, cur);
          this.save();
        }
      } else {
        const nx = restoreDimensions({ keys: l.keys, grows: l.grows, stored: this.sizes });
        if (nx && !sameDimensions(l.grows, nx)) this.setDimensions(l, nx);
      }
    }
    this.paint(this.read() ?? l);
  }

  setDimensions(l, dims) {
    l.children.forEach((g, i) => (typeof g.setDimension === 'function' ? g.setDimension(dims[i]) : (g.dimension = dims[i])));
    l.grows = l.children.map((g) => growOf(g.dimension));
    this.app.workspace?.requestSaveLayout?.();
  }

  remember(l) {
    const sh = sharesOf(l.keys, l.grows);
    if (sh) {
      this.sizes = mergeShares(this.sizes, sh);
      this.save();
    }
  }

  paint(l) {
    const { heads, total } = this.measure(l);
    const grows = receiverGrows({ grows: l.grows, folded: l.folded, heads, total });
    const vis = total > 0 ? visibleSizes({ grows: l.grows, folded: l.folded, heads, total }) : null;
    const live = new Set();
    l.children.forEach((g, i) => {
      const el = g.containerEl;
      if (!el) return;
      live.add(el);
      this.painted.add(el);
      if (el.dataset) {
        if (l.keys[i]) el.dataset.splitSection = l.keys[i];
        else delete el.dataset.splitSection;
      }
      const f = l.folded[i];
      const gr = grows[i];
      el.toggleClass?.('split-explorer-pane-folded', f);
      setVar(el, '--split-explorer-folded-height', f ? `${heads[i]}px` : null);
      el.toggleClass?.('split-explorer-pane-receiver', gr !== null);
      setVar(el, '--split-explorer-receiver-grow', gr !== null ? String(Math.round(gr * 10000) / 10000) : null);
    });
    for (const el of [...this.painted]) {
      if (!live.has(el)) {
        this.strip(el);
        this.painted.delete(el);
      }
    }
    this.paintSeparators(l, vis);
  }

  strip(el) {
    el.removeClass?.('split-explorer-pane-folded', 'split-explorer-pane-receiver');
    setVar(el, '--split-explorer-folded-height', null);
    setVar(el, '--split-explorer-receiver-grow', null);
    if (el.dataset) delete el.dataset.splitSection;
  }

  watchLayers() {
    if (this.layers || this.disposed) return;
    const doc = globalThis.document;
    const Obs = globalThis.MutationObserver;
    if (!doc?.body || typeof Obs !== 'function') return;
    const sync = () => followLayers(doc, (this.split?.isConnected ? this.split : doc).querySelectorAll?.(BEHIND) ?? []);
    this.layers = new Obs((ms) => { if (hasOverlay(ms)) sync(); });
    this.layers.observe(doc.body, { childList: true });
    sync();
  }

  paintSeparators(l, vis) {
    this.watchLayers();
    const live = new Set();
    const t = this.strings?.();
    for (let i = 0; i < l.children.length - 1; i++) {
      const h = l.children[i].resizeHandleEl;
      if (!h || l.folded[i] || l.folded[i + 1]) continue;
      live.add(h);
      if (!this.separators.has(h)) {
        const onKey = (e) => this.onSeparatorKey(e, h);
        h.addEventListener('keydown', onKey);
        this.separators.set(h, { onKey, release: keyScope(this.app, h) });
        for (const [k, v] of [
          ['tabindex', '0'], ['role', 'separator'], ['aria-orientation', 'horizontal'],
          ['data-action', 'resize-sections'], ['aria-valuemin', '0'], ['aria-valuemax', '100'],
        ]) h.setAttribute(k, v);
        followLayers(h.ownerDocument, [h]);
      }
      const a = this.nameOf(l.keys[i]) || t?.sectionOther || '';
      const b = this.nameOf(l.keys[i + 1]) || t?.sectionOther || '';
      h.setAttribute('aria-label', t?.sectionResize?.(a, b) ?? `${a} / ${b}`);
      if (vis) {
        const all = sum(vis);
        const txt = t?.sectionSizes?.(a, Math.round(vis[i]), b, Math.round(vis[i + 1]));
        h.setAttribute('aria-valuenow', String(all > 0 ? Math.round((100 * sum(vis.slice(0, i + 1))) / all) : 0));
        if (txt) h.setAttribute('aria-valuetext', txt);
      }
      h.dataset.splitBoundary = String(i);
    }
    for (const [h, e] of [...this.separators]) if (!live.has(h)) this.releaseSeparator(h, e);
  }

  releaseSeparator(h, { onKey, release }) {
    h.removeEventListener('keydown', onKey);
    release();
    h.inert = false;
    for (const a of SEP_ATTRS) h.removeAttribute?.(a);
    if (h.dataset) delete h.dataset.splitBoundary;
    this.separators.delete(h);
  }

  _resizeDims(l, vis, grows, heads, total, index, delta) {
    return dimensionsFromVisible({
      visible: moveBoundary({ sizes: vis, folded: l.folded, index, delta }),
      folded: l.folded,
      heads,
      grows,
      total,
    });
  }

  onSeparatorKey(e, h) {
    if (!this.active() || e.altKey || e.ctrlKey || e.metaKey) return;
    const l = this.read();
    const idx = l ? l.children.findIndex((g) => g.resizeHandleEl === h) : -1;
    const step = e.shiftKey ? 96 : 16;
    const d = { ArrowUp: -step, ArrowDown: step, PageUp: -96, PageDown: 96, Home: -1e5, End: 1e5 }[e.key];
    if (idx < 0 || d === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const { heads, total } = this.measure(l);
    if (!(total > 0) || idx >= l.children.length - 1) return;
    const vis = visibleSizes({ grows: l.grows, folded: l.folded, heads, total });
    const dims = this._resizeDims(l, vis, l.grows, heads, total, idx, d);
    if (!dims || sameDimensions(l.grows, dims, 0.001)) return;
    this.setDimensions(l, dims);
    const nx = this.read() ?? l;
    this.remember(nx);
    this.paint(nx);
    const txt = h.getAttribute?.('aria-valuetext');
    if (txt) this.announce(txt);
  }

  onPointerDown(e) {
    if (e.button !== 0 || this.drag || !this.active()) return;
    const l = this.read();
    const h = e.target;
    const idx = l ? l.children.findIndex((g) => g.resizeHandleEl === h) : -1;
    if (idx < 0 || idx >= l.children.length - 1) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
    if (l.folded[idx] || l.folded[idx + 1]) return;
    const { heads, total } = this.measure(l);
    if (!(total > 0)) return;
    const vis = visibleSizes({ grows: l.grows, folded: l.folded, heads, total });
    const doc = h.ownerDocument ?? globalThis.document;
    const win = doc?.defaultView ?? globalThis;
    const ctrl = new AbortController();
    const drag = (this.drag = { ctrl, startY: e.clientY, lastY: e.clientY, grows: l.grows.slice() });
    try { h.setPointerCapture?.(e.pointerId); } catch {}
    h.addClass?.('is-active');
    doc?.body?.addClass?.('is-grabbing');
    const step = () => {
      this.cancelFrame = null;
      if (this.drag !== drag) return;
      const dims = this._resizeDims(l, vis, drag.grows, heads, total, idx, drag.lastY - drag.startY);
      if (!dims) return;
      l.children.forEach((g, i) => g.setDimension?.(dims[i]));
      l.grows = l.children.map((g) => growOf(g.dimension));
      this.paint(l);
    };
    const frames = require('../runtime/frame').frameScheduler(win);
    const move = (ev) => {
      drag.lastY = ev.clientY;
      ev.preventDefault?.();
      if (!this.cancelFrame) this.cancelFrame = frames.write(step);
    };
    const end = () => {
      ctrl.abort();
      this.cancelFrame?.();
      this.cancelFrame = null;
      step();
      h.removeClass?.('is-active');
      doc?.body?.removeClass?.('is-grabbing');
      this.drag = null;
      const s = this.read() ?? l;
      this.seen = s.children.slice();
      this.remember(s);
      this.app.workspace?.requestSaveLayout?.();
      this.paint(s);
    };
    for (const tp of ['pointermove', 'pointerup', 'pointercancel']) {
      win.addEventListener(tp, tp === 'pointermove' ? move : end, { signal: ctrl.signal });
    }
  }

  watch(split) {
    const el = split?.containerEl;
    if (!el || this.split === el) return;
    this.unwatch();
    this.split = el;
    const ctrl = (this.watchAbort = new AbortController());
    const Obs = (el.ownerDocument?.defaultView ?? globalThis).ResizeObserver;
    el.addEventListener?.('pointerdown', (e) => this.onPointerDown(e), { capture: true, signal: ctrl.signal });
    if (typeof Obs === 'function') {
      this.observer = new Obs(() => {
        if (!this.drag && this.active()) {
          const l = this.read();
          if (l) this.paint(l);
        }
      });
      this.observer.observe(el);
    }
  }

  unwatch() {
    this.watchAbort?.abort();
    this.observer?.disconnect();
    this.watchAbort = this.observer = this.split = null;
  }

  setFolded(k, f) {
    if (!KEYS.includes(k)) return false;
    const nx = Boolean(f);
    if (this.folded.has(k) === nx) {
      this.apply();
      return false;
    }
    if (nx) this.folded.add(k);
    else this.folded.delete(k);
    const l = this.active() ? this.read() : null;
    if (!nx && l) {
      const i = l.keys.indexOf(k);
      const { heads, total } = this.measure(l);
      const dims = i >= 0 ? unfoldDimensions({ grows: l.grows, folded: l.folded, index: i, total, head: heads[i] }) : null;
      if (dims) {
        this.setDimensions(l, dims);
        this.sizes = mergeShares(this.sizes, sharesOf(l.keys, l.grows));
      }
    }
    this.save();
    this.apply();
    const txt = this.strings?.()?.sectionFoldedNotice?.[nx ? 'fold' : 'unfold']?.(this.nameOf(k));
    if (txt) this.announce(txt);
    return true;
  }

  announce(txt) {
    const doc = this.split?.ownerDocument ?? globalThis.document;
    if (!doc?.body || typeof doc.createElement !== 'function') return;
    if (!this.live?.isConnected) {
      this.live = doc.createElement('div');
      this.live.className = 'orbit-ui-sr split-explorer-sections-live';
      this.live.setAttribute('aria-live', 'polite');
      this.live.setAttribute('aria-atomic', 'true');
      doc.body.appendChild(this.live);
    }
    const live = this.live;
    const win = doc.defaultView ?? globalThis;
    (this.announceWin ?? win).clearTimeout?.(this.announceTimer);
    this.announceWin = win;
    this.announceTimer = win.setTimeout?.(() => {
      this.announceTimer = null;
      live.textContent = txt;
    }, 500) ?? null;
  }

  clear() {
    for (const el of this.painted) this.strip(el);
    this.painted.clear();
    for (const [h, e] of [...this.separators]) this.releaseSeparator(h, e);
    this.unwatch();
    this.seen = null;
  }

  dispose() {
    this.drag?.ctrl?.abort();
    this.cancelFrame?.();
    this.drag = this.cancelFrame = null;
    this.clear();
    (this.announceWin ?? globalThis).clearTimeout?.(this.announceTimer);
    this.announceTimer = this.announceWin = null;
    this.live?.remove?.();
    this.live = null;
    this.layers?.disconnect?.();
    this.layers = null;
    for (const n of globalThis.document?.querySelectorAll?.(BEHIND) ?? []) n.inert = false;
    this.disposed = true;
  }
}

module.exports = {
  SECTIONS_KEY, SECTIONS_ACCOUNT_KEY, SectionLayout, markKeyScope, followLayers, receiverOf,
  visibleSizes, receiverGrows, moveBoundary, dimensionsFromVisible, unfoldDimensions,
  restoreDimensions, sameDimensions, sharesOf, mergeShares, readRecord,
};
