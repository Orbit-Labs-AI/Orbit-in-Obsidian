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
const { t } = require("../../orbit-collab-core/i18n");
const graph = require("../../orbit-collab-core/task-graph");
const { statusChip } = require("../../orbit-collab-core/pickers");
const { element, assigneesOf, dueLabel, isOverdue, MENTION_KINDS, addRelation, removeRelation, errorText, plainTitleOf } = require("./ui");

const CARD = { width: 240, height: 96 }, GRID = 8, MARGIN = 240, MIN_ZOOM = 0.25, MAX_ZOOM = 2, SAVE_DELAY = 5000, GAP = 32, COLUMNS = 8;
const SVG = "http://www.w3.org/2000/svg";
// The relations a connection can make, in the menu's order: the target becomes a subtask, waits for the source, or is
// related to it.
const CONNECT = [["parent", "As subtask", "list-tree"], ["blocks", "Finish this first", "arrow-right"], ["related", "Relate", "link"]];
const snap = value => Math.round(value / GRID) * GRID;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const finite = value => typeof value === "number" && Number.isFinite(value);

const whiteboardPanel = {
  // The view's whiteboard state outlives redraws: pan and zoom, the team's positions (`folded`), this device's moves not
  // saved yet (`pending`), refusals shown on cards.
  wbState() {
    return this.wb ||= { x: 40, y: 40, zoom: 1, folded: new Map(), pending: new Map(), errors: new Map(), selected: "", unsupported: false, loading: null, timer: 0 };
  },

  renderWhiteboard(tasks, snapshot) {
    const wb = this.wbState(), doc = this.board.ownerDocument;
    this.board.classList.remove("is-scroll", "is-list", "is-lanes"); this.board.classList.add("is-whiteboard");
    const nodes = tasks.filter(task => !MENTION_KINDS.includes(task.nativeKind));
    Object.assign(wb, { nodes, byId: new Map(nodes.map(task => [task.id, task])), snapshot, auto: new Map(), autoKey: "",
      edges: graph.edgesOf(nodes), cycles: graph.cycleKeys(snapshot.tasks), cards: new Map() });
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
      if (!wb.armed) { wb.armed = true; if (label) label.textContent = t("Press again to arrange every task shown"); setTimeout(() => { wb.armed = false; if (tidy.isConnected && label) label.textContent = t("Tidy layout"); }, 4000); return; }
      wb.armed = false; void this.wbTidy();
    } });
    tidy.dataset.focusKey = "wb-tidy";
    const viewport = wb.viewport = element(this.board, "div", "orbit-board-wb-viewport");
    viewport.tabIndex = 0; viewport.setAttribute("role", "application"); viewport.setAttribute("aria-label", t("Whiteboard"));
    const layer = wb.layer = element(viewport, "div", "orbit-board-wb-layer");
    const svg = wb.svg = doc.createElementNS?.(SVG, "svg") || element(layer, "div");
    svg.setAttribute("class", "orbit-board-wb-edges");
    if (svg.parentNode !== layer) layer.appendChild(svg);
    if (!nodes.length) element(viewport, "p", "orbit-ui-empty orbit-board-empty", "No tasks match these filters. Clear the search or choose All.");
    this.wbEvents(viewport);
    this.wbNotice();
    this.wbApply();
    void this.wbLoad();
  },

  // Where a task sits: this device's unsaved move, else the team's fold, else its automatic place (wbAutoPlaces, kept
  // current by wbApply).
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
    const key = JSON.stringify([free.map(task => task.id), boxes.length ? [right, top] : null]);
    if (wb.autoKey === key) return wb.auto;
    const dx = boxes.length ? snap(right + GAP) : 0, dy = boxes.length ? snap(top) : 0, places = new Map();
    for (const [id, place] of this.wbArrange(free)) places.set(id, { x: place.x + dx, y: place.y + dy });
    wb.autoKey = key; wb.auto = places;
    return places;
  },

  // An arrangement of `tasks` from (0, 0), in a stable order (when each was created, then its ID): the tasks a relation
  // connects in layered columns (parents and prerequisites on the left, task-graph.js), the others in a grid of up to
  // eight columns below them.
  wbArrange(tasks) {
    const stable = [...tasks].sort((a, b) => String(a.values.createdAt || "").localeCompare(String(b.values.createdAt || "")) || a.id.localeCompare(b.id));
    const linked = new Set(graph.edgesOf(stable).flatMap(edge => [edge.from, edge.to]));
    const places = graph.layered(this.wb.snapshot.tasks, stable.filter(task => linked.has(task.id)).map(task => task.id), CARD);
    let below = 0;
    for (const place of places.values()) below = Math.max(below, place.y + CARD.height + GAP);
    const loose = stable.filter(task => !linked.has(task.id)), columns = Math.max(1, Math.min(COLUMNS, Math.ceil(Math.sqrt(loose.length))));
    loose.forEach((task, index) => places.set(task.id, { x: snap((index % columns) * (CARD.width + GAP)), y: snap(below + Math.floor(index / columns) * (CARD.height + GAP)) }));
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
        const changed = JSON.stringify([...folded]) !== JSON.stringify([...wb.folded]);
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
  // the last move.
  wbMove(id, x, y) {
    const wb = this.wbState();
    wb.pending.set(id, { id, x: snap(x), y: snap(y), at: new Date().toISOString() });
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
    const wb = this.wb, at = new Date().toISOString(), places = this.wbArrange(wb.nodes);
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
    const places = wb.nodes.map(task => this.wbPosition(task.id));
    const left = Math.min(...places.map(p => p.x)), top = Math.min(...places.map(p => p.y));
    const right = Math.max(...places.map(p => p.x + CARD.width)), bottom = Math.max(...places.map(p => p.y + CARD.height));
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
    wb.zoomLabel.textContent = `${Math.round(wb.zoom * 100)}%`;
    const box = wb.viewport.getBoundingClientRect?.() || { width: 1200, height: 800 };
    const view = { left: (-wb.x - MARGIN) / wb.zoom, top: (-wb.y - MARGIN) / wb.zoom, right: (box.width - wb.x + MARGIN) / wb.zoom, bottom: (box.height - wb.y + MARGIN) / wb.zoom };
    wb.view = view;
    const inView = place => place.x + CARD.width >= view.left && place.x <= view.right && place.y + CARD.height >= view.top && place.y <= view.bottom;
    for (const task of wb.nodes) {
      const place = this.wbPosition(task.id), card = wb.cards.get(task.id);
      if (!inView(place)) { if (card && !card.classList.contains("is-moving")) { card.remove(); wb.cards.delete(task.id); } continue; }
      const shown = card || this.wbCard(task);
      shown.style.left = `${place.x}px`; shown.style.top = `${place.y}px`;
    }
    this.wbEdges();
  },

  // A card: title, status, people and due date; the handle on its right edge starts a connection.
  wbCard(task) {
    const wb = this.wb, value = task.values, snapshot = wb.snapshot;
    const card = element(wb.layer, "article", "orbit-board-wb-card orbit-ui-card");
    card.dataset.taskId = task.id; card.dataset.focusKey = `${task.id}-wb`; card.tabIndex = 0; card.dataset.status = value.status || "";
    element(card, "div", "orbit-board-wb-title").textContent = plainTitleOf(task);
    const meta = element(card, "div", "orbit-board-wb-meta");
    const status = statusChip(task), state = element(meta, "span", "orbit-ui-chip"); state.textContent = status.text; state.dataset.tone = status.tone;
    if (value.due) { const due = element(meta, "span", "orbit-ui-chip orbit-board-due"); due.textContent = dueLabel(value.due); due.dataset.tone = isOverdue(value) ? "red" : "gray"; }
    if (assigneesOf(task).length) this.renderPeople(meta, assigneesOf(task), snapshot, { max: 3 });
    const error = wb.errors.get(task.id);
    if (error) { const line = element(card, "p", "orbit-board-wb-error"); line.textContent = error; line.setAttribute("role", "alert"); }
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

  // Dragging a card: it follows the pointer and lands on the grid. A press without movement selects nothing.
  wbMoveDrag(event, card, task) {
    const wb = this.wb, start = this.wbPosition(task.id), from = { x: event.clientX, y: event.clientY };
    let moved = false;
    card.setPointerCapture?.(event.pointerId);
    const move = next => {
      const dx = (next.clientX - from.x) / wb.zoom, dy = (next.clientY - from.y) / wb.zoom;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) { moved = true; card.classList.add("is-moving"); this.plugin.dragged = "whiteboard"; }
      wb.pending.set(task.id, { id: task.id, x: start.x + dx, y: start.y + dy, at: "" });
      card.style.left = `${start.x + dx}px`; card.style.top = `${start.y + dy}px`;
      this.wbEdges();
    };
    const end = next => {
      card.removeEventListener("pointermove", move); card.removeEventListener("pointerup", end); card.removeEventListener("pointercancel", end);
      card.classList.remove("is-moving");
      if (!moved) return;
      this.plugin.dragged = null;
      const place = wb.pending.get(task.id);
      if (next.type === "pointercancel") { wb.pending.delete(task.id); this.wbApply(); } else this.wbMove(task.id, place.x, place.y);
      this.plugin.notify();
    };
    card.addEventListener("pointermove", move); card.addEventListener("pointerup", end); card.addEventListener("pointercancel", end);
  },

  // Dragging from a handle: a line follows the pointer; released over another card, a menu asks which relation.
  wbConnectDrag(event, task) {
    const wb = this.wb, doc = wb.viewport.ownerDocument, start = this.wbPosition(task.id);
    const line = doc.createElementNS?.(SVG, "path");
    if (!line) return;
    line.setAttribute("class", "orbit-board-wb-draft"); wb.svg.appendChild(line);
    const point = next => { const box = wb.viewport.getBoundingClientRect(); return { x: (next.clientX - box.left - wb.x) / wb.zoom, y: (next.clientY - box.top - wb.y) / wb.zoom }; };
    const move = next => { const p = point(next); line.setAttribute("d", `M ${start.x + CARD.width} ${start.y + CARD.height / 2} L ${p.x} ${p.y}`); };
    const end = next => {
      doc.removeEventListener("pointermove", move); doc.removeEventListener("pointerup", end);
      line.remove();
      const target = doc.elementFromPoint?.(next.clientX, next.clientY)?.closest?.(".orbit-board-wb-card")?.dataset.taskId;
      if (!target || target === task.id || typeof Menu !== "function") return;
      const menu = new Menu();
      for (const [kind, label, glyph] of CONNECT) menu.addItem(item => item.setTitle(t(label)).setIcon(glyph).onClick(() => { void this.connectTasks(kind, task.id, target); }));
      menu.showAtMouseEvent(next);
    };
    doc.addEventListener("pointermove", move); doc.addEventListener("pointerup", end);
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

  // The edges among the shown tasks: parent solid, prerequisites with an arrow in the warning colour, related dashed; an
  // edge on a cycle in the error colour. A click selects an edge; ✕ or Delete removes it.
  wbEdges() {
    const wb = this.wb, svg = wb.svg, doc = svg.ownerDocument;
    if (typeof doc.createElementNS !== "function") return;
    svg.replaceChildren();
    wb.remove?.remove(); wb.remove = null;
    const defs = doc.createElementNS(SVG, "defs"), marker = doc.createElementNS(SVG, "marker"), tip = doc.createElementNS(SVG, "path");
    for (const [key, value] of Object.entries({ id: `${this.uid}-arrow`, viewBox: "0 0 10 10", refX: "10", refY: "5", markerWidth: "8", markerHeight: "8", orient: "auto-start-reverse" })) marker.setAttribute(key, value);
    tip.setAttribute("d", "M 0 0 L 10 5 L 0 10 z"); tip.setAttribute("class", "orbit-board-wb-tip");
    marker.appendChild(tip); defs.appendChild(marker); svg.appendChild(defs);
    const view = wb.view;
    for (const edge of wb.edges) {
      if (!wb.byId.has(edge.from) || !wb.byId.has(edge.to)) continue;
      const a = this.wbPosition(edge.from), b = this.wbPosition(edge.to);
      const x1 = a.x + CARD.width, y1 = a.y + CARD.height / 2, x2 = b.x, y2 = b.y + CARD.height / 2;
      if (Math.max(x1, x2) < view.left || Math.min(x1, x2) > view.right || Math.max(y1, y2) < view.top || Math.min(y1, y2) > view.bottom) continue;
      const bend = Math.max(40, Math.abs(x2 - x1) / 2), d = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
      const path = doc.createElementNS(SVG, "path"), cycle = wb.cycles.has(edge.key);
      path.setAttribute("d", d);
      path.setAttribute("class", `orbit-board-wb-edge is-${edge.kind}${cycle ? " is-cycle" : ""}${wb.selected === edge.key ? " is-selected" : ""}`);
      if (edge.kind === "blocks") path.setAttribute("marker-end", `url(#${this.uid}-arrow)`);
      const title = doc.createElementNS(SVG, "title");
      title.textContent = cycle ? t("This relation is part of a cycle of subtasks and prerequisites.") : t({ parent: "Subtask", blocks: "Prerequisite", related: "Related task" }[edge.kind]);
      path.appendChild(title);
      path.addEventListener("pointerdown", event => { event.stopPropagation(); wb.selected = wb.selected === edge.key ? "" : edge.key; this.wbEdges(); wb.viewport.focus?.({ preventScroll: true }); });
      svg.appendChild(path);
      if (wb.selected === edge.key) {
        const remove = wb.remove = kit.iconButton(wb.layer, { icon: "x", label: t("Remove relation"), size: "small", onClick: () => { void this.wbRemoveEdge(edge); } });
        remove.classList.add("orbit-board-wb-remove");
        remove.style.left = `${(x1 + x2) / 2 - 12}px`; remove.style.top = `${(y1 + y2) / 2 - 12}px`;
      }
    }
  },

  async wbRemoveEdge(edge) {
    this.wb.selected = "";
    return this.wbEdit(edge.to, () => removeRelation(this.plugin, edge.kind, edge.from, edge.to));
  },

  // Pan by dragging the background or scrolling; Ctrl/Cmd + wheel zooms around the pointer; Delete removes the
  // selected edge.
  wbEvents(viewport) {
    const wb = this.wb;
    viewport.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      if (wb.selected) { wb.selected = ""; this.wbEdges(); }
      const from = { x: event.clientX - wb.x, y: event.clientY - wb.y };
      viewport.setPointerCapture?.(event.pointerId);
      viewport.classList.add("is-panning");
      const move = next => { wb.x = next.clientX - from.x; wb.y = next.clientY - from.y; wb.layer.style.transform = `translate(${wb.x}px, ${wb.y}px) scale(${wb.zoom})`; };
      const end = () => { viewport.removeEventListener("pointermove", move); viewport.removeEventListener("pointerup", end); viewport.classList.remove("is-panning"); this.wbApply(); };
      viewport.addEventListener("pointermove", move); viewport.addEventListener("pointerup", end);
    });
    viewport.addEventListener("wheel", event => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const box = viewport.getBoundingClientRect();
        this.wbZoom(wb.zoom * Math.exp(-event.deltaY * 0.002), event.clientX - box.left, event.clientY - box.top);
      } else { wb.x -= event.deltaX; wb.y -= event.deltaY; this.wbApply(); }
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
