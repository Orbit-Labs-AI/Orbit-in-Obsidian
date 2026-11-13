"use strict";
// The preview of the export dialog: the finished PDF, drawn page by page with the PDF reader that Obsidian ships. Pages
// are drawn when they come into view. A click on a page reports its number; pages left out of the export are dimmed.
const obsidian = require('obsidian');
const { clamp } = require('./model');

class PdfPreview {
  constructor(containerEl, options) {
    this.containerEl = containerEl;
    this.options = options || {};
    this.pdf = null;
    this.observer = null;
    this.token = 0;
    this.slots = [];
    this.included = null;
  }

  // "included" tells whether a page is part of the export; null means all pages.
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

    const rendered = new Set();
    const renderPage = async (slot) => {
      const number = Number(slot.dataset.page);
      if (rendered.has(number) || token !== this.token) return;
      rendered.add(number);
      try {
        const page = number === 1 ? firstPage : await pdf.getPage(number);
        const cssWidth = slot.clientWidth || Math.min(naturalWidth, 800);
        let scale = (cssWidth / base.width) * (window.devicePixelRatio || 1);
        // Stay inside the limits of a canvas, for example with one long page.
        scale = Math.min(scale, 16000 / base.height, Math.sqrt(120e6 / (base.width * base.height)));
        const viewport = page.getViewport({ scale });
        const canvas = createEl('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas }).promise;
        if (token !== this.token) return;
        for (const old of Array.from(slot.querySelectorAll('canvas'))) old.remove();
        slot.appendChild(canvas);
      } catch (e) {
        rendered.delete(number);
      }
    };

    // Keep the place in the document across refreshes.
    const previous = container.querySelector('.orbit-pdf-pages');
    const scrollRatio = previous && previous.scrollHeight > 0 ? container.scrollTop / previous.scrollHeight : 0;

    if (this.observer) this.observer.disconnect();
    pagesEl.style.visibility = 'hidden';
    container.appendChild(pagesEl);
    const firstVisible = clamp(Math.floor(scrollRatio * pdf.numPages), 0, pdf.numPages - 1);
    await Promise.all(slots.slice(firstVisible, firstVisible + 2).map(renderPage));
    if (token !== this.token) {
      pagesEl.remove();
      pdf.destroy();
      return null;
    }
    if (previous) previous.remove();
    pagesEl.style.visibility = '';
    this.slots = slots;
    this.setSelection(this.included);
    container.scrollTop = scrollRatio * pagesEl.scrollHeight;

    this.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) renderPage(entry.target);
    }, { root: container, rootMargin: '600px 0px' });
    for (const slot of slots) this.observer.observe(slot);

    const old = this.pdf;
    this.pdf = pdf;
    if (old) old.destroy();
    return { pages: pdf.numPages, widthMm: base.width * 25.4 / 72, heightMm: base.height * 25.4 / 72 };
  }

  destroy() {
    this.token++;
    if (this.observer) this.observer.disconnect();
    if (this.pdf) this.pdf.destroy();
    this.pdf = null;
  }
}

module.exports = { PdfPreview };
