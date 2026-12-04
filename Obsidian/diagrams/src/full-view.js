'use strict';

const { Modal, setIcon } = require('obsidian');
const { isolateIds, renameCopy } = require('./ids');
const { validViewBox, peleResetCopySvg } = require('./pele');
const { nextFrame } = require('../../orbit-core/runtime/frame');

let copyCount = 0;

const clamp = (scale) => (Number.isFinite(scale) && scale > 0 ? Math.min(8, Math.max(0.1, scale)) : 1);

class FullView extends Modal {
  constructor(plugin, svg) {
    super(plugin.app);
    this.plugin = plugin;
    this.svg = svg;
  }

  onOpen() {
    const t = this.plugin.t();
    const stage = this.stage = this.contentEl.createDiv({ cls: 'orbit-diagrams-stage' });
    const svg = this.view = this.svg.cloneNode(true);
    this.modalEl.addClass('orbit-diagrams-modal');
    if (!svg.id) svg.id = `orbit-diagrams-copy-${++copyCount}`;
    isolateIds(svg, `${svg.id}-full`);
    renameCopy(svg, '-full');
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
    const buttons = [
      ['zoom-out', t.zoomOut, () => this.zoom(0.8)],
      ['maximize', t.fit, () => this.fitView()],
      ['scan', t.actual, () => this.place(1)],
      ['zoom-in', t.zoomIn, () => this.zoom(1.25)],
    ];
    for (const [iconName, label, action] of buttons) {
      const btn = bar.createEl('button', {
        cls: 'orbit-diagrams-icon-btn',
        attr: { type: 'button', 'aria-label': label },
      });
      setIcon(btn, iconName);
      btn.addEventListener('click', action);
    }

    this.scale = 1;
    this.x = 0;
    this.y = 0;
    const pts = new Map();
    const on = (event, fn, opts) => stage.addEventListener(event, fn, opts);
    let drag = null;
    let pinch = null;

    const sync = () => {
      const [a, b] = [...pts.values()];
      drag = pts.size === 1 ? { x: a.x - this.x, y: a.y - this.y } : null;
      pinch = pts.size === 2 ? { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: this.scale } : null;
    };

    on('wheel', (event) => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      this.zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0025)), event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });

    on('pointerdown', (event) => {
      pts.set(event.pointerId, { x: event.clientX, y: event.clientY });
      try {
        stage.setPointerCapture?.(event.pointerId);
      } catch {}
      stage.addClass('is-dragging');
      sync();
    });

    on('pointermove', (event) => {
      if (!pts.has(event.pointerId)) return;
      pts.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        const rect = stage.getBoundingClientRect();
        const factor = (pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d)) / this.scale;
        this.zoom(factor, (a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top);
      } else if (drag) {
        this.x = event.clientX - drag.x;
        this.y = event.clientY - drag.y;
        this.apply();
      }
    });

    const end = (event) => {
      pts.delete(event.pointerId);
      sync();
      if (!pts.size) stage.removeClass('is-dragging');
    };
    on('pointerup', end);
    on('pointercancel', end);
    on('dblclick', () => (Math.abs(this.scale - 1) < 0.01 ? this.fitView() : this.place(1)));

    const shortcuts = [
      [[], '='],
      [['Shift'], '='],
      [[], '+'],
      [[], '-', 0.8],
      [[], '0', 0],
    ];
    for (const [mods, key, action] of shortcuts) {
      this.scope.register(mods, key, () => {
        if (action === 0) this.fitView();
        else this.zoom(action || 1.25);
        return false;
      });
    }

    this.cancelFit = nextFrame(stage.ownerDocument?.defaultView, () => {
      this.cancelFit = null;
      this.fitView();
    });
  }

  fitView() {
    const rect = this.stage.getBoundingClientRect();
    const w = rect.width - 32;
    const h = rect.height - 32;
    this.place(w > 0 && h > 0 ? Math.min(w / this.size.w, h / this.size.h, 2) : 1);
  }

  place(scale) {
    const rect = this.stage.getBoundingClientRect();
    this.scale = clamp(scale);
    this.x = (rect.width - this.size.w * this.scale) / 2;
    this.y = (rect.height - this.size.h * this.scale) / 2;
    this.apply();
  }

  zoom(factor, cx, cy) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const rect = this.stage.getBoundingClientRect();
    const before = clamp(this.scale);
    const next = clamp(before * factor);
    const ox = cx ?? rect.width / 2;
    const oy = cy ?? rect.height / 2;
    this.x = ox - (ox - this.x) * (next / before);
    this.y = oy - (oy - this.y) * (next / before);
    this.scale = next;
    this.apply();
  }

  apply() {
    this.view.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
  }

  onClose() {
    this.cancelFit?.();
    this.cancelFit = null;
    this.contentEl.empty();
  }
}

module.exports = { FullView };
