"use strict";

const { Menu, Notice } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const graph = require("../../orbit-collab-core/task-graph");
const { statusChip } = require("../../orbit-collab-core/pickers");
const { element, assigneesOf, waitingOf, dueLabel, isOverdue, MENTION_KINDS, errorText, plainTitleOf, memberLabelMap, kitControls } = require("./ui");
const { addRelation, removeRelation } = require("./modals");

const CARD = Object.freeze({ width: 240, height: 96 });
const SNAP = 8, CULL = 240, MIN_Z = 0.25, MAX_Z = 2, Z_STEP = 1.25, WHEEL_Z = 0.002;
const SAVE_MS = 5000, SAVE_RETRY_MAX_MS = 300000, TIDY_MS = 4000, GAP = 32, COLS = 8, LAYER_GAP = 24, FIT_PAD = 48;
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
const movedLater = (own, known) => !known || !validStamp(known.at) || (validStamp(own.at) && Date.parse(own.at) > Date.parse(known.at));
const overlaps = (p, v) => p.x + CARD.width >= v.left && p.x <= v.right && p.y + CARD.height >= v.top && p.y <= v.bottom;
const byCreated = (a, b) => String(a.values.createdAt || "").localeCompare(String(b.values.createdAt || "")) || a.id.localeCompare(b.id);
const rememberFold = wb => wb.snapshotStore?.write([...wb.folded].map(([id, p]) => [id, p.x, p.y, p.at]));
const posOf = (wb, id) => wb.drag?.id === id && wb.drag.moved ? wb.drag : (wb.pending.get(id) || wb.folded.get(id) || wb.auto.get(id) || { x: 0, y: 0 });

function stampAfter(...values) {
  let ms = Date.now();
  for (const v of values) {
    const p = Date.parse(v || "");
    if (Number.isFinite(p) && p >= ms) ms = p + 1;
  }
  return new Date(ms).toISOString();
}

function sameLayoutMap(a, b) {
  if (a.size !== b.size) return false;
  for (const [id, e] of a) {
    const o = b.get(id);
    if (!o || e.x !== o.x || e.y !== o.y || e.at !== o.at) return false;
  }
  return true;
}

function unsupportedLayoutError(err) {
  if (UNSUPPORTED_CODES.includes(err?.code) || UNSUPPORTED_CODES.includes(err?.detail)) return true;
  const msg = String(err?.message || "").trim();
  return UNSUPPORTED_MSGS.some(text => msg === text || msg === t(text) || msg.startsWith(`${text.replace(/\.$/, "")}:`));
}

function stateOf(view) {
  if (view.wb) return view.wb;
  const wb = view.wb = {
    x: 40, y: 40, zoom: 1, folded: new Map(), pending: new Map(), saved: new Map(), errors: new Map(),
    selected: "", unsupported: false, loading: null, batches: new Map(), closing: false, tidyTimer: 0,
    nodes: [], byId: new Map(), edges: [], edgesById: new Map(), cycles: new Set(), snapshot: null,
    cards: new Map(), edgeEls: new Map(), edgesBuilt: false, defsEl: null,
    auto: new Map(), autoKey: "", view: null, rect: null, mergedRead: null,
    frames: new Map(), gesture: null, drag: null, wheel: null, resizeObserver: null,
    layoutLoad: null, snapshotStore: null, loadedOnce: false,
  };
  const app = view.app || view.plugin?.app;
  try {
    if (typeof app?.loadLocalStorage === "function") {
      wb.snapshotStore = require("../../orbit-core/storage/view-snapshot").viewSnapshot(app, { plugin: "orbit-board", view: "whiteboard-layout", version: 1 });
    }
  } catch {}
  for (const e of Array.isArray(wb.snapshotStore?.read()?.model) ? wb.snapshotStore.read().model : []) {
    if (Array.isArray(e) && typeof e[0] === "string" && e[0] && finite(e[1]) && finite(e[2]) && validStamp(e[3])) {
      wb.folded.set(e[0], { x: e[1], y: e[2], at: e[3] });
    }
  }
  return wb;
}

function moveOrigin(wb, id, actor) {
  return wb.batches.get(actor)?.pending.get(id)?.origin || { position: wb.folded.get(id) || null };
}

function queueMoves(view, nodes, actor = view.plugin.provider()?.getActor?.()) {
  if (!nodes.length) return null;
  const wb = view.wb;
  if (!actor) { view.showStatus(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.")); return null; }
  let batch = wb.batches.get(actor);
  if (!batch) {
    batch = { actor, pending: new Map(), timer: 0, failures: 0, error: "", notified: "" };
    wb.batches.set(actor, batch);
  }
  for (const n of nodes) {
    n.origin ||= moveOrigin(wb, n.id, actor);
    batch.pending.set(n.id, n);
  }
  if (wb.snapshot?.actor === actor) wb.pending = batch.pending;
  view.plugin.unsavedLayouts?.add(view);
  return batch;
}

function saveAfter(view, batch, delay) {
  clearTimeout(batch.timer);
  batch.timer = setTimeout(() => { batch.timer = 0; void view.wbSave(batch); }, delay);
}

function layoutSaved(view, batch) {
  const wb = view.wb;
  if (batch.pending.size || wb.batches.get(batch.actor) !== batch) return;
  clearTimeout(batch.timer);
  wb.batches.delete(batch.actor);
  if (!wb.batches.size) view.plugin.unsavedLayouts?.delete(view);
  if (batch.error && view.statusText?.textContent === batch.error) view.showStatus("");
  batch.failures = 0;
  batch.error = batch.notified = "";
}

function layoutRefused(view, batch, error) {
  const retries = view.plugin.active !== false, value = errorText(error);
  const text = retries ? t("The new card positions are not saved yet; Orbit tries again: {error}", { error: value }) : t("{field}: {value}", { field: t("Save layout"), value });
  if (view.wb.closing || !retries || !view.board?.isConnected) {
    if (batch.notified !== text) { new Notice(text); batch.notified = text; }
  } else if (view.statusText?.textContent !== text) view.showStatus(text);
  batch.error = text;
  batch.failures += 1;
  if (retries && !batch.timer) saveAfter(view, batch, Math.min(SAVE_MS * 2 ** batch.failures, SAVE_RETRY_MAX_MS));
}

function scheduleFrame(view, key, run, shouldMeasure = false) {
  const wb = stateOf(view);
  const sched = require("../../orbit-core/runtime/frame").frameScheduler(view.board?.ownerDocument?.defaultView || null);
  if (shouldMeasure && !wb.frames.has("measure")) {
    wb.frames.set("measure", sched.read(() => { wb.frames.delete("measure"); measure(wb); }));
  }
  if (!wb.frames.has(key)) wb.frames.set(key, sched.write(() => { wb.frames.delete(key); run(); }));
}

function cancelFrame(wb, key) {
  const cancel = wb?.frames.get(key);
  if (cancel) { wb.frames.delete(key); cancel(); }
}

function measure(wb) {
  const box = wb?.viewport?.getBoundingClientRect?.();
  if (box?.width > 0 && box?.height > 0) wb.rect = { left: box.left, top: box.top, width: box.width, height: box.height };
  else wb.rect ||= { left: box?.left || 0, top: box?.top || 0, width: 1200, height: 800 };
  return wb.rect;
}

function applyZoom(wb, zoom, px, py) {
  const next = clamp(zoom, MIN_Z, MAX_Z);
  wb.x = px - (px - wb.x) * next / wb.zoom;
  wb.y = py - (py - wb.y) * next / wb.zoom;
  wb.zoom = next;
}

function writeCamera(wb) {
  const tf = `translate(${wb.x}px, ${wb.y}px) scale(${wb.zoom})`;
  const zt = `${Math.round(wb.zoom * 100)}%`;
  if (wb.layer.style.transform !== tf) wb.layer.style.transform = tf;
  if (wb.zoomLabel && wb.zoomLabel.textContent !== zt) wb.zoomLabel.textContent = zt;
}

function visibleRect(wb, slack) {
  const r = wb.rect || measure(wb), m = slack / wb.zoom;
  return { left: -wb.x / wb.zoom - m, top: -wb.y / wb.zoom - m, right: (r.width - wb.x) / wb.zoom + m, bottom: (r.height - wb.y) / wb.zoom + m };
}

function updateNotice(wb) {
  if (!wb?.notice) return;
  const text = wb.unsupported ? t("The layout is not saved: update Orbit Identity to share it.") : "";
  if (wb.notice.textContent !== text) wb.notice.textContent = text;
  wb.notice.hidden = !wb.unsupported;
}

function arrange(wb, tasks) {
  const stable = [...tasks].sort(byCreated);
  const shown = new Set(stable.map(item => item.id));
  const prepared = graph.prepare(wb?.snapshot?.tasks || stable);
  const edges = prepared.edges().filter(e => shown.has(e.from) && shown.has(e.to));
  const dirIds = new Set(edges.filter(e => e.kind !== "related").flatMap(e => [e.from, e.to]));
  const relEdges = edges.filter(e => e.kind === "related");
  const relIds = new Set(relEdges.flatMap(e => [e.from, e.to]));
  const places = new Map(), byCol = new Map();
  const directed = stable.filter(i => dirIds.has(i.id));
  const layered = prepared.layered(directed.map(i => i.id), CARD);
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
      cursorY = y + CARD.height + GAP;
    }
  };
  const relOnly = stable.filter(i => !dirIds.has(i.id) && relIds.has(i.id));
  const order = new Map(relOnly.map((i, idx) => [i.id, idx]));
  const nbrs = new Map(relOnly.map(i => [i.id, []])), seen = new Set();
  for (const e of relEdges) if (nbrs.has(e.from) && nbrs.has(e.to)) { nbrs.get(e.from).push(e.to); nbrs.get(e.to).push(e.from); }
  for (const seed of relOnly) {
    if (seen.has(seed.id)) continue;
    const comp = [], q = [seed.id];
    seen.add(seed.id);
    while (q.length) {
      const cur = q.shift();
      comp.push(cur);
      for (const n of nbrs.get(cur)) if (!seen.has(n)) { seen.add(n); q.push(n); }
    }
    rows(comp.sort((a, b) => order.get(a) - order.get(b)), Math.min(COLS, comp.length));
  }
  const loose = stable.filter(i => !dirIds.has(i.id) && !relIds.has(i.id)).map(i => i.id);
  if (loose.length) rows(loose, Math.max(1, Math.min(COLS, Math.ceil(Math.sqrt(loose.length)))));
  return places;
}

function autoPlaces(wb) {
  const free = [];
  let right = -Infinity, top = Infinity;
  for (const task of wb.nodes) {
    const p = wb.pending.get(task.id) || wb.folded.get(task.id);
    if (!p) free.push(task);
    else { right = Math.max(right, p.x + CARD.width); top = Math.min(top, p.y); }
  }
  const placed = Number.isFinite(right);
  const key = JSON.stringify([free.map(i => i.id), placed ? [right, top] : null]);
  if (wb.autoKey === key) return wb.auto;
  const dx = placed ? snap(right + GAP) : 0, dy = placed ? snap(top) : 0, places = new Map();
  for (const [id, p] of arrange(wb, free)) places.set(id, { x: p.x + dx, y: p.y + dy });
  wb.autoKey = key;
  return wb.auto = places;
}

function placeCard(card, p) {
  const key = `${p.x},${p.y}`;
  if (card._wbPlace !== key) { card._wbPlace = key; card.style.transform = `translate(${p.x}px, ${p.y}px)`; }
}

function patchCard(view, card, task) {
  const wb = view.wb, v = task.values, st = statusChip(task), people = assigneesOf(task), waiting = waitingOf(task);
  const labels = memberLabelMap(wb?.snapshot), err = wb?.errors?.get(task.id) || "";
  const sig = JSON.stringify([
    plainTitleOf(task), v.status || "", st.text, st.tone,
    v.due ? [dueLabel(v.due), isOverdue(v)] : null, people, waiting, people.map(l => labels.get(l) || ""), err, language(),
  ]);
  card._wbTask = task;
  if (card.dataset.wbSig === sig) return;
  card.dataset.wbSig = sig;
  card.dataset.status = v.status || "";
  card.classList.toggle("has-error", Boolean(err));
  card.replaceChildren();
  element(card, "div", "orbit-board-wb-title").textContent = plainTitleOf(task);
  const meta = element(card, "div", "orbit-board-wb-meta"), kitChip = kitControls().chip;
  kitChip(meta, { text: st.text, tone: st.tone, size: "s" });
  if (v.due) kitChip(meta, { text: dueLabel(v.due), tone: isOverdue(v) ? "red" : "gray", size: "s" }).classList.add("orbit-board-due");
  if (people.length || waiting.length) view.renderPeople(meta, people, wb.snapshot, { max: 3, waiting });
  if (err) {
    const line = element(card, "p", "orbit-board-wb-error");
    line.textContent = line.title = err;
    line.setAttribute("role", "alert");
  }
  element(card, "span", "orbit-board-wb-handle").setAttribute("aria-label", t("Drag to another card to connect them"));
}

function makeCard(view, task) {
  const card = element(view.wb.layer, "article", "orbit-board-wb-card orbit-ui-card");
  card.dataset.taskId = task.id;
  card.dataset.focusKey = `${task.id}-wb`;
  card.tabIndex = 0;
  patchCard(view, card, task);
  view.wb.cards.set(task.id, card);
  return card;
}

function placeRemove(view) {
  const wb = view.wb, entry = wb.selected ? wb.edgeEls.get(wb.selected) : null;
  if (!entry?.mid || !wb.overlay) { if (wb.remove) wb.remove.hidden = true; return; }
  if (wb.remove?.parentNode !== wb.overlay) {
    wb.remove = kitControls().actionBar(wb.overlay, {
      reveal: "always", float: true, label: t("Selected relation"),
      actions: [{ icon: "x", label: t("Remove relation"), action: "remove-relation", onClick: () => {
        const edge = wb.edges.find(i => i.key === wb.selected);
        if (edge) void removeEdge(view, edge);
      } }],
    }).el;
    wb.remove.classList.add("orbit-board-wb-remove");
  }
  wb.remove.hidden = false;
  wb.remove.dataset.edgeKey = wb.selected;
  const tf = `translate(${wb.x + entry.mid.x * wb.zoom}px, ${wb.y + entry.mid.y * wb.zoom}px) translate(-50%, -50%)`;
  if (wb.remove.style.transform !== tf) wb.remove.style.transform = tf;
}

function syncEdge(view, edge, viewRect, doc) {
  const wb = view.wb, svg = wb.svg;
  if (!wb.byId.has(edge.from) || !wb.byId.has(edge.to)) return null;
  const a = posOf(wb, edge.from), b = posOf(wb, edge.to);
  const x1 = a.x + CARD.width, y1 = a.y + CARD.height / 2, x2 = b.x, y2 = b.y + CARD.height / 2;
  if (Math.max(x1, x2) < viewRect.left || Math.min(x1, x2) > viewRect.right || Math.max(y1, y2) < viewRect.top || Math.min(y1, y2) > viewRect.bottom) return null;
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
  const bend = Math.max(40, Math.abs(x2 - x1) / 2);
  const d = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
  if (entry.d !== d) { entry.d = d; path.setAttribute("d", d); hit.setAttribute("d", d); }
  entry.mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  const cycle = wb.cycles.has(edge.key);
  const cls = `orbit-board-wb-edge is-${edge.kind}${cycle ? " is-cycle" : ""}${wb.selected === edge.key ? " is-selected" : ""}`;
  if (entry.cls !== cls) { entry.cls = cls; path.setAttribute("class", cls); }
  const marker = edge.kind === "blocks" ? `url(#${view.uid}-arrow)` : "";
  if (entry.marker !== marker) {
    entry.marker = marker;
    if (marker) path.setAttribute("marker-end", marker);
    else path.removeAttribute("marker-end");
  }
  const titleText = cycle ? t("This relation is part of a cycle of subtasks and prerequisites.") : t(EDGE_TITLES[edge.kind]);
  if (entry.titleText !== titleText) { entry.titleText = titleText; title.textContent = titleText; }
  return entry;
}

function drawEdges(view, onlyId = "") {
  const wb = view.wb, svg = wb.svg, doc = svg?.ownerDocument;
  if (!svg || typeof doc?.createElementNS !== "function") return;
  if (!wb.defsEl || wb.defsEl.parentNode !== svg) {
    const defs = wb.defsEl = doc.createElementNS(SVG, "defs"), mk = doc.createElementNS(SVG, "marker"), tip = doc.createElementNS(SVG, "path");
    for (const [k, v] of Object.entries({ id: `${view.uid}-arrow`, viewBox: "0 0 10 10", refX: "10", refY: "5", markerWidth: "8", markerHeight: "8", orient: "auto-start-reverse" })) mk.setAttribute(k, v);
    tip.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
    tip.setAttribute("class", "orbit-board-wb-tip");
    mk.appendChild(tip);
    defs.appendChild(mk);
    svg.insertBefore(defs, svg.firstChild);
  }
  const viewRect = wb.view || UNBOUNDED;
  const drop = k => { const e = wb.edgeEls.get(k); if (e) { e.path.remove(); e.hit.remove(); wb.edgeEls.delete(k); } };
  if (onlyId && wb.edgesBuilt) {
    for (const e of wb.edgesById.get(onlyId) || []) if (!syncEdge(view, e, viewRect, doc)) drop(e.key);
  } else {
    const keep = new Set();
    for (const e of wb.edges) if (syncEdge(view, e, viewRect, doc)) keep.add(e.key);
    for (const k of [...wb.edgeEls.keys()]) if (!keep.has(k)) drop(k);
    wb.edgesBuilt = true;
  }
  placeRemove(view);
}

function cull(view) {
  const wb = view.wb, viewRect = wb.view = visibleRect(wb, CULL);
  const focused = view.board?.ownerDocument?.activeElement?.closest?.(".orbit-board-wb-card")?.dataset?.taskId || "";
  for (const task of wb.nodes) {
    const p = posOf(wb, task.id), card = wb.cards.get(task.id);
    if (!overlaps(p, viewRect) && task.id !== wb.drag?.id && task.id !== focused) {
      if (card) { card.remove(); wb.cards.delete(task.id); }
      continue;
    }
    placeCard(card || makeCard(view, task), p);
  }
  drawEdges(view);
}

function camera(view) {
  const wb = view.wb;
  if (!wb?.layer) return;
  const wheel = wb.wheel;
  wb.wheel = null;
  if (wheel) {
    wb.x -= wheel.dx;
    wb.y -= wheel.dy;
    if (wheel.zoom !== 1) {
      const r = wb.rect || measure(wb);
      applyZoom(wb, wb.zoom * wheel.zoom, wheel.clientX - r.left, wheel.clientY - r.top);
    }
  }
  writeCamera(wb);
  const v = wb.view, need = visibleRect(wb, CULL / 2);
  if (v && need.left >= v.left && need.top >= v.top && need.right <= v.right && need.bottom <= v.bottom) placeRemove(view);
  else cull(view);
}

function selectEdge(view, key) {
  const wb = view.wb;
  wb.selected = wb.selected === key ? "" : key;
  for (const e of wb.edgeEls.values()) {
    const cls = `${e.cls.replace(" is-selected", "")}${e.edge.key === wb.selected ? " is-selected" : ""}`;
    if (e.cls !== cls) { e.cls = cls; e.path.setAttribute("class", cls); }
  }
  placeRemove(view);
}

async function editCard(view, cardId, action) {
  const wb = stateOf(view);
  try { await action(); wb.errors.delete(cardId); return { ok: true, error: "" }; }
  catch (err) { const text = errorText(err); wb.errors.set(cardId, text); return { ok: false, error: text }; }
  finally { const card = wb.cards.get(cardId); if (card?._wbTask) patchCard(view, card, card._wbTask); }
}

function removeEdge(view, edge) {
  view.wb.selected = "";
  placeRemove(view);
  return editCard(view, edge.to, () => removeRelation(view.plugin, edge.kind, edge.from, edge.to));
}

function beginGesture(view, doc, pointerId, { move, finish }) {
  const wb = stateOf(view);
  wb.gesture?.end(null, true);
  const gesture = { done: false };
  const match = e => e?.pointerId === undefined || pointerId === undefined || e.pointerId === pointerId;
  const handlers = [
    ["pointermove", e => { if (match(e)) (e.buttons === 0 ? gesture.end(null, false) : move(e)); }],
    ["pointerup", e => { if (match(e)) gesture.end(e, false); }],
    ["pointercancel", e => { if (match(e)) gesture.end(e, true); }],
  ];
  gesture.end = (e, cancelled, disposing = false) => {
    if (gesture.done) return;
    gesture.done = true;
    for (const [ev, fn] of handlers) doc.removeEventListener(ev, fn);
    if (wb.gesture === gesture) wb.gesture = null;
    finish(e, cancelled, disposing);
  };
  for (const [ev, fn] of handlers) doc.addEventListener(ev, fn);
  return wb.gesture = gesture;
}

function openCard(view, card) {
  const id = card?._wbTask?.id || card?.dataset?.taskId;
  if (id) void view.plugin.run("Open details", () => (typeof view.openDetail === "function" ? view.openDetail("task", id) : view.plugin.openTask(id)), null, view);
}

function build(view, doc) {
  const wb = view.wb;
  view.wbDispose();
  Object.assign(wb, { edgeEls: new Map(), edgesBuilt: false, defsEl: null, remove: null, view: null, rect: null, emptyEl: null });
  view.board.replaceChildren();
  const bar = view.wbBar || element(view.board, "div", "orbit-board-wb-bar");
  bar.replaceChildren();
  const zoomTo = next => { const r = wb.rect || measure(wb); applyZoom(wb, next, r.width / 2, r.height / 2); camera(view); };
  const icon = (name, label, onClick, key) => {
    const ctrl = kit.iconButton(bar, { icon: name, label: t(label), size: "small", onClick });
    ctrl.dataset.focusKey = ctrl.dataset.action = `wb-${key}`;
  };
  wb.notice = element(bar, "span", "orbit-board-wb-notice");
  icon("zoom-out", "Zoom out", () => zoomTo(wb.zoom / Z_STEP), "zoom-out");
  wb.zoomLabel = element(bar, "span", "orbit-board-wb-zoom");
  icon("zoom-in", "Zoom in", () => zoomTo(wb.zoom * Z_STEP), "zoom-in");
  const fit = kit.button(bar, { label: t("Fit to window"), icon: "scan", variant: "quiet", size: "small", onClick: () => view.wbFit() });
  fit.dataset.focusKey = fit.dataset.action = "wb-fit";
  const tidy = kit.button(bar, {
    label: t("Tidy layout"), icon: "layout-grid", variant: "quiet", size: "small",
    onClick: () => {
      const label = tidy.querySelector(".orbit-ui-btn-label");
      clearTimeout(wb.tidyTimer);
      wb.tidyTimer = 0;
      if (tidy.dataset.armed !== "true") {
        tidy.dataset.armed = "true";
        if (label) label.textContent = t("Press again to arrange every task shown");
        wb.tidyTimer = setTimeout(() => { wb.tidyTimer = 0; delete tidy.dataset.armed; if (label) label.textContent = t("Tidy layout"); }, TIDY_MS);
        return;
      }
      delete tidy.dataset.armed;
      if (label) label.textContent = t("Tidy layout");
      const places = arrange(wb, wb.nodes);
      const at = stampAfter(...wb.nodes.map(i => wb.folded.get(i.id)?.at), ...wb.nodes.map(i => wb.pending.get(i.id)?.at));
      const batch = queueMoves(view, wb.nodes.filter(task => places.has(task.id)).map(({ id }) => ({ id, ...places.get(id), at })));
      view.wbApply();
      if (batch) void view.wbSave(batch);
    },
  });
  tidy.dataset.focusKey = tidy.dataset.action = "wb-tidy";
  const viewport = wb.viewport = element(view.board, "div", "orbit-board-wb-viewport");
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "application");
  viewport.setAttribute("aria-label", t("Whiteboard"));
  const layer = wb.layer = element(viewport, "div", "orbit-board-wb-layer");
  const svg = wb.svg = doc.createElementNS?.(SVG, "svg") || element(layer, "div");
  svg.setAttribute("class", "orbit-board-wb-edges");
  if (svg.parentNode !== layer) layer.appendChild(svg);
  wb.overlay = element(viewport, "div", "orbit-board-wb-overlay");
  layer.addEventListener("pointerdown", e => {
    const card = e.target?.closest?.(".orbit-board-wb-card");
    if (!card || e.button !== 0 || !card._wbTask) return;
    e.stopPropagation();
    if (e.target.classList?.contains("orbit-board-wb-handle")) view.wbConnectDrag(e, card._wbTask);
    else view.wbMoveDrag(e, card, card._wbTask);
  });
  layer.addEventListener("dblclick", e => openCard(view, e.target?.closest?.(".orbit-board-wb-card")));
  layer.addEventListener("keydown", e => { if (e.key === 'Enter' && e.target?.classList?.contains("orbit-board-wb-card")) { e.preventDefault(); openCard(view, e.target); } });
  wb.svg.addEventListener("pointerdown", e => {
    const key = e.target?.dataset?.edgeKey;
    if (key && e.button === 0) { e.stopPropagation(); selectEdge(view, key); viewport.focus?.({ preventScroll: true }); }
  });
  wb.overlay.addEventListener("pointerdown", e => { if (e.target?.closest?.(".orbit-board-wb-remove")) e.stopPropagation(); });
  viewport.addEventListener("pointerdown", e => {
    if (e.button !== 0 || e.target?.closest?.(".orbit-board-wb-remove, .orbit-board-wb-card, .orbit-board-wb-hit")) return;
    if (wb.selected) selectEdge(view, "");
    const sx = wb.x, sy = wb.y, fx = e.clientX - wb.x, fy = e.clientY - wb.y;
    let moved = false;
    viewport.setPointerCapture?.(e.pointerId);
    viewport.classList.add("is-panning");
    beginGesture(view, viewport.ownerDocument, e.pointerId, {
      move: next => {
        const x = next.clientX - fx, y = next.clientY - fy;
        if (!moved && Math.hypot(x - sx, y - sy) < 2) return;
        if (!moved) { moved = true; view.plugin.holdDrag(view, "whiteboard"); }
        wb.x = x; wb.y = y;
        scheduleFrame(view, "camera", () => camera(view));
      },
      finish: (_end, cancelled, disposing) => {
        viewport.classList.remove("is-panning");
        if (!moved) return;
        view.plugin.releaseDrag("whiteboard");
        if (cancelled) { wb.x = sx; wb.y = sy; }
        if (!disposing) scheduleFrame(view, "camera", () => camera(view));
      },
    });
  });
  viewport.addEventListener("wheel", e => {
    e.preventDefault();
    const w = wb.wheel ||= { dx: 0, dy: 0, zoom: 1, clientX: 0, clientY: 0 };
    if (e.ctrlKey || e.metaKey) { w.zoom *= Math.exp(-e.deltaY * WHEEL_Z); w.clientX = e.clientX; w.clientY = e.clientY; }
    else { w.dx += e.deltaX || 0; w.dy += e.deltaY || 0; }
    scheduleFrame(view, "camera", () => camera(view), w.zoom !== 1);
  }, { passive: false });
  viewport.addEventListener("keydown", e => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && wb.selected) {
      const edge = wb.edges.find(i => i.key === wb.selected);
      if (edge) { e.preventDefault(); void removeEdge(view, edge); }
    }
  });
  const Observer = doc.defaultView?.ResizeObserver;
  if (typeof Observer === "function") {
    wb.resizeObserver = new Observer(() => scheduleFrame(view, "camera", () => camera(view), true));
    wb.resizeObserver.observe(viewport);
  }
}

const whiteboardPanel = {
  wbDispose() {
    const wb = this.wb;
    if (!wb) return;
    wb.gesture?.end(null, true, true);
    for (const cancel of [...wb.frames.values()]) cancel();
    wb.frames.clear();
    wb.wheel = null;
    clearTimeout(wb.tidyTimer);
    wb.tidyTimer = 0;
    wb.resizeObserver?.disconnect?.();
    wb.resizeObserver = null;
    wb.layoutLoad?.destroy();
    wb.layoutLoad = wb.loading = null;
    wb.snapshotStore?.flush?.();
  },

  renderWhiteboard(tasks, snapshot) {
    const wb = stateOf(this), doc = this.board.ownerDocument;
    this.board.classList.remove("is-scroll", "is-list", "is-lanes");
    this.board.classList.add("is-whiteboard");
    const nodes = tasks.filter(i => !MENTION_KINDS.includes(i.nativeKind));
    const byId = new Map(nodes.map(i => [i.id, i]));
    const canReuse = Boolean(wb.viewport?.parentNode === this.board && wb.layer?.parentNode === wb.viewport && wb.svg?.parentNode === wb.layer && this.wbBar?.isConnected);
    const prepared = graph.prepare(snapshot.tasks);
    const edges = prepared.edges().filter(e => byId.has(e.from) && byId.has(e.to));
    const edgesById = new Map();
    for (const e of edges) for (const id of [e.from, e.to]) (edgesById.get(id) || edgesById.set(id, []).get(id)).push(e);
    if (wb.snapshot?.actor !== snapshot.actor) wb.pending = wb.batches.get(snapshot.actor)?.pending || new Map();
    Object.assign(wb, { nodes, byId, snapshot, edges, edgesById, cycles: prepared.cycleKeys(), autoKey: "", cards: canReuse ? wb.cards : new Map() });
    if (!canReuse) build(this, doc);
    else {
      for (const [id, card] of [...wb.cards]) {
        const task = byId.get(id);
        if (task) patchCard(this, card, task);
        else if (wb.drag?.id !== id) { card.remove(); wb.cards.delete(id); }
      }
      if (wb.selected && !edges.some(e => e.key === wb.selected)) wb.selected = "";
    }
    if (!nodes.length) {
      if (wb.emptyEl?.parentNode !== wb.viewport) wb.emptyEl = element(wb.viewport, "p", "orbit-ui-empty orbit-board-empty", "No tasks match these filters. Clear the search or choose All.");
    } else if (wb.emptyEl) { wb.emptyEl.remove(); wb.emptyEl = null; }
    updateNotice(wb);
    this.wbApply();
    if (!canReuse || !wb.loadedOnce) { wb.loadedOnce = true; void this.wbLoad(); }
  },

  wbPosition(id) { return posOf(this.wb, id); },
  wbArrange(tasks) { return arrange(this.wb, tasks); },

  async wbLoad() {
    const wb = stateOf(this), api = this.plugin.provider();
    if (!api) return null;
    if (typeof api.request !== "function") { wb.unsupported = true; updateNotice(wb); return null; }
    if (!wb.layoutLoad) {
      const load = require("../../orbit-core/ui/load-state").createLoadState({
        onChange: snap => {
          if (wb.layoutLoad !== load) return;
          if (snap.phase === "error") {
            if (unsupportedLayoutError(snap.error)) wb.unsupported = true;
            else this.plugin.logger?.warn?.("board.layout-read-failed", { error: snap.error?.code || snap.error?.name || 'Error' });
            updateNotice(wb);
            return;
          }
          if (!snap.value || snap.value === wb.mergedRead) return;
          wb.mergedRead = snap.value;
          if (wb.unsupported) for (const batch of wb.batches.values()) saveAfter(this, batch, SAVE_MS);
          wb.unsupported = false;
          const folded = new Map();
          for (const n of Array.isArray(snap.value.nodes) ? snap.value.nodes : []) {
            if (typeof n?.id === "string" && finite(n.x) && finite(n.y)) folded.set(n.id, { x: n.x, y: n.y, at: String(n.at || "") });
          }
          for (const [id, own] of [...wb.saved]) if (movedLater(own, folded.get(id))) folded.set(id, own); else wb.saved.delete(id);
          const changed = !sameLayoutMap(folded, wb.folded);
          wb.folded = folded;
          updateNotice(wb);
          if (changed) { rememberFold(wb); if (wb.viewport?.isConnected) this.wbApply(); }
        },
      });
      wb.layoutLoad = load;
    }
    const settled = wb.layoutLoad.request(() => api.request({ operation: "board.layout.get" }), { coalesce: true, quiet: true });
    wb.loading = settled;
    const snap = await settled;
    if (wb.loading === settled) wb.loading = null;
    return snap;
  },

  wbMove(id, x, y, actor = this.plugin.provider()?.getActor?.(), origin) {
    const wb = stateOf(this), at = stampAfter(wb.folded.get(id)?.at, wb.batches.get(actor)?.pending.get(id)?.at);
    const batch = queueMoves(this, [{ id, x: snap(x), y: snap(y), at, origin }], actor);
    if (batch) saveAfter(this, batch, SAVE_MS);
    if (wb.viewport?.isConnected) this.wbApply();
  },

  async wbSave(batch) {
    const wb = this.wb;
    if (!wb?.batches.size) { this.plugin.unsavedLayouts?.delete(this); return false; }
    if (!batch) return (await Promise.all([...wb.batches.values()].map(b => this.wbSave(b)))).every(Boolean);
    clearTimeout(batch.timer);
    batch.timer = 0;
    const nodes = [...batch.pending.values()].filter(n => validStamp(n.at) && finite(n.x) && finite(n.y)).sort((a, b) => a.id.localeCompare(b.id));
    if (!nodes.length || wb.unsupported) { updateNotice(wb); return false; }
    const api = this.plugin.provider();
    if (api && typeof api.request !== "function") { wb.unsupported = true; updateNotice(wb); return false; }
    if (api && batch.writing?.api === api) {
      await batch.writing.done.catch(() => {});
      return !batch.pending.size || this.wbSave(batch);
    }
    const write = { api };
    try {
      if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
      const actor = api.getActor();
      if (!actor) throw new Error(t("Orbit Identity has not confirmed your account yet."));
      if (actor !== batch.actor) throw new Error(t("Switch back to @{login} to save these moves.", { login: batch.actor }));
      const moves = nodes.map(({ origin, ...n }) => ({ ...n, base: origin.position }));
      write.done = Promise.resolve(api.request({ operation: "board.layout.set", nodes: moves }));
      batch.writing = write;
      const result = await write.done;
      const conflicts = new Map((result?.conflicts || []).map(c => [c.id, c.current]));
      let replaced = false;
      for (const n of nodes) {
        const pending = batch.pending.get(n.id);
        if (pending === n) batch.pending.delete(n.id);
        if (conflicts.has(n.id)) {
          if (pending !== n) continue;
          const current = conflicts.get(n.id);
          wb.saved.delete(n.id);
          if (current) wb.folded.set(n.id, current);
          else wb.folded.delete(n.id);
          replaced = true;
          continue;
        }
        const place = { x: n.x, y: n.y, at: n.at };
        if (movedLater(place, n.origin.position)) n.origin.position = place;
        if (movedLater(place, wb.saved.get(n.id))) wb.saved.set(n.id, place);
        if (movedLater(place, wb.folded.get(n.id))) wb.folded.set(n.id, place);
      }
      rememberFold(wb);
      layoutSaved(this, batch);
      if (replaced) {
        const text = t("Some cards moved before this save, so Orbit kept the team's positions for those cards.");
        if (wb.closing || !this.board?.isConnected) new Notice(text);
        else this.showStatus(text);
        if (wb.viewport?.isConnected) this.wbApply();
      }
      return !replaced;
    } catch (err) {
      if (!nodes.some(n => batch.pending.get(n.id) === n)) return false;
      if (unsupportedLayoutError(err)) wb.unsupported = true;
      else {
        this.plugin.logger?.warn?.("board.layout-write-failed", { nodes: nodes.length, error: err?.name || 'Error' });
        layoutRefused(this, batch, err);
      }
      updateNotice(wb);
      return false;
    } finally {
      if (batch.writing === write) batch.writing = null;
    }
  },

  wbFit() {
    const wb = this.wb, { width: w, height: h } = measure(wb);
    if (!wb.nodes.length || !w) return;
    autoPlaces(wb);
    let l = Infinity, t0 = Infinity, r = -Infinity, b = -Infinity;
    for (const i of wb.nodes) {
      const p = posOf(wb, i.id);
      l = Math.min(l, p.x); t0 = Math.min(t0, p.y); r = Math.max(r, p.x + CARD.width); b = Math.max(b, p.y + CARD.height);
    }
    const z = wb.zoom = clamp(Math.min((w - FIT_PAD) / (r - l), (h - FIT_PAD) / (b - t0)), MIN_Z, MAX_Z);
    const at = (v, a, c) => Math.max(FIT_PAD / 2, (v - (c - a) * z) / 2) - a * z;
    wb.x = at(w, l, r);
    wb.y = at(h, t0, b);
    this.wbApply();
  },

  wbApply() {
    const wb = this.wb;
    if (!wb?.layer) return;
    measure(wb); autoPlaces(wb); writeCamera(wb); cull(this);
  },

  wbMoveDrag(e, card, task) {
    const wb = this.wb, id = task.id, start = { ...posOf(wb, id) }, from = { x: e.clientX, y: e.clientY };
    const drag = { id, actor: this.plugin.provider()?.getActor?.() || "", x: start.x, y: start.y, moved: false };
    const origin = moveOrigin(wb, id, drag.actor);
    card?.setPointerCapture?.(e.pointerId);
    beginGesture(this, (card || wb.viewport).ownerDocument, e.pointerId, {
      move: next => {
        const dx = (next.clientX - from.x) / wb.zoom, dy = (next.clientY - from.y) / wb.zoom;
        if (!drag.moved && Math.hypot(dx, dy) < 3) return;
        if (!drag.moved) { drag.moved = true; wb.drag = drag; this.plugin.holdDrag(this, "whiteboard"); }
        drag.x = start.x + dx; drag.y = start.y + dy;
        scheduleFrame(this, "move", () => {
          if (!wb.drag?.moved || !wb.layer) return;
          const tsk = wb.byId.get(wb.drag.id), c = wb.cards.get(wb.drag.id) || (tsk ? makeCard(this, tsk) : null);
          if (c) { c.classList.add("is-moving"); placeCard(c, wb.drag); }
          drawEdges(this, wb.drag.id);
        });
      },
      finish: (_end, cancelled, disposing) => {
        cancelFrame(wb, "move");
        if (wb.drag === drag) wb.drag = null;
        if (!drag.moved) return;
        this.plugin.releaseDrag("whiteboard");
        wb.cards.get(id)?.classList.remove("is-moving");
        if (!cancelled) this.wbMove(id, drag.x, drag.y, drag.actor, origin);
        else if (!disposing) this.wbApply();
        this.plugin.notify();
      },
    });
  },

  wbConnectDrag(e, task) {
    const wb = this.wb, doc = wb.viewport.ownerDocument, start = { ...posOf(wb, task.id) }, line = doc.createElementNS?.(SVG, "path");
    if (!line) return;
    line.setAttribute("class", "orbit-board-wb-draft");
    wb.svg.appendChild(line);
    const box = measure(wb);
    let latest = e;
    this.plugin.holdDrag(this, "whiteboard");
    beginGesture(this, doc, e.pointerId, {
      move: next => {
        latest = next;
        scheduleFrame(this, "connect", () => {
          if (!line.parentNode) return;
          line.setAttribute("d", `M ${start.x + CARD.width} ${start.y + CARD.height / 2} L ${(latest.clientX - box.left - wb.x) / wb.zoom} ${(latest.clientY - box.top - wb.y) / wb.zoom}`);
        });
      },
      finish: (end, cancelled) => {
        cancelFrame(wb, "connect");
        line.remove();
        this.plugin.releaseDrag("whiteboard");
        if (cancelled || !end) return;
        const target = doc.elementFromPoint?.(end.clientX, end.clientY)?.closest?.(".orbit-board-wb-card")?.dataset.taskId;
        if (!target || target === task.id || typeof Menu !== "function") return;
        const menu = new Menu();
        for (const [kind, label, glyph] of CONNECT) {
          menu.addItem(i => i.setTitle(t(label)).setIcon(glyph).onClick(() => { void editCard(this, target, () => addRelation(this.plugin, kind, task.id, target)); }));
        }
        menu.showAtMouseEvent(end);
      },
    });
  },

  connectTasks(kind, from, to) { return editCard(this, to, () => addRelation(this.plugin, kind, from, to)); },
};

module.exports = { whiteboardPanel };
