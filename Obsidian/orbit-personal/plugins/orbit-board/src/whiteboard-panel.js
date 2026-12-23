"use strict";

const { Menu, Notice } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../../../orbit-core/runtime/schedule");
const { armTimer, clearTimers } = require("../../../../orbit-core/runtime/timers");
const graph = require("../../../core/task-graph");
const { statusChip } = require("../../../../orbit-core/ui/pickers");
const u = require("./ui");

const SAVE_MS = 5000, RETRY_MAX_MS = 300000;
const CARD = { width: 240, height: 96 }, GAP = 32, SVG = "http://www.w3.org/2000/svg";
const CONN = [["parent", "As subtask", "list-tree"], ["blocks", "Finish this first", "arrow-right"], ["related", "Relate", "link"]];
const ts = n => Date.parse(n?.at || ""), snp = v => Math.round(v / 8) * 8, clp = (v, a, b) => Math.min(b, Math.max(a, v));
const lSig = m => JSON.stringify([...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([id, n]) => [id, n.x, n.y, n.at || ""]));
const xf = w => `translate3d(${w.x}px,${w.y}px,0) scale(${w.zoom})`;
const cH = (w, id) => Math.max(CARD.height, Math.ceil(w?.heights?.get(id) || 0));
const cSig = (r, err) => JSON.stringify([r.values.title, r.values.status, r.values.archived, r.values.due, err || ""]);
const dropCard = (w, id) => {
  const c = w.cards.get(id);
  if (!c || c.classList.contains("is-moving")) return false;
  w.ro?.unobserve?.(c);
  c.remove();
  w.cards.delete(id);
  return true;
  };
const nextAt = (w, ids = []) => {
  let mx = w.lastAt || 0;
  for (const id of ids) for (const m of [w.pending, w.folded]) {
    const v = ts(m?.get(id));
    if (v > mx) mx = v;
  } return new Date((w.lastAt = Math.max(Date.now(), mx + 1))).toISOString();
  };
const svgNode = (doc, tag, attrs = {}) => {
  const n = doc.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
  };

const whiteboardPanel = {
  wbState() { return (this.wb ||= { x: 40, y: 40, zoom: 1, folded: new Map(), pending: new Map(), errors: new Map(), heights: new Map(),
    edgeNodes: new Map(), cards: new Map(), drag: new Map(), frames: new Set(), selected: "", foldedSig: "" });
  },
  wbCleanup() {
    const w = this.wb;
    if (!w) return;
    if (w.pending.size) void this.wbSave();
    clearTimeout(w.tidyTimer);
    this.wbDisarmTidy();
    w.drag.clear();
    for (const f of w.frames) f.cancel?.();
    w.frames.clear();
    w.ro?.disconnect();
    w.ro = w.vpBox = null;
    w.activeCleanup?.();
    w.activeCleanup = null;
    if (String(this.plugin?.dragged || "").startsWith("whiteboard")) this.plugin.dragged = null;
    w.edgeNodes.clear();
    w.remove?.remove();
    w.remove = null;
    w.removeKey = "";
    w.defsReady = false;
  },
  wbDisarmTidy() {
    const b = this.wb?.tidyButton;
    if (b?.dataset.armed !== "true") return;
    delete b.dataset.armed;
    const l = b.querySelector(".orbit-ui-btn-label");
    if (l) l.textContent = t("Tidy layout");
  },
  wbObs(n) {
    const w = this.wb, RO = n?.ownerDocument?.defaultView?.ResizeObserver || globalThis.ResizeObserver;
    if (!w || typeof RO !== "function") return;
    w.ro ||= new RO(es => {
      let ch = false;
      for (const e of es) {
        const tg = e.target, h = e.borderBoxSize?.[0]?.blockSize || e.contentRect?.height || 0, wi = e.borderBoxSize?.[0]?.inlineSize || e.contentRect?.width || 0;
        if (tg === w.viewport && wi && h) { w.vpBox = { width: wi, height: h }; ch = true; }
        else if (tg?.dataset?.taskId && h > 0 && w.heights.get(tg.dataset.taskId) !== Math.ceil(h)) {
          w.heights.set(tg.dataset.taskId, Math.ceil(h));
          ch = true;
          }
      }
      if (ch && w.viewport?.isConnected) this.wbApply();
    });
    w.ro.observe(n);
  },
  renderWhiteboard(tasks, snap, revs = null) {
    const w = this.wbState(), doc = this.board.ownerDocument, reuse = Boolean(w.viewport?.isConnected && w.viewport.parentNode === this.board);
    this.board.classList.remove("is-scroll", "is-lanes");
    this.board.classList.add("is-whiteboard");
    Object.assign(w, { nodes: tasks, byId: new Map(tasks.map(r => [r.id, r])), snap, auto: new Map(), autoKey: "", edges: graph.edgesOf(tasks),
      cycles: graph.cycleKeys(snap.tasks) });
    const bar = this.wbBar || (reuse && w.fbBar?.isConnected ? w.fbBar : (w.fbBar = u.el(this.board, "div", "ob-wb-bar")));
    if (!bar.childElementCount || bar.dataset.lang !== language() || !w.zoomLabel?.isConnected) {
      bar.replaceChildren();
      bar.dataset.lang = language();
      kit.iconButton(bar, { icon: "zoom-out", label: t("Zoom out"), size: "small", onClick: () => this.wbZoom(w.zoom / 1.25) });
      w.zoomLabel = u.el(bar, "span", "ob-wb-zoom");
      kit.iconButton(bar, { icon: "zoom-in", label: t("Zoom in"), size: "small", onClick: () => this.wbZoom(w.zoom * 1.25) });
      u.btn(bar, "Fit to window", () => this.wbFit());
      const td = w.tidyButton = u.btn(bar, "Tidy layout", () => {
        const l = td.querySelector(".orbit-ui-btn-label");
        if (td.dataset.armed !== "true") {
          td.dataset.armed = "true";
          if (l) l.textContent = t("Press again to arrange every task shown");
          clearTimeout(w.tidyTimer);
          w.tidyTimer = setTimeout(() => this.wbDisarmTidy(), 4000);
          return;
          }
        this.wbDisarmTidy();
        clearTimeout(w.tidyTimer);
        void this.wbTidy();
      });
    }
    if (!reuse) {
      Object.assign(w, { cards: new Map(), edgeNodes: new Map(), defsReady: false, remove: null, removeKey: "", emptyEl: null, vpBox: null });
      const vp = w.viewport = u.el(this.board, "div", "ob-wb-vp");
      vp.tabIndex = 0;
      w.layer = u.el(vp, "div", "ob-wb-layer");
      w.svg = doc.createElementNS ? svgNode(doc, "svg", { class: "ob-wb-edges" }) : u.el(w.layer, "div");
      if (w.svg.parentNode !== w.layer) w.layer.appendChild(w.svg);
      this.wbObs(vp);
      this.wbEvents(vp);
    } else {
      for (const [id, c] of w.cards) { const r = w.byId.get(id); if (!r || c.dataset.sig !== cSig(r, w.errors.get(id))) dropCard(w, id); }
      if (w.evVp !== w.viewport) this.wbEvents(w.viewport);
    }
    if (!tasks.length) {
      if (!w.emptyEl?.isConnected) w.emptyEl = u.el(w.viewport, "p", "orbit-ui-empty", t("No tasks match these filters."));
      }
    else if (w.emptyEl) { w.emptyEl.remove(); w.emptyEl = null; }
    this.wbApply();
    const rev = revs?.boardLayout ?? null;
    if (!reuse || !w.loadedOnce || (rev !== null && rev !== w.seenLayoutRev)) { w.loadedOnce = true; w.seenLayoutRev = rev; void this.wbLoad(); }
  },
  wbPosition(id) {
    const w = this.wb;
    return w.drag?.get(id) || w.pending.get(id) || w.folded.get(id) || w.auto.get(id) || {
      x: 0, y: 0 };
      },
  wbArrange(ts, dx = 0, dy = 0) {
    const w = this.wbState(), st = [...ts].sort((a, b) => String(a.values.createdAt || "").localeCompare(String(b.values.createdAt || "")) || a.id.localeCompare(b.id));
    const dir = new Set(graph.edgesOf(st).filter(e => e.kind !== "related").flatMap(e => [e.from, e.to]));
    const pl = graph.layered(w.snap?.tasks || ts, st.filter(r => dir.has(r.id)).map(r => r.id), CARD), cols = new Map();
    for (const [id, p] of pl) (cols.get(p.x) || cols.set(p.x, []).get(p.x)).push({ id, ...p });
    let ry = 0;
    for (const c of cols.values()) {
      c.sort((a, b) => a.y - b.y);
      let y = 0;
      for (const it of c) {
        const ny = snp(Math.max(it.y, y));
        pl.set(it.id, { x: it.x + dx, y: ny + dy });
        y = ny + cH(w, it.id) + GAP;
        ry = Math.max(ry, y);
        }
    }
    ry = snp(ry);
    const ls = st.filter(r => !pl.has(r.id)).map(r => r.id), nc = Math.max(1, Math.min(8, Math.ceil(Math.sqrt(ls.length || 1))));
    for (let i = 0; i < ls.length; i += nc) {
      let rh = CARD.height;
      ls.slice(i, i + nc).forEach((id, j) => { pl.set(id, { x: snp(j * (CARD.width + GAP)) + dx, y: ry + dy }); rh = Math.max(rh, cH(w, id)); });
      ry = snp(ry + rh + GAP);
    }
    return pl;
  },
  wbAutoPlaces() {
    const w = this.wb, bx = [], free = [];
    for (const r of w.nodes) { const p = w.pending.get(r.id) || w.folded.get(r.id); p ? bx.push(p) : free.push(r); }
    const dx = bx.length ? snp(Math.max(...bx.map(p => p.x + CARD.width)) + GAP) : 0, dy = bx.length ? snp(Math.min(...bx.map(p => p.y))) : 0;
    const k = JSON.stringify([free.map(r => [r.id, cH(w, r.id)]), dx, dy]);
    return w.autoKey === k ? w.auto : ((w.autoKey = k), (w.auto = this.wbArrange(free, dx, dy)));
  },
  async wbLoad() {
    const w = this.wbState(), api = this.plugin.provider();
    if (typeof api?.workspace?.boardLayout !== "function") return;
    if (w.loading) { w.reloadAfter = true; return w.loading; }
    return (w.loading = (async () => {
      try {
        const res = await api.workspace.boardLayout(), f = new Map();
        for (const n of Array.isArray(res?.nodes)
          ? res.nodes : []) if (typeof n?.id === "string" && Number.isFinite(n.x) && Number.isFinite(n.y)) f.set(n.id, { x: n.x, y: n.y, at: String(n.at || "") });
        for (const [id, sv] of w.saved || []) { const rd = f.get(id); if (!rd || !(ts(rd) >= ts(sv))) f.set(id, sv); }
        const sg = lSig(f);
        if (sg !== w.foldedSig) { w.folded = f; w.foldedSig = sg; if (w.viewport?.isConnected) this.wbApply(); }
      } catch (e) { this.plugin.logger?.warn?.("board.layout-read-failed", { error: e?.name || "Error" }); }
      finally { w.loading = null; if (w.reloadAfter) { w.reloadAfter = false; void this.wbLoad(); } }
    })());
  },
  wbMove(id, x, y) {
    const w = this.wbState();
    w.pending.set(id, { id, x: snp(x), y: snp(y), at: nextAt(w, [id]) });
    this.plugin.unsavedLayouts?.add(this);
    armTimer(w, "timer", SAVE_MS, () => void this.wbSave());
    if (w.viewport?.isConnected) this.wbApply();
    },
  async wbSave() {
    const w = this.wb;
    if (!w?.pending.size) return false;
    clearTimers(w, "timer");
    this.plugin.unsavedLayouts?.add(this);
    const api = this.plugin.provider(), ns = [...w.pending.values()].filter(n => Number.isFinite(ts(n))).sort((a, b) => a.id.localeCompare(b.id));
    try {
      if (!api?.ready()) throw new Error(u.STARTING);
      await api.workspace.setBoardLayout({ nodes: ns });
      for (const n of ns) {
        if (w.pending.get(n.id) === n) w.pending.delete(n.id);
        w.folded.set(n.id, n);
        (w.saved ||= new Map()).set(n.id, n);
        }
      w.foldedSig = lSig(w.folded);
      if (w.notSaved && this.statusMsg === w.notSaved) this.showStatus("");
      w.failures = 0;
      w.notSaved = "";
      if (!w.pending.size) this.plugin.unsavedLayouts?.delete(this);
      return true;
    } catch (e) { this.wbRetry(e); return false; }
  },
  wbRetry(error) {
    const w = this.wb, text = t("The new card positions are not saved yet; Orbit tries again: {error}", { error: u.errorText(error) });
    if (w.notSaved !== text) u.canShow(this) ? this.showStatus(text) : new Notice(text);
    w.notSaved = text;
    w.failures = (w.failures || 0) + 1;
    if (this.plugin.active !== false && !w.timer) armTimer(w, "timer", Math.min(SAVE_MS * 2 ** w.failures, RETRY_MAX_MS), () => void this.wbSave());
  },
  async wbTidy() {
    const w = this.wb, at = nextAt(w, w.nodes.map(r => r.id)), pl = this.wbArrange(w.nodes);
    for (const r of w.nodes) {
      const p = pl.get(r.id);
      if (p) w.pending.set(r.id, { id: r.id, x: p.x, y: p.y, at });
    } this.wbApply();
    await this.wbSave();
    },
  wbBox() { const w = this.wb;
  if (w.vpBox?.width) return w.vpBox;
  const b = w.viewport?.getBoundingClientRect?.();
  return b?.width ? (w.vpBox = { width: b.width, height: b.height }) : {
    width: 1200, height: 800 };
    },
  wbZoom(z, cx, cy) {
    const w = this.wb, b = this.wbBox(), nz = clp(z, 0.25, 2), px = cx ?? b.width / 2, py = cy ?? b.height / 2;
    w.x = px - (px - w.x) * nz / w.zoom;
    w.y = py - (py - w.y) * nz / w.zoom;
    w.zoom = nz;
    this.wbApply();
    },
  wbFit() {
    const w = this.wb, b = this.wbBox();
    if (!w.nodes.length || !b.width) return;
    this.wbAutoPlaces();
    let l = Infinity, tp = Infinity, rt = -Infinity, bt = -Infinity;
    for (const r of w.nodes) {
      const p = this.wbPosition(r.id);
      l = Math.min(l, p.x);
      tp = Math.min(tp, p.y);
      rt = Math.max(rt, p.x + CARD.width);
      bt = Math.max(bt, p.y + cH(w, r.id));
      }
    w.zoom = clp(Math.min((b.width - 48) / (rt - l), (b.height - 48) / (bt - tp)), 0.25, 2);
    w.x = (b.width - (rt - l) * w.zoom) / 2 - l * w.zoom;
    w.y = (b.height - (bt - tp) * w.zoom) / 2 - tp * w.zoom;
    this.wbApply();
  },
  wbApply() {
    const w = this.wb;
    if (!w?.layer) return;
    this.wbAutoPlaces();
    w.layer.style.transform = xf(w);
    if (w.zoomLabel) w.zoomLabel.textContent = `${Math.round(w.zoom * 100)}%`;
    const b = this.wbBox(), vw = w.view = {
      left: (-w.x - 240) / w.zoom, top: (-w.y - 240) / w.zoom, right: (b.width - w.x + 240) / w.zoom, bottom: (b.height - w.y + 240) / w.zoom };
    for (const r of w.nodes) {
      const p = this.wbPosition(r.id);
      if (p.x + CARD.width < vw.left || p.x > vw.right || p.y + cH(w, r.id) < vw.top || p.y > vw.bottom) { dropCard(w, r.id); continue; }
      const n = w.cards.get(r.id) || this.wbCard(r);
      n.style.left = `${p.x}px`;
      n.style.top = `${p.y}px`;
    }
    this.wbEdges();
  },
  wbPtr(tg, ev, { p, m, e }) {
    const w = this.wb, doc = tg.ownerDocument || tg;
    let lat = ev;
    const pt = frameBatched(() => p(lat), () => doc.defaultView || doc.ownerDocument?.defaultView);
    w.frames.add(pt);
    const mv = n => { lat = n; if (m(n) !== false) pt(); }, end = n => { off(); e(n, lat); };
    const off = () => {
      pt.cancel();
      w.frames.delete(pt);
      tg.removeEventListener("pointermove", mv);
      tg.removeEventListener("pointerup", end);
      tg.removeEventListener("pointercancel", end);
      if (w.activeCleanup === off) w.activeCleanup = null;
      };
    w.activeCleanup = off;
    tg.addEventListener("pointermove", mv);
    tg.addEventListener("pointerup", end);
    tg.addEventListener("pointercancel", end);
  },
  wbCard(r) {
    const w = this.wb, v = r.values, err = w.errors.get(r.id) || "", c = u.el(w.layer, "article", "ob-wb-card orbit-ui-card");
    Object.assign(c.dataset, { taskId: r.id, status: v.status || "", sig: cSig(r, err) });
    c.tabIndex = 0;
    u.el(c, "div", "ob-wb-t").textContent = u.plainTitle(r);
    const m = u.el(c, "div", "ob-wb-m"), st = statusChip(r);
    u.chip(m, st.text, st.tone, true);
    if (v.due) u.chip(m, u.dueLabel(v.due), u.isOverdue(v) ? "red" : "gray", true);
    if (err) u.el(c, "p", "ob-wb-err").textContent = err;
    const h = u.el(c, "span", "ob-wb-hdl"), open = () => void this.runTask("Open details", () => this.plugin.openTask(r.id));
    c.addEventListener("dblclick", open);
    c.addEventListener("keydown", e => { if (e.key === "Enter" && e.target === c) { e.preventDefault(); open(); } });
    c.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const st0 = this.wbPosition(r.id);
      if (e.target === h) {
        const doc = w.viewport.ownerDocument, ln = doc.createElementNS ? svgNode(doc, "path", { class: "ob-wb-draft" }) : null;
        if (!ln) return;
        w.svg.appendChild(ln);
        this.plugin.dragged = "whiteboard-connect";
        const bx = w.viewport.getBoundingClientRect();
        this.wbPtr(doc, e, {
          m: () => true,
          p: n => ln.setAttribute("d", `M ${st0.x + 240} ${st0.y + 48} L ${(n.clientX - bx.left - w.x) / w.zoom} ${(n.clientY - bx.top - w.y) / w.zoom}`),
          e: n => {
            ln.remove();
            if (this.plugin.dragged === "whiteboard-connect") this.plugin.dragged = null;
            this.plugin.notify();
            if (n.type === "pointercancel" || typeof Menu !== "function") return;
            const tg = doc.elementFromPoint?.(n.clientX, n.clientY)?.closest?.(".ob-wb-card")?.dataset.taskId;
            if (!tg || tg === r.id) return;
            const menu = new Menu();
            for (const [k, l, g] of CONN) menu.addItem(i => i.setTitle(t(l)).setIcon(g).onClick(() => void this.wbEdit(tg, () => u.modRel(this.plugin, true, k, r.id, tg))));
            menu.showAtMouseEvent(n);
          },
        });
      } else {
        const fr = { x: e.clientX, y: e.clientY };
        let mv = false;
        try { c.setPointerCapture?.(e.pointerId); } catch {}
        this.wbPtr(c, e, {
          m: n => { if (!mv && Math.hypot((n.clientX - fr.x) / w.zoom, (n.clientY - fr.y) / w.zoom) < 3) return false;
          if (!mv) {
            mv = true;
            c.classList.add("is-moving");
            this.plugin.dragged = "whiteboard";
          } },
          p: n => { const x = st0.x + (n.clientX - fr.x) / w.zoom, y = st0.y + (n.clientY - fr.y) / w.zoom;
          w.drag.set(r.id, { id: r.id, x, y });
          c.style.left = `${x}px`; c.style.top = `${y}px`; this.wbEdges(); },
          e: (n, l) => {
            c.classList.remove("is-moving");
            w.drag.delete(r.id);
            if (!mv) return;
            this.plugin.dragged = null;
            n.type === "pointercancel" ? this.wbApply() : this.wbMove(r.id, st0.x + ((n.clientX ?? l.clientX) - fr.x) / w.zoom, st0.y + ((n.clientY ?? l.clientY) - fr.y) / w.zoom);
            this.plugin.notify();
            },
        });
      }
    });
    w.cards.set(r.id, c);
    this.wbObs(c);
    return c;
  },
  async wbEdit(id, fn) {
    const w = this.wbState();
    try { await fn(); w.errors.delete(id); return { ok: true, error: "" }; }
    catch (e) { const s = u.errorText(e); w.errors.set(id, s); return { ok: false, error: s }; }
    finally { if (dropCard(w, id) && w.viewport?.isConnected) this.wbApply(); }
  },
  wbEdges() {
    const w = this.wb, svg = w.svg, doc = svg?.ownerDocument;
    if (!svg || typeof doc?.createElementNS !== "function") return;
    if (!w.defsReady || !svg.querySelector("defs")) {
      const df = svgNode(doc, "defs"), m = svgNode(doc, "marker",
        { id: `${this.uid}-a`, viewBox: "0 0 10 10", refX: "10", refY: "5", markerWidth: "8", markerHeight: "8", orient: "auto-start-reverse" });
      m.appendChild(svgNode(doc, "path", { d: "M 0 0 L 10 5 L 0 10 z", class: "ob-wb-tip" }));
      df.appendChild(m);
      svg.prepend(df);
      w.defsReady = true;
    }
    const vw = w.view || {
      left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }, ns = (w.edgeNodes ||= new Map()), vis = new Set();
    let selE = null, mid = null;
    for (const eg of w.edges) {
      if (!w.byId.has(eg.from) || !w.byId.has(eg.to)) continue;
      const a = this.wbPosition(eg.from), b = this.wbPosition(eg.to), x1 = a.x + 240, y1 = a.y + 48, x2 = b.x, y2 = b.y + 48;
      if (Math.max(x1, x2) < vw.left || Math.min(x1, x2) > vw.right || Math.max(y1, y2) < vw.top || Math.min(y1, y2) > vw.bottom) continue;
      vis.add(eg.key);
      const bd = Math.max(40, Math.abs(x2 - x1) / 2), d = `M ${x1} ${y1} C ${x1 + bd} ${y1},${x2 - bd} ${y2},${x2} ${y2}`, isS = w.selected === eg.key;
      let e = ns.get(eg.key);
      if (!e) { const path = svgNode(doc, "path", eg.kind === "blocks"
        ? { "marker-end": `url(#${this.uid}-a)` } : {}); path.addEventListener("pointerdown", ev => { ev.stopPropagation(); w.selected = w.selected === eg.key ? "" : eg.key; this.wbEdges(); w.viewport.focus?.({ preventScroll: true }); }); svg.appendChild(path); ns.set(eg.key, (e = { path })); }
      e.path.setAttribute("d", d);
      e.path.setAttribute("class", `ob-wb-edge is-${eg.kind}${w.cycles.has(eg.key) ? " is-cycle" : ""}${isS ? " is-selected" : ""}`);
      if (isS) { selE = eg; mid = { x: (x1 + x2) / 2 - 12, y: (y1 + y2) / 2 - 12 }; }
    }
    for (const [k, e] of ns) if (!vis.has(k)) { e.path.remove(); ns.delete(k); }
    if (selE && mid) {
      if (!w.remove?.isConnected || w.removeKey !== selE.key) {
        w.remove?.remove();
        w.remove = kit.iconButton(w.layer, { icon: "x", label: t("Remove relation"), size: "small", onClick: () => void this.wbRemoveEdge(selE) });
        w.remove.classList.add("ob-wb-rm");
        w.remove.addEventListener("pointerdown", e => e.stopPropagation());
        w.removeKey = selE.key;
      }
      w.remove.style.left = `${mid.x}px`;
      w.remove.style.top = `${mid.y}px`;
    } else if (w.remove) { w.remove.remove(); w.remove = null; w.removeKey = ""; }
  },
  wbRemoveEdge(eg) { this.wb.selected = ""; return this.wbEdit(eg.to, () => u.modRel(this.plugin, false, eg.kind, eg.from, eg.to)); },
  wbEvents(vp) {
    const w = this.wb;
    if (w.evVp === vp) return;
    w.evVp = vp;
    vp.addEventListener("pointerdown", e => {
      if (e.button !== 0 || e.target?.closest?.(".ob-wb-rm,.ob-wb-card")) return;
      if (w.selected) { w.selected = ""; this.wbEdges(); }
      const fr = { x: e.clientX - w.x, y: e.clientY - w.y }, org = { x: e.clientX, y: e.clientY };
      let mv = false;
      try { vp.setPointerCapture?.(e.pointerId); } catch {}
      vp.classList.add("is-panning");
      this.wbPtr(vp, e, {
        m: n => { if (!mv && Math.hypot(n.clientX - org.x, n.clientY - org.y) >= 2) {
          mv = true;
          this.plugin.dragged = "whiteboard-pan";
        } w.x = n.clientX - fr.x;
        w.y = n.clientY - fr.y;
        },
        p: () => { if (w.layer) w.layer.style.transform = xf(w); },
        e: () => { vp.classList.remove("is-panning");
        if (this.plugin.dragged === "whiteboard-pan") this.plugin.dragged = null;
        this.wbApply();
        if (mv) this.plugin.notify();
        },
      });
    });
    let wp = null;
    const fl = frameBatched(() => { if (!wp) return; const p = wp; wp = null; p.z ? this.wbZoom(w.zoom * Math.exp(-p.z * 0.002), p.cx,
      p.cy) : ((w.x -= p.dx), (w.y -= p.dy), this.wbApply()); }, () => vp.ownerDocument?.defaultView);
    w.frames.add(fl);
    vp.addEventListener("wheel", e => {
      e.preventDefault();
      wp ||= { dx: 0, dy: 0, z: 0 };
      if (e.ctrlKey || e.metaKey) {
        const b = vp.getBoundingClientRect();
        wp.z += e.deltaY;
        wp.cx = e.clientX - b.left;
        wp.cy = e.clientY - b.top;
        }
      else { wp.dx += e.deltaX; wp.dy += e.deltaY; }
      fl();
    }, { passive: false });
    vp.addEventListener("keydown", e => { if ((e.key === "Delete"
      || e.key === "Backspace") && w.selected) { const eg = w.edges.find(x => x.key === w.selected); if (eg) { e.preventDefault(); void this.wbRemoveEdge(eg); } } });
  },
};

module.exports = { whiteboardPanel, CARD };
