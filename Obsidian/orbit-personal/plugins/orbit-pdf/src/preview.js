"use strict";
const obsidian = require('obsidian');
const { clamp } = require('./model');

const PREVIEW_ROOT_MARGIN = '600px 0px';
const PREVIEW_CANVASES_MAX = 8;
const PREVIEW_CANVAS_MAX_PIXELS = 6e6;
const PREVIEW_CANVAS_MAX_SIDE_PX = 16000;
const PREVIEW_FALLBACK_WIDTH_PX = 800;
const PREVIEW_FIRST_PAGES = 2;

function releaseCanvas(canvas) {
  canvas.remove();
  canvas.width = 0;
  canvas.height = 0;
}

class PdfPreview {
  constructor(containerEl, options) {
    this.containerEl = containerEl;
    this.options = options || {};
    this.pdf = null;
    this.observer = null;
    this.token = 0;
    this.slots = [];
    this.included = null;
    this.releasePages = null;
  }

  setSelection(included) {
    this.included = included;
    for (const slot of this.slots) {
      slot.toggleClass('is-excluded', !!included && !included(Number(slot.dataset.page)));
    }
  }

  async show(data) {
    const token = ++this.token;
    const pdfjs = await obsidian.loadPdfJs();
    const pdf = await pdfjs.getDocument({ data }).promise;
    if (token !== this.token) {
      pdf.destroy();
      return null;
    }
    const container = this.containerEl;
    const firstPage = await pdf.getPage(1);
    const base = firstPage.getViewport({ scale: 1 });
    const naturalWidth = base.width * 96 / 72;
    const ratio = base.height / base.width;

    const pagesEl = createDiv({ cls: 'orbit-pdf-pages' });
    const slots = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const slot = pagesEl.createDiv({ cls: 'orbit-pdf-page' });
      slot.style.maxWidth = Math.round(naturalWidth * 1.15) + 'px';
      slot.style.aspectRatio = String(1 / ratio);
      slot.dataset.page = String(i);
      slot.createDiv({ cls: 'orbit-pdf-page-number', text: String(i) });
      if (this.options.label) slot.setAttribute('aria-label', this.options.label(i));
      slot.addEventListener('click', (event) => {
        if (this.options.onPageClick) this.options.onPageClick(i, event);
      });
      slots.push(slot);
    }

    const drawn = new Map(), drawing = new Set(), nearby = new Set();
    const release = number => {
      const canvas = drawn.get(number);
      if (!canvas) return;
      drawn.delete(number);
      releaseCanvas(canvas);
    };
    const keepWithinLimit = () => {
      while (drawn.size > PREVIEW_CANVASES_MAX) {
        const far = [...drawn.keys()].find(number => !nearby.has(number));
        release(far ?? drawn.keys().next().value);
      }
    };
    const renderPage = async (slot) => {
      const number = Number(slot.dataset.page);
      if (drawn.has(number) || drawing.has(number) || token !== this.token) return;
      drawing.add(number);
      try {
        const page = number === 1 ? firstPage : await pdf.getPage(number);
        const cssWidth = slot.clientWidth || Math.min(naturalWidth, PREVIEW_FALLBACK_WIDTH_PX);
        const scale = Math.min((cssWidth / base.width) * (window.devicePixelRatio || 1), PREVIEW_CANVAS_MAX_SIDE_PX / base.height,
          Math.sqrt(PREVIEW_CANVAS_MAX_PIXELS / (base.width * base.height)));
        const viewport = page.getViewport({ scale });
        const canvas = createEl('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas }).promise;
        if (token !== this.token || !nearby.has(number)) { releaseCanvas(canvas); return; }
        for (const old of Array.from(slot.querySelectorAll('canvas'))) releaseCanvas(old);
        slot.appendChild(canvas);
        drawn.set(number, canvas);
        keepWithinLimit();
      } catch (e) {
        release(number);
      } finally {
        drawing.delete(number);
      }
    };

    const previous = container.querySelector('.orbit-pdf-pages');
    const scrollRatio = previous && previous.scrollHeight > 0 ? container.scrollTop / previous.scrollHeight : 0;

    if (this.observer) this.observer.disconnect();
    pagesEl.style.visibility = 'hidden';
    container.appendChild(pagesEl);
    const firstVisible = clamp(Math.floor(scrollRatio * pdf.numPages), 0, pdf.numPages - 1);
    const first = slots.slice(firstVisible, firstVisible + PREVIEW_FIRST_PAGES);
    for (const slot of first) nearby.add(Number(slot.dataset.page));
    await Promise.all(first.map(renderPage));
    if (token !== this.token) {
      for (const number of [...drawn.keys()]) release(number);
      pagesEl.remove();
      pdf.destroy();
      return null;
    }
    this.releasePages?.();
    this.releasePages = () => { for (const number of [...drawn.keys()]) release(number); };
    if (previous) previous.remove();
    pagesEl.style.visibility = '';
    this.slots = slots;
    this.setSelection(this.included);
    container.scrollTop = scrollRatio * pagesEl.scrollHeight;

    this.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const number = Number(entry.target.dataset.page);
        if (entry.isIntersecting) { nearby.add(number); renderPage(entry.target); }
        else { nearby.delete(number); release(number); }
      }
    }, { root: container, rootMargin: PREVIEW_ROOT_MARGIN });
    for (const slot of slots) this.observer.observe(slot);

    const old = this.pdf;
    this.pdf = pdf;
    if (old) old.destroy();
    return { pages: pdf.numPages, widthMm: base.width * 25.4 / 72, heightMm: base.height * 25.4 / 72 };
  }

  destroy() {
    this.token++;
    if (this.observer) this.observer.disconnect();
    this.releasePages?.();
    this.releasePages = null;
    if (this.pdf) this.pdf.destroy();
    this.pdf = null;
  }
}

module.exports = { PdfPreview, PREVIEW_CANVASES_MAX, PREVIEW_CANVAS_MAX_PIXELS };
