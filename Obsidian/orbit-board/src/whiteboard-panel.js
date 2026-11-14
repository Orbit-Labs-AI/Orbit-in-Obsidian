"use strict";

// Whiteboard layout of the Tasks tab (0.1.0-dev.5): OrbitBoardView methods applied by plugin.js. The visible formal
// tasks (the tab's filters apply) are cards on a plane that pans and zooms; their parents, prerequisites and related
// tasks are the edges of one SVG overlay. Only cards near the visible area are in the DOM. Dragging a card moves it on an
// 8 px grid; dragging from a card's handle to another card connects them, and a small menu asks which relation. Every
// edge edit is a task write (ui.js addRelation / removeRelation). Positions are this device's file in the store
// (Identity's `board.layout.get` returns the team's fold, `board.layout.set` writes this device's moves), saved five
// seconds after the last move and when the view closes. Tasks without a position take automatic places in free space,
// to the right of the placed cards (wbAutoPlaces), which are saved only when a member moves the task or chooses Tidy
// layout.
const { Menu } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t } = require("../../orbit-core/runtime/i18n");
const graph = require("../../orbit-collab-core/task-graph");
const { statusChip } = require("../../orbit-collab-core/pickers");
const { element, assigneesOf, dueLabel, isOverdue, MENTION_KINDS, addRelation, removeRelation, errorText, plainTitleOf } = require("./ui");

const CARD = { width: 240, height: 96 }, GRID = 8, MARGIN = 240, MIN_ZOOM = 0.25, MAX_ZOOM = 2, SAVE_DELAY = 5000, GAP = 32, COLUMNS = 8, LAYER_GAP_X = 80, LAYER_GAP_Y = 24;
const SVG = "http://www.w3.org/2000/svg";
// The relations a connection can make, in the menu's order: the target becomes a subtask, waits for the source, or is
// related to it.
const CONNECT = [["parent", "As subtask", "list-tree"], ["blocks", "Finish this first", "arrow-right"], ["related", "Relate", "link"]];
const snap = value => Math.round(value / GRID) * GRID;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const finite = value => typeof value === "number" && Number.isFinite(value);

// Monotonic move timestamps tolerate ahead-of-local teammate clocks (`S4-11`).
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

const whiteboardPanel = {
  // The view's whiteboard state outlives redraws: pan and zoom, the team's positions (`folded`), this device's moves not
  // saved yet (`pending`), refusals shown on cards, and active rAF/SVG caches.
  wbState() {
    return this.wb ||= {
      x: 40, y: 40, zoom: 1, folded: new Map(), pending: new Map(), errors: new Map(),
      selected: "", unsupported: false, loading: null, timer: 0, tidyTimer: 0,
      edgeEls: new Map(), edgesBuilt: false, defsEl: null, rafs: new Set(),
      wheelRaf: 0, wheelBatch: null, panRaf: 0, moveRaf: 0, connectRaf: 0, loadedOnce: false,
    };
  },

  wbRafHost() {
    const win = this.board?.ownerDocument?.defaultView || globalThis;
    if (typeof win?.requestAnimationFrame === "function") {
      return {
        req: win.requestAnimationFrame.bind(win),
        cancel: typeof win.cancelAnimationFrame === "function" ? win.cancelAnimationFrame.bind(win) : clearTimeout,
      };
    }
    if (typeof globalThis.requestAnimationFrame === "function") {
      return {
        req: globalThis.requestAnimationFrame.bind(globalThis),
        cancel: typeof globalThis.cancelAnimationFrame === "function" ? globalThis.cancelAnimationFrame.bind(globalThis) : clearTimeout,
      };
    }
    return { req: fn => setTimeout(fn, 0), cancel: id => clearTimeout(id) };
  },

  wbScheduleRaf(fn) {
    const wb = this.wbState(), host = this.wbRafHost();
    let handle = 0;
    handle = host.req(() => {
      wb.rafs?.delete(handle);
      fn();
    });
    wb.rafs?.add(handle);
    return handle;
  },

  wbCancelRaf(handle) {
    if (!handle) return;
    const wb = this.wbState(), host = this.wbRafHost();
    wb.rafs?.delete(handle);
    host.cancel(handle);
  },

  wbDispose() {
    const wb = this.wb;
    if (!wb) return;
    clearTimeout(wb.tidyTimer); wb.tidyTimer = 0;
    for (const handle of [...(wb.rafs || [])]) this.wbCancelRaf(handle);
    wb.wheelRaf = 0; wb.wheelBatch = null;
    wb.panRaf = 0; wb.moveRaf = 0; wb.connectRaf = 0;
  },

  wbCardHeight(id) {
    const h = Number(this.wb?.cards?.get(id)?.offsetHeight) || 0;
    return Math.max(CARD.height, h);
  },

  renderWhiteboard(tasks, snapshot) {
    const wb = this.wbState(), doc = this.board.ownerDocument;
    this.board.classList.remove("is-scroll", "is-list", "is-lanes"); this.board.classList.add("is-whiteboard");
    const nodes = tasks.filter(task => !MENTION_KINDS.includes(task.nativeKind));
    const canReuse = Boolean(wb.viewport && wb.viewport.parentNode === this.board && wb.layer?.parentNode === wb.viewport && wb.svg?.parentNode === wb.layer && this.wbBar?.isConnected);
    Object.assign(wb, {
      nodes, byId: new Map(nodes.map(task => [task.id, task])), snapshot,
      auto: wb.auto || new Map(), autoKey: "",
      edges: graph.edgesOf(nodes), cycles: graph.cycleKeys(snapshot.tasks),
      cards: canReuse && wb.cards ? wb.cards : new Map(),
    });
    if (!canReuse) {
      this.wbDispose();
      wb.edgeEls = new Map(); wb.edgesBuilt = false; wb.defsEl = null; wb.remove = null;
      this.board.replaceChildren();
      // The whiteboard's controls live in the header's second row (view-options.js), where the progress is otherwise.
      const bar = this.wbBar || element(this.board, "div", "orbit-board-wb-bar");
      bar.replaceChildren();
      const icon = (name, label, action, key) => {
        const control = kit.iconButton(bar, { icon: name, label: t(label), size: "small", onClick: action });
        control.dataset.focusKey = `wb-${key}`;
        return control;
      };
      wb.notice = element(bar, "span", "orbit-board-wb-notice");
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
        clearTimeout(wb.tidyTimer); wb.tidyTimer = 0; wb.armed = false;
        void this.wbTidy();
      } });
      tidy.dataset.focusKey = "wb-tidy";
      const viewport = wb.viewport = element(this.board, "div", "orbit-board-wb-viewport");
      viewport.tabIndex = 0; viewport.setAttribute("role", "application"); viewport.setAttribute("aria-label", t("Whiteboard"));
      const layer = wb.layer = element(viewport, "div", "orbit-board-wb-layer");
      const svg = wb.svg = doc.createElementNS?.(SVG, "svg") || element(layer, "div");
      svg.setAttribute("class", "orbit-board-wb-edges");
      if (svg.parentNode !== layer) layer.appendChild(svg);
      wb.emptyEl = null;
      this.wbEvents(viewport);
    } else {
      for (const [id, card] of [...wb.cards]) {
        const task = wb.byId.get(id);
        if (!task) { card.remove(); wb.cards.delete(id); continue; }
        this.wbPatchCard(card, task);
      }
      if (wb.selected && !wb.edges.some(edge => edge.key === wb.selected)) wb.selected = "";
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

  // Where a task sits: this device's unsaved move, else the team's fold, else its automatic place (wbAutoPlaces, kept
  // current by wbApply).
  wbPosition(id) {
    const wb = this.wb;
    return wb.pending.get(id) || wb.folded.get(id) || wb.auto.get(id) || { x: 0, y: 0 };
  },

  // The places of the shown tasks without a position: arranged on their own (wbArrange) and set to the right of the
  // placed cards, top-aligned with them, so none covers a placed card. Computed again only when the shown tasks,
  // measured card heights, or placed cards' extent change; nothing is written.
  wbAutoPlaces() {
    const wb = this.wb, placed = [], free = [];
    for (const task of wb.nodes) (wb.pending.has(task.id) || wb.folded.has(task.id) ? placed : free).push(task);
    const boxes = placed.map(task => wb.pending.get(task.id) || wb.folded.get(task.id));
    const right = boxes.length ? Math.max(...boxes.map(place => place.x + CARD.width)) : 0, top = boxes.length ? Math.min(...boxes.map(place => place.y)) : 0;
    const heights = free.map(task => this.wbCardHeight(task.id));
    const key = JSON.stringify([free.map(task => task.id), heights, boxes.length ? [right, top] : null]);
    if (wb.autoKey === key) return wb.auto;
    const dx = boxes.length ? snap(right + GAP) : 0, dy = boxes.length ? snap(top) : 0, places = new Map();
    for (const [id, place] of this.wbArrange(free)) places.set(id, { x: place.x + dx, y: place.y + dy });
    wb.autoKey = key; wb.auto = places;
    return places;
  },

  // S4-11: Arrange directed dependencies (`parent`/`blocks`) in layered columns using actual measured heights,
  // lay out `related`-only connected components side-by-side without piling at x=0, and pack loose tasks below.
  wbArrange(tasks) {
    const stable = [...tasks].sort((a, b) => String(a.values.createdAt || "").localeCompare(String(b.values.createdAt || "")) || a.id.localeCompare(b.id));
    const edges = graph.edgesOf(stable);
    const directedEdges = edges.filter(edge => edge.kind !== "related");
    const directedIds = new Set(directedEdges.flatMap(edge => [edge.from, edge.to]));
    const relatedEdges = edges.filter(edge => edge.kind === "related");
    const relatedIds = new Set(relatedEdges.flatMap(edge => [edge.from, edge.to]));
    const places = new Map();

    // 1. Directed subgraph (parent / blocks): keep column assignment from graph.layered, reflow rows by card height.
    const directed = stable.filter(task => directedIds.has(task.id));
    const layered = graph.layered(this.wb?.snapshot?.tasks || stable, directed.map(task => task.id), CARD);
    const byCol = new Map();
    for (const task of directed) {
      const pos = layered.get(task.id) || { x: 0, y: 0 };
      if (!byCol.has(pos.x)) byCol.set(pos.x, []);
      byCol.get(pos.x).push({ task, rawY: pos.y });
    }
    let cursorY = 0;
    for (const [x, entries] of byCol) {
      entries.sort((a, b) => a.rawY - b.rawY);
      let y = 0;
      for (const { task } of entries) {
        const py = snap(y);
        places.set(task.id, { x: snap(x), y: py });
        y = py + this.wbCardHeight(task.id) + LAYER_GAP_Y;
      }
      cursorY = Math.max(cursorY, y - LAYER_GAP_Y + GAP);
    }

    // 2. Related-only connected components: lay out each connected group horizontally (wrapping at COLUMNS).
    const relatedOnly = stable.filter(task => !directedIds.has(task.id) && relatedIds.has(task.id));
    if (relatedOnly.length) {
      const relatedSet = new Set(relatedOnly.map(task => task.id));
      const orderIndex = new Map(relatedOnly.map((task, idx) => [task.id, idx]));
      const adj = new Map(relatedOnly.map(task => [task.id, []]));
      for (const edge of relatedEdges) {
        if (relatedSet.has(edge.from) && relatedSet.has(edge.to)) {
          adj.get(edge.from).push(edge.to);
          adj.get(edge.to).push(edge.from);
        }
      }
      const seen = new Set();
      for (const seed of relatedOnly) {
        if (seen.has(seed.id)) continue;
        const comp = [], queue = [seed.id];
        seen.add(seed.id);
        while (queue.length) {
          const cur = queue.shift();
          comp.push(cur);
          for (const nxt of adj.get(cur) || []) {
            if (!seen.has(nxt)) { seen.add(nxt); queue.push(nxt); }
          }
        }
        comp.sort((a, b) => orderIndex.get(a) - orderIndex.get(b));
        const compCols = Math.min(COLUMNS, comp.length);
        for (let rowStart = 0; rowStart < comp.length; rowStart += compCols) {
          const rowIds = comp.slice(rowStart, rowStart + compCols), y = snap(cursorY);
          let rowH = CARD.height;
          rowIds.forEach((id, colIdx) => {
            places.set(id, { x: snap(colIdx * (CARD.width + GAP)), y });
            rowH = Math.max(rowH, this.wbCardHeight(id));
          });
          cursorY = y + rowH + GAP;
        }
      }
    }

    // 3. Loose tasks: grid of up to COLUMNS columns, packing each row cleanly by its tallest card.
    const loose = stable.filter(task => !directedIds.has(task.id) && !relatedIds.has(task.id));
    if (loose.length) {
      const columns = Math.max(1, Math.min(COLUMNS, Math.ceil(Math.sqrt(loose.length))));
      for (let rowStart = 0; rowStart < loose.length; rowStart += columns) {
        const rowTasks = loose.slice(rowStart, rowStart + columns), y = snap(cursorY);
        let rowH = CARD.height;
        rowTasks.forEach((task, colIdx) => {
          places.set(task.id, { x: snap(colIdx * (CARD.width + GAP)), y });
          rowH = Math.max(rowH, this.wbCardHeight(task.id));
        });
        cursorY = y + rowH + GAP;
      }
    }
    return places;
  },

  // The team's positions (Identity's board.layout.get). Without the request (an older Identity) positions stay in
  // memory for this session and a note says so.
  async wbLoad() {
    const wb = this.wbState(), api = this.plugin.provider();
    if (wb.loading || !api) return;
    if (typeof api.request !== "function") { wb.unsupported = true; this.wbNotice(); return; }
    wb.loading = (async () => {
      try {
        const result = await api.request({ operation: "board.layout.get" }), folded = new Map();
        for (const node of Array.isArray(result?.nodes) ? result.nodes : []) if (typeof node?.id === "string" && finite(node.x) && finite(node.y)) folded.set(node.id, { x: node.x, y: node.y, at: String(node.at || "") });
        const changed = !sameLayoutMap(folded, wb.folded);
        wb.folded = folded; wb.unsupported = false;
        if (changed && wb.viewport?.isConnected) this.wbApply();
      } catch (error) {
        if (/Unknown Identity request operation/.test(String(error?.message || ""))) wb.unsupported = true;
        else this.plugin.logger?.warn?.("board.layout-read-failed", { error: error?.name || 'Error' });
      } finally { wb.loading = null; this.wbNotice(); }
    })();
    return wb.loading;
  },

  wbNotice() {
    const wb = this.wb;
    if (!wb?.notice) return;
    wb.notice.textContent = wb.unsupported ? t("The layout is not saved: update Orbit Identity to share it.") : "";
    wb.notice.hidden = !wb.unsupported;
  },

  // Moves a card (also the e2e harness's entry point): the position snaps to the grid and is saved five seconds after
  // the last move. Monotonic timestamp beats ahead-of-local clock skew.
  wbMove(id, x, y) {
    const wb = this.wbState();
    const at = stampAfter(wb.folded.get(id)?.at, wb.pending.get(id)?.at);
    wb.pending.set(id, { id, x: snap(x), y: snap(y), at });
    clearTimeout(wb.timer);
    wb.timer = setTimeout(() => { void this.wbSave(); }, SAVE_DELAY);
    if (wb.viewport?.isConnected) this.wbApply();
  },

  // Writes this device's unsaved moves (board.layout.set merges them into this device's file). Kept in memory when the
  // request is missing or fails; a later save tries again.
  async wbSave() {
    const wb = this.wb;
    clearTimeout(wb?.timer);
    if (!wb?.pending.size || wb.unsupported) { this.wbNotice(); return false; }
    const api = this.plugin.provider(), nodes = [...wb.pending.values()].sort((a, b) => a.id.localeCompare(b.id));
    if (typeof api?.request !== "function") { wb.unsupported = Boolean(api); this.wbNotice(); return false; }
    try {
      await api.request({ operation: "board.layout.set", nodes });
      for (const node of nodes) { if (wb.pending.get(node.id) === node) wb.pending.delete(node.id); wb.folded.set(node.id, node); }
      return true;
    } catch (error) {
      if (/Unknown Identity request operation/.test(String(error?.message || ""))) wb.unsupported = true;
      else {
        this.plugin.logger?.warn?.("board.layout-write-failed", { nodes: nodes.length, error: error?.name || 'Error' });
        this.showStatus?.(t("{field}: {value}", { field: t("Save layout"), value: errorText(error) }));
      }
      this.wbNotice();
      return false;
    }
  },

  // Tidy layout: every shown task arranged anew (wbArrange) becomes this device's newest entries, so the team sees them.
  async wbTidy() {
    const wb = this.wb, places = this.wbArrange(wb.nodes);
    const at = stampAfter(...wb.nodes.map(task => wb.folded.get(task.id)?.at), ...wb.nodes.map(task => wb.pending.get(task.id)?.at));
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
    const places = wb.nodes.map(task => ({ pos: this.wbPosition(task.id), h: this.wbCardHeight(task.id) }));
    const left = Math.min(...places.map(item => item.pos.x)), top = Math.min(...places.map(item => item.pos.y));
    const right = Math.max(...places.map(item => item.pos.x + CARD.width)), bottom = Math.max(...places.map(item => item.pos.y + item.h));
    wb.zoom = clamp(Math.min((box.width - 48) / (right - left), (box.height - 48) / (bottom - top)), MIN_ZOOM, MAX_ZOOM);
    wb.x = (box.width - (right - left) * wb.zoom) / 2 - left * wb.zoom; wb.y = (box.height - (bottom - top) * wb.zoom) / 2 - top * wb.zoom;
    this.wbApply();
  },

  // Applies pan and zoom, then draws the cards near the visible area (and removes the others) and the edges.
  wbApply() {
    const wb = this.wb;
    if (!wb?.layer) return;
    const prevKey = wb.autoKey;
    this.wbAutoPlaces();
    wb.layer.style.transform = `translate(${wb.x}px, ${wb.y}px) scale(${wb.zoom})`;
    wb.zoomLabel.textContent = `${Math.round(wb.zoom * 100)}%`;
    const box = wb.viewport.getBoundingClientRect?.() || { width: 1200, height: 800 };
    const view = { left: (-wb.x - MARGIN) / wb.zoom, top: (-wb.y - MARGIN) / wb.zoom, right: (box.width - wb.x + MARGIN) / wb.zoom, bottom: (box.height - wb.y + MARGIN) / wb.zoom };
    wb.view = view;
    const inView = (place, height) => place.x + CARD.width >= view.left && place.x <= view.right && place.y + height >= view.top && place.y <= view.bottom;
    let newlyMounted = false;
    for (const task of wb.nodes) {
      const place = this.wbPosition(task.id), card = wb.cards.get(task.id), height = this.wbCardHeight(task.id);
      if (!inView(place, height)) { if (card && !card.classList.contains("is-moving")) { card.remove(); wb.cards.delete(task.id); } continue; }
      const shown = card || (newlyMounted = true, this.wbCard(task));
      shown.style.left = `${place.x}px`; shown.style.top = `${place.y}px`;
    }
    // If newly mounted unplaced cards measured taller than CARD.height, re-compute auto places once without overlap.
    if (newlyMounted) {
      const nextPlaces = this.wbAutoPlaces();
      if (wb.autoKey !== prevKey) {
        for (const task of wb.nodes) {
          if (!nextPlaces.has(task.id)) continue;
          const card = wb.cards.get(task.id), place = this.wbPosition(task.id);
          if (card) { card.style.left = `${place.x}px`; card.style.top = `${place.y}px`; }
        }
      }
    }
    this.wbEdges();
  },

  wbCardSig(task) {
    const wb = this.wb;
    return JSON.stringify([task.heads, task.values, assigneesOf(task), wb?.errors?.get(task.id) || "", wb?.snapshot?.actor || ""]);
  },

  wbPatchCard(card, task) {
    const wb = this.wb, sig = this.wbCardSig(task);
    card._wbTask = task;
    if (card.dataset.wbSig === sig) return;
    card.dataset.wbSig = sig;
    const value = task.values, snapshot = wb.snapshot;
    card.dataset.status = value.status || "";
    card.replaceChildren();
    element(card, "div", "orbit-board-wb-title").textContent = plainTitleOf(task);
    const meta = element(card, "div", "orbit-board-wb-meta");
    const status = statusChip(task), state = element(meta, "span", "orbit-ui-chip"); state.textContent = status.text; state.dataset.tone = status.tone;
    if (value.due) { const due = element(meta, "span", "orbit-ui-chip orbit-board-due"); due.textContent = dueLabel(value.due); due.dataset.tone = isOverdue(value) ? "red" : "gray"; }
    if (assigneesOf(task).length) this.renderPeople(meta, assigneesOf(task), snapshot, { max: 3 });
    const error = wb.errors.get(task.id);
    if (error) { const line = element(card, "p", "orbit-board-wb-error"); line.textContent = error; line.setAttribute("role", "alert"); }
    const handle = element(card, "span", "orbit-board-wb-handle");
    handle.setAttribute("aria-label", t("Drag to another card to connect them"));
  },

  // A card: title, status, people and due date; the handle on its right edge starts a connection.
  wbCard(task) {
    const wb = this.wb;
    const card = element(wb.layer, "article", "orbit-board-wb-card orbit-ui-card");
    card.dataset.taskId = task.id; card.dataset.focusKey = `${task.id}-wb`; card.tabIndex = 0;
    this.wbPatchCard(card, task);
    card.addEventListener("dblclick", () => { void this.plugin.run("Open details", () => this.plugin.openTask(card._wbTask.id), null, this); });
    card.addEventListener("keydown", event => { if (event.key === 'Enter' && event.target === card) { event.preventDefault(); void this.plugin.run("Open details", () => this.plugin.openTask(card._wbTask.id), null, this); } });
    card.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      event.stopPropagation();
      const targetTask = card._wbTask || task;
      if (event.target?.classList?.contains("orbit-board-wb-handle")) this.wbConnectDrag(event, targetTask);
      else this.wbMoveDrag(event, card, targetTask);
    });
    wb.cards.set(task.id, card);
    return card;
  },

  // Dragging a card: pointermoves coalesce per animation frame and only incident edges update in place.
  wbMoveDrag(event, card, task) {
    const wb = this.wb, start = this.wbPosition(task.id), from = { x: event.clientX, y: event.clientY };
    let moved = false, latestDx = 0, latestDy = 0;
    card.setPointerCapture?.(event.pointerId);
    const flushMove = () => {
      wb.moveRaf = 0;
      const place = wb.pending.get(task.id);
      if (!place || !card.classList.contains("is-moving")) return;
      card.style.left = `${place.x}px`; card.style.top = `${place.y}px`;
      this.wbEdges(task.id);
    };
    const move = next => {
      latestDx = (next.clientX - from.x) / wb.zoom; latestDy = (next.clientY - from.y) / wb.zoom;
      if (!moved && Math.hypot(latestDx, latestDy) < 3) return;
      if (!moved) { moved = true; card.classList.add("is-moving"); this.plugin.dragged = "whiteboard"; }
      wb.pending.set(task.id, { id: task.id, x: start.x + latestDx, y: start.y + latestDy, at: "" });
      if (!wb.moveRaf) wb.moveRaf = this.wbScheduleRaf(flushMove);
    };
    const end = next => {
      card.removeEventListener("pointermove", move); card.removeEventListener("pointerup", end); card.removeEventListener("pointercancel", end);
      this.wbCancelRaf(wb.moveRaf); wb.moveRaf = 0;
      card.classList.remove("is-moving");
      if (!moved) return;
      if (this.plugin.dragged === "whiteboard") this.plugin.dragged = null;
      const place = wb.pending.get(task.id);
      if (next.type === "pointercancel") { wb.pending.delete(task.id); this.wbApply(); } else this.wbMove(task.id, place.x, place.y);
      this.plugin.notify();
    };
    card.addEventListener("pointermove", move); card.addEventListener("pointerup", end); card.addEventListener("pointercancel", end);
  },

  // Dragging from a handle: coalesced per frame with pointercancel + dragged guard so refreshes cannot interrupt.
  wbConnectDrag(event, task) {
    const wb = this.wb, doc = wb.viewport.ownerDocument, start = this.wbPosition(task.id), startH = this.wbCardHeight(task.id);
    const line = doc.createElementNS?.(SVG, "path");
    if (!line) return;
    line.setAttribute("class", "orbit-board-wb-draft"); wb.svg.appendChild(line);
    const box = wb.viewport.getBoundingClientRect?.() || { left: 0, top: 0 };
    const point = next => ({ x: (next.clientX - box.left - wb.x) / wb.zoom, y: (next.clientY - box.top - wb.y) / wb.zoom });
    let latestEvent = event;
    this.plugin.dragged = "whiteboard";
    const flushLine = () => {
      wb.connectRaf = 0;
      if (!line.parentNode) return;
      const p = point(latestEvent);
      line.setAttribute("d", `M ${start.x + CARD.width} ${start.y + startH / 2} L ${p.x} ${p.y}`);
    };
    const move = next => {
      latestEvent = next;
      if (!wb.connectRaf) wb.connectRaf = this.wbScheduleRaf(flushLine);
    };
    const end = next => {
      doc.removeEventListener("pointermove", move); doc.removeEventListener("pointerup", end); doc.removeEventListener("pointercancel", end);
      this.wbCancelRaf(wb.connectRaf); wb.connectRaf = 0;
      line.remove();
      if (this.plugin.dragged === "whiteboard") this.plugin.dragged = null;
      if (next.type === "pointercancel") return;
      const target = doc.elementFromPoint?.(next.clientX, next.clientY)?.closest?.(".orbit-board-wb-card")?.dataset.taskId;
      if (!target || target === task.id || typeof Menu !== "function") return;
      const menu = new Menu();
      for (const [kind, label, glyph] of CONNECT) menu.addItem(item => item.setTitle(t(label)).setIcon(glyph).onClick(() => { void this.connectTasks(kind, task.id, target); }));
      menu.showAtMouseEvent(next);
    };
    doc.addEventListener("pointermove", move); doc.addEventListener("pointerup", end); doc.addEventListener("pointercancel", end);
  },

  // Adds a relation (also the e2e harness's entry point): `parent` makes `to` a subtask of `from`, `blocks` makes `to`
  // wait for `from`, `related` relates them. A refusal shows on the card that would change; returns { ok, error }.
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

  wbEnsureEdgeDefs(svg, doc) {
    const wb = this.wb;
    if (wb.defsEl && wb.defsEl.parentNode === svg) return;
    const defs = wb.defsEl = doc.createElementNS(SVG, "defs");
    const marker = doc.createElementNS(SVG, "marker"), tip = doc.createElementNS(SVG, "path");
    for (const [key, value] of Object.entries({ id: `${this.uid}-arrow`, viewBox: "0 0 10 10", refX: "10", refY: "5", markerWidth: "8", markerHeight: "8", orient: "auto-start-reverse" })) marker.setAttribute(key, value);
    tip.setAttribute("d", "M 0 0 L 10 5 L 0 10 z"); tip.setAttribute("class", "orbit-board-wb-tip");
    marker.appendChild(tip); defs.appendChild(marker); svg.appendChild(defs);
  },

  wbSyncEdge(edge, view, doc) {
    const wb = this.wb, svg = wb.svg;
    if (!wb.byId.has(edge.from) || !wb.byId.has(edge.to)) return null;
    const a = this.wbPosition(edge.from), b = this.wbPosition(edge.to);
    const ha = this.wbCardHeight(edge.from), hb = this.wbCardHeight(edge.to);
    const x1 = a.x + CARD.width, y1 = a.y + ha / 2, x2 = b.x, y2 = b.y + hb / 2;
    if (Math.max(x1, x2) < view.left || Math.min(x1, x2) > view.right || Math.max(y1, y2) < view.top || Math.min(y1, y2) > view.bottom) return null;
    const bend = Math.max(40, Math.abs(x2 - x1) / 2), d = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
    const cycle = wb.cycles.has(edge.key), selected = wb.selected === edge.key;
    let entry = wb.edgeEls.get(edge.key);
    if (!entry) {
      const path = doc.createElementNS(SVG, "path");
      const title = doc.createElementNS(SVG, "title");
      path.appendChild(title);
      path.addEventListener("pointerdown", event => {
        event.stopPropagation();
        const active = entry.edge;
        wb.selected = wb.selected === active.key ? "" : active.key;
        this.wbEdges();
        wb.viewport.focus?.({ preventScroll: true });
      });
      entry = { path, title, edge, cls: "", titleText: "", marker: "" };
      wb.edgeEls.set(edge.key, entry);
    } else {
      entry.edge = edge;
    }
    const { path, title } = entry;
    if (path.parentNode !== svg) svg.appendChild(path);
    path.setAttribute("d", d);
    const cls = `orbit-board-wb-edge is-${edge.kind}${cycle ? " is-cycle" : ""}${selected ? " is-selected" : ""}`;
    if (entry.cls !== cls) { entry.cls = cls; path.setAttribute("class", cls); }
    const marker = edge.kind === "blocks" ? `url(#${this.uid}-arrow)` : "";
    if (entry.marker !== marker) {
      entry.marker = marker;
      if (marker) path.setAttribute("marker-end", marker); else path.removeAttribute("marker-end");
    }
    const titleText = cycle ? t("This relation is part of a cycle of subtasks and prerequisites.") : t({ parent: "Subtask", blocks: "Prerequisite", related: "Related task" }[edge.kind]);
    if (entry.titleText !== titleText) { entry.titleText = titleText; title.textContent = titleText; }
    if (selected) {
      if (!wb.remove || wb.remove.dataset.edgeKey !== edge.key || wb.remove.parentNode !== wb.layer) {
        wb.remove?.remove();
        const remove = wb.remove = kit.iconButton(wb.layer, { icon: "x", label: t("Remove relation"), size: "small", onClick: () => { void this.wbRemoveEdge(entry.edge); } });
        remove.classList.add("orbit-board-wb-remove");
        remove.dataset.edgeKey = edge.key;
      }
      wb.remove.style.left = `${(x1 + x2) / 2 - 12}px`; wb.remove.style.top = `${(y1 + y2) / 2 - 12}px`;
    }
    return entry;
  },

  // The edges among the shown tasks: parent solid, prerequisites with an arrow in the warning colour, related dashed; an
  // edge on a cycle in the error colour. Reuses SVG paths in place, and updates only incident edges when dragging one card.
  wbEdges(onlyId = "") {
    const wb = this.wb, svg = wb.svg, doc = svg?.ownerDocument;
    if (!svg || typeof doc?.createElementNS !== "function") return;
    this.wbEnsureEdgeDefs(svg, doc);
    const view = wb.view || { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
    if (onlyId && wb.edgesBuilt) {
      for (const edge of wb.edges) {
        if (edge.from !== onlyId && edge.to !== onlyId) continue;
        if (!this.wbSyncEdge(edge, view, doc)) {
          const stale = wb.edgeEls.get(edge.key);
          if (stale) { stale.path.remove(); wb.edgeEls.delete(edge.key); }
          if (wb.selected === edge.key) { wb.remove?.remove(); wb.remove = null; }
        }
      }
      return;
    }
    const keep = new Set();
    let hasSelected = false;
    for (const edge of wb.edges) {
      if (this.wbSyncEdge(edge, view, doc)) {
        keep.add(edge.key);
        if (wb.selected === edge.key) hasSelected = true;
      }
    }
    for (const [key, entry] of [...wb.edgeEls]) {
      if (!keep.has(key)) { entry.path.remove(); wb.edgeEls.delete(key); }
    }
    if (!hasSelected) { wb.remove?.remove(); wb.remove = null; }
    wb.edgesBuilt = true;
  },

  async wbRemoveEdge(edge) {
    this.wb.selected = "";
    return this.wbEdit(edge.to, () => removeRelation(this.plugin, edge.kind, edge.from, edge.to));
  },

  // Pan by dragging the background or scrolling; Ctrl/Cmd + wheel zooms around the pointer (rAF-coalesced); Delete removes the
  // selected edge.
  wbEvents(viewport) {
    const wb = this.wb;
    viewport.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      if (wb.selected) { wb.selected = ""; this.wbEdges(); }
      const startX = wb.x, startY = wb.y, from = { x: event.clientX - wb.x, y: event.clientY - wb.y };
      let moved = false, latestPan = null;
      viewport.setPointerCapture?.(event.pointerId);
      viewport.classList.add("is-panning");
      const flushPan = () => {
        wb.panRaf = 0;
        if (!latestPan || !wb.layer) return;
        wb.x = latestPan.x; wb.y = latestPan.y;
        wb.layer.style.transform = `translate(${wb.x}px, ${wb.y}px) scale(${wb.zoom})`;
      };
      const move = next => {
        const x = next.clientX - from.x, y = next.clientY - from.y;
        latestPan = { x, y };
        if (!moved && Math.hypot(x - startX, y - startY) >= 2) { moved = true; this.plugin.dragged = "whiteboard"; }
        if (!wb.panRaf) wb.panRaf = this.wbScheduleRaf(flushPan);
      };
      const end = next => {
        viewport.removeEventListener("pointermove", move); viewport.removeEventListener("pointerup", end); viewport.removeEventListener("pointercancel", end);
        this.wbCancelRaf(wb.panRaf); wb.panRaf = 0;
        viewport.classList.remove("is-panning");
        if (this.plugin.dragged === "whiteboard") this.plugin.dragged = null;
        if (next.type === "pointercancel") { wb.x = startX; wb.y = startY; }
        else if (latestPan) { wb.x = latestPan.x; wb.y = latestPan.y; }
        this.wbApply();
      };
      viewport.addEventListener("pointermove", move); viewport.addEventListener("pointerup", end); viewport.addEventListener("pointercancel", end);
    });
    viewport.addEventListener("wheel", event => {
      event.preventDefault();
      const batch = wb.wheelBatch ||= { zoomFactor: 1, dx: 0, dy: 0, cx: 0, cy: 0, hasZoom: false };
      if (event.ctrlKey || event.metaKey) {
        const box = viewport.getBoundingClientRect?.() || { left: 0, top: 0 };
        batch.zoomFactor *= Math.exp(-event.deltaY * 0.002);
        batch.cx = event.clientX - box.left; batch.cy = event.clientY - box.top;
        batch.hasZoom = true;
      } else {
        batch.dx += event.deltaX; batch.dy += event.deltaY;
      }
      if (!wb.wheelRaf) {
        wb.wheelRaf = this.wbScheduleRaf(() => {
          wb.wheelRaf = 0;
          const pending = wb.wheelBatch;
          wb.wheelBatch = null;
          if (!pending || !wb.viewport) return;
          wb.x -= pending.dx; wb.y -= pending.dy;
          if (pending.hasZoom) this.wbZoom(wb.zoom * pending.zoomFactor, pending.cx, pending.cy);
          else this.wbApply();
        });
      }
    }, { passive: false });
    viewport.addEventListener("keydown", event => {
      if (!['Delete', 'Backspace'].includes(event.key) || !wb.selected) return;
      const edge = wb.edges.find(item => item.key === wb.selected);
      if (!edge) return;
      event.preventDefault(); void this.wbRemoveEdge(edge);
    });
  },
};

module.exports = { whiteboardPanel, CARD, stampAfter, sameLayoutMap };
