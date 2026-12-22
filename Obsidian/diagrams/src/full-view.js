'use strict';

const { Modal } = require('obsidian');
const { nextFrame } = require('../../orbit-core/runtime/frame');

const HREF = /^(?:xlink:)?href$/;
const URL_RE = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g;
const ZOOM_STYLES = 'width height max-width margin display cursor user-select touch-action outline opacity'.split(' ');
let copyCount = 0;

const clamp = (scale) => (Number.isFinite(scale) && scale > 0 ? Math.min(8, Math.max(0.1, scale)) : 1);

function subId(css, from, to) {
  if (!css || !from || from === to) return css;
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.replace(new RegExp(`#${escaped}(?![\\w-])`, 'g'), `#${to}`);
}

function isolateIds(svg, tag) {
  const all = [...svg.querySelectorAll('*')];
  const map = new Map();
  for (const el of all) {
    for (const attr of el.attributes) {
      const refs = HREF.test(attr.name) && attr.value[0] === '#'
        ? [attr.value.slice(1)]
        : [...attr.value.matchAll(URL_RE)].map((r) => r[1]);
      for (const id of refs) {
        if (map.has(id) || id.startsWith(tag)) continue;
        const target = svg.querySelector(`[id="${CSS.escape(id)}"]`);
        if (target && target !== svg) {
          target.id = `${tag}-${id}`;
          map.set(id, target.id);
        }
      }
    }
  }
  if (!map.size) return;
  for (const el of all) {
    for (const attr of [...el.attributes]) {
      const next = HREF.test(attr.name) && map.has(attr.value.slice(1))
        ? `#${map.get(attr.value.slice(1))}`
        : attr.value.includes('url(')
          ? attr.value.replace(URL_RE, (m, id) => (map.has(id) ? `url(#${map.get(id)})` : m))
          : attr.value;
      if (next !== attr.value) el.setAttribute(attr.name, next);
    }
  }
  for (const style of svg.querySelectorAll('style')) {
    for (const [from, to] of map) style.textContent = subId(style.textContent, from, to);
  }
}

function renameCopy(svg, suffix, prefix = `${svg.id}${suffix}`) {
  const names = new Map();
  for (const el of [svg, ...svg.querySelectorAll('[id]')]) {
    if (el.id && !el.id.startsWith(prefix)) {
      names.set(el.id, `${el.id}${suffix}`);
      el.id = names.get(el.id);
    }
  }
  for (const el of [svg, ...svg.querySelectorAll('[aria-labelledby],[aria-describedby]')]) {
    for (const a of ['aria-labelledby', 'aria-describedby']) {
      const v = el.getAttribute(a);
      if (v) el.setAttribute(a, v.split(/\s+/).map((id) => names.get(id) || id).join(' '));
    }
  }
  for (const s of svg.querySelectorAll('style')) for (const [f, t] of names) s.textContent = subId(s.textContent, f, t);
}

function isolateCopy(svg, suffix = `-c${++copyCount}`) {
  const tag = `${svg.id || 'orbit-diagrams'}${suffix}`;
  isolateIds(svg, tag);
  renameCopy(svg, suffix, tag);
}

function isolateSvgText(svg, tag = `orbit-diagrams-c${++copyCount}`) {
  const map = new Map();
  const out = svg.replace(/(<[^>]*?\s)id=(["'])([^"']+)\2/g, (m, pre, q, id) => {
    const next = id.startsWith(`${tag}-`) ? id : `${tag}-${id}`;
    map.set(id, next);
    return `${pre}id=${q}${next}${q}`;
  });
  if (!map.size) return svg;
  return out
    .replace(URL_RE, (m, id) => (map.has(id) ? `url(#${map.get(id)})` : m))
    .replace(/(\b(?:xlink:)?href=["'])#([^"']+)(["'])/g, (m, a, id, b) => (map.has(id) ? `${a}#${map.get(id)}${b}` : m))
    .replace(/(\baria-(?:labelledby|describedby)=["'])([^"']+)(["'])/g, (_, a, v, b) => `${a}${v.split(/\s+/).map((id) => map.get(id) || id).join(' ')}${b}`)
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, a, css, b) => {
      let s = css;
      for (const [f, t] of map) s = subId(s, f, t);
      return `${a}${s}${b}`;
    });
}

function validViewBox(el) {
  const n = el?.getAttribute?.('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (n?.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0) return { x: n[0], y: n[1], w: n[2], h: n[3] };
  const vb = el?.viewBox?.baseVal;
  return vb && Number.isFinite(vb.x) && Number.isFinite(vb.y) && vb.width > 0 && vb.height > 0
    ? { x: vb.x, y: vb.y, w: vb.width, h: vb.height }
    : null;
}

function peleResetCopySvg(svg, src) {
  const vb = validViewBox(src);
  const keep = vb && (vb.x !== 0 || vb.y !== 0);
  const size = keep
    ? { w: vb.w, h: vb.h }
    : {
      w: parseFloat(src.getAttribute('width')) || vb?.w || src.clientWidth,
      h: parseFloat(src.getAttribute('height')) || vb?.h || src.clientHeight,
    };
  svg.setAttribute('viewBox', keep ? `${vb.x} ${vb.y} ${vb.w} ${vb.h}` : `0 0 ${size.w} ${size.h}`);
  for (const prop of ZOOM_STYLES) svg.style.removeProperty(prop);
  svg.removeAttribute('tabindex');
  return size;
}

class FullView extends Modal {
  constructor(plugin, svg) { super(plugin.app); this.plugin = plugin; this.svg = svg; }
  rect() { return this.stage.getBoundingClientRect(); }

  onOpen() {
    if (this.plugin.unloaded) return this.close();
    this.closeOnUnload = () => this.close();
    this.plugin.lifetime.signal.addEventListener('abort', this.closeOnUnload, { once: true });
    const t = this.plugin.t();
    const stage = this.stage = this.contentEl.createDiv({ cls: 'orbit-diagrams-stage' });
    const svg = this.view = this.svg.cloneNode(true);
    this.modalEl.addClass('orbit-diagrams-modal');
    if (!svg.id) svg.id = `orbit-diagrams-copy-${++copyCount}`;
    isolateCopy(svg, '-full');
    const vb = validViewBox(this.svg);
    let size;
    if (this.plugin.peleMode && (this.svg.classList.contains('pele') || !validViewBox(svg))) {
      size = peleResetCopySvg(svg, this.svg);
    } else {
      svg.removeAttribute('style');
      size = { w: vb?.w || this.svg.clientWidth, h: vb?.h || this.svg.clientHeight };
    }
    this.size = { w: Math.max(1, Number(size?.w) || 1), h: Math.max(1, Number(size?.h) || 1) };
    svg.setAttribute('width', String(this.size.w));
    svg.setAttribute('height', String(this.size.h));
    stage.appendChild(svg);

    const bar = this.contentEl.createDiv({ cls: 'orbit-diagrams-zoombar' });
    for (const [icon, label, action] of [
      ['zoom-out', t.zoomOut, () => this.zoom(0.8)],
      ['maximize', t.fit, () => this.fitView()],
      ['scan', t.actual, () => this.place(1)],
      ['zoom-in', t.zoomIn, () => this.zoom(1.25)],
      ['copy', t.copyImage, () => { void this.plugin.copyDiagram(this.svg?.isConnected ? this.svg : this.view); }],
    ]) {
      this.plugin.iconBtn(bar, 'orbit-diagrams-icon-btn', icon, label, action);
    }

    Object.assign(this, { scale: 1, x: 0, y: 0 });
    const pts = new Map();
    const on = (event, fn, opts) => stage.addEventListener(event, fn, opts);
    let drag = null;
    let pinch = null;

    const sync = () => {
      const [a, b] = [...pts.values()];
      drag = pts.size === 1 ? { x: a.x - this.x, y: a.y - this.y } : null;
      pinch = pts.size === 2 ? { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: this.scale } : null;
    };

    on('wheel', (e) => {
      e.preventDefault();
      const box = this.rect();
      this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX - box.left, e.clientY - box.top);
    }, { passive: false });

    on('pointerdown', (e) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { stage.setPointerCapture?.(e.pointerId); } catch {}
      stage.addClass('is-dragging');
      sync();
    });

    on('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()], box = this.rect();
        this.zoom((pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d)) / this.scale, (a.x + b.x) / 2 - box.left, (a.y + b.y) / 2 - box.top);
      } else if (drag) { this.x = e.clientX - drag.x; this.y = e.clientY - drag.y; this.apply(); }
    });

    const end = (e) => { pts.delete(e.pointerId); sync(); if (!pts.size) stage.removeClass('is-dragging'); };
    for (const ev of ['pointerup', 'pointercancel']) on(ev, end);
    on('dblclick', () => (Math.abs(this.scale - 1) < 0.01 ? this.fitView() : this.place(1)));

    for (const [mods, key, action] of [[[], '='], [['Shift'], '='], [[], '+'], [[], '-', 0.8], [[], '0', 0]]) {
      this.scope.register(mods, key, () => { action === 0 ? this.fitView() : this.zoom(action || 1.25); return false; });
    }

    this.cancelFit = nextFrame(stage.ownerDocument?.defaultView, () => { this.cancelFit = null; this.fitView(); });
  }

  fitView() {
    const { width, height } = this.rect();
    this.place(width > 32 && height > 32 ? Math.min((width - 32) / this.size.w, (height - 32) / this.size.h, 2) : 1);
  }

  place(scale) {
    const { width, height } = this.rect();
    this.scale = clamp(scale);
    this.x = (width - this.size.w * this.scale) / 2;
    this.y = (height - this.size.h * this.scale) / 2;
    this.apply();
  }

  zoom(factor, cx, cy) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const { width, height } = this.rect();
    const before = clamp(this.scale);
    const next = clamp(before * factor);
    const ox = cx ?? width / 2;
    const oy = cy ?? height / 2;
    this.x = ox - (ox - this.x) * (next / before);
    this.y = oy - (oy - this.y) * (next / before);
    this.scale = next;
    this.apply();
  }

  apply() { this.view.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`; }

  onClose() {
    this.plugin.lifetime.signal.removeEventListener('abort', this.closeOnUnload);
    this.cancelFit?.();
    this.cancelFit = null;
    this.contentEl.empty();
  }
}

module.exports = { isolateIds, isolateCopy, isolateSvgText, FullView };
