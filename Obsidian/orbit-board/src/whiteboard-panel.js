"use strict";

const { Menu } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const graph = require("../../orbit-collab-core/task-graph");
const { statusChip } = require("../../orbit-collab-core/pickers");
const { element, assigneesOf, dueLabel, isOverdue, MENTION_KINDS, addRelation, removeRelation, errorText, plainTitleOf, memberLabelMap, kitControls } = require("./ui");

const CARD = Object.freeze({ width: 240, height: 96 });
const SNAP = 8, CULL = 240, MIN_Z = 0.25, MAX_Z = 2, Z_STEP = 1.25, WHEEL_Z = 0.002;
const SAVE_MS = 5000, TIDY_MS = 4000, GAP = 32, COLS = 8, LAYER_GAP = 24, FIT_PAD = 48;
const SVG = "http://www.w3.org/2000/svg";
const CONNECT = Object.freeze([["parent", "As subtask", "list-tree"], ["blocks", "Finish this first", "arrow-right"], ["related", "Relate", "link"]]);
const EDGE_TITLES = Object.freeze({ parent: "Subtask", blocks: "Prerequisite", related: "Related task" });
const UNBOUNDED = Object.freeze({ left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity });
const UNSUPPORTED_CODES = Object.freeze(["ORBIT_REQUEST_UNKNOWN_OPERATION", "ORBIT_BOARD_LAYOUT_UNSUPPORTED"]);
const UNSUPPORTED_MSGS = Object.freeze(["Unknown Identity request operation.", "Update Orbit Identity to save the whiteboard layout."]);

const snap = v => Math.round(v / SNAP) * SNAP;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finite = v => typeof v === "number" && Number.isFinite(v);
const validStamp = v => typeof v === "string" && Number.isFinite(Date.parse(v));

function stampAfter(...values) {
  let ms = Date.now();
  for (const v of values) { const p = Date.parse(v || ""); if (Number.isFinite(p) && p >= ms) ms = p + 1; }
  return new Date(ms).toISOString();
}

function sameLayoutMap(a, b) {
  if (a.size !== b.size) return false;
  for (const [id, e] of a) { const o = b.get(id); if (!o || e.x !== o.x || e.y !== o.y || e.at !== o.at) return false; }
  return true;
}

const movedLater = (own, known) => !known || !validStamp(known.at) || (validStamp(own.at) && Date.parse(own.at) > Date.parse(known.at));

function unsupportedLayoutError(err) {
  if (UNSUPPORTED_CODES.includes(err?.code) || UNSUPPORTED_CODES.includes(err?.detail)) return true;
  const msg = String(err?.message || "").trim();
  return UNSUPPORTED_MSGS.some(text => msg === text || msg === t(text) || msg.startsWith(`${text.replace(/\.$/, "")}:`));
}

const overlaps = (p, v) => p.x + CARD.width >= v.left && p.x <= v.right && p.y + CARD.height >= v.top && p.y <= v.bottom;

const whiteboardPanel = {
  wbState() {
    if (this.wb) return this.wb;
    const wb = this.wb = {
      x: 40, y: 40, zoom: 1, folded: new Map(), pending: new Map(), saved: new Map(), errors: new Map(),
      selected: "", unsupported: false, loading: null, timer: 0, tidyTimer: 0,
      nodes: [], byId: new Map(), edges: [], edgesById: new Map(), cycles: new Set(), snapshot: null,
      cards: new Map(), edgeEls: new Map(), edgesBuilt: false, defsEl: null,
      auto: new Map(), autoKey: "", view: null, rect: null, mergedRead: null,
      frames: new Map(), gesture: null, drag: null, wheel: null, resizeObserver: null,
      layoutLoad: null, snapshotStore: undefined, loadedOnce: false,
    };
    const stored = this.wbSnapshotStore()?.read();
    for (const entry of Array.isArray(stored?.model) ? stored.model : []) {
      if (Array.isArray(entry) && typeof entry[0] === "string" && entry[0] && finite(entry[1]) && finite(entry[2]) && validStamp(entry[3])) {
        wb.folded.set(entry[0], { x: entry[1], y: entry[2], at: entry[3] });
      }
    }
    return wb;
  },

  wbSnapshotStore() {
    const wb = this.wb;
    if (wb.snapshotStore !== undefined) return wb.snapshotStore;
    const app = this.app || this.plugin?.app;
    try {
      wb.snapshotStore = typeof app?.loadLocalStorage === "function"
        ? require("../../orbit-core/storage/view-snapshot").viewSnapshot(app, { plugin: "orbit-board", view: "whiteboard-layout", version: 1 })
        : null;
    } catch { wb.snapshotStore = null; }
    return wb.snapshotStore;
  },

  wbRememberFold() { this.wb.snapshotStore?.write([...this.wb.folded].map(([id, p]) => [id, p.x, p.y, p.at])); },
  wbScheduler() { return require("../../orbit-core/runtime/frame").frameScheduler(this.board?.ownerDocument?.defaultView || null); },

  wbFrame(key, run, { measure = false } = {}) {
    const wb = this.wbState(), sched = this.wbScheduler();
    if (measure && !wb.frames.has("measure")) wb.frames.set("measure", sched.read(() => { wb.frames.delete("measure"); this.wbMeasure(); }));
    if (!wb.frames.has(key)) wb.frames.set(key, sched.write(() => { wb.frames.delete(key); run(); }));
  },

  wbCancelFrame(key) {
    const cancel = this.wb?.frames.get(key);
    if (cancel) { this.wb.frames.delete(key); cancel(); }
  },

  wbDispose() {
    const wb = this.wb;
    if (!wb) return;
    wb.gesture?.end(null, true, true);
    for (const cancel of [...wb.frames.values()]) cancel();
    wb.frames.clear(); wb.wheel = null;
    clearTimeout(wb.tidyTimer); wb.tidyTimer = 0;
    clearTimeout(wb.timer); wb.timer = 0;
    wb.resizeObserver?.disconnect?.(); wb.resizeObserver = null;
    wb.layoutLoad?.destroy(); wb.layoutLoad = null; wb.loading = null;
    wb.snapshotStore?.flush?.();
  },

  renderWhiteboard(tasks, snapshot) {
    const wb = this.wbState(), doc = this.board.ownerDocument;
    this.board.classList.remove("is-scroll", "is-list", "is-lanes"); this.board.classList.add("is-whiteboard");
    const nodes = tasks.filter(t => !MENTION_KINDS.includes(t.nativeKind)), byId = new Map(nodes.map(t => [t.id, t]));
    const canReuse = Boolean(wb.viewport?.parentNode === this.board && wb.layer?.parentNode === wb.viewport && wb.svg?.parentNode === wb.layer && this.wbBar?.isConnected);
    const prepared = graph.prepare(snapshot.tasks);
    const edges = prepared.edges().filter(e => byId.has(e.from) && byId.has(e.to)), edgesById = new Map();
    for (const e of edges) for (const id of [e.from, e.to]) (edgesById.get(id) || edgesById.set(id, []).get(id)).push(e);
    Object.assign(wb, { nodes, byId, snapshot, edges, edgesById, cycles: prepared.cycleKeys(), autoKey: "", cards: canReuse ? wb.cards : new Map() });
    if (!canReuse) this.wbBuild(doc);
    else {
      for (const [id, card] of [...wb.cards]) {
        const task = byId.get(id);
        if (task) this.wbPatchCard(card, task);
        else if (wb.drag?.id !== id) { card.remove(); wb.cards.delete(id); }
      }
      if (wb.selected && !edges.some(e => e.key === wb.selected)) wb.selected = "";
    }
    if (!nodes.length) { if (wb.emptyEl?.parentNode !== wb.viewport) wb.emptyEl = element(wb.viewport, "p", "orbit-ui-empty orbit-board-empty", "No tasks match these filters. Clear the search or choose All."); }
    else if (wb.emptyEl) { wb.emptyEl.remove(); wb.emptyEl = null; }
    this.wbNotice(); this.wbApply();
    if (!canReuse || !wb.loadedOnce) { wb.loadedOnce = true; void this.wbLoad(); }
  },

  wbBuild(doc) {
    const wb = this.wb;
    this.wbDispose();
    Object.assign(wb, { edgeEls: new Map(), edgesBuilt: false, defsEl: null, remove: null, view: null, rect: null, emptyEl: null });
    this.board.replaceChildren();
    const bar = this.wbBar || element(this.board, "div", "orbit-board-wb-bar");
    bar.replaceChildren();
    const icon = (name, label, action, key) => {
      const ctrl = kit.iconButton(bar, { icon: name, label: t(label), size: "small", onClick: action });
      ctrl.dataset.focusKey = `wb-${key}`; ctrl.dataset.action = `wb-${key}`;
    };
    wb.notice = element(bar, "span", "orbit-board-wb-notice");
    icon("zoom-out", "Zoom out", () => this.wbZoom(wb.zoom / Z_STEP), "zoom-out");
    wb.zoomLabel = element(bar, "span", "orbit-board-wb-zoom");
    icon("zoom-in", "Zoom in", () => this.wbZoom(wb.zoom * Z_STEP), "zoom-in");
    const fit = kit.button(bar, { label: t("Fit to window"), icon: "scan", variant: "quiet", size: "small", onClick: () => this.wbFit() });
    fit.dataset.focusKey = "wb-fit"; fit.dataset.action = "wb-fit";
    const tidy = kit.button(bar, { label: t("Tidy layout"), icon: "layout-grid", variant: "quiet", size: "small", onClick: () => this.wbTidyPressed(tidy) });
    tidy.dataset.focusKey = "wb-tidy"; tidy.dataset.action = "wb-tidy";
    const viewport = wb.viewport = element(this.board, "div", "orbit-board-wb-viewport");
    viewport.tabIndex = 0; viewport.setAttribute("role", "application"); viewport.setAttribute("aria-label", t("Whiteboard"));
    const layer = wb.layer = element(viewport, "div", "orbit-board-wb-layer");
    const svg = wb.svg = doc.createElementNS?.(SVG, "svg") || element(layer, "div");
    svg.setAttribute("class", "orbit-board-wb-edges");
    if (svg.parentNode !== layer) layer.appendChild(svg);
    wb.overlay = element(viewport, "div", "orbit-board-wb-overlay");
    this.wbEvents(viewport, layer);
    const Observer = doc.defaultView?.ResizeObserver;
    if (typeof Observer === "function") {
      wb.resizeObserver = new Observer(() => this.wbFrame("camera", () => this.wbCamera(), { measure: true }));
      wb.resizeObserver.observe(viewport);
    }
  },

  wbTidyPressed(tidy) {
    const wb = this.wb, label = tidy.querySelector(".orbit-ui-btn-label");
    clearTimeout(wb.tidyTimer); wb.tidyTimer = 0;
    if (tidy.dataset.armed !== "true") {
      tidy.dataset.armed = "true";
      if (label) label.textContent = t("Press again to arrange every task shown");
      wb.tidyTimer = setTimeout(() => { wb.tidyTimer = 0; delete tidy.dataset.armed; if (label) label.textContent = t("Tidy layout"); }, TIDY_MS);
      return;
    }
    delete tidy.dataset.armed;
    if (label) label.textContent = t("Tidy layout");
    void this.wbTidy();
  },

  wbPosition(id) {
    const wb = this.wb;
    return wb.drag?.id === id && wb.drag.moved ? wb.drag : (wb.pending.get(id) || wb.folded.get(id) || wb.auto.get(id) || { x: 0, y: 0 });
  },

  wbAutoPlaces() {
    const wb = this.wb, free = [];
    let right = -Infinity, top = Infinity;
    for (const task of wb.nodes) {
      const p = wb.pending.get(task.id) || wb.folded.get(task.id);
      if (!p) free.push(task); else { right = Math.max(right, p.x + CARD.width); top = Math.min(top, p.y); }
    }
    const placed = Number.isFinite(right), key = JSON.stringify([free.map(t => t.id), placed ? [right, top] : null]);
    if (wb.autoKey === key) return wb.auto;
    const dx = placed ? snap(right + GAP) : 0, dy = placed ? snap(top) : 0, places = new Map();
    for (const [id, p] of this.wbArrange(free)) places.set(id, { x: p.x + dx, y: p.y + dy });
    wb.autoKey = key; wb.auto = places;
    return places;
  },

  wbArrange(tasks) {
    const stable = [...tasks].sort((a, b) => String(a.values.createdAt || "").localeCompare(String(b.values.createdAt || "")) || a.id.localeCompare(b.id));
    const shown = new Set(stable.map(t => t.id)), prepared = graph.prepare(this.wb?.snapshot?.tasks || stable);
    const edges = prepared.edges().filter(e => shown.has(e.from) && shown.has(e.to));
    const directedIds = new Set(edges.filter(e => e.kind !== "related").flatMap(e => [e.from, e.to]));
    const relatedEdges = edges.filter(e => e.kind === "related"), relatedIds = new Set(relatedEdges.flatMap(e => [e.from, e.to]));
    const places = new Map(), rowStep = CARD.height + GAP, directed = stable.filter(t => directedIds.has(t.id));
    const layered = prepared.layered(directed.map(t => t.id), CARD), byCol = new Map();
    let cursorY = 0;
    for (const task of directed) {
      const p = layered.get(task.id) || { x: 0, y: 0 };
      (byCol.get(p.x) || byCol.set(p.x, []).get(p.x)).push({ task, rawY: p.y });
    }
    for (const [x, entries] of byCol) {
      entries.sort((a, b) => a.rawY - b.rawY);
      entries.forEach(({ task }, row) => places.set(task.id, { x: snap(x), y: snap(row * (CARD.height + LAYER_GAP)) }));
      cursorY = Math.max(cursorY, entries.length * (CARD.height + LAYER_GAP) - LAYER_GAP + GAP);
    }
    const rows = (ids, cols) => {
      for (let s = 0; s < ids.length; s += cols) {
        const y = snap(cursorY);
        ids.slice(s, s + cols).forEach((id, c) => places.set(id, { x: snap(c * (CARD.width + GAP)), y }));
        cursorY = y + rowStep;
      }
    };
    const relOnly = stable.filter(t => !directedIds.has(t.id) && relatedIds.has(t.id));
    const order = new Map(relOnly.map((t, i) => [t.id, i])), nbrs = new Map(relOnly.map(t => [t.id, []])), seen = new Set();
    for (const e of relatedEdges) if (nbrs.has(e.from) && nbrs.has(e.to)) { nbrs.get(e.from).push(e.to); nbrs.get(e.to).push(e.from); }
    for (const seed of relOnly) {
      if (seen.has(seed.id)) continue;
      const comp = [], q = [seed.id]; seen.add(seed.id);
      while (q.length) { const cur = q.shift(); comp.push(cur); for (const n of nbrs.get(cur)) if (!seen.has(n)) { seen.add(n); q.push(n); } }
      comp.sort((a, b) => order.get(a) - order.get(b));
      rows(comp, Math.min(COLS, comp.length));
    }
    const loose = stable.filter(t => !directedIds.has(t.id) && !relatedIds.has(t.id)).map(t => t.id);
    if (loose.length) rows(loose, Math.max(1, Math.min(COLS, Math.ceil(Math.sqrt(loose.length)))));
    return places;
  },

  async wbLoad() {
    const wb = this.wbState(), api = this.plugin.provider();
    if (!api) return null;
    if (typeof api.request !== "function") { wb.unsupported = true; this.wbNotice(); return null; }
    if (!wb.layoutLoad) {
      const load = require("../../orbit-core/ui/load-state").createLoadState({ onChange: snap => { if (wb.layoutLoad === load) this.wbLayoutArrived(snap); } });
      wb.layoutLoad = load;
    }
    const settled = wb.layoutLoad.request(() => api.request({ operation: "board.layout.get" }), { coalesce: true, quiet: true });
    wb.loading = settled;
    const snap = await settled;
    if (wb.loading === settled) wb.loading = null;
    return snap;
  },

  wbLayoutArrived(snap) {
    const wb = this.wb;
    if (snap.phase === "error") {
      if (unsupportedLayoutError(snap.error)) wb.unsupported = true;
      else this.plugin.logger?.warn?.("board.layout-read-failed", { error: snap.error?.code || snap.error?.name || "Error" });
      this.wbNotice(); return;
    }
    if (!snap.value || snap.value === wb.mergedRead) return;
    wb.mergedRead = snap.value; wb.unsupported = false;
    const folded = new Map();
    for (const n of Array.isArray(snap.value.nodes) ? snap.value.nodes : []) {
      if (typeof n?.id === "string" && finite(n.x) && finite(n.y)) folded.set(n.id, { x: n.x, y: n.y, at: String(n.at || "") });
    }
    for (const [id, own] of [...wb.saved]) if (movedLater(own, folded.get(id))) folded.set(id, own); else wb.saved.delete(id);
    const changed = !sameLayoutMap(folded, wb.folded);
    wb.folded = folded; this.wbNotice();
    if (changed) { this.wbRememberFold(); if (wb.viewport?.isConnected) this.wbApply(); }
  },

  wbNotice() {
    const wb = this.wb;
    if (!wb?.notice) return;
    const text = wb.unsupported ? t("The layout is not saved: update Orbit Identity to share it.") : "";
    if (wb.notice.textContent !== text) wb.notice.textContent = text;
    wb.notice.hidden = !wb.unsupported;
  },

  wbMove(id, x, y) {
    const wb = this.wbState(), at = stampAfter(wb.folded.get(id)?.at, wb.pending.get(id)?.at);
    wb.pending.set(id, { id, x: snap(x), y: snap(y), at });
    clearTimeout(wb.timer);
    wb.timer = setTimeout(() => { wb.timer = 0; void this.wbSave(); }, SAVE_MS);
    if (wb.viewport?.isConnected) this.wbApply();
  },

  async wbSave() {
    const wb = this.wb;
    clearTimeout(wb?.timer); if (wb) wb.timer = 0;
    if (!wb) return false;
    const nodes = [...wb.pending.values()].filter(n => validStamp(n.at) && finite(n.x) && finite(n.y)).sort((a, b) => a.id.localeCompare(b.id));
    if (!nodes.length || wb.unsupported) { this.wbNotice(); return false; }
    const api = this.plugin.provider();
    if (typeof api?.request !== "function") { wb.unsupported = Boolean(api); this.wbNotice(); return false; }
    try {
      await api.request({ operation: "board.layout.set", nodes });
      for (const n of nodes) {
        if (wb.pending.get(n.id) === n) wb.pending.delete(n.id);
        const place = { x: n.x, y: n.y, at: n.at };
        wb.saved.set(n.id, place);
        if (movedLater(place, wb.folded.get(n.id))) wb.folded.set(n.id, place);
      }
      this.wbRememberFold();
      return true;
    } catch (err) {
      if (unsupportedLayoutError(err)) wb.unsupported = true;
      else {
        this.plugin.logger?.warn?.("board.layout-write-failed", { nodes: nodes.length, error: err?.name || "Error" });
        this.showStatus?.(t("{field}: {value}", { field: t("Save layout"), value: errorText(err) }));
      }
      this.wbNotice();
      return false;
    }
  },

  async wbTidy() {
    const wb = this.wb, places = this.wbArrange(wb.nodes);
    const at = stampAfter(...wb.nodes.map(t => wb.folded.get(t.id)?.at), ...wb.nodes.map(t => wb.pending.get(t.id)?.at));
    for (const task of wb.nodes) { const p = places.get(task.id); if (p) wb.pending.set(task.id, { id: task.id, x: p.x, y: p.y, at }); }
    this.wbApply();
    await this.wbSave();
  },

  wbMeasure() {
    const wb = this.wb, box = wb?.viewport?.getBoundingClientRect?.();
    if (box?.width > 0 && box?.height > 0) wb.rect = { left: box.left, top: box.top, width: box.width, height: box.height };
    else if (!wb.rect) wb.rect = { left: box?.left || 0, top: box?.top || 0, width: 1200, height: 800 };
    return wb.rect;
  },

  wbApplyZoom(zoom, px, py) {
    const wb = this.wb;
    const next = clamp(zoom, MIN_Z, MAX_Z);
    wb.x = px - (px - wb.x) * next / wb.zoom;
    wb.y = py - (py - wb.y) * next / wb.zoom;
    wb.zoom = next;
  },

  wbZoom(zoom, cx, cy) {
    const wb = this.wb;
    const rect = wb.rect || this.wbMeasure();
    this.wbApplyZoom(zoom, cx ?? rect.width / 2, cy ?? rect.height / 2);
    this.wbCamera();
  },

  wbFit() {
    const wb = this.wb, rect = this.wbMeasure();
    if (!wb.nodes.length || !rect.width) return;
    this.wbAutoPlaces();
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const t of wb.nodes) { const p = this.wbPosition(t.id); left = Math.min(left, p.x); top = Math.min(top, p.y); right = Math.max(right, p.x + CARD.width); bottom = Math.max(bottom, p.y + CARD.height); }
    wb.zoom = clamp(Math.min((rect.width - FIT_PAD) / (right - left), (rect.height - FIT_PAD) / (bottom - top)), MIN_Z, MAX_Z);
    wb.x = (rect.width - (right - left) * wb.zoom) / 2 - left * wb.zoom; wb.y = (rect.height - (bottom - top) * wb.zoom) / 2 - top * wb.zoom;
    this.wbApply();
  },

  wbApply() {
    if (!this.wb?.layer) return;
    this.wbMeasure(); this.wbAutoPlaces(); this.wbWriteCamera(); this.wbCull();
  },

  wbWriteCamera() {
    const wb = this.wb, tf = `translate(${wb.x}px, ${wb.y}px) scale(${wb.zoom})`, zt = `${Math.round(wb.zoom * 100)}%`;
    if (wb.layer.style.transform !== tf) wb.layer.style.transform = tf;
    if (wb.zoomLabel && wb.zoomLabel.textContent !== zt) wb.zoomLabel.textContent = zt;
  },

  wbCamera() {
    const wb = this.wb;
    if (!wb?.layer) return;
    const wheel = wb.wheel; wb.wheel = null;
    if (wheel) {
      wb.x -= wheel.dx;
      wb.y -= wheel.dy;
      if (wheel.zoom !== 1) {
        const rect = wb.rect || this.wbMeasure();
        this.wbApplyZoom(wb.zoom * wheel.zoom, wheel.clientX - rect.left, wheel.clientY - rect.top);
      }
    }
    this.wbWriteCamera();
    const view = wb.view, need = this.wbVisible(CULL / 2);
    if (view && need.left >= view.left && need.top >= view.top && need.right <= view.right && need.bottom <= view.bottom) this.wbPlaceRemove();
    else this.wbCull();
  },

  wbVisible(slack) {
    const wb = this.wb, rect = wb.rect || this.wbMeasure(), m = slack / wb.zoom;
    return { left: -wb.x / wb.zoom - m, top: -wb.y / wb.zoom - m, right: (rect.width - wb.x) / wb.zoom + m, bottom: (rect.height - wb.y) / wb.zoom + m };
  },

  wbCull() {
    const wb = this.wb, view = wb.view = this.wbVisible(CULL);
    const focused = this.board?.ownerDocument?.activeElement?.closest?.(".orbit-board-wb-card")?.dataset?.taskId || "";
    for (const task of wb.nodes) {
      const p = this.wbPosition(task.id), card = wb.cards.get(task.id);
      if (!overlaps(p, view) && task.id !== wb.drag?.id && task.id !== focused) { if (card) { card.remove(); wb.cards.delete(task.id); } continue; }
      this.wbPlaceCard(card || this.wbCard(task), p);
    }
    this.wbEdges();
  },

  wbPlaceCard(card, p) {
    const key = `${p.x},${p.y}`;
    if (card._wbPlace !== key) { card._wbPlace = key; card.style.transform = `translate(${p.x}px, ${p.y}px)`; }
  },

  wbPatchCard(card, task) {
    const wb = this.wb, v = task.values, st = statusChip(task), people = assigneesOf(task), labels = memberLabelMap(wb?.snapshot);
    const err = wb?.errors?.get(task.id) || "";
    const sig = JSON.stringify([plainTitleOf(task), v.status || "", st.text, st.tone, v.due ? [dueLabel(v.due), isOverdue(v)] : null, people, people.map(l => labels.get(l) || ""), err, language()]);
    card._wbTask = task;
    if (card.dataset.wbSig === sig) return;
    card.dataset.wbSig = sig; card.dataset.status = v.status || ""; card.classList.toggle("has-error", Boolean(err));
    card.replaceChildren();
    element(card, "div", "orbit-board-wb-title").textContent = plainTitleOf(task);
    const meta = element(card, "div", "orbit-board-wb-meta"), kitChip = kitControls().chip;
    kitChip(meta, { text: st.text, tone: st.tone, size: "s" });
    if (v.due) kitChip(meta, { text: dueLabel(v.due), tone: isOverdue(v) ? "red" : "gray", size: "s" }).classList.add("orbit-board-due");
    if (people.length) this.renderPeople(meta, people, wb.snapshot, { max: 3 });
    if (err) { const line = element(card, "p", "orbit-board-wb-error"); line.textContent = line.title = err; line.setAttribute("role", "alert"); }
    element(card, "span", "orbit-board-wb-handle").setAttribute("aria-label", t("Drag to another card to connect them"));
  },

  wbCard(task) {
    const card = element(this.wb.layer, "article", "orbit-board-wb-card orbit-ui-card");
    card.dataset.taskId = task.id; card.dataset.focusKey = `${task.id}-wb`; card.tabIndex = 0;
    this.wbPatchCard(card, task);
    this.wb.cards.set(task.id, card);
    return card;
  },

  wbBeginGesture(doc, pointerId, { move, finish }) {
    const wb = this.wbState();
    wb.gesture?.end(null, true);
    const gesture = { done: false };
    const match = e => e?.pointerId === undefined || pointerId === undefined || e.pointerId === pointerId;
    const onMove = e => { if (match(e)) e.buttons === 0 ? gesture.end(null, false) : move(e); };
    const onUp = e => { if (match(e)) gesture.end(e, false); };
    const onCancel = e => { if (match(e)) gesture.end(e, true); };
    gesture.end = (e, cancelled, disposing = false) => {
      if (gesture.done) return;
      gesture.done = true;
      doc.removeEventListener("pointermove", onMove); doc.removeEventListener("pointerup", onUp); doc.removeEventListener("pointercancel", onCancel);
      if (wb.gesture === gesture) wb.gesture = null;
      finish(e, cancelled, disposing);
    };
    doc.addEventListener("pointermove", onMove); doc.addEventListener("pointerup", onUp); doc.addEventListener("pointercancel", onCancel);
    return wb.gesture = gesture;
  },

  wbMoveDrag(e, card, task) {
    const wb = this.wb, id = task.id, start = { ...this.wbPosition(id) }, from = { x: e.clientX, y: e.clientY };
    const drag = { id, x: start.x, y: start.y, moved: false };
    card?.setPointerCapture?.(e.pointerId);
    this.wbBeginGesture((card || wb.viewport).ownerDocument, e.pointerId, {
      move: next => {
        const dx = (next.clientX - from.x) / wb.zoom, dy = (next.clientY - from.y) / wb.zoom;
        if (!drag.moved && Math.hypot(dx, dy) < 3) return;
        if (!drag.moved) { drag.moved = true; wb.drag = drag; this.plugin.holdDrag(this, "whiteboard"); }
        drag.x = start.x + dx; drag.y = start.y + dy;
        this.wbFrame("move", () => {
          if (!wb.drag?.moved || !wb.layer) return;
          const tsk = wb.byId.get(wb.drag.id), c = wb.cards.get(wb.drag.id) || (tsk ? this.wbCard(tsk) : null);
          if (c) { c.classList.add("is-moving"); this.wbPlaceCard(c, wb.drag); }
          this.wbEdges(wb.drag.id);
        });
      },
      finish: (end, cancelled, disposing) => {
        this.wbCancelFrame("move");
        if (wb.drag === drag) wb.drag = null;
        if (!drag.moved) return;
        this.plugin.releaseDrag("whiteboard");
        wb.cards.get(id)?.classList.remove("is-moving");
        if (!cancelled) this.wbMove(id, drag.x, drag.y);
        else if (!disposing) this.wbApply();
        this.plugin.notify();
      },
    });
  },

  wbConnectDrag(e, task) {
    const wb = this.wb, doc = wb.viewport.ownerDocument, start = { ...this.wbPosition(task.id) }, line = doc.createElementNS?.(SVG, "path");
    if (!line) return;
    line.setAttribute("class", "orbit-board-wb-draft"); wb.svg.appendChild(line);
    const box = this.wbMeasure();
    let latest = e;
    this.plugin.holdDrag(this, "whiteboard");
    this.wbBeginGesture(doc, e.pointerId, {
      move: next => {
        latest = next;
        this.wbFrame("connect", () => {
          if (!line.parentNode) return;
          line.setAttribute("d", `M ${start.x + CARD.width} ${start.y + CARD.height / 2} L ${(latest.clientX - box.left - wb.x) / wb.zoom} ${(latest.clientY - box.top - wb.y) / wb.zoom}`);
        });
      },
      finish: (end, cancelled) => {
        this.wbCancelFrame("connect"); line.remove(); this.plugin.releaseDrag("whiteboard");
        if (cancelled || !end) return;
        const target = doc.elementFromPoint?.(end.clientX, end.clientY)?.closest?.(".orbit-board-wb-card")?.dataset.taskId;
        if (!target || target === task.id || typeof Menu !== "function") return;
        const menu = new Menu();
        for (const [kind, label, glyph] of CONNECT) menu.addItem(i => i.setTitle(t(label)).setIcon(glyph).onClick(() => { void this.wbEdit(target, () => addRelation(this.plugin, kind, task.id, target)); }));
        menu.showAtMouseEvent(end);
      },
    });
  },

  connectTasks(kind, from, to) { return this.wbEdit(to, () => addRelation(this.plugin, kind, from, to)); },

  async wbEdit(cardId, action) {
    const wb = this.wbState();
    try { await action(); wb.errors.delete(cardId); return { ok: true, error: "" }; }
    catch (err) { const text = errorText(err); wb.errors.set(cardId, text); return { ok: false, error: text }; }
    finally { const card = wb.cards.get(cardId); if (card?._wbTask) this.wbPatchCard(card, card._wbTask); }
  },

  wbSyncEdge(edge, view, doc) {
    const wb = this.wb, svg = wb.svg;
    if (!wb.byId.has(edge.from) || !wb.byId.has(edge.to)) return null;
    const a = this.wbPosition(edge.from), b = this.wbPosition(edge.to);
    const x1 = a.x + CARD.width, y1 = a.y + CARD.height / 2, x2 = b.x, y2 = b.y + CARD.height / 2;
    if (Math.max(x1, x2) < view.left || Math.min(x1, x2) > view.right || Math.max(y1, y2) < view.top || Math.min(y1, y2) > view.bottom) return null;
    let entry = wb.edgeEls.get(edge.key);
    if (!entry) {
      const path = doc.createElementNS(SVG, "path"), hit = doc.createElementNS(SVG, "path"), title = doc.createElementNS(SVG, "title");
      hit.setAttribute("class", "orbit-board-wb-hit"); hit.dataset.edgeKey = edge.key; hit.appendChild(title);
      entry = { path, hit, title, edge, cls: "", d: "", marker: "", titleText: "", mid: null };
      wb.edgeEls.set(edge.key, entry);
    } else entry.edge = edge;
    const { path, hit, title } = entry;
    if (path.parentNode !== svg) svg.appendChild(path);
    if (hit.parentNode !== svg) svg.appendChild(hit);
    const bend = Math.max(40, Math.abs(x2 - x1) / 2), d = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
    if (entry.d !== d) { entry.d = d; path.setAttribute("d", d); hit.setAttribute("d", d); }
    entry.mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    const cycle = wb.cycles.has(edge.key), cls = `orbit-board-wb-edge is-${edge.kind}${cycle ? " is-cycle" : ""}${wb.selected === edge.key ? " is-selected" : ""}`;
    if (entry.cls !== cls) { entry.cls = cls; path.setAttribute("class", cls); }
    const marker = edge.kind === "blocks" ? `url(#${this.uid}-arrow)` : "";
    if (entry.marker !== marker) { entry.marker = marker; marker ? path.setAttribute("marker-end", marker) : path.removeAttribute("marker-end"); }
    const titleText = cycle ? t("This relation is part of a cycle of subtasks and prerequisites.") : t(EDGE_TITLES[edge.kind]);
    if (entry.titleText !== titleText) { entry.titleText = titleText; title.textContent = titleText; }
    return entry;
  },

  wbEdges(onlyId = "") {
    const wb = this.wb, svg = wb.svg, doc = svg?.ownerDocument;
    if (!svg || typeof doc?.createElementNS !== "function") return;
    if (!wb.defsEl || wb.defsEl.parentNode !== svg) {
      const defs = wb.defsEl = doc.createElementNS(SVG, "defs"), mk = doc.createElementNS(SVG, "marker"), tip = doc.createElementNS(SVG, "path");
      for (const [k, v] of Object.entries({ id: `${this.uid}-arrow`, viewBox: "0 0 10 10", refX: "10", refY: "5", markerWidth: "8", markerHeight: "8", orient: "auto-start-reverse" })) mk.setAttribute(k, v);
      tip.setAttribute("d", "M 0 0 L 10 5 L 0 10 z"); tip.setAttribute("class", "orbit-board-wb-tip");
      mk.appendChild(tip); defs.appendChild(mk); svg.insertBefore(defs, svg.firstChild);
    }
    const view = wb.view || UNBOUNDED;
    const drop = k => { const e = wb.edgeEls.get(k); if (e) { e.path.remove(); e.hit.remove(); wb.edgeEls.delete(k); } };
    if (onlyId && wb.edgesBuilt) { for (const e of wb.edgesById.get(onlyId) || []) if (!this.wbSyncEdge(e, view, doc)) drop(e.key); }
    else {
      const keep = new Set();
      for (const e of wb.edges) if (this.wbSyncEdge(e, view, doc)) keep.add(e.key);
      for (const k of [...wb.edgeEls.keys()]) if (!keep.has(k)) drop(k);
      wb.edgesBuilt = true;
    }
    this.wbPlaceRemove();
  },

  wbSelectEdge(key) {
    const wb = this.wb;
    wb.selected = wb.selected === key ? "" : key;
    for (const e of wb.edgeEls.values()) {
      const cls = `${e.cls.replace(" is-selected", "")}${e.edge.key === wb.selected ? " is-selected" : ""}`;
      if (e.cls !== cls) { e.cls = cls; e.path.setAttribute("class", cls); }
    }
    this.wbPlaceRemove();
  },

  wbPlaceRemove() {
    const wb = this.wb, entry = wb.selected ? wb.edgeEls.get(wb.selected) : null;
    if (!entry?.mid || !wb.overlay) { if (wb.remove) wb.remove.hidden = true; return; }
    if (wb.remove?.parentNode !== wb.overlay) {
      wb.remove = kitControls().actionBar(wb.overlay, {
        reveal: "always", float: true, label: t("Selected relation"),
        actions: [{ icon: "x", label: t("Remove relation"), action: "remove-relation", onClick: () => { const e = wb.edges.find(i => i.key === wb.selected); if (e) void this.wbRemoveEdge(e); } }],
      }).el;
      wb.remove.classList.add("orbit-board-wb-remove");
    }
    wb.remove.hidden = false; wb.remove.dataset.edgeKey = wb.selected;
    const tf = `translate(${wb.x + entry.mid.x * wb.zoom}px, ${wb.y + entry.mid.y * wb.zoom}px) translate(-50%, -50%)`;
    if (wb.remove.style.transform !== tf) wb.remove.style.transform = tf;
  },

  wbRemoveEdge(edge) { this.wb.selected = ""; this.wbPlaceRemove(); return this.wbEdit(edge.to, () => removeRelation(this.plugin, edge.kind, edge.from, edge.to)); },

  wbOpenCard(card) {
    const id = card?._wbTask?.id || card?.dataset?.taskId;
    if (id) void this.plugin.run("Open details", () => typeof this.openDetail === "function" ? this.openDetail("task", id) : this.plugin.openTask(id), null, this);
  },

  wbEvents(viewport, layer) {
    const wb = this.wb;
    layer.addEventListener("pointerdown", e => {
      const card = e.target?.closest?.(".orbit-board-wb-card");
      if (!card || e.button !== 0 || !card._wbTask) return;
      e.stopPropagation();
      if (e.target.classList?.contains("orbit-board-wb-handle")) this.wbConnectDrag(e, card._wbTask);
      else this.wbMoveDrag(e, card, card._wbTask);
    });
    layer.addEventListener("dblclick", e => this.wbOpenCard(e.target?.closest?.(".orbit-board-wb-card")));
    layer.addEventListener("keydown", e => { if (e.key === "Enter" && e.target?.classList?.contains("orbit-board-wb-card")) { e.preventDefault(); this.wbOpenCard(e.target); } });
    wb.svg.addEventListener("pointerdown", e => {
      const key = e.target?.dataset?.edgeKey;
      if (key && e.button === 0) { e.stopPropagation(); this.wbSelectEdge(key); viewport.focus?.({ preventScroll: true }); }
    });
    wb.overlay.addEventListener("pointerdown", e => { if (e.target?.closest?.(".orbit-board-wb-remove")) e.stopPropagation(); });
    viewport.addEventListener("pointerdown", e => {
      if (e.button !== 0 || e.target?.closest?.(".orbit-board-wb-remove, .orbit-board-wb-card, .orbit-board-wb-hit")) return;
      if (wb.selected) this.wbSelectEdge("");
      const sx = wb.x, sy = wb.y, fx = e.clientX - wb.x, fy = e.clientY - wb.y;
      let moved = false;
      viewport.setPointerCapture?.(e.pointerId); viewport.classList.add("is-panning");
      this.wbBeginGesture(viewport.ownerDocument, e.pointerId, {
        move: next => {
          const x = next.clientX - fx, y = next.clientY - fy;
          if (!moved && Math.hypot(x - sx, y - sy) < 2) return;
          if (!moved) { moved = true; this.plugin.holdDrag(this, "whiteboard"); }
          wb.x = x; wb.y = y; this.wbFrame("camera", () => this.wbCamera());
        },
        finish: (end, cancelled, disposing) => {
          viewport.classList.remove("is-panning");
          if (!moved) return;
          this.plugin.releaseDrag("whiteboard");
          if (cancelled) { wb.x = sx; wb.y = sy; }
          if (!disposing) this.wbFrame("camera", () => this.wbCamera());
        },
      });
    });
    viewport.addEventListener("wheel", e => {
      e.preventDefault();
      const w = wb.wheel ||= { dx: 0, dy: 0, zoom: 1, clientX: 0, clientY: 0 };
      if (e.ctrlKey || e.metaKey) { w.zoom *= Math.exp(-e.deltaY * WHEEL_Z); w.clientX = e.clientX; w.clientY = e.clientY; }
      else { w.dx += e.deltaX || 0; w.dy += e.deltaY || 0; }
      this.wbFrame("camera", () => this.wbCamera(), { measure: w.zoom !== 1 });
    }, { passive: false });
    viewport.addEventListener("keydown", e => {
      if ((e.key === "Delete" || e.key === "Backspace") && wb.selected) {
        const edge = wb.edges.find(i => i.key === wb.selected);
        if (edge) { e.preventDefault(); void this.wbRemoveEdge(edge); }
      }
    });
  },
};

module.exports = { whiteboardPanel, CARD, stampAfter, sameLayoutMap, unsupportedLayoutError };
