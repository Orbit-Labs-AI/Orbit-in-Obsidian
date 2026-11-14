'use strict';

const { Modal, setIcon } = require('obsidian');
const { isolateIds, renameCopy } = require('./ids');
const { peleResetCopySvg } = require('./pele');

let copyCount = 0;

class FullView extends Modal {
  constructor(plugin, svg) {
    super(plugin.app);
    this.plugin = plugin;
    this.svg = svg;
  }

  onOpen() {
    const t = this.plugin.t();
    this.modalEl.addClass('orbit-diagrams-modal');
    const stage = this.contentEl.createDiv({ cls: 'orbit-diagrams-stage' });
    const svg = this.svg.cloneNode(true);
    // Pele's drawings have no id; the copy needs one for the ids it renames.
    if (!svg.id) svg.id = `orbit-diagrams-copy-${++copyCount}`;
    isolateIds(svg, `${svg.id}-full`);
    renameCopy(svg, '-full');
    if (this.plugin.pele && (this.svg.classList?.contains('pele') || !svg.viewBox?.baseVal?.width)) {
      this.size = peleResetCopySvg(svg, this.svg);
    } else {
      const box = this.svg.viewBox.baseVal;
      this.size = { w: box.width || this.svg.clientWidth, h: box.height || this.svg.clientHeight };
      svg.removeAttribute('style');
    }
    this.size = {
      w: Math.max(1, Number(this.size?.w) || 1),
      h: Math.max(1, Number(this.size?.h) || 1),
    };
    svg.setAttribute('width', String(this.size.w));
    svg.setAttribute('height', String(this.size.h));
    stage.appendChild(svg);
    this.stage = stage;
    this.view = svg;
    const bar = this.contentEl.createDiv({ cls: 'orbit-diagrams-zoombar' });
    // Icon buttons with the Orbit UI kit's measures and states (styles.css), named by aria-label.
    const button = (icon, label, run) => {
      const b = bar.createEl('button', { cls: 'orbit-diagrams-icon-btn', attr: { type: 'button', 'aria-label': label } });
      setIcon(b, icon);
      b.addEventListener('click', run);
    };
    button('zoom-out', t.zoomOut, () => this.zoom(1 / 1.25));
    button('maximize', t.fit, () => this.fitView());
    button('scan', t.actual, () => this.place(1));
    button('zoom-in', t.zoomIn, () => this.zoom(1.25));
    this.scale = 1; this.x = 0; this.y = 0;
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    // One pointer pans; two pointers (fingers on a touch screen) pinch to zoom around their midpoint.
    const pointers = new Map();
    let drag = null, pinch = null;
    const start = () => {
      const [a, b] = [...pointers.values()];
      drag = pointers.size === 1 ? { x: a.x - this.x, y: a.y - this.y } : null;
      pinch = pointers.size === 2 ? { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: this.scale } : null;
    };
    stage.addEventListener('pointerdown', (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stage.setPointerCapture(e.pointerId);
      stage.addClass('is-dragging');
      start();
    });
    stage.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const r = stage.getBoundingClientRect();
        const factor = pinch.scale * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.distance) / this.scale;
        this.zoom(factor, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      } else if (drag) {
        this.x = e.clientX - drag.x; this.y = e.clientY - drag.y; this.apply();
      }
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      start();
      if (!pointers.size) stage.removeClass('is-dragging');
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    stage.addEventListener('dblclick', () => (Math.abs(this.scale - 1) < 0.01 ? this.fitView() : this.place(1)));
    this.scope.register([], '=', () => { this.zoom(1.25); return false; });
    this.scope.register(['Shift'], '=', () => { this.zoom(1.25); return false; });
    this.scope.register([], '+', () => { this.zoom(1.25); return false; });
    this.scope.register([], '-', () => { this.zoom(1 / 1.25); return false; });
    this.scope.register([], '0', () => { this.fitView(); return false; });
    requestAnimationFrame(() => this.fitView());
  }

  fitView() {
    const r = this.stage.getBoundingClientRect();
    const availW = r.width - 32;
    const availH = r.height - 32;
    const target = availW > 0 && availH > 0
      ? Math.min(availW / this.size.w, availH / this.size.h, 2)
      : 1;
    this.place(target);
  }

  place(scale) {
    const r = this.stage.getBoundingClientRect();
    const safe = Number.isFinite(scale) && scale > 0 ? Math.min(8, Math.max(0.1, scale)) : 1;
    this.scale = safe;
    this.x = (r.width - this.size.w * safe) / 2;
    this.y = (r.height - this.size.h * safe) / 2;
    this.apply();
  }

  zoom(factor, cx, cy) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const r = this.stage.getBoundingClientRect();
    cx ??= r.width / 2; cy ??= r.height / 2;
    const base = Number.isFinite(this.scale) && this.scale > 0 ? this.scale : 1;
    const next = Math.min(8, Math.max(0.1, base * factor));
    this.x = cx - (cx - this.x) * (next / base);
    this.y = cy - (cy - this.y) * (next / base);
    this.scale = next;
    this.apply();
  }

  apply() {
    this.view.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
  }

  onClose() {
    this.contentEl.empty();
  }
}

module.exports = { FullView };
