"use strict";
const { Modal, Notice, debounce } = require("obsidian");
const fs = require("fs"), os = require("os"), path = require("path");
const { el, button: btn, segmented: seg, switchControl: sw, spinner } = require("../../../../orbit-core/ui/ui-kit");
const { t } = require("../../../../orbit-core/runtime/i18n");
const P = require("./print-document");
const { PdfPreview } = require("./preview");

const CUSTOM = "\u0000c", SIDES = ["Left", "Center", "Right"], on = (n, k, f) => n.addEventListener(k, f);
const pairs = s => s.split(",").map(x => { const [v, l] = x.split("|"); return [v, l || v]; });
const SLOT_OPTS = pairs("|Nothing,{{title}}|Note title,{{date}}|Date,{{page}}|Page number,{{page}} / {{pages}}|Page / total");
const SPEC = [
  ["Paper", 1, [
    ["sel", "Size", "pageSize", "A4,A3,A5,B5,Letter,Legal,Tabloid,Custom|Custom size,Single|One long page"],
    ["dim"], ["w1"], ["ori"],
    ["sel", "Margins", "margin", "normal|Normal,narrow|Narrow,wide|Wide,none|No margins,custom|Custom margins"],
    ["m4"], ["seg", "Text size on paper", "zoomMode", "manual|Set a scale,match|Same lines as the note"], ["scale"],
  ]],
  ["Content", 1, [
    ["tog", "File name as title", "includeTitle"], ["tog", "Properties of the note", "showProperties"],
    ["tog", "Bookmarks from headings", "outline", "The PDF gets an outline that readers show in their sidebar."],
    ["tog", "Open folded callouts", "expandCallouts"],
    ["seg", "Colors", "theme", "light|Light,dark|Dark,app|As in the app"],
    ["tog", "Page in the theme's background color", "pageBackground"],
  ]],
  ["Page breaks and fit", 0, [
    ["sel", "Start a new page", "breakBefore", "none|Only when a page is full,h1|Before each heading 1,h2|Before each heading 1 and 2,hr|At each horizontal line"],
    ["tog", "Keep images, tables and code blocks on one page", "avoidBreaks"],
    ["tog", "Wrap long lines of code", "wrapCode"], ["tog", "Shrink wide tables and formulas to the page", "fitWide"],
  ]],
  ["Header and footer", 1, [["hf"], ["seg", "Size of this text", "hfFontSize", "8|Small,9|Medium,11|Large", 1]]],
  ["Fonts", 0, [
    ["fnt", "Text font", "fontFamily", "Same as the note", 0],
    ["fnt", "Font for Chinese, Japanese and Korean", "cjkFont", "Chosen for you", 1, "Used where the text font has no such characters."],
    ["sel", "Text size", "fontSize", `0|Same as the note,${[12, 13, 14, 15, 16, 17, 18, 20].map(n => `${n}|${n} px`).join(",")}`],
  ]],
  ["More", 0, [
    ["seg", "Links to other notes", "internalLinks", "obsidian|Open the note in Obsidian,plain|Text only"],
    ["tog", "Print styles of the theme", "usePrintStyles",
      "Off: the PDF looks like the note on screen. On: styles that the theme and your snippets keep for printing apply as well."],
    ["tog", "Open the PDF when it is saved", "openAfterExport"], ["mul"],
  ]],
];
let serial = 0;
const discard = dir => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { console.error("Orbit PDF", e); } };

function buildOptions(parent, s, { onChange, multiple }) {
  const ups = [], ref = () => ups.forEach(f => f()), set = (k, v) => { s[k] = v; ref(); onChange?.(k); };
  const vis = (nd, fn) => { const u = () => { nd.hidden = !fn(); }; ups.push(u); u(); return nd; };
  const hlp = (p, tx, cls = "") => el(p, "span", `orbit-ui-field-help${cls}`, t(tx));
  const fld = (b, l, fn, h = "", tag = "label") => {
    const w = el(b, tag, "orbit-ui-field fld");
    el(w, "span", "orbit-ui-field-label", t(l));
    fn(w);
    if (h) hlp(w, h);
    return w;
    };
  const inp = (p, cls, props, fn) => { const i = Object.assign(el(p, "input", cls), props); on(i, "input", () => fn(i)); return i; };
  const nIn = (w, k, lo, hi, l) => {
    const i = inp(w, "num",
      { type: "number", min: `${lo}`, max: `${hi}`, step: "any", value: `${s[k]}` }, x => { const v = parseFloat(x.value); if (Number.isFinite(v)) set(k, P.clamp(v, lo, hi)); }); if (l) i.setAttribute("aria-label", t(l));
    const show = () => { if (i.value !== `${s[k]}`) i.value = `${s[k]}`; };
    on(i, "change", show);
    ups.push(() => { if (i.ownerDocument.activeElement !== i) show(); });
  };
  const cSel = (host, k, opts, other, mkIn, clr, tr = 1) => {
    const c = el(host, "select", "dropdown");
    for (const [v, tx] of opts) el(c, "option", "", tr ? t(tx) : tx).value = v;
    el(c, "option", "", t(other)).value = CUSTOM;
    let cus = !opts.some(([v]) => v === s[k]); c.value = cus ? CUSTOM : `${s[k] || ""}`;
    const [wrap, i] = mkIn(cus); on(i, "input", () => set(k, i.value));
    on(c, "change", () => { cus = c.value === CUSTOM; wrap.hidden = !cus; if (cus) { i.value = clr ? "" : s[k]; i.focus(); clr ? set(k, "") : ref(); } else set(k, c.value); });
    return c;
  };
  const B = {
    sel: (b, l, k, sp) => fld(b, l, w => {
      const c = el(w, "select", "dropdown"); for (const [v, tx] of pairs(sp)) el(c, "option", "", t(tx)).value = v;
      c.value = `${s[k]}`; on(c, "change", () => set(k, c.value)); ups.push(() => { if (c.value !== `${s[k]}`) c.value = `${s[k]}`; });
    }),
    seg: (b, l, k, sp, asN) => fld(b, l, w => seg(w, { options: pairs(sp).map(([id, tx]) => ({ id: asN ? +id : id, label: t(tx) })), value: s[k],
      label: t(l), onChange: v => set(k, v) }), "", "div"),
    tog: (b, l, k, h = "") => {
      const r = el(b, "div", "row"), tx = el(r, "div", "rt"); el(tx, "span", "rl", t(l)); if (h) hlp(tx, h);
      const c = sw(r, { value: Boolean(s[k]), label: t(l), onChange: v => set(k, v) });
      on(r, "click", ev => { if (!c.contains(ev.target)) c.click(); });
    },
    dim: b => vis(fld(b, "Width and height (mm)", w => { const p = el(w, "div", "inl"); nIn(p, "customWidth", 30, 3e3, "Width"); el(p, "span", "x",
      "×"); nIn(p, "customHeight", 30, P.MAX_PAGE_MM, "Height"); }, "", "div"), () => s.pageSize === "Custom"),
    w1: b => vis(fld(b, "Width (mm)", w => nIn(w, "customWidth", 30, 3e3)), () => s.pageSize === "Single"),
    ori: b => vis(fld(b, "Orientation", w => seg(w, { options: [{ id: "portrait", label: t("Portrait"), icon: "rectangle-vertical" },
      { id: "landscape", label: t("Landscape"), icon: "rectangle-horizontal" }], value: s.landscape ? "landscape" : "portrait", label: t("Orientation"),
      onChange: v => set("landscape", v === "landscape") }), "", "div"), () => s.pageSize !== "Custom" && s.pageSize !== "Single"),
    m4: b => { const mg = vis(el(b, "div", "g4"), () => s.margin === "custom");
    for (const sd of ["Top", "Right", "Bottom", "Left"]) fld(mg, sd, w => nIn(w, `margin${sd}`, 0, 100)); },
    scale: b => {
      vis(fld(b, "Scale", w => {
        const ln = el(w, "div", "inl"), fill = x => x.style.setProperty("--slider-fill-ratio", `${(x.value - 30) / 170}`);
        const sl = inp(ln, "slider sl", { type: "range", min: "30", max: "200", step: "5", value: `${P.clamp(s.scale, 30, 200)}` },
          x => { val.textContent = `${x.value}%`; fill(x); set("scale", +x.value); });
        const val = el(ln, "span", "val", `${sl.value}%`);
        fill(sl);
      }), () => s.zoomMode !== "match");
      vis(hlp(b, "The page is scaled so that each line ends where it ends in the note.", " nt"), () => s.zoomMode === "match");
    },
    hf: b => {
      const hd = el(b, "div", "pl plh"); for (const sd of SIDES) el(hd, "span", "", t(sd));
      const cf = b.ownerDocument.createElement("div"); cf.className = "cf";
      for (const [nm, px] of [["Header", "header"], ["Footer", "footer"]]) {
        const pl = el(fld(b, nm, () => {}, "", "div"), "div", "pl");
        for (const sd of SIDES) {
          const k = px + sd;
          cSel(pl, k, SLOT_OPTS, "Your own text…", cus => {
            let i;
            const w = fld(cf, "{place}: your own text", x => { i = Object.assign(el(x, "input"), { type: "text", value: cus ? s[k] : "",
              placeholder: "{{title}} · {{page}} / {{pages}}" }); });
            w.querySelector(".orbit-ui-field-label").textContent = t("{place}: your own text", { place: `${t(nm)}${t(", ")}${t(sd).toLowerCase()}` });
            w.hidden = !cus; return [w, i];
          }).setAttribute("aria-label", `${t(nm)}: ${t(sd)}`);
        }
      }
      b.appendChild(cf);
      vis(hlp(b, "In your own text, {{title}} is the note's name, {{date}} is today, {{page}} is the page number and {{pages}} is the number of pages.",
        " nt"), () => Boolean(cf.querySelector(".orbit-ui-field:not([hidden])")));
    },
    fnt: (b, l, k, auto, cjk, h) => fld(b, l, nd => cSel(nd, k, [["", t(auto)], ...P.fontChoices(cjk)], "Another font…",
      cus => { const i = Object.assign(el(nd, "input", "fn"), { type: "text", placeholder: t("Name of an installed font"), value: cus ? s[k] : "",
      hidden: !cus }); return [i, i]; }, 1, 0), h),
    mul: b => { if (multiple) B.seg(b, "Several notes", "multiMode", "merge|One PDF,separate|One PDF for each note"); },
  };
  for (const [title, open, rows] of SPEC) {
    const d = Object.assign(el(parent, "details", "orbit-ui-section sec"), { open: Boolean(open) });
    el(el(d, "summary", "orbit-ui-section-header"), "span", "orbit-ui-section-title", t(title));
    const body = el(d, "div", "sb"); for (const [kind, ...args] of rows) B[kind](body, ...args);
  }
  ups.push(() => { for (const k of ["fontSize", "hfFontSize"]) if (typeof s[k] === "string") s[k] = P.num(s[k], 0); });
  ref();
}

class ExportDialog extends Modal {
  constructor(plugin, files, title) {
    super(plugin.app);
    Object.assign(this, { plugin, files, title, s: { ...plugin.settings }, job: null, pv: null, tmpDir: null, last: null, info: null, busy: false,
      exporting: false, rebuilding: null, again: false, closed: false, cnt: 0, pageCount: 0, pageRange: "" });
    this.schedule = debounce(() => this.refresh(), 350, true);
  }

  onOpen() {
    const d = this, ce = d.contentEl;
    d.plugin.dialogs.add(d); d.modalEl.classList.add("orbit-ui-modal", "orbit-pdf-dialog"); ce.classList.add("md");
    const hr = el(ce, "header", "orbit-ui-modal-hero hr"), h = el(hr, "h2", "modal-title tt", t("Export to PDF"));
    h.id = `op-d-${++serial}`; el(hr, "div", "sub", d.title);
    d.modalEl.removeAttribute("aria-label"); d.modalEl.setAttribute("aria-labelledby", h.id);
    d.st = Object.assign(el(ce, "div", "orbit-ui-banner st"), { hidden: true });
    d.st.setAttribute("role", "status");
    d.st.dataset.tone = "error";

    const bd = el(ce, "div", "bd"), pn = el(bd, "div", "pn"), bar = el(pn, "div", "bar");
    d.mt = el(bar, "span", "mt"); el(bar, "span", "orbit-ui-spacer"); d.rt = el(bar, "span", "mt rt2");
    d.ab = btn(bar, { label: t("All pages"), variant: "quiet", size: "small", onClick: () => d.setRange("") }); d.ab.hidden = true;
    const sc = el(pn, "div", "sc"); d.ld = el(sc, "div", "ld"); spinner(d.ld); d.lt = el(d.ld, "span", "", t("Rendering the note…"));

    d.sd = el(bd, "div", "sd"); d.drawOptions();
    const ft = el(ce, "footer", "orbit-ui-modal-footer ft");
    btn(ft, { label: t("Reset the options"), variant: "quiet", onClick: () => d.reset() }); el(ft, "span", "orbit-ui-spacer");
    btn(ft, { label: t("Cancel"), onClick: () => d.close() });
    d.eb = btn(ft, { label: t("Export"), icon: "file-down", variant: "primary", onClick: () => d.doExport() });
    d.scope.register(["Mod"], "Enter", () => { if (!d.eb.disabled) void d.doExport(); return false; });
    d.pv = new PdfPreview(sc, { onPageClick: (p, ev) => d.pickPage(p, ev.shiftKey), label: p => t("Page {n}", { n: p }) });
    void d.start();
  }

  drawOptions() {
    const d = this; d.sd.replaceChildren();
    const pg = d.rg = el(d.sd, "div", "orbit-ui-field fld rng"); el(pg, "span", "orbit-ui-field-label", t("Pages to export"));
    const ln = el(pg, "div", "inl");
    d.rm = seg(ln, {
      options: [{ id: "all", label: t("All") }, { id: "range", label: t("Some pages") }], value: d.pageRange ? "range" : "all", label: t("Pages to export"),
      onChange: v => { d.ri.hidden = d.rh.hidden = v !== "range"; if (v === "all") d.setRange(""); else d.ri.focus(); },
    });
    d.ri = Object.assign(el(ln, "input", "rin"), { type: "text", placeholder: "2-5, 8", value: d.pageRange, hidden: !d.pageRange });
    d.ri.setAttribute("aria-label", t("Pages to export"));
    on(d.ri, "input", () => { d.pageRange = d.ri.value; d.updateRange(); });
    d.rh = Object.assign(el(pg, "span", "orbit-ui-field-help",
      t("Type pages such as 2-5 or 1-3, 8. Or click a page in the preview to start there, and Shift-click a page to end there.")), { hidden: !d.pageRange });
    buildOptions(el(d.sd, "div", "opts"), d.s, { multiple: d.files.length > 1, onChange: k => (k === "theme" ? void d.rebuild() : k === "multiMode" ? d.modeChanged() : d.schedule()) });
    d.modeChanged();
  }

  separate() { return this.files.length > 1 && this.s.multiMode === "separate"; }

  modeChanged() {
    this.rg.hidden = this.separate();
    if (this.rg.hidden && this.pageRange) this.setRange("");
  }

  reset() {
    const tc = this.s.theme !== P.DEFAULT_SETTINGS.theme;
    this.s = { ...P.DEFAULT_SETTINGS, ...Object.fromEntries(P.PLUGIN_KEYS.map(k => [k, this.s[k]])) };
    this.pageRange = ""; this.drawOptions(); this.updateRange();
    if (tc) void this.rebuild(); else this.schedule();
  }

  pickPage(p, toEnd) {
    const n = this.pageCount; if (!n || this.separate()) return;
    const c = P.parsePageRange(this.pageRange, n);
    let a = c.ok && c.ranges.length ? c.ranges[0][0] : 1, b = c.ok && c.ranges.length ? c.ranges[c.ranges.length - 1][1] : n;
    if (toEnd) { b = p; if (a > b) a = 1; } else { a = p; if (b < a) b = n; }
    this.setRange(a === 1 && b === n ? "" : a === b ? `${a}` : `${a}-${b}`);
  }

  setRange(tx) {
    this.pageRange = this.ri.value = tx;
    this.ri.hidden = this.rh.hidden = !tx;
    this.rm.set(tx ? "range" : "all");
    this.updateRange();
    }

  updateRange() {
    const d = this, r = P.parsePageRange(d.pageRange, d.pageCount), i = d.info;
    d.ri.classList.toggle("bad", !r.ok);
    d.pv?.setSelection(r.ok && r.ranges.length ? p => r.ranges.some(([a, b]) => p >= a && p <= b) : null);
    if (i) {
      const kb = i.size / 1024, ir = P.parsePageRange(d.pageRange, i.pages);
      d.mt.textContent = `${i.pages === 1 ? t("1 page") : t("{n} pages",
        { n: i.pages })} · ${Math.round(i.widthMm)} × ${Math.round(i.heightMm)} mm · ${kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1,
        Math.round(kb))} KB`}`;
      d.rt.classList.toggle("is-error", !ir.ok);
      d.rt.textContent = !ir.ok ? t("These pages are not in the document.") : ir.ranges.length ? t("Exports {range} ({n} of {total})",
        { range: ir.text, n: ir.count, total: i.pages }) : "";
      d.ab.hidden = ir.ok && !ir.ranges.length;
    }
    return r;
  }

  setLoading(tx) {
    if (this.ld.isConnected) {
      this.ld.hidden = !tx;
      this.lt.textContent = tx || "";
    } this.modalEl.classList.toggle("is-updating", Boolean(tx));
    }

  fail(err) {
    if (this.closed) return;
    console.error("Orbit PDF", err);
    this.st.textContent = t("The PDF could not be made: {error}", { error: err?.message ? t(err.message, err.values || {}) : `${err}` });
    this.st.hidden = false; this.setLoading("");
  }

  async start() {
    const d = this; let job = null;
    d.setLoading(t("Rendering the note…")); d.eb.disabled = true; d.st.hidden = true;
    try {
      if (!d.tmpDir) {
        const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "orbit-pdf-"));
        if (d.closed || d.tmpDir) discard(dir); else d.tmpDir = dir;
        if (d.closed) return;
      }
      job = d.job = new P.PrintDocument(d.plugin, d.files, d.title);
      await job.build(d.s);
      if (d.closed || d.job !== job || !job.ready) { job.destroy(); return; }
      d.eb.disabled = d.exporting; await d.refresh();
    } catch (e) { if (!job || d.job === job) d.fail(e); else job.destroy(); }
  }

  rebuild() {
    const run = this.rebuilding = this.rebuildNow().finally(() => { if (this.rebuilding === run) this.rebuilding = null; });
    return run;
  }

  async rebuildNow() {
    this.schedule?.cancel?.();
    await this.waitIdle();
    if (this.closed) return;
    this.schedule?.cancel?.();
    this.job?.destroy();
    this.job = this.last = null;
    await this.start();
  }

  async refresh() {
    const d = this;
    if (d.closed || !d.job?.ready) return;
    if (d.busy) { d.again = true; return; }
    d.busy = true;
    try {
      do {
        d.again = false; d.modalEl.classList.add("is-updating");
        const job = d.job, key = P.settingsKey(d.s), s = { ...d.s };
        if (!job?.ready) return;
        await job.apply(s);
        if (d.closed || d.job !== job || !job.ready || !d.tmpDir) return;
        const f = path.join(d.tmpDir, `p-${++d.cnt}.pdf`), size = await job.print(f, s, false);
        if (d.closed || d.job !== job || !job.ready) return;
        const prev = d.last; d.last = { path: f, key, size };
        if (prev) fs.promises.unlink(prev.path).catch(() => {});
        const info = await d.pv.show(new Uint8Array(await fs.promises.readFile(f)));
        if (d.closed) return;
        if (info) { d.ld.remove(); d.st.hidden = true; d.info = { size, ...info }; d.pageCount = info.pages; d.updateRange(); }
      } while (d.again && !d.closed && d.job?.ready);
    } catch (e) { d.fail(e); } finally { d.busy = false; d.modalEl.classList.remove("is-updating"); }
  }

  async waitIdle() { while (this.busy && !this.closed) await P.sleep(60); }

  async upToDate() {
    this.schedule?.cancel?.();
    while (this.rebuilding) await this.rebuilding;
    await this.waitIdle();
    const current = () => !this.closed && Boolean(this.job?.ready) && this.last?.key === P.settingsKey(this.s);
    if (!current()) await this.refresh();
    return current();
  }

  async doExport() {
    const d = this;
    if (d.closed || d.exporting || !d.job?.ready) return;
    d.exporting = d.eb.disabled = d.st.hidden = true; d.eb.classList.add("is-loading");
    try { await (d.separate() ? d.exportEach() : d.exportOne()); } catch (e) { d.fail(e); }
    d.exporting = false;
    if (!d.closed) { d.eb.disabled = !d.job?.ready; d.eb.classList.remove("is-loading"); }
  }

  async exportEach() {
    const d = this, p = d.plugin, s = { ...d.s }, dst = await p.pickFolder();
    if (d.closed || !dst) return;
    await p.rememberSettings(s, dst);
    const { count, failed } = await p.exportSeparately(d.files, s, dst, {
      stopped: () => d.closed, onProgress: (i, n) => { d.mt.textContent = t("Exporting {i} of {n}…", { i, n }); } });
    if (count) new Notice(t("{n} PDF files saved in {path}", { n: count, path: dst }));
    if (!d.closed) d.updateRange();
    if (!count && failed.length) throw failed[0].error;
    if (failed.length) {
      new Notice(t("These notes were not exported: {notes}. {error}", { notes: failed.map(x => x.file.basename).join(", "), error: t(failed[0].error?.message || `${failed[0].error}`) }), 0);
    }
    if (d.closed || !count) return;
    if (s.openAfterExport) p.openPath(dst);
    d.close();
  }

  async exportOne() {
    const d = this, p = d.plugin;
    if (!await d.upToDate()) return;
    const s = { ...d.s }, r = P.parsePageRange(d.pageRange, d.pageCount); if (!r.ok) { d.ri.focus(); return; }
    const dst = await p.pickSavePath(d.title);
    if (d.closed || !dst) return;
    await p.rememberSettings(s, path.dirname(dst));
    await d.waitIdle();
    if (d.closed || !d.job?.ready) return;
    if (!r.text && d.last?.key === P.settingsKey(s) && fs.existsSync(d.last.path)) await fs.promises.copyFile(d.last.path, dst);
    else {
      const job = d.job;
      d.busy = true;
      try {
        await job.apply(s);
        if (d.closed || d.job !== job || !job.ready) return;
        await job.print(dst, { ...s, pageRange: r.text, pageCount: d.pageCount }, false);
      } finally { d.busy = false; }
    }
    new Notice(t("PDF saved: {path}", { path: dst }));
    if (s.openAfterExport) p.openPath(dst);
    if (!d.closed) d.close();
  }

  onClose() {
    this.closed = true; this.schedule?.cancel?.(); this.plugin.dialogs.delete(this);
    this.pv?.destroy(); this.job?.destroy(); this.contentEl.replaceChildren();
    const d = this.tmpDir; this.tmpDir = null;
    if (d) discard(d);
  }
}

module.exports = { ExportDialog };
