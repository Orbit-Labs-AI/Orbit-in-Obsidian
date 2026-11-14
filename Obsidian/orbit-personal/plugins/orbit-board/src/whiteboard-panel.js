"use strict";

// The whiteboard layout of the Tasks tab: OrbitBoardView methods applied by plugin.js. The tasks the tab shows (its
// filters apply) are cards on a plane that pans and zooms; their parents, prerequisites and related tasks are the edges
// of one SVG overlay. Only cards near the visible area are in the DOM. Dragging a card moves it on an 8 px grid; dragging
// from a card's handle to another card connects them, and a small menu asks which relation. Every edge edit is a task
// write (ui.js addRelation / removeRelation). Positions come from the record service (workspace.boardLayout() folds the
// files of the person's devices; setBoardLayout() writes this device's moves), saved five seconds after the last move and
// when the view closes. Tasks without a position take automatic places in free space, to the right of the placed cards
// (wbAutoPlaces), which are saved only when the person moves the task or chooses Tidy layout.
const { Menu } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../../../orbit-core/runtime/schedule");
const graph = require("../../../core/task-graph");
const { statusChip } = require("../../../../orbit-core/ui/pickers");
const { element, dueLabel, isOverdue, addRelation, removeRelation, errorText, plainTitleOf } = require("./ui");

const CARD = { width: 240, height: 96 }, GRID = 8, MARGIN = 240, MIN_ZOOM = 0.25, MAX_ZOOM = 2, SAVE_DELAY = 5000, GAP = 32, COLUMNS = 8;
const SVG = "http://www.w3.org/2000/svg";
// The relations a connection can make, in the menu's order: the target becomes a subtask, waits for the source, or is
// related to it.
const CONNECT = [["parent", "As subtask", "list-tree"], ["blocks", "Finish this first", "arrow-right"], ["related", "Relate", "link"]];
const snap = value => Math.round(value / GRID) * GRID;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const finite = value => typeof value === "number" && Number.isFinite(value);

function layoutSignature(map) {
  return JSON.stringify([...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([id, n]) => [id, n.x, n.y, String(n.at || "")]));
}

function nextStamp(wb, ids = []) {
  let maxMs = wb.lastAt || 0;
  for (const id of ids) {
    for (const map of [wb.pending, wb.folded]) {
      const ms = Date.parse(map?.get(id)?.at || "");
      if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
    }
  }
  const nextMs = Math.max(Date.now(), maxMs + 1);
  wb.lastAt = nextMs;
  return new Date(nextMs).toISOString();
}

function cardHeightOf(wb, id) {
  const h = Number(wb?.cards?.get(id)?.offsetHeight || 0);
  return h > CARD.height ? Math.ceil(h) : CARD.height;
}

const whiteboardPanel = {
  // The view's whiteboard state outlives redraws: pan and zoom, the stored positions (`folded`), this device's moves not
  // saved yet (`pending`), refusals shown on cards.
  wbState() {
    return this.wb ||= {
      x: 40, y: 40, zoom: 1, folded: new Map(), foldedSig: "", pending: new Map(), errors: new Map(),
      selected: "", loading: null, timer: 0, tidyTimer: 0, edgeNodes: new Map(), cards: new Map(),
      defsReady: false, loadedOnce: false, seenLayoutRev: null, lastAt: 0, eventsViewport: null,
      emptyEl: null, fallbackBar: null, remove: null, removeKey: "", frames: new Set(), activeCleanup: null,
    };
  },

  wbCleanup() {
    const wb = this.wb;
    if (!wb) return;
    clearTimeout(wb.timer); wb.timer = 0;
    clearTimeout(wb.tidyTimer); wb.tidyTimer = 0;
    for (const scheduled of wb.frames || []) scheduled.cancel?.();
    wb.frames?.clear();
    wb.activeCleanup?.();
    wb.activeCleanup = null;
    if (String(this.plugin?.dragged || "").startsWith("whiteboard")) this.plugin.dragged = null;
    wb.edgeNodes?.clear();
    wb.remove?.remove(); wb.remove = null; wb.removeKey = "";
    wb.defsReady = false;
  },

  wbCardSignature(task, error = "") {
    const v = task.values;
    return JSON.stringify([v.title, v.status, v.archived, v.due, isOverdue(v), error || ""]);
  },

  renderWhiteboard(tasks, snapshot, revisions = null) {
    const wb = this.wbState(), doc = this.board.ownerDocument;
    this.board.classList.remove("is-scroll", "is-list", "is-lanes"); this.board.classList.add("is-whiteboard");
    const nodes = tasks;
    const reuse = Boolean(wb.viewport?.isConnected && wb.viewport.parentNode === this.board);
    Object.assign(wb, {
      nodes, byId: new Map(nodes.map(task => [task.id, task])), snapshot, auto: new Map(), autoKey: "",
      edges: graph.edgesOf(nodes), cycles: graph.cycleKeys(snapshot.tasks),
    });
    // The whiteboard's controls live in the header's second row (view-options.js), where the progress is otherwise.
    const bar = this.wbBar || (reuse && wb.fallbackBar?.isConnected ? wb.fallbackBar : (wb.fallbackBar = element(this.board, "div", "orbit-board-wb-bar")));
    const lang = language();
    if (!bar.childElementCount || bar.dataset.lang !== lang || !wb.zoomLabel?.isConnected) {
      bar.replaceChildren();
      bar.dataset.lang = lang;
      const icon = (name, label, action, key) => {
        const control = kit.iconButton(bar, { icon: name, label: t(label), size: "small", onClick: action });
        control.dataset.focusKey = `wb-${key}`;
        return control;
      };
      icon("zoom-out", "Zoom out", () => this.wbZoom(wb.zoom / 1.25), "zoom-out");
      wb.zoomLabel = element(bar, "span", "orbit-board-wb-zoom");
      icon("zoom-in", "Zoom in", () => this.wbZoom(wb.zoom * 1.25), "zoom-in");
      kit.button(bar, { label: t("Fit to window"), icon: "scan", variant: "quiet", size: "small", onClick: () => this.wbFit() }).dataset.focusKey = "wb-fit";
      // Tidy layout asks once: the first press arms it, a second within a few seconds writes the automatic positions.
      const tidy = kit.button(bar, { label: t("Tidy layout"), icon: "layout-grid", variant: "quiet", size: "small", onClick: () => {
        const label = tidy.querySelector(".orbit-ui-btn-label");
        if (!wb.armed) {
          wb.armed = true;
          if (label) label.textContent = t("Press again to arrange every task shown");
          clearTimeout(wb.tidyTimer);
          wb.tidyTimer = setTimeout(() => { wb.armed = false; if (tidy.isConnected && label) label.textContent = t("Tidy layout"); }, 4000);
          return;
        }
        wb.armed = false;
        clearTimeout(wb.tidyTimer); wb.tidyTimer = 0;
        if (label) label.textContent = t("Tidy layout");
        void this.wbTidy();
      } });
      tidy.dataset.focusKey = "wb-tidy";
    }
    if (!reuse) {
      wb.cards = new Map();
      wb.edgeNodes = new Map();
      wb.defsReady = false;
      wb.remove = null; wb.removeKey = "";
      wb.emptyEl = null;
      const viewport = wb.viewport = element(this.board, "div", "orbit-board-wb-viewport");
      viewport.tabIndex = 0; viewport.setAttribute("role", "application"); viewport.setAttribute("aria-label", t("Whiteboard"));
      const layer = wb.layer = element(viewport, "div", "orbit-board-wb-layer");
      const svg = wb.svg = doc.createElementNS?.(SVG, "svg") || element(layer, "div");
      svg.setAttribute("class", "orbit-board-wb-edges");
      if (svg.parentNode !== layer) layer.appendChild(svg);
      this.wbEvents(viewport);
    } else {
      const wanted = new Map(nodes.map(task => [task.id, task]));
      for (const [id, card] of wb.cards) {
        const task = wanted.get(id);
        if (!task) {
          if (!card.classList.contains("is-moving")) { card.remove(); wb.cards.delete(id); }
          continue;
        }
        const sig = this.wbCardSignature(task, wb.errors.get(id) || "");
        if (card.dataset.sig !== sig && !card.classList.contains("is-moving")) {
          card.remove();
          wb.cards.delete(id);
        }
      }
      if (wb.eventsViewport !== wb.viewport) this.wbEvents(wb.viewport);
    }
    if (!nodes.length) {
      if (!wb.emptyEl || !wb.emptyEl.isConnected) {
        wb.emptyEl = element(wb.viewport, "p", "orbit-ui-empty orbit-board-empty", "No tasks match these filters. Clear the search or the filters.");
      }
    } else if (wb.emptyEl) {
      wb.emptyEl.remove();
      wb.emptyEl = null;
    }
    this.wbApply();
    const layoutRev = revisions?.boardLayout ?? null;
    if (!wb.loadedOnce || (layoutRev !== null && layoutRev !== wb.seenLayoutRev)) {
      wb.loadedOnce = true;
      wb.seenLayoutRev = layoutRev;
      void this.wbLoad();
    }
  },

  // Where a task sits: this device's unsaved move, else the stored position, else its automatic place (wbAutoPlaces,
  // kept current by wbApply).
  wbPosition(id) {
    const wb = this.wb;
    return wb.pending.get(id) || wb.folded.get(id) || wb.auto.get(id) || { x: 0, y: 0 };
  },

  // The places of the shown tasks without a position: arranged on their own (wbArrange) and set to the right of the
  // placed cards, top-aligned with them, so none covers a placed card. Computed again only when the shown tasks or the
  // placed cards' extent change; nothing is written.
  wbAutoPlaces() {
    const wb = this.wb, placed = [], free = [];
    for (const task of wb.nodes) (wb.pending.has(task.id) || wb.folded.has(task.id) ? placed : free).push(task);
    const boxes = placed.map(task => wb.pending.get(task.id) || wb.folded.get(task.id));
    const right = boxes.length ? Math.max(...boxes.map(place => place.x + CARD.width)) : 0, top = boxes.length ? Math.min(...boxes.map(place => place.y)) : 0;
    const heights = free.map(task => cardHeightOf(wb, task.id));
    const key = JSON.stringify([free.map(task => task.id), heights, boxes.length ? [right, top] : null]);
    if (wb.autoKey === key) return wb.auto;
    const dx = boxes.length ? snap(right + GAP) : 0, dy = boxes.length ? snap(top) : 0, places = new Map();
    for (const [id, place] of this.wbArrange(free)) places.set(id, { x: place.x + dx, y: place.y + dy });
    wb.autoKey = key; wb.auto = places;
    return places;
  },

  // An arrangement of `tasks` from (0, 0), in a stable order (when each was created, then its ID): parent/blocking chains
  // take layered columns reflowed for measured card heights, pure `related` components group beneath them, and remaining
  // unlinked tasks form a grid below (`S4-11`).
  wbArrange(tasks) {
    const wb = this.wbState();
    const stable = [...tasks].sort((a, b) => String(a.values.createdAt || "").localeCompare(String(b.values.createdAt || "")) || a.id.localeCompare(b.id));
    const edges = graph.edgesOf(stable);
    const directedIds = new Set(edges.filter(edge => edge.kind !== "related").flatMap(edge => [edge.from, edge.to]));
    const places = graph.layered(wb.snapshot?.tasks || tasks, stable.filter(task => directedIds.has(task.id)).map(task => task.id), CARD);
    // Reflow columns so taller cards never overlap cards beneath them.
    const byCol = new Map();
    for (const [id, place] of places) {
      const col = byCol.get(place.x) || [];
      col.push({ id, x: place.x, y: place.y });
      byCol.set(place.x, col);
    }
    let below = 0;
    for (const col of byCol.values()) {
      col.sort((a, b) => a.y - b.y);
      let cursorY = 0;
      for (const item of col) {
        const y = snap(Math.max(item.y, cursorY));
        places.set(item.id, { x: item.x, y });
        const bottom = y + cardHeightOf(wb, item.id) + GAP;
        cursorY = bottom;
        below = Math.max(below, bottom);
      }
    }
    // Group remaining tasks that participate in `related` edges into connected components (`S4-11`).
    const relatedAdj = new Map();
    for (const edge of edges) {
      if (edge.kind !== "related") continue;
      if (!places.has(edge.from)) {
        const s = relatedAdj.get(edge.from) || new Set();
        if (!places.has(edge.to)) s.add(edge.to);
        relatedAdj.set(edge.from, s);
      }
      if (!places.has(edge.to)) {
        const s = relatedAdj.get(edge.to) || new Set();
        if (!places.has(edge.from)) s.add(edge.from);
        relatedAdj.set(edge.to, s);
      }
    }
    const orderIdx = new Map(stable.map((task, idx) => [task.id, idx]));
    const visited = new Set();
    const components = [];
    for (const task of stable) {
      if (places.has(task.id) || !relatedAdj.has(task.id) || visited.has(task.id)) continue;
      const comp = [];
      const queue = [task.id];
      visited.add(task.id);
      while (queue.length) {
        const id = queue.shift();
        comp.push(id);
        for (const peer of relatedAdj.get(id) || []) {
          if (!visited.has(peer)) { visited.add(peer); queue.push(peer); }
        }
      }
      comp.sort((a, b) => (orderIdx.get(a) ?? 0) - (orderIdx.get(b) ?? 0));
      components.push(comp);
    }
    let rowY = snap(below);
    for (const comp of components) {
      const cols = Math.max(1, Math.min(COLUMNS, comp.length));
      for (let start = 0; start < comp.length; start += cols) {
        const slice = comp.slice(start, start + cols);
        let rowH = CARD.height;
        slice.forEach((id, colIdx) => {
          places.set(id, { x: snap(colIdx * (CARD.width + GAP)), y: rowY });
          rowH = Math.max(rowH, cardHeightOf(wb, id));
        });
        rowY = snap(rowY + rowH + GAP);
      }
    }
    const loose = stable.filter(task => !places.has(task.id));
    if (loose.length) {
      const columns = Math.max(1, Math.min(COLUMNS, Math.ceil(Math.sqrt(loose.length))));
      for (let start = 0; start < loose.length; start += columns) {
        const slice = loose.slice(start, start + columns);
        let rowH = CARD.height;
        slice.forEach((task, colIdx) => {
          places.set(task.id, { x: snap(colIdx * (CARD.width + GAP)), y: rowY });
          rowH = Math.max(rowH, cardHeightOf(wb, task.id));
        });
        rowY = snap(rowY + rowH + GAP);
      }
    }
    return places;
  },

  // The stored positions: the fold of every device's position file (the record service's workspace.boardLayout()).
  async wbLoad() {
    const wb = this.wbState(), api = this.plugin.provider();
    if (wb.loading || typeof api?.workspace?.boardLayout !== "function") return;
    wb.loading = (async () => {
      try {
        const result = await api.workspace.boardLayout(), folded = new Map();
        for (const node of Array.isArray(result?.nodes) ? result.nodes : []) if (typeof node?.id === "string" && finite(node.x) && finite(node.y)) folded.set(node.id, { x: node.x, y: node.y, at: String(node.at || "") });
        const nextSig = layoutSignature(folded);
        if (nextSig !== wb.foldedSig) {
          wb.folded = folded;
          wb.foldedSig = nextSig;
          if (wb.viewport?.isConnected) this.wbApply();
        }
      } catch (error) {
        this.plugin.logger?.warn?.("board.layout-read-failed", { error: error?.name || 'Error' });
      } finally { wb.loading = null; }
    })();
    return wb.loading;
  },

  // Moves a card: the position snaps to the grid with a monotonic timestamp and is saved five seconds after the last move.
  wbMove(id, x, y) {
    const wb = this.wbState();
    wb.pending.set(id, { id, x: snap(x), y: snap(y), at: nextStamp(wb, [id]) });
    clearTimeout(wb.timer);
    wb.timer = setTimeout(() => { void this.wbSave(); }, SAVE_DELAY);
    if (wb.viewport?.isConnected) this.wbApply();
  },

  // Writes this device's unsaved moves (workspace.setBoardLayout merges them into this device's position file). They
  // stay in memory when the write fails; a later save tries again.
  async wbSave() {
    const wb = this.wb;
    clearTimeout(wb?.timer);
    if (!wb?.pending.size) return false;
    const api = this.plugin.provider(), nodes = [...wb.pending.values()].sort((a, b) => a.id.localeCompare(b.id));
    if (typeof api?.workspace?.setBoardLayout !== "function") return false;
    try {
      await api.workspace.setBoardLayout({ nodes });
      for (const node of nodes) { if (wb.pending.get(node.id) === node) wb.pending.delete(node.id); wb.folded.set(node.id, node); }
      wb.foldedSig = layoutSignature(wb.folded);
      return true;
    } catch (error) {
      this.plugin.logger?.warn?.("board.layout-write-failed", { nodes: nodes.length, error: error?.name || 'Error' });
      this.showStatus?.(t("{field}: {value}", { field: t("Save layout"), value: errorText(error) }));
      return false;
    }
  },

  // Tidy layout: every shown task arranged anew (wbArrange) becomes this device's newest positions.
  async wbTidy() {
    const wb = this.wb, at = nextStamp(wb, wb.nodes.map(task => task.id)), places = this.wbArrange(wb.nodes);
    for (const task of wb.nodes) { const place = places.get(task.id); if (place) wb.pending.set(task.id, { id: task.id, x: place.x, y: place.y, at }); }
    this.wbApply();
    await this.wbSave();
  },

  wbZoom(zoom, cx, cy) {
    const wb = this.wb, box = wb.viewport.getBoundingClientRect?.() || { width: 0, height: 0 };
    const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM), px = cx ?? box.width / 2, py = cy ?? box.height / 2;
    // The point under the pointer (or the centre) stays where it is.
    wb.x = px - (px - wb.x) * next / wb.zoom; wb.y = py - (py - wb.y) * next / wb.zoom; wb.zoom = next;
    this.wbApply();
  },

  wbFit() {
    const wb = this.wb, box = wb.viewport.getBoundingClientRect?.() || { width: 0, height: 0 };
    if (!wb.nodes.length || !box.width) return;
    this.wbAutoPlaces();
    const places = wb.nodes.map(task => ({ ...this.wbPosition(task.id), h: cardHeightOf(wb, task.id) }));
    const left = Math.min(...places.map(p => p.x)), top = Math.min(...places.map(p => p.y));
    const right = Math.max(...places.map(p => p.x + CARD.width)), bottom = Math.max(...places.map(p => p.y + p.h));
    wb.zoom = clamp(Math.min((box.width - 48) / (right - left), (box.height - 48) / (bottom - top)), MIN_ZOOM, MAX_ZOOM);
    wb.x = (box.width - (right - left) * wb.zoom) / 2 - left * wb.zoom; wb.y = (box.height - (bottom - top) * wb.zoom) / 2 - top * wb.zoom;
    this.wbApply();
  },

  // Applies pan and zoom, then draws the cards near the visible area (and removes the others) and the edges.
  wbApply() {
    const wb = this.wb;
    if (!wb?.layer) return;
    this.wbAutoPlaces();
    wb.layer.style.transform = `translate(${wb.x}px, ${wb.y}px) scale(${wb.zoom})`;
    if (wb.zoomLabel) wb.zoomLabel.textContent = `${Math.round(wb.zoom * 100)}%`;
    const box = wb.viewport.getBoundingClientRect?.() || { width: 1200, height: 800 };
    const view = { left: (-wb.x - MARGIN) / wb.zoom, top: (-wb.y - MARGIN) / wb.zoom, right: (box.width - wb.x + MARGIN) / wb.zoom, bottom: (box.height - wb.y + MARGIN) / wb.zoom };
    wb.view = view;
    const inView = (place, h = CARD.height) => place.x + CARD.width >= view.left && place.x <= view.right && place.y + h >= view.top && place.y <= view.bottom;
    for (const task of wb.nodes) {
      const place = this.wbPosition(task.id), card = wb.cards.get(task.id);
      if (!inView(place, card ? cardHeightOf(wb, task.id) : CARD.height)) {
        if (card && !card.classList.contains("is-moving")) { card.remove(); wb.cards.delete(task.id); }
        continue;
      }
      const shown = card || this.wbCard(task);
      const nextLeft = `${place.x}px`, nextTop = `${place.y}px`;
      if (shown.style.left !== nextLeft) shown.style.left = nextLeft;
      if (shown.style.top !== nextTop) shown.style.top = nextTop;
    }
    this.wbEdges();
  },

  // A card: title, status and due date; the handle on its right edge starts a connection.
  wbCard(task) {
    const wb = this.wb, value = task.values, err = wb.errors.get(task.id) || "";
    const card = element(wb.layer, "article", "orbit-board-wb-card orbit-ui-card");
    card.dataset.taskId = task.id; card.dataset.focusKey = `${task.id}-wb`; card.tabIndex = 0; card.dataset.status = value.status || "";
    card.dataset.sig = this.wbCardSignature(task, err);
    element(card, "div", "orbit-board-wb-title").textContent = plainTitleOf(task);
    const meta = element(card, "div", "orbit-board-wb-meta");
    const status = statusChip(task), state = element(meta, "span", "orbit-ui-chip"); state.textContent = status.text; state.dataset.tone = status.tone;
    if (value.due) { const due = element(meta, "span", "orbit-ui-chip orbit-board-due"); due.textContent = dueLabel(value.due); due.dataset.tone = isOverdue(value) ? "red" : "gray"; }
    if (err) { const line = element(card, "p", "orbit-board-wb-error"); line.textContent = err; line.setAttribute("role", "alert"); }
    const handle = element(card, "span", "orbit-board-wb-handle");
    handle.setAttribute("aria-label", t("Drag to another card to connect them"));
    card.addEventListener("dblclick", () => { void this.plugin.run("Open details", () => this.plugin.openTask(task.id), null, this); });
    card.addEventListener("keydown", event => { if (event.key === 'Enter' && event.target === card) { event.preventDefault(); void this.plugin.run("Open details", () => this.plugin.openTask(task.id), null, this); } });
    card.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      event.stopPropagation();
      if (event.target === handle) this.wbConnectDrag(event, task); else this.wbMoveDrag(event, card, task);
    });
    wb.cards.set(task.id, card);
    return card;
  },

  // Dragging a card: it follows the pointer via rAF and lands on the grid. A press without movement changes nothing.
  wbMoveDrag(event, card, task) {
    const wb = this.wb, start = this.wbPosition(task.id), from = { x: event.clientX, y: event.clientY };
    const doc = card.ownerDocument;
    let moved = false, latest = null;
    card.setPointerCapture?.(event.pointerId);
    const paint = frameBatched(() => {
      if (!latest) return;
      const dx = (latest.clientX - from.x) / wb.zoom, dy = (latest.clientY - from.y) / wb.zoom;
      wb.pending.set(task.id, { id: task.id, x: start.x + dx, y: start.y + dy, at: "" });
      card.style.left = `${start.x + dx}px`; card.style.top = `${start.y + dy}px`;
      this.wbEdges();
    }, () => doc?.defaultView);
    wb.frames.add(paint);
    const move = next => {
      const dx = (next.clientX - from.x) / wb.zoom, dy = (next.clientY - from.y) / wb.zoom;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) { moved = true; card.classList.add("is-moving"); this.plugin.dragged = "whiteboard"; }
      latest = next;
      paint();
    };
    const cleanup = () => {
      paint.cancel();
      wb.frames.delete(paint);
      card.removeEventListener("pointermove", move);
      card.removeEventListener("pointerup", end);
      card.removeEventListener("pointercancel", end);
      card.classList.remove("is-moving");
      if (wb.activeCleanup === cleanup) wb.activeCleanup = null;
    };
    const end = next => {
      cleanup();
      if (!moved) return;
      this.plugin.dragged = null;
      if (next.type === "pointercancel") {
        wb.pending.delete(task.id);
        this.wbApply();
      } else {
        const dx = ((next.clientX ?? latest?.clientX ?? from.x) - from.x) / wb.zoom;
        const dy = ((next.clientY ?? latest?.clientY ?? from.y) - from.y) / wb.zoom;
        this.wbMove(task.id, start.x + dx, start.y + dy);
      }
      this.plugin.notify();
    };
    wb.activeCleanup = cleanup;
    card.addEventListener("pointermove", move); card.addEventListener("pointerup", end); card.addEventListener("pointercancel", end);
  },

  // Dragging from a handle: a line follows the pointer via rAF; released over another card, a menu asks which relation.
  wbConnectDrag(event, task) {
    const wb = this.wb, doc = wb.viewport.ownerDocument, start = this.wbPosition(task.id);
    const line = doc.createElementNS?.(SVG, "path");
    if (!line) return;
    line.setAttribute("class", "orbit-board-wb-draft"); wb.svg.appendChild(line);
    this.plugin.dragged = "whiteboard-connect";
    const box = wb.viewport.getBoundingClientRect();
    let latest = event;
    const paint = frameBatched(() => {
      const p = { x: (latest.clientX - box.left - wb.x) / wb.zoom, y: (latest.clientY - box.top - wb.y) / wb.zoom };
      line.setAttribute("d", `M ${start.x + CARD.width} ${start.y + CARD.height / 2} L ${p.x} ${p.y}`);
    }, () => doc?.defaultView);
    wb.frames.add(paint);
    const move = next => { latest = next; paint(); };
    const cleanup = () => {
      paint.cancel();
      wb.frames.delete(paint);
      doc.removeEventListener("pointermove", move);
      doc.removeEventListener("pointerup", end);
      doc.removeEventListener("pointercancel", end);
      line.remove();
      if (this.plugin.dragged === "whiteboard-connect") this.plugin.dragged = null;
      if (wb.activeCleanup === cleanup) wb.activeCleanup = null;
    };
    const end = next => {
      cleanup();
      this.plugin.notify();
      if (next.type === "pointercancel") return;
      const target = doc.elementFromPoint?.(next.clientX, next.clientY)?.closest?.(".orbit-board-wb-card")?.dataset.taskId;
      if (!target || target === task.id || typeof Menu !== "function") return;
      const menu = new Menu();
      for (const [kind, label, glyph] of CONNECT) menu.addItem(item => item.setTitle(t(label)).setIcon(glyph).onClick(() => { void this.connectTasks(kind, task.id, target); }));
      menu.showAtMouseEvent(next);
    };
    wb.activeCleanup = cleanup;
    doc.addEventListener("pointermove", move); doc.addEventListener("pointerup", end); doc.addEventListener("pointercancel", end);
  },

  // Adds a relation: `parent` makes `to` a subtask of `from`, `blocks` makes `to` wait for `from`, `related` relates them.
  // A refusal shows on the card that would change; returns { ok, error }.
  async connectTasks(kind, from, to) {
    return this.wbEdit(to, () => addRelation(this.plugin, kind, from, to));
  },

  async wbEdit(cardId, action) {
    const wb = this.wbState();
    try { await action(); wb.errors.delete(cardId); return { ok: true, error: "" }; }
    catch (error) { const text = errorText(error); wb.errors.set(cardId, text); return { ok: false, error: text }; }
    finally {
      const card = wb.cards?.get(cardId);
      if (card) { card.remove(); wb.cards.delete(cardId); if (wb.viewport?.isConnected) this.wbApply(); }
    }
  },

  // The edges among the shown tasks: parent solid, prerequisites with an arrow in the warning colour, related dashed; an
  // edge on a cycle in the error colour. Updated incrementally in place instead of rebuilding the whole SVG (`PERF-12`).
  wbEdges() {
    const wb = this.wb, svg = wb.svg, doc = svg?.ownerDocument;
    if (!svg || typeof doc?.createElementNS !== "function") return;
    if (!wb.defsReady || !svg.querySelector("defs")) {
      const defs = doc.createElementNS(SVG, "defs"), marker = doc.createElementNS(SVG, "marker"), tip = doc.createElementNS(SVG, "path");
      for (const [key, value] of Object.entries({ id: `${this.uid}-arrow`, viewBox: "0 0 10 10", refX: "10", refY: "5", markerWidth: "8", markerHeight: "8", orient: "auto-start-reverse" })) marker.setAttribute(key, value);
      tip.setAttribute("d", "M 0 0 L 10 5 L 0 10 z"); tip.setAttribute("class", "orbit-board-wb-tip");
      marker.appendChild(tip); defs.appendChild(marker); svg.prepend(defs);
      wb.defsReady = true;
    }
    const view = wb.view || { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
    const edgeNodes = wb.edgeNodes ||= new Map();
    const visible = new Set();
    let selectedEdge = null, selectedMid = null;
    for (const edge of wb.edges) {
      if (!wb.byId.has(edge.from) || !wb.byId.has(edge.to)) continue;
      const a = this.wbPosition(edge.from), b = this.wbPosition(edge.to);
      const x1 = a.x + CARD.width, y1 = a.y + CARD.height / 2, x2 = b.x, y2 = b.y + CARD.height / 2;
      if (Math.max(x1, x2) < view.left || Math.min(x1, x2) > view.right || Math.max(y1, y2) < view.top || Math.min(y1, y2) > view.bottom) continue;
      visible.add(edge.key);
      const bend = Math.max(40, Math.abs(x2 - x1) / 2), d = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
      const cycle = wb.cycles.has(edge.key), isSelected = wb.selected === edge.key;
      const cls = `orbit-board-wb-edge is-${edge.kind}${cycle ? " is-cycle" : ""}${isSelected ? " is-selected" : ""}`;
      const tipText = cycle ? t("This relation is part of a cycle of subtasks and prerequisites.") : t({ parent: "Subtask", blocks: "Prerequisite", related: "Related task" }[edge.kind]);
      let entry = edgeNodes.get(edge.key);
      if (!entry) {
        const path = doc.createElementNS(SVG, "path");
        const title = doc.createElementNS(SVG, "title");
        path.appendChild(title);
        if (edge.kind === "blocks") path.setAttribute("marker-end", `url(#${this.uid}-arrow)`);
        path.addEventListener("pointerdown", event => {
          event.stopPropagation();
          wb.selected = wb.selected === edge.key ? "" : edge.key;
          this.wbEdges();
          wb.viewport.focus?.({ preventScroll: true });
        });
        svg.appendChild(path);
        entry = { path, title, d: "", cls: "", tipText: "" };
        edgeNodes.set(edge.key, entry);
      }
      if (entry.d !== d) { entry.path.setAttribute("d", d); entry.d = d; }
      if (entry.cls !== cls) { entry.path.setAttribute("class", cls); entry.cls = cls; }
      if (entry.tipText !== tipText) { entry.title.textContent = tipText; entry.tipText = tipText; }
      if (isSelected) { selectedEdge = edge; selectedMid = { x: (x1 + x2) / 2 - 12, y: (y1 + y2) / 2 - 12 }; }
    }
    for (const [key, entry] of edgeNodes) {
      if (visible.has(key)) continue;
      entry.path.remove();
      edgeNodes.delete(key);
    }
    if (selectedEdge && selectedMid) {
      if (!wb.remove || !wb.remove.isConnected || wb.removeKey !== selectedEdge.key) {
        wb.remove?.remove();
        wb.remove = kit.iconButton(wb.layer, { icon: "x", label: t("Remove relation"), size: "small", onClick: () => { void this.wbRemoveEdge(selectedEdge); } });
        wb.remove.classList.add("orbit-board-wb-remove");
        wb.removeKey = selectedEdge.key;
      }
      wb.remove.style.left = `${selectedMid.x}px`;
      wb.remove.style.top = `${selectedMid.y}px`;
    } else if (wb.remove) {
      wb.remove.remove(); wb.remove = null; wb.removeKey = "";
    }
  },

  async wbRemoveEdge(edge) {
    this.wb.selected = "";
    return this.wbEdit(edge.to, () => removeRelation(this.plugin, edge.kind, edge.from, edge.to));
  },

  // Pan by dragging the background or scrolling; Ctrl/Cmd + wheel zooms around the pointer; Delete removes the
  // selected edge. Pan and wheel coalesce per animation frame (`PERF-12`).
  wbEvents(viewport) {
    const wb = this.wb;
    if (wb.eventsViewport === viewport) return;
    wb.eventsViewport = viewport;
    const doc = viewport.ownerDocument;
    viewport.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      if (wb.selected) { wb.selected = ""; this.wbEdges(); }
      const from = { x: event.clientX - wb.x, y: event.clientY - wb.y };
      const origin = { x: event.clientX, y: event.clientY };
      let moved = false;
      viewport.setPointerCapture?.(event.pointerId);
      viewport.classList.add("is-panning");
      const paint = frameBatched(() => {
        if (wb.layer) wb.layer.style.transform = `translate(${wb.x}px, ${wb.y}px) scale(${wb.zoom})`;
      }, () => doc?.defaultView);
      wb.frames.add(paint);
      const move = next => {
        if (!moved && Math.hypot(next.clientX - origin.x, next.clientY - origin.y) >= 2) {
          moved = true;
          this.plugin.dragged = "whiteboard-pan";
        }
        wb.x = next.clientX - from.x; wb.y = next.clientY - from.y;
        paint();
      };
      const cleanup = () => {
        paint.cancel();
        wb.frames.delete(paint);
        viewport.removeEventListener("pointermove", move);
        viewport.removeEventListener("pointerup", end);
        viewport.removeEventListener("pointercancel", end);
        viewport.classList.remove("is-panning");
        if (this.plugin.dragged === "whiteboard-pan") this.plugin.dragged = null;
        if (wb.activeCleanup === cleanup) wb.activeCleanup = null;
      };
      const end = () => {
        const wasDragged = moved;
        cleanup();
        this.wbApply();
        if (wasDragged) this.plugin.notify();
      };
      wb.activeCleanup = cleanup;
      viewport.addEventListener("pointermove", move); viewport.addEventListener("pointerup", end); viewport.addEventListener("pointercancel", end);
    });
    let wheelPending = null;
    const wheelFlush = frameBatched(() => {
      if (!wheelPending) return;
      const pending = wheelPending;
      wheelPending = null;
      if (pending.zoomDelta !== 0) {
        this.wbZoom(wb.zoom * Math.exp(-pending.zoomDelta * 0.002), pending.cx, pending.cy);
      } else {
        wb.x -= pending.dx; wb.y -= pending.dy;
        this.wbApply();
      }
    }, () => doc?.defaultView);
    wb.frames.add(wheelFlush);
    viewport.addEventListener("wheel", event => {
      event.preventDefault();
      if (!wheelPending) wheelPending = { dx: 0, dy: 0, zoomDelta: 0, cx: undefined, cy: undefined };
      if (event.ctrlKey || event.metaKey) {
        const box = viewport.getBoundingClientRect();
        wheelPending.zoomDelta += event.deltaY;
        wheelPending.cx = event.clientX - box.left;
        wheelPending.cy = event.clientY - box.top;
      } else {
        wheelPending.dx += event.deltaX;
        wheelPending.dy += event.deltaY;
      }
      wheelFlush();
    }, { passive: false });
    viewport.addEventListener("keydown", event => {
      if (!['Delete', 'Backspace'].includes(event.key) || !wb.selected) return;
      const edge = wb.edges.find(item => item.key === wb.selected);
      if (!edge) return;
      event.preventDefault(); void this.wbRemoveEdge(edge);
    });
  },
};

module.exports = { whiteboardPanel, CARD };
