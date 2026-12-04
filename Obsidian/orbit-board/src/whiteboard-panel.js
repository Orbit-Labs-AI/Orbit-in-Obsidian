"use strict";

const { Menu } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const graph = require("../../orbit-collab-core/task-graph");
const { statusChip } = require("../../orbit-collab-core/pickers");
const { element, assigneesOf, dueLabel, isOverdue, MENTION_KINDS, addRelation, removeRelation, errorText, plainTitleOf, memberLabelMap, kitControls } = require("./ui");

const CARD = Object.freeze({ width: 240, height: 96 });
const SNAP_GRID_PX = 8;
const CULL_MARGIN_PX = 240;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2;
const ZOOM_STEP = 1.25;
const WHEEL_ZOOM_RATE = 0.002;
const LAYOUT_SAVE_DELAY_MS = 5000;
const TIDY_CONFIRM_MS = 4000;
const AUTO_PLACE_GAP_PX = 32;
const AUTO_PLACE_COLUMNS = 8;
const LAYER_GAP_Y_PX = 24;
const MOVE_THRESHOLD_PX = 3;
const PAN_THRESHOLD_PX = 2;
const FIT_PADDING_PX = 48;
const EDGE_BEND_MIN_PX = 40;
const FALLBACK_VIEWPORT_WIDTH_PX = 1200;
const FALLBACK_VIEWPORT_HEIGHT_PX = 800;
const LAYOUT_SNAPSHOT_VERSION = 1;
const LAYOUT_SNAPSHOT_VIEW = "whiteboard-layout";
const UNSUPPORTED_LAYOUT_CODES = Object.freeze(["ORBIT_REQUEST_UNKNOWN_OPERATION", "ORBIT_BOARD_LAYOUT_UNSUPPORTED"]);
const UNSUPPORTED_LAYOUT_MESSAGES = Object.freeze(["Unknown Identity request operation.", "Update Orbit Identity to save the whiteboard layout."]);
const SVG = "http://www.w3.org/2000/svg";
const CONNECT = Object.freeze([["parent", "As subtask", "list-tree"], ["blocks", "Finish this first", "arrow-right"], ["related", "Relate", "link"]]);
const EDGE_TITLES = Object.freeze({ parent: "Subtask", blocks: "Prerequisite", related: "Related task" });
const UNBOUNDED_VIEW = Object.freeze({ left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity });

const snap = value => Math.round(value / SNAP_GRID_PX) * SNAP_GRID_PX;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const finite = value => typeof value === "number" && Number.isFinite(value);
const validStamp = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const placeText = place => `${place.x},${place.y}`;
const kitChip = (parent, options) => kitControls().chip(parent, options);

function stampAfter(...values) {
  let ms = Date.now();
  for (const value of values) {
    const parsed = Date.parse(value || "");
    if (Number.isFinite(parsed) && parsed >= ms) ms = parsed + 1;
  }
  return new Date(ms).toISOString();
}

function sameLayoutMap(a, b) {
  if (a.size !== b.size) return false;
  for (const [id, entry] of a) {
    const other = b.get(id);
    if (!other || entry.x !== other.x || entry.y !== other.y || entry.at !== other.at) return false;
  }
  return true;
}

function movedLater(own, known) {
  if (!known || !validStamp(known.at)) return true;
  return validStamp(own.at) && Date.parse(own.at) > Date.parse(known.at);
}

function unsupportedLayoutError(error) {
  if (UNSUPPORTED_LAYOUT_CODES.includes(error?.code) || UNSUPPORTED_LAYOUT_CODES.includes(error?.detail)) return true;
  const message = String(error?.message || "").trim();
  return UNSUPPORTED_LAYOUT_MESSAGES.some(text => message === text || message === t(text) || message.startsWith(`${text.replace(/\.$/, "")}:`));
}

function foldFromSnapshot(stored) {
  const folded = new Map();
  for (const entry of Array.isArray(stored?.model) ? stored.model : []) {
    if (!Array.isArray(entry)) continue;
    const [id, x, y, at] = entry;
    if (typeof id === "string" && id && finite(x) && finite(y) && validStamp(at)) folded.set(id, { x, y, at });
  }
  return folded;
}

function overlaps(place, view) {
  return place.x + CARD.width >= view.left && place.x <= view.right && place.y + CARD.height >= view.top && place.y <= view.bottom;
}

const whiteboardPanel = {
  wbState() {
    if (this.wb) return this.wb;
    this.wb = {
      x: 40, y: 40, zoom: 1, folded: new Map(), pending: new Map(), saved: new Map(), errors: new Map(),
      selected: "", unsupported: false, loading: null, timer: 0, tidyTimer: 0,
      nodes: [], byId: new Map(), edges: [], edgesById: new Map(), cycles: new Set(), snapshot: null,
      cards: new Map(), edgeEls: new Map(), edgesBuilt: false, defsEl: null,
      auto: new Map(), autoKey: "", view: null, rect: null, mergedRead: null,
      frames: new Map(), gesture: null, drag: null, wheel: null, resizeObserver: null,
      layoutLoad: null, snapshotStore: undefined, loadedOnce: false,
    };
    this.wb.folded = foldFromSnapshot(this.wbSnapshotStore()?.read());
    return this.wb;
  },

  wbSnapshotStore() {
    const wb = this.wb;
    if (wb.snapshotStore !== undefined) return wb.snapshotStore;
    const app = this.app || this.plugin?.app;
    try {
      const { viewSnapshot } = require("../../orbit-core/storage/view-snapshot");
      wb.snapshotStore = typeof app?.loadLocalStorage === "function"
        ? viewSnapshot(app, { plugin: "orbit-board", view: LAYOUT_SNAPSHOT_VIEW, version: LAYOUT_SNAPSHOT_VERSION })
        : null;
    } catch { wb.snapshotStore = null; }
    return wb.snapshotStore;
  },

  wbRememberFold() {
    const wb = this.wb;
    wb.snapshotStore?.write([...wb.folded].map(([id, place]) => [id, place.x, place.y, place.at]));
  },

  wbScheduler() {
    const { frameScheduler } = require("../../orbit-core/runtime/frame");
    return frameScheduler(this.board?.ownerDocument?.defaultView || null);
  },

  wbFrame(key, run, { measure = false } = {}) {
    const wb = this.wbState(), scheduler = this.wbScheduler();
    if (measure && !wb.frames.has("measure")) wb.frames.set("measure", scheduler.read(() => { wb.frames.delete("measure"); this.wbMeasure(); }));
    if (wb.frames.has(key)) return;
    wb.frames.set(key, scheduler.write(() => { wb.frames.delete(key); run(); }));
  },

  wbCancelFrame(key) {
    const cancel = this.wb?.frames.get(key);
    if (!cancel) return;
    this.wb.frames.delete(key);
    cancel();
  },

  wbDispose() {
    const wb = this.wb;
    if (!wb) return;
    wb.gesture?.end(null, true, true);
    for (const cancel of [...wb.frames.values()]) cancel();
    wb.frames.clear();
    wb.wheel = null;
    clearTimeout(wb.tidyTimer); wb.tidyTimer = 0;
    wb.resizeObserver?.disconnect?.(); wb.resizeObserver = null;
    wb.layoutLoad?.destroy(); wb.layoutLoad = null; wb.loading = null;
    wb.snapshotStore?.flush?.();
  },

  renderWhiteboard(tasks, snapshot) {
    const wb = this.wbState(), doc = this.board.ownerDocument;
    this.board.classList.remove("is-scroll", "is-list", "is-lanes"); this.board.classList.add("is-whiteboard");
    const nodes = tasks.filter(task => !MENTION_KINDS.includes(task.nativeKind)), byId = new Map(nodes.map(task => [task.id, task]));
    const canReuse = Boolean(wb.viewport && wb.viewport.parentNode === this.board && wb.layer?.parentNode === wb.viewport && wb.svg?.parentNode === wb.layer && this.wbBar?.isConnected);
    const prepared = graph.prepare(snapshot.tasks);
    const edges = prepared.edges().filter(edge => byId.has(edge.from) && byId.has(edge.to)), edgesById = new Map();
    for (const edge of edges) for (const id of [edge.from, edge.to]) (edgesById.get(id) || edgesById.set(id, []).get(id)).push(edge);
    Object.assign(wb, { nodes, byId, snapshot, edges, edgesById, cycles: prepared.cycleKeys(), autoKey: "", cards: canReuse ? wb.cards : new Map() });
    if (!canReuse) this.wbBuild(doc);
    else {
      for (const [id, card] of [...wb.cards]) {
        const task = byId.get(id);
        if (task) this.wbPatchCard(card, task);
        else if (wb.drag?.id !== id) { card.remove(); wb.cards.delete(id); }
      }
      if (wb.selected && !edges.some(edge => edge.key === wb.selected)) wb.selected = "";
    }
    if (!nodes.length) {
      if (!wb.emptyEl || wb.emptyEl.parentNode !== wb.viewport) wb.emptyEl = element(wb.viewport, "p", "orbit-ui-empty orbit-board-empty", "No tasks match these filters. Clear the search or choose All.");
    } else if (wb.emptyEl) {
      wb.emptyEl.remove(); wb.emptyEl = null;
    }
    this.wbNotice();
    this.wbApply();
    if (!canReuse || !wb.loadedOnce) {
      wb.loadedOnce = true;
      void this.wbLoad();
    }
  },

  wbBuild(doc) {
    const wb = this.wb;
    this.wbDispose();
    wb.edgeEls = new Map(); wb.edgesBuilt = false; wb.defsEl = null; wb.remove = null; wb.view = null; wb.rect = null;
    this.board.replaceChildren();
    const bar = this.wbBar || element(this.board, "div", "orbit-board-wb-bar");
    bar.replaceChildren();
    const icon = (name, label, action, key) => {
      const control = kit.iconButton(bar, { icon: name, label: t(label), size: "small", onClick: action });
      control.dataset.focusKey = `wb-${key}`; control.dataset.action = `wb-${key}`;
      return control;
    };
    wb.notice = element(bar, "span", "orbit-board-wb-notice");
    icon("zoom-out", "Zoom out", () => this.wbZoom(wb.zoom / ZOOM_STEP), "zoom-out");
    wb.zoomLabel = element(bar, "span", "orbit-board-wb-zoom");
    icon("zoom-in", "Zoom in", () => this.wbZoom(wb.zoom * ZOOM_STEP), "zoom-in");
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
    wb.emptyEl = null;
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
      wb.tidyTimer = setTimeout(() => {
        wb.tidyTimer = 0;
        delete tidy.dataset.armed;
        if (label) label.textContent = t("Tidy layout");
      }, TIDY_CONFIRM_MS);
      return;
    }
    delete tidy.dataset.armed;
    if (label) label.textContent = t("Tidy layout");
    void this.wbTidy();
  },

  wbPosition(id) {
    const wb = this.wb;
    if (wb.drag?.id === id && wb.drag.moved) return wb.drag;
    return wb.pending.get(id) || wb.folded.get(id) || wb.auto.get(id) || { x: 0, y: 0 };
  },

  wbAutoPlaces() {
    const wb = this.wb, free = [];
    let right = -Infinity, top = Infinity;
    for (const task of wb.nodes) {
      const place = wb.pending.get(task.id) || wb.folded.get(task.id);
      if (!place) { free.push(task); continue; }
      right = Math.max(right, place.x + CARD.width); top = Math.min(top, place.y);
    }
    const placed = Number.isFinite(right);
    const key = JSON.stringify([free.map(task => task.id), placed ? [right, top] : null]);
    if (wb.autoKey === key) return wb.auto;
    const dx = placed ? snap(right + AUTO_PLACE_GAP_PX) : 0, dy = placed ? snap(top) : 0, places = new Map();
    for (const [id, place] of this.wbArrange(free)) places.set(id, { x: place.x + dx, y: place.y + dy });
    wb.autoKey = key; wb.auto = places;
    return places;
  },

  wbArrange(tasks) {
    const stable = [...tasks].sort((a, b) => String(a.values.createdAt || "").localeCompare(String(b.values.createdAt || "")) || a.id.localeCompare(b.id));
    const shown = new Set(stable.map(task => task.id)), prepared = graph.prepare(this.wb?.snapshot?.tasks || stable);
    const edges = prepared.edges().filter(edge => shown.has(edge.from) && shown.has(edge.to));
    const directedIds = new Set(edges.filter(edge => edge.kind !== "related").flatMap(edge => [edge.from, edge.to]));
    const relatedEdges = edges.filter(edge => edge.kind === "related");
    const relatedIds = new Set(relatedEdges.flatMap(edge => [edge.from, edge.to]));
    const places = new Map(), rowStep = CARD.height + AUTO_PLACE_GAP_PX;
    let cursorY = 0;
    const directed = stable.filter(task => directedIds.has(task.id));
    const layered = prepared.layered(directed.map(task => task.id), CARD);
    const byColumn = new Map();
    for (const task of directed) {
      const place = layered.get(task.id) || { x: 0, y: 0 };
      if (!byColumn.has(place.x)) byColumn.set(place.x, []);
      byColumn.get(place.x).push({ task, rawY: place.y });
    }
    for (const [x, entries] of byColumn) {
      entries.sort((a, b) => a.rawY - b.rawY);
      entries.forEach(({ task }, row) => places.set(task.id, { x: snap(x), y: snap(row * (CARD.height + LAYER_GAP_Y_PX)) }));
      cursorY = Math.max(cursorY, entries.length * (CARD.height + LAYER_GAP_Y_PX) - LAYER_GAP_Y_PX + AUTO_PLACE_GAP_PX);
    }
    const rows = (ids, columns) => {
      for (let start = 0; start < ids.length; start += columns) {
        const y = snap(cursorY);
        ids.slice(start, start + columns).forEach((id, column) => places.set(id, { x: snap(column * (CARD.width + AUTO_PLACE_GAP_PX)), y }));
        cursorY = y + rowStep;
      }
    };
    const relatedOnly = stable.filter(task => !directedIds.has(task.id) && relatedIds.has(task.id));
    const order = new Map(relatedOnly.map((task, index) => [task.id, index])), neighbours = new Map(relatedOnly.map(task => [task.id, []]));
    for (const edge of relatedEdges) if (neighbours.has(edge.from) && neighbours.has(edge.to)) { neighbours.get(edge.from).push(edge.to); neighbours.get(edge.to).push(edge.from); }
    const seen = new Set();
    for (const seed of relatedOnly) {
      if (seen.has(seed.id)) continue;
      const component = [], queue = [seed.id];
      seen.add(seed.id);
      while (queue.length) {
        const current = queue.shift();
        component.push(current);
        for (const next of neighbours.get(current)) if (!seen.has(next)) { seen.add(next); queue.push(next); }
      }
      component.sort((a, b) => order.get(a) - order.get(b));
      rows(component, Math.min(AUTO_PLACE_COLUMNS, component.length));
    }
    const loose = stable.filter(task => !directedIds.has(task.id) && !relatedIds.has(task.id)).map(task => task.id);
    if (loose.length) rows(loose, Math.max(1, Math.min(AUTO_PLACE_COLUMNS, Math.ceil(Math.sqrt(loose.length)))));
    return places;
  },

  wbLayoutLoad() {
    const wb = this.wbState();
    if (!wb.layoutLoad) {
      const { createLoadState } = require("../../orbit-core/ui/load-state");
      const load = createLoadState({ onChange: snapshot => { if (wb.layoutLoad === load) this.wbLayoutArrived(snapshot); } });
      wb.layoutLoad = load;
    }
    return wb.layoutLoad;
  },

  async wbLoad() {
    const wb = this.wbState(), api = this.plugin.provider();
    if (!api) return null;
    if (typeof api.request !== "function") { wb.unsupported = true; this.wbNotice(); return null; }
    const settled = this.wbLayoutLoad().request(() => api.request({ operation: "board.layout.get" }), { coalesce: true, quiet: true });
    wb.loading = settled;
    const snapshot = await settled;
    if (wb.loading === settled) wb.loading = null;
    return snapshot;
  },

  wbLayoutArrived(snapshot) {
    const wb = this.wb;
    if (snapshot.phase === "error") {
      if (unsupportedLayoutError(snapshot.error)) wb.unsupported = true;
      else this.plugin.logger?.warn?.("board.layout-read-failed", { error: snapshot.error?.code || snapshot.error?.name || 'Error' });
      this.wbNotice();
      return;
    }
    if (!snapshot.value || snapshot.value === wb.mergedRead) return;
    wb.mergedRead = snapshot.value;
    wb.unsupported = false;
    const folded = new Map();
    for (const node of Array.isArray(snapshot.value.nodes) ? snapshot.value.nodes : []) {
      if (typeof node?.id === "string" && finite(node.x) && finite(node.y)) folded.set(node.id, { x: node.x, y: node.y, at: String(node.at || "") });
    }
    for (const [id, own] of [...wb.saved]) {
      if (movedLater(own, folded.get(id))) folded.set(id, own);
      else wb.saved.delete(id);
    }
    const changed = !sameLayoutMap(folded, wb.folded);
    wb.folded = folded;
    this.wbNotice();
    if (!changed) return;
    this.wbRememberFold();
    if (wb.viewport?.isConnected) this.wbApply();
  },

  wbNotice() {
    const wb = this.wb;
    if (!wb?.notice) return;
    const text = wb.unsupported ? t("The layout is not saved: update Orbit Identity to share it.") : "";
    if (wb.notice.textContent !== text) wb.notice.textContent = text;
    wb.notice.hidden = !wb.unsupported;
  },

  wbMove(id, x, y) {
    const wb = this.wbState();
    const at = stampAfter(wb.folded.get(id)?.at, wb.pending.get(id)?.at);
    wb.pending.set(id, { id, x: snap(x), y: snap(y), at });
    clearTimeout(wb.timer);
    wb.timer = setTimeout(() => { void this.wbSave(); }, LAYOUT_SAVE_DELAY_MS);
    if (wb.viewport?.isConnected) this.wbApply();
  },

  async wbSave() {
    const wb = this.wb;
    clearTimeout(wb?.timer);
    if (!wb) return false;
    const nodes = [...wb.pending.values()].filter(node => validStamp(node.at) && finite(node.x) && finite(node.y)).sort((a, b) => a.id.localeCompare(b.id));
    if (!nodes.length || wb.unsupported) { this.wbNotice(); return false; }
    const api = this.plugin.provider();
    if (typeof api?.request !== "function") { wb.unsupported = Boolean(api); this.wbNotice(); return false; }
    try {
      await api.request({ operation: "board.layout.set", nodes });
      for (const node of nodes) {
        if (wb.pending.get(node.id) === node) wb.pending.delete(node.id);
        const place = { x: node.x, y: node.y, at: node.at };
        wb.saved.set(node.id, place);
        if (movedLater(place, wb.folded.get(node.id))) wb.folded.set(node.id, place);
      }
      this.wbRememberFold();
      return true;
    } catch (error) {
      if (unsupportedLayoutError(error)) wb.unsupported = true;
      else {
        this.plugin.logger?.warn?.("board.layout-write-failed", { nodes: nodes.length, error: error?.name || 'Error' });
        this.showStatus?.(t("{field}: {value}", { field: t("Save layout"), value: errorText(error) }));
      }
      this.wbNotice();
      return false;
    }
  },

  async wbTidy() {
    const wb = this.wb, places = this.wbArrange(wb.nodes);
    const at = stampAfter(...wb.nodes.map(task => wb.folded.get(task.id)?.at), ...wb.nodes.map(task => wb.pending.get(task.id)?.at));
    for (const task of wb.nodes) { const place = places.get(task.id); if (place) wb.pending.set(task.id, { id: task.id, x: place.x, y: place.y, at }); }
    this.wbApply();
    await this.wbSave();
  },

  wbMeasure() {
    const wb = this.wb, box = wb?.viewport?.getBoundingClientRect?.();
    if (box && box.width > 0 && box.height > 0) wb.rect = { left: box.left, top: box.top, width: box.width, height: box.height };
    else if (!wb.rect) wb.rect = { left: box?.left || 0, top: box?.top || 0, width: FALLBACK_VIEWPORT_WIDTH_PX, height: FALLBACK_VIEWPORT_HEIGHT_PX };
    return wb.rect;
  },

  wbZoom(zoom, cx, cy) {
    const wb = this.wb, rect = wb.rect || this.wbMeasure();
    const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM), px = cx ?? rect.width / 2, py = cy ?? rect.height / 2;
    wb.x = px - (px - wb.x) * next / wb.zoom; wb.y = py - (py - wb.y) * next / wb.zoom; wb.zoom = next;
    this.wbCamera();
  },

  wbFit() {
    const wb = this.wb, rect = this.wbMeasure();
    if (!wb.nodes.length || !rect.width) return;
    this.wbAutoPlaces();
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const task of wb.nodes) {
      const place = this.wbPosition(task.id);
      left = Math.min(left, place.x); top = Math.min(top, place.y);
      right = Math.max(right, place.x + CARD.width); bottom = Math.max(bottom, place.y + CARD.height);
    }
    wb.zoom = clamp(Math.min((rect.width - FIT_PADDING_PX) / (right - left), (rect.height - FIT_PADDING_PX) / (bottom - top)), MIN_ZOOM, MAX_ZOOM);
    wb.x = (rect.width - (right - left) * wb.zoom) / 2 - left * wb.zoom; wb.y = (rect.height - (bottom - top) * wb.zoom) / 2 - top * wb.zoom;
    this.wbApply();
  },

  wbApply() {
    const wb = this.wb;
    if (!wb?.layer) return;
    this.wbMeasure();
    this.wbAutoPlaces();
    this.wbWriteCamera();
    this.wbCull();
  },

  wbWriteCamera() {
    const wb = this.wb, transform = `translate(${wb.x}px, ${wb.y}px) scale(${wb.zoom})`, zoomText = `${Math.round(wb.zoom * 100)}%`;
    if (wb.layer.style.transform !== transform) wb.layer.style.transform = transform;
    if (wb.zoomLabel && wb.zoomLabel.textContent !== zoomText) wb.zoomLabel.textContent = zoomText;
  },

  wbCamera() {
    const wb = this.wb;
    if (!wb?.layer) return;
    const wheel = wb.wheel;
    wb.wheel = null;
    if (wheel) {
      wb.x -= wheel.dx; wb.y -= wheel.dy;
      if (wheel.zoom !== 1) {
        const rect = wb.rect || this.wbMeasure();
        const next = clamp(wb.zoom * wheel.zoom, MIN_ZOOM, MAX_ZOOM), px = wheel.clientX - rect.left, py = wheel.clientY - rect.top;
        wb.x = px - (px - wb.x) * next / wb.zoom; wb.y = py - (py - wb.y) * next / wb.zoom; wb.zoom = next;
      }
    }
    this.wbWriteCamera();
    if (this.wbCovered()) this.wbPlaceRemove();
    else this.wbCull();
  },

  wbVisible(slackPx) {
    const wb = this.wb, rect = wb.rect || this.wbMeasure(), margin = slackPx / wb.zoom;
    return { left: -wb.x / wb.zoom - margin, top: -wb.y / wb.zoom - margin, right: (rect.width - wb.x) / wb.zoom + margin, bottom: (rect.height - wb.y) / wb.zoom + margin };
  },

  wbCovered() {
    const view = this.wb.view;
    if (!view) return false;
    const needed = this.wbVisible(CULL_MARGIN_PX / 2);
    return needed.left >= view.left && needed.top >= view.top && needed.right <= view.right && needed.bottom <= view.bottom;
  },

  wbCull() {
    const wb = this.wb, view = wb.view = this.wbVisible(CULL_MARGIN_PX);
    const active = this.board?.ownerDocument?.activeElement, focused = active?.closest?.(".orbit-board-wb-card")?.dataset?.taskId || "";
    const kept = id => id === wb.drag?.id || id === focused;
    for (const task of wb.nodes) {
      const place = this.wbPosition(task.id), card = wb.cards.get(task.id);
      if (!overlaps(place, view) && !kept(task.id)) {
        if (card) { card.remove(); wb.cards.delete(task.id); }
        continue;
      }
      this.wbPlaceCard(card || this.wbCard(task), place);
    }
    this.wbEdges();
  },

  wbPlaceCard(card, place) {
    const text = placeText(place);
    if (card._wbPlace === text) return;
    card._wbPlace = text;
    card.style.transform = `translate(${place.x}px, ${place.y}px)`;
  },

  wbCardSig(task) {
    const wb = this.wb, value = task.values, status = statusChip(task), people = assigneesOf(task), labels = memberLabelMap(wb?.snapshot);
    return JSON.stringify([
      plainTitleOf(task), value.status || "", status.text, status.tone, value.due ? [dueLabel(value.due), isOverdue(value)] : null,
      people, people.map(login => labels.get(login) || ""), wb?.errors?.get(task.id) || "", language(),
    ]);
  },

  wbPatchCard(card, task) {
    const wb = this.wb, sig = this.wbCardSig(task);
    card._wbTask = task;
    if (card.dataset.wbSig === sig) return;
    card.dataset.wbSig = sig;
    const value = task.values, error = wb.errors.get(task.id) || "", status = statusChip(task);
    card.dataset.status = value.status || "";
    card.classList.toggle("has-error", Boolean(error));
    card.replaceChildren();
    element(card, "div", "orbit-board-wb-title").textContent = plainTitleOf(task);
    const meta = element(card, "div", "orbit-board-wb-meta");
    kitChip(meta, { text: status.text, tone: status.tone, size: "s" });
    if (value.due) kitChip(meta, { text: dueLabel(value.due), tone: isOverdue(value) ? "red" : "gray", size: "s" }).classList.add("orbit-board-due");
    if (assigneesOf(task).length) this.renderPeople(meta, assigneesOf(task), wb.snapshot, { max: 3 });
    if (error) { const line = element(card, "p", "orbit-board-wb-error"); line.textContent = error; line.title = error; line.setAttribute("role", "alert"); }
    const handle = element(card, "span", "orbit-board-wb-handle");
    handle.setAttribute("aria-label", t("Drag to another card to connect them"));
  },

  wbCard(task) {
    const wb = this.wb;
    const card = element(wb.layer, "article", "orbit-board-wb-card orbit-ui-card");
    card.dataset.taskId = task.id; card.dataset.focusKey = `${task.id}-wb`; card.tabIndex = 0;
    this.wbPatchCard(card, task);
    wb.cards.set(task.id, card);
    return card;
  },

  wbBeginGesture(doc, pointerId, { move, finish }) {
    const wb = this.wbState();
    wb.gesture?.end(null, true);
    const gesture = { done: false };
    const matches = event => event?.pointerId === undefined || pointerId === undefined || event.pointerId === pointerId;
    const onMove = event => {
      if (!matches(event)) return;
      if (event.buttons === 0) { gesture.end(null, false); return; }
      move(event);
    };
    const onUp = event => { if (matches(event)) gesture.end(event, false); };
    const onCancel = event => { if (matches(event)) gesture.end(event, true); };
    gesture.end = (event, cancelled, disposing = false) => {
      if (gesture.done) return;
      gesture.done = true;
      doc.removeEventListener("pointermove", onMove); doc.removeEventListener("pointerup", onUp); doc.removeEventListener("pointercancel", onCancel);
      if (wb.gesture === gesture) wb.gesture = null;
      finish(event, cancelled, disposing);
    };
    doc.addEventListener("pointermove", onMove); doc.addEventListener("pointerup", onUp); doc.addEventListener("pointercancel", onCancel);
    wb.gesture = gesture;
    return gesture;
  },

  wbMoveDrag(event, card, task) {
    const wb = this.wb, id = task.id, start = { ...this.wbPosition(id) }, from = { x: event.clientX, y: event.clientY };
    const doc = (card || wb.viewport).ownerDocument, drag = { id, x: start.x, y: start.y, moved: false };
    card?.setPointerCapture?.(event.pointerId);
    this.wbBeginGesture(doc, event.pointerId, {
      move: next => {
        const dx = (next.clientX - from.x) / wb.zoom, dy = (next.clientY - from.y) / wb.zoom;
        if (!drag.moved && Math.hypot(dx, dy) < MOVE_THRESHOLD_PX) return;
        if (!drag.moved) { drag.moved = true; wb.drag = drag; this.plugin.holdDrag(this, "whiteboard"); }
        drag.x = start.x + dx; drag.y = start.y + dy;
        this.wbFrame("move", () => this.wbDrawDrag());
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

  wbDrawDrag() {
    const wb = this.wb, drag = wb?.drag;
    if (!drag?.moved || !wb.layer) return;
    const task = wb.byId.get(drag.id), card = wb.cards.get(drag.id) || (task ? this.wbCard(task) : null);
    if (card) { card.classList.add("is-moving"); this.wbPlaceCard(card, drag); }
    this.wbEdges(drag.id);
  },

  wbConnectDrag(event, task) {
    const wb = this.wb, doc = wb.viewport.ownerDocument, start = { ...this.wbPosition(task.id) };
    const line = doc.createElementNS?.(SVG, "path");
    if (!line) return;
    line.setAttribute("class", "orbit-board-wb-draft"); wb.svg.appendChild(line);
    const box = this.wbMeasure();
    const point = next => ({ x: (next.clientX - box.left - wb.x) / wb.zoom, y: (next.clientY - box.top - wb.y) / wb.zoom });
    let latest = event;
    this.plugin.holdDrag(this, "whiteboard");
    this.wbBeginGesture(doc, event.pointerId, {
      move: next => {
        latest = next;
        this.wbFrame("connect", () => {
          if (!line.parentNode) return;
          const p = point(latest);
          line.setAttribute("d", `M ${start.x + CARD.width} ${start.y + CARD.height / 2} L ${p.x} ${p.y}`);
        });
      },
      finish: (end, cancelled) => {
        this.wbCancelFrame("connect");
        line.remove();
        this.plugin.releaseDrag("whiteboard");
        if (cancelled || !end) return;
        const target = doc.elementFromPoint?.(end.clientX, end.clientY)?.closest?.(".orbit-board-wb-card")?.dataset.taskId;
        if (!target || target === task.id || typeof Menu !== "function") return;
        const menu = new Menu();
        for (const [kind, label, glyph] of CONNECT) menu.addItem(item => item.setTitle(t(label)).setIcon(glyph).onClick(() => { void this.connectTasks(kind, task.id, target); }));
        menu.showAtMouseEvent(end);
      },
    });
  },

  async connectTasks(kind, from, to) {
    return this.wbEdit(to, () => addRelation(this.plugin, kind, from, to));
  },

  async wbEdit(cardId, action) {
    const wb = this.wbState();
    try { await action(); wb.errors.delete(cardId); return { ok: true, error: "" }; }
    catch (error) { const text = errorText(error); wb.errors.set(cardId, text); return { ok: false, error: text }; }
    finally {
      const card = wb.cards.get(cardId);
      if (card?._wbTask) this.wbPatchCard(card, card._wbTask);
    }
  },

  wbEnsureEdgeDefs(svg, doc) {
    const wb = this.wb;
    if (wb.defsEl && wb.defsEl.parentNode === svg) return;
    const defs = wb.defsEl = doc.createElementNS(SVG, "defs");
    const marker = doc.createElementNS(SVG, "marker"), tip = doc.createElementNS(SVG, "path");
    for (const [key, value] of Object.entries({ id: `${this.uid}-arrow`, viewBox: "0 0 10 10", refX: "10", refY: "5", markerWidth: "8", markerHeight: "8", orient: "auto-start-reverse" })) marker.setAttribute(key, value);
    tip.setAttribute("d", "M 0 0 L 10 5 L 0 10 z"); tip.setAttribute("class", "orbit-board-wb-tip");
    marker.appendChild(tip); defs.appendChild(marker); svg.insertBefore(defs, svg.firstChild);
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
      hit.setAttribute("class", "orbit-board-wb-hit");
      hit.dataset.edgeKey = edge.key;
      hit.appendChild(title);
      entry = { path, hit, title, edge, cls: "", d: "", marker: "", titleText: "", mid: null };
      wb.edgeEls.set(edge.key, entry);
    } else entry.edge = edge;
    const { path, hit, title } = entry;
    if (path.parentNode !== svg) svg.appendChild(path);
    if (hit.parentNode !== svg) svg.appendChild(hit);
    const bend = Math.max(EDGE_BEND_MIN_PX, Math.abs(x2 - x1) / 2), d = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
    if (entry.d !== d) { entry.d = d; path.setAttribute("d", d); hit.setAttribute("d", d); }
    entry.mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    const cycle = wb.cycles.has(edge.key), selected = wb.selected === edge.key;
    const cls = `orbit-board-wb-edge is-${edge.kind}${cycle ? " is-cycle" : ""}${selected ? " is-selected" : ""}`;
    if (entry.cls !== cls) { entry.cls = cls; path.setAttribute("class", cls); }
    const marker = edge.kind === "blocks" ? `url(#${this.uid}-arrow)` : "";
    if (entry.marker !== marker) {
      entry.marker = marker;
      if (marker) path.setAttribute("marker-end", marker); else path.removeAttribute("marker-end");
    }
    const titleText = cycle ? t("This relation is part of a cycle of subtasks and prerequisites.") : t(EDGE_TITLES[edge.kind]);
    if (entry.titleText !== titleText) { entry.titleText = titleText; title.textContent = titleText; }
    return entry;
  },

  wbDropEdge(key) {
    const wb = this.wb, entry = wb.edgeEls.get(key);
    if (!entry) return;
    entry.path.remove(); entry.hit.remove();
    wb.edgeEls.delete(key);
  },

  wbEdges(onlyId = "") {
    const wb = this.wb, svg = wb.svg, doc = svg?.ownerDocument;
    if (!svg || typeof doc?.createElementNS !== "function") return;
    this.wbEnsureEdgeDefs(svg, doc);
    const view = wb.view || UNBOUNDED_VIEW;
    if (onlyId && wb.edgesBuilt) {
      for (const edge of wb.edgesById.get(onlyId) || []) if (!this.wbSyncEdge(edge, view, doc)) this.wbDropEdge(edge.key);
    } else {
      const keep = new Set();
      for (const edge of wb.edges) if (this.wbSyncEdge(edge, view, doc)) keep.add(edge.key);
      for (const key of [...wb.edgeEls.keys()]) if (!keep.has(key)) this.wbDropEdge(key);
      wb.edgesBuilt = true;
    }
    this.wbPlaceRemove();
  },

  wbSelectEdge(key) {
    const wb = this.wb;
    wb.selected = wb.selected === key ? "" : key;
    for (const entry of wb.edgeEls.values()) {
      const cls = `${entry.cls.replace(" is-selected", "")}${entry.edge.key === wb.selected ? " is-selected" : ""}`;
      if (entry.cls !== cls) { entry.cls = cls; entry.path.setAttribute("class", cls); }
    }
    this.wbPlaceRemove();
  },

  wbPlaceRemove() {
    const wb = this.wb, entry = wb.selected ? wb.edgeEls.get(wb.selected) : null;
    if (!entry?.mid || !wb.overlay) {
      if (wb.remove) wb.remove.hidden = true;
      return;
    }
    if (!wb.remove || wb.remove.parentNode !== wb.overlay) {
      const { actionBar } = kitControls();
      const bar = actionBar(wb.overlay, { reveal: "always", float: true, label: t("Selected relation"), actions: [{ icon: "x", label: t("Remove relation"), action: "remove-relation", onClick: () => {
        const edge = wb.edges.find(item => item.key === wb.selected);
        if (edge) void this.wbRemoveEdge(edge);
      } }] });
      wb.remove = bar.el;
      wb.remove.classList.add("orbit-board-wb-remove");
    }
    wb.remove.hidden = false;
    wb.remove.dataset.edgeKey = wb.selected;
    const transform = `translate(${wb.x + entry.mid.x * wb.zoom}px, ${wb.y + entry.mid.y * wb.zoom}px) translate(-50%, -50%)`;
    if (wb.remove.style.transform !== transform) wb.remove.style.transform = transform;
  },

  async wbRemoveEdge(edge) {
    this.wb.selected = "";
    this.wbPlaceRemove();
    return this.wbEdit(edge.to, () => removeRelation(this.plugin, edge.kind, edge.from, edge.to));
  },

  wbOpenCard(card) {
    const id = card?._wbTask?.id || card?.dataset?.taskId;
    if (id) void this.plugin.run("Open details", () => this.plugin.openTask(id), null, this);
  },

  wbEvents(viewport, layer) {
    const wb = this.wb;
    layer.addEventListener("pointerdown", event => {
      const card = event.target?.closest?.(".orbit-board-wb-card");
      if (!card || event.button !== 0 || !card._wbTask) return;
      event.stopPropagation();
      if (event.target.classList?.contains("orbit-board-wb-handle")) this.wbConnectDrag(event, card._wbTask);
      else this.wbMoveDrag(event, card, card._wbTask);
    });
    layer.addEventListener("dblclick", event => this.wbOpenCard(event.target?.closest?.(".orbit-board-wb-card")));
    layer.addEventListener("keydown", event => {
      if (event.key === 'Enter' && event.target?.classList?.contains("orbit-board-wb-card")) { event.preventDefault(); this.wbOpenCard(event.target); }
    });
    wb.svg.addEventListener("pointerdown", event => {
      const key = event.target?.dataset?.edgeKey;
      if (!key || event.button !== 0) return;
      event.stopPropagation();
      this.wbSelectEdge(key);
      viewport.focus?.({ preventScroll: true });
    });
    wb.overlay.addEventListener("pointerdown", event => { if (event.target?.closest?.(".orbit-board-wb-remove")) event.stopPropagation(); });
    viewport.addEventListener("pointerdown", event => {
      if (event.button !== 0 || event.target?.closest?.(".orbit-board-wb-remove, .orbit-board-wb-card, .orbit-board-wb-hit")) return;
      if (wb.selected) this.wbSelectEdge("");
      const startX = wb.x, startY = wb.y, from = { x: event.clientX - wb.x, y: event.clientY - wb.y };
      let moved = false;
      viewport.setPointerCapture?.(event.pointerId);
      viewport.classList.add("is-panning");
      this.wbBeginGesture(viewport.ownerDocument, event.pointerId, {
        move: next => {
          const x = next.clientX - from.x, y = next.clientY - from.y;
          if (!moved && Math.hypot(x - startX, y - startY) < PAN_THRESHOLD_PX) return;
          if (!moved) { moved = true; this.plugin.holdDrag(this, "whiteboard"); }
          wb.x = x; wb.y = y;
          this.wbFrame("camera", () => this.wbCamera());
        },
        finish: (end, cancelled, disposing) => {
          viewport.classList.remove("is-panning");
          if (!moved) return;
          this.plugin.releaseDrag("whiteboard");
          if (cancelled) { wb.x = startX; wb.y = startY; }
          if (!disposing) this.wbFrame("camera", () => this.wbCamera());
        },
      });
    });
    viewport.addEventListener("wheel", event => {
      event.preventDefault();
      const wheel = wb.wheel ||= { dx: 0, dy: 0, zoom: 1, clientX: 0, clientY: 0 };
      if (event.ctrlKey || event.metaKey) {
        wheel.zoom *= Math.exp(-event.deltaY * WHEEL_ZOOM_RATE);
        wheel.clientX = event.clientX; wheel.clientY = event.clientY;
      } else {
        wheel.dx += event.deltaX || 0; wheel.dy += event.deltaY || 0;
      }
      this.wbFrame("camera", () => this.wbCamera(), { measure: wheel.zoom !== 1 });
    }, { passive: false });
    viewport.addEventListener("keydown", event => {
      if (!['Delete', 'Backspace'].includes(event.key) || !wb.selected) return;
      const edge = wb.edges.find(item => item.key === wb.selected);
      if (!edge) return;
      event.preventDefault(); void this.wbRemoveEdge(edge);
    });
  },
};

module.exports = {
  whiteboardPanel, CARD, stampAfter, sameLayoutMap, unsupportedLayoutError,
  SNAP_GRID_PX, CULL_MARGIN_PX, MIN_ZOOM, MAX_ZOOM, ZOOM_STEP, WHEEL_ZOOM_RATE, LAYOUT_SAVE_DELAY_MS, TIDY_CONFIRM_MS,
  AUTO_PLACE_GAP_PX, AUTO_PLACE_COLUMNS, LAYER_GAP_Y_PX, MOVE_THRESHOLD_PX, PAN_THRESHOLD_PX, FIT_PADDING_PX, EDGE_BEND_MIN_PX,
  FALLBACK_VIEWPORT_WIDTH_PX, FALLBACK_VIEWPORT_HEIGHT_PX, LAYOUT_SNAPSHOT_VERSION, LAYOUT_SNAPSHOT_VIEW,
};
