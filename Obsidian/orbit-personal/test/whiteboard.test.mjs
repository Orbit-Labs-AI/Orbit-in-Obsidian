import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { boardApp, settle as wait } from "./helpers/board-view.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { whiteboardPanel } = require("../plugins/orbit-board/src/whiteboard-panel.js");
const { viewOptions } = require("../plugins/orbit-board/src/view-options.js");
require("../../orbit-core/runtime/i18n.js").configureI18n({ language: "en" });

const uuid = index => `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
const settle = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function tasks(count) {
  return Array.from({ length: count }, (_, index) => ({ id: uuid(index + 1), nativeKind: "task", source: { personal: true, managed: true }, heads: ["h"],
    values: { title: `Task ${index + 1}`, status: "todo", parentId: "", blockedBy: index === 1 ? [uuid(1)] : [], related: [], createdAt: `2026-11-0${index + 1}T00:00:00.000Z` } }));
}

function domWithPrepend() {
  const env = renderEnv();
  for (const node of [env.doc.createElement("div"), env.doc.createElementNS?.("http://www.w3.org/2000/svg", "svg")].filter(Boolean)) {
    const proto = Object.getPrototypeOf(node);
    if (typeof proto.prepend !== "function") proto.prepend = function (child) { return this.insertBefore(child, this.firstChild ?? null); };
  }
  return env;
}

function whiteboard({ api = {} } = {}) {
  const env = domWithPrepend(), saves = [], shown = [], service = { ready: true };
  const workspace = { boardLayout: async () => ({ nodes: [] }), setBoardLayout: async layout => { saves.push(layout.nodes); }, ...api };
  const view = Object.assign(Object.create(null), whiteboardPanel, {
    uid: "wb-test", board: env.element("div", { parent: env.doc.body }), wbBar: null,
    plugin: { dragged: null, notify() {}, logger: { warn() {} }, provider: () => ({ workspace, ready: () => service.ready }), run: async (_label, action) => action() },
    contentEl: env.doc.body,
    showStatus(text) { shown.push(text); this.statusMsg = text; },
  });
  const list = tasks(2);
  view.renderWhiteboard(list, { tasks: list }, { boardLayout: 0 });
  return { env, view, saves, list, shown, service };
}

function pointer(env, target, type, { clientX = 0, clientY = 0 } = {}) {
  const event = Object.assign(env.event(type, { bubbles: true }), { button: 0, pointerId: 1, clientX, clientY });
  target.dispatchEvent(event);
  return event;
}

describe("Board's whiteboard", () => {
  it("a layout save during a drag sends only settled moves with valid times", async () => {
    const { env, view, saves, list } = whiteboard();
    view.wbMove(list[0].id, 80, 80);
    const card = view.wb.cards.get(list[1].id);
    pointer(env, card, "pointerdown", { clientX: 10, clientY: 10 });
    pointer(env, card, "pointermove", { clientX: 60, clientY: 60 });
    env.frame();
    assert.ok(card.classList.contains("is-moving"), "the card is being dragged");
    await view.wbSave();
    assert.equal(saves.length, 1);
    assert.deepEqual(saves[0].map(node => node.id), [list[0].id]);
    assert.ok(saves[0].every(node => Number.isFinite(Date.parse(node.at))));
    pointer(env, card, "pointerup", { clientX: 60, clientY: 60 });
    view.wbCleanup();
  });

  it("cancelling a second drag of a card keeps its first unsaved move", () => {
    const { env, view, list } = whiteboard(), id = list[0].id;
    view.wbMove(id, 160, 160);
    const first = view.wb.pending.get(id), card = view.wb.cards.get(id);
    pointer(env, card, "pointerdown", { clientX: 0, clientY: 0 });
    pointer(env, card, "pointermove", { clientX: 40, clientY: 40 });
    env.frame();
    assert.ok(card.classList.contains("is-moving"), "the card is being dragged");
    assert.notDeepEqual({ ...view.wbPosition(id) }, { ...first }, "the card follows the pointer");
    pointer(env, card, "pointercancel", { clientX: 40, clientY: 40 });
    assert.ok(view.wb.pending.get(id) === first, "the first move is still unsaved");
    assert.deepEqual({ ...view.wbPosition(id) }, { ...first });
    view.wbCleanup();
  });

  it("a relation edit that lands on the dragged card keeps the card, so the drag ends", async () => {
    const { env, view, list } = whiteboard(), id = list[1].id, card = view.wb.cards.get(id);
    pointer(env, card, "pointerdown", { clientX: 0, clientY: 0 });
    pointer(env, card, "pointermove", { clientX: 40, clientY: 40 });
    env.frame();
    assert.equal(view.plugin.dragged, "whiteboard");
    await view.wbEdit(id, async () => {});
    assert.ok(view.wb.cards.get(id) === card, "the dragged card stays");
    assert.ok(card.isConnected);
    pointer(env, card, "pointerup", { clientX: 40, clientY: 40 });
    assert.equal(view.plugin.dragged, null);
    view.wbCleanup();
  });

  it("Tidy layout needs two presses on the same button, and a cleanup of the whiteboard disarms it", () => {
    const { env, view } = whiteboard();
    const tidy = view.wb.tidyButton, press = () => tidy.dispatchEvent(env.event("click", { bubbles: true }));
    let tidied = 0;
    view.wbTidy = async () => { tidied++; };
    press();
    assert.equal(tidy.dataset.armed, "true");
    view.wbCleanup();
    assert.equal(tidy.dataset.armed, undefined);
    press();
    assert.equal(tidied, 0, "the press after the cleanup armed it again instead of tidying");
    press();
    assert.equal(tidied, 1);
    view.wbCleanup();
  });

  it("Remove relation can be pressed with a pointer", async () => {
    const { env, view } = whiteboard();
    view.wb.view = null;
    view.wb.selected = view.wb.edges[0].key;
    view.wbEdges();
    const remove = view.wb.remove;
    assert.ok(remove?.isConnected, "the remove button shows for the selected relation");
    const removed = [];
    view.wbRemoveEdge = edge => { removed.push(edge.key); };
    pointer(env, remove, "pointerdown");
    assert.ok(remove.isConnected, "pressing the button keeps it");
    assert.equal(view.wb.selected, view.wb.edges[0].key);
    remove.dispatchEvent(env.event("click", { bubbles: true }));
    assert.deepEqual(removed, [view.wb.edges[0].key]);
    view.wbCleanup();
  });

  it("a layout read asked for during another runs after it, and an older read never moves a saved card back", async () => {
    const reads = [];
    const { view, list } = whiteboard({ api: { boardLayout: () => { const read = deferred(); reads.push(read); return read.promise; } } });
    await settle();
    const id = list[0].id, stale = { id, x: 0, y: 0, at: "2026-11-01T00:00:00.000Z" };
    view.wbMove(id, 400, 320);
    await view.wbSave();
    const saved = view.wb.folded.get(id);
    const again = view.wbLoad();
    reads[0].resolve({ nodes: [stale] });
    await again;
    await settle();
    assert.equal(reads.length, 2, "the read asked for meanwhile ran afterwards");
    reads[1].resolve({ nodes: [stale] });
    await settle();
    assert.deepEqual({ ...view.wbPosition(id) }, { ...saved });
    view.wbCleanup();
  });

  it("a move is saved when the whiteboard gives way to another layout or tab before its five seconds are over", async () => {
    const { view, saves, list } = whiteboard();
    view.wbMove(list[0].id, 80, 80);
    view.wbCleanup();
    await settle();
    assert.deepEqual(saves.map(nodes => nodes.map(node => node.id)), [[list[0].id]]);
    assert.equal(view.wb.pending.size, 0);
  });

  it("a move that could not be saved is tried again with growing pauses until it is, and the message goes away", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let refuse = true;
    const tries = [], { view, list, shown } = whiteboard({ api: { setBoardLayout: async layout => { tries.push(layout.nodes.length); if (refuse) throw new Error("locked"); } } });
    view.wbMove(list[0].id, 80, 80);
    t.mock.timers.tick(5000);
    await settle();
    assert.match(shown.at(-1), /not saved yet/);
    t.mock.timers.tick(9999);
    await settle();
    assert.equal(tries.length, 1);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(tries.length, 2);
    refuse = false;
    t.mock.timers.tick(20000);
    await settle();
    assert.equal(tries.length, 3);
    assert.equal(view.wb.pending.size, 0);
    assert.equal(shown.at(-1), "");
    t.mock.timers.tick(600000);
    await settle();
    assert.equal(tries.length, 3);
    view.wbCleanup();
  });

  it("moves wait while Orbit in Obsidian Personal starts, because it would drop the places of tasks it has not read yet", async () => {
    const { view, saves, list, service } = whiteboard();
    service.ready = false;
    view.wbMove(list[0].id, 80, 80);
    assert.equal(await view.wbSave(), false);
    assert.equal(saves.length, 0);
    assert.equal(view.wb.pending.size, 1);
    service.ready = true;
    assert.equal(await view.wbSave(), true);
    assert.equal(saves.length, 1);
    view.wbCleanup();
  });

  it("applies GPU translate3d transform without reading offsetHeight in wbApply", () => {
    const { view } = whiteboard();
    let reads = 0;
    for (const card of view.wb.cards.values()) {
      Object.defineProperty(card, "offsetHeight", { get() { reads++; return 96; }, configurable: true });
    }
    view.wb.x = 120;
    view.wb.y = 45;
    view.wb.zoom = 1.25;
    view.wbApply();
    assert.equal(view.wb.layer.style.transform, "translate3d(120px,45px,0) scale(1.25)");
    assert.equal(reads, 0);
    view.wbCleanup();
  });
});

describe("Board's filter chips", () => {
  it("stay in place when the header renders again, so a focused chip keeps the focus", () => {
    const env = renderEnv(), box = env.element("div", { parent: env.doc.body });
    const view = Object.assign(Object.create(null), viewOptions, {
      mode: "tasks", filterChips: box, clearChips: null,
      filtersOf: () => ({ status: ["todo"], priority: ["high"] }), valueText: (field, values) => values.join(", "),
      openFilters() {}, clearFilter() {}, clearFilters() {},
    });
    view.renderChips();
    env.resetCounts();
    view.renderChips();
    assert.equal(env.counts.moved, 0);
    assert.equal(env.counts.inserted, 0);
    assert.deepEqual(box.children.map(node => node.dataset.field || "clear"), ["status", "priority", "clear"]);
  });
});

describe("Whiteboard positions of a Board tab", () => {
  const place = (board, id) => JSON.parse([...board.app.files].find(([path]) => path.includes("whiteboard--"))?.[1].split("\n").find(line => line.includes(id)) || "null");

  it("are saved when Obsidian quits, and a save that fails after the tab was closed is named once and tried again", async t => {
    const board = await boardApp(), view = await board.openView(), task = await board.workspace.createTask({ title: "Order seeds" });
    t.after(() => board.dispose());
    view.setLayout("whiteboard");
    await board.draw();
    view.wbMove(task.id, 400, 80);
    const writes = [];
    board.app.workspace.trigger("quit", { addPromise: promise => writes.push(promise) });
    await Promise.all(writes);
    assert.equal(place(board, task.id).x, 400);
    const save = board.workspace.setBoardLayout;
    board.workspace.setBoardLayout = async () => { throw new Error("locked"); };
    view.wbMove(task.id, 800, 80);
    await board.closeView(view);
    await wait();
    assert.equal(board.notices.length, 1);
    assert.match(board.notices[0], /not saved yet/);
    board.workspace.setBoardLayout = save;
    board.app.workspace.trigger("orbit-personal:changed");
    await wait();
    assert.equal(place(board, task.id).x, 800);
  });

  it("follow a move that arrives from another device", async t => {
    const board = await boardApp(), view = await board.openView(), task = await board.workspace.createTask({ title: "Order seeds" });
    t.after(() => board.dispose());
    view.setLayout("whiteboard");
    await board.draw();
    const path = "Orbit/data/state/whiteboard--22222222-2222-4222-8222-222222222222.jsonl";
    board.app.vault.trigger("create", board.app.put(path, `${JSON.stringify({ id: task.id, x: 640, y: 320, at: "2026-12-01T00:00:00.000Z" })}\n`));
    await board.draw();
    await wait();
    assert.deepEqual([view.wbPosition(task.id).x, view.wbPosition(task.id).y], [640, 320]);
  });
});
