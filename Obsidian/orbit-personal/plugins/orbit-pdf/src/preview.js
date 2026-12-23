"use strict";
const { loadPdfJs } = require("obsidian");
const { clamp } = require("./print-document");
const PREVIEW_CANVASES_MAX = 8, PREVIEW_CANVAS_MAX_PIXELS = 6e6, PREVIEW_PIXELS_MAX = PREVIEW_CANVASES_MAX * PREVIEW_CANVAS_MAX_PIXELS;
const dropC = c => { c.remove(); c.width = c.height = 0; };

class PdfPreview {
  constructor(el, opts = {}) { this.el = el; this.opts = opts; this.tok = 0; this.slots = []; }
  setSelection(fn) {
    this.inc = fn;
    for (const s of this.slots) s.toggleClass("is-excluded", Boolean(fn) && !fn(+s.dataset.page));
  }
  async show(data) {
    const tok = ++this.tok, pdf = await (await loadPdfJs()).getDocument({ data }).promise;
    if (tok !== this.tok) { pdf.destroy(); return null; }
    const box = this.el, doc = box.ownerDocument, win = doc?.defaultView || (typeof window !== "undefined" ? window : globalThis);
    const p1 = await pdf.getPage(1), base = p1.getViewport({ scale: 1 }), natW = base.width * 96 / 72;
    const prev = box.querySelector(".pgs"), sr = prev?.scrollHeight > 0 ? box.scrollTop / prev.scrollHeight : 0;
    const wrap = box.createDiv({ cls: "pgs" }); wrap.style.visibility = "hidden";
    const slots = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const s = wrap.createDiv({ cls: "pg" });
      Object.assign(s.style, { maxWidth: `${Math.round(natW * 1.15)}px`, aspectRatio: `${base.width / base.height}` });
      s.dataset.page = `${i}`; s.createDiv({ cls: "pnum", text: `${i}` });
      if (this.opts.label) s.setAttribute("aria-label", this.opts.label(i));
      s.addEventListener("click", ev => this.opts.onPageClick?.(i, ev));
      slots.push(s);
    }
    const drawn = new Map(), busy = new Set(), near = new Set();
    const rel = n => { const c = drawn.get(n); if (c) { drawn.delete(n); dropC(c); } };
    const held = () => [...drawn.values()].reduce((sum, c) => sum + c.width * c.height, 0);
    const dropAll = () => { for (const n of [...drawn.keys()]) rel(n); };
    const draw = async s => {
      const n = +s.dataset.page; if (drawn.has(n) || busy.has(n) || tok !== this.tok) return;
      busy.add(n);
      try {
        const pg = n === 1 ? p1 : await pdf.getPage(n);
        const vp = pg.getViewport({ scale: Math.min(((s.clientWidth || Math.min(natW, 800)) / base.width) * (win?.devicePixelRatio || 1),
          16e3 / base.height, Math.sqrt(PREVIEW_CANVAS_MAX_PIXELS / (base.width * base.height))) });
        const cv = doc ? doc.createElement("canvas") : createEl("canvas");
        cv.width = Math.max(1, Math.floor(vp.width)); cv.height = Math.max(1, Math.floor(vp.height));
        await pg.render({ canvasContext: cv.getContext("2d"), viewport: vp, canvas: cv }).promise;
        if (tok !== this.tok || !near.has(n)) return dropC(cv);
        for (const o of [...s.querySelectorAll("canvas")]) dropC(o);
        s.appendChild(cv); drawn.set(n, cv);
        while (held() > PREVIEW_PIXELS_MAX) rel([...drawn.keys()].find(k => !near.has(k)) ?? drawn.keys().next().value);
      } catch { rel(n); } finally { busy.delete(n); }
    };
    this.obs?.disconnect();
    const at = clamp(Math.floor(sr * pdf.numPages), 0, pdf.numPages - 1), first = slots.slice(at, at + 2);
    for (const s of first) near.add(+s.dataset.page);
    await Promise.all(first.map(draw));
    if (tok !== this.tok) { dropAll(); wrap.remove(); pdf.destroy(); return null; }
    this.drop?.(); this.drop = dropAll; prev?.remove(); wrap.style.visibility = "";
    this.slots = slots; this.setSelection(this.inc); box.scrollTop = sr * wrap.scrollHeight;
    const IO = win?.IntersectionObserver || IntersectionObserver;
    this.obs = new IO(es => { for (const e of es) { const n = +e.target.dataset.page; if (e.isIntersecting) { near.add(n); draw(e.target); } else { near.delete(n); rel(n); } } },
      { root: box, rootMargin: "600px 0px" });
    for (const s of slots) this.obs.observe(s);
    this.pdf?.destroy(); this.pdf = pdf;
    return { pages: pdf.numPages, widthMm: base.width * 25.4 / 72, heightMm: base.height * 25.4 / 72 };
  }
  destroy() { this.tok++; this.obs?.disconnect(); this.drop?.(); this.drop = null; this.pdf?.destroy(); this.pdf = null; }
}

module.exports = { PdfPreview, PREVIEW_CANVASES_MAX, PREVIEW_CANVAS_MAX_PIXELS };
