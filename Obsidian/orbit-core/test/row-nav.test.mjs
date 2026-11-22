import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { renderEnv } from "./helpers/render-dom.mjs";

const require = createRequire(import.meta.url);
const { rowNav, ROW_NAV_CLASS } = require("../ui/row-nav.js");
const { keyedList } = require("../ui/keyed-list.js");

const items = (count, prefix = "item") => Array.from({ length: count }, (_, index) => ({ id: `${prefix}-${index}`, label: `${prefix} ${index}` }));

function kitRow(env, item) {
  const row = env.element("div", { className: "row", attributes: { role: "listitem", tabindex: "0" } });
  row.dataset.key = item.id;
  const action = env.element("button", { className: "action", parent: row });
  action.textContent = item.label;
  return row;
}

function staticList(env, count, handlers = {}) {
  const container = env.element("div", { className: "list", parent: env.doc.body });
  const rows = items(count).map(item => {
    const row = kitRow(env, item);
    container.appendChild(row);
    return row;
  });
  const calls = [];
  const nav = rowNav(container, {
    rowSelector: ".row",
    onOpen: (row, event) => calls.push(["open", row.dataset.key, event.key]),
    onToggle: (row, event) => calls.push(["toggle", row.dataset.key, event.key]),
    onEscape: (row, event) => calls.push(["escape", row.dataset.key, event.key]),
    ...handlers,
  });
  return { container, rows, nav, calls };
}

function liveList(env, options = {}) {
  const container = env.element("div", { className: "list", parent: env.doc.body });
  const list = keyedList(container, {
    key: item => item.id,
    sig: item => item.label,
    create: item => kitRow(env, item),
    update: (node, item) => (options.rebuild ? kitRow(env, item) : undefined),
    keep: options.keep ?? 200,
    exit: options.exit ?? null,
  });
  const nav = rowNav(container, { rowSelector: ".row" });
  return { container, list, nav };
}

const tabs = rows => rows.map(row => row.getAttribute("tabindex"));
const activeKey = env => env.doc.activeElement?.dataset?.key ?? null;

describe("rowNav roving tabindex and keys", () => {
  it("one row is the tab stop: the first row gets tabindex 0 and the others -1", () => {
    const env = renderEnv();
    const { rows } = staticList(env, 4);
    assert.deepEqual(tabs(rows), ["0", "-1", "-1", "-1"]);
  });

  it("ArrowDown and ArrowUp move focus to the next and previous row, Home and End to the ends", () => {
    const env = renderEnv();
    const { rows } = staticList(env, 5);
    rows[0].focus();
    const down = env.key(rows[0], "ArrowDown");
    assert.equal(down.defaultPrevented, true);
    assert.equal(env.doc.activeElement, rows[1]);
    assert.deepEqual(tabs(rows), ["-1", "0", "-1", "-1", "-1"]);
    env.key(rows[1], "End");
    assert.equal(env.doc.activeElement, rows[4]);
    env.key(rows[4], "ArrowDown");
    assert.equal(env.doc.activeElement, rows[4]);
    env.key(rows[4], "ArrowUp");
    assert.equal(env.doc.activeElement, rows[3]);
    env.key(rows[3], "Home");
    assert.equal(env.doc.activeElement, rows[0]);
    const top = env.key(rows[0], "ArrowUp");
    assert.equal(top.defaultPrevented, true);
    assert.equal(env.doc.activeElement, rows[0]);
    assert.deepEqual(tabs(rows), ["0", "-1", "-1", "-1", "-1"]);
  });

  it("Enter opens, Space toggles and Escape calls onEscape, each with the row", () => {
    const env = renderEnv();
    const { rows, calls } = staticList(env, 3);
    rows[1].focus();
    assert.equal(env.key(rows[1], "Enter").defaultPrevented, true);
    assert.equal(env.key(rows[1], " ").defaultPrevented, true);
    assert.equal(env.key(rows[1], "Escape").defaultPrevented, true);
    assert.deepEqual(calls, [["open", "item-1", "Enter"], ["toggle", "item-1", " "], ["escape", "item-1", "Escape"]]);
  });

  it("a key without its handler is left to the host", () => {
    const env = renderEnv();
    const { rows } = staticList(env, 2, { onToggle: null, onEscape: null });
    rows[0].focus();
    assert.equal(env.key(rows[0], " ").defaultPrevented, false);
    assert.equal(env.key(rows[0], "Escape").defaultPrevented, false);
  });

  it("keys on a control inside a row are left to the control", () => {
    const env = renderEnv();
    const { rows, calls } = staticList(env, 3);
    const action = rows[0].querySelector(".action");
    action.focus();
    const event = env.key(action, "ArrowDown");
    env.key(action, "Enter");
    assert.equal(event.defaultPrevented, false);
    assert.equal(env.doc.activeElement, action);
    assert.deepEqual(calls, []);
  });

  it("a key that another handler took, or that has a modifier, is ignored", () => {
    const env = renderEnv();
    const { rows, calls } = staticList(env, 3);
    let ownOpen = 0;
    rows[0].addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      ownOpen += 1;
    });
    rows[0].focus();
    env.key(rows[0], "Enter");
    assert.equal(ownOpen, 1);
    assert.deepEqual(calls, []);
    for (const modifier of ["shiftKey", "altKey", "ctrlKey", "metaKey"]) {
      const event = env.key(rows[0], "ArrowDown", { [modifier]: true });
      assert.equal(event.defaultPrevented, false);
      assert.equal(env.doc.activeElement, rows[0]);
    }
    env.key(rows[0], "ArrowDown", { isComposing: true });
    assert.equal(env.doc.activeElement, rows[0]);
  });

  it("hidden rows and rows that cannot take focus are skipped", () => {
    const env = renderEnv();
    const { container, rows } = staticList(env, 6);
    rows[1].hidden = true;
    rows[2].unfocusable = true;
    const group = env.element("div", { parent: container, attributes: { hidden: "" } });
    group.appendChild(rows[3]);
    container.appendChild(rows[4]);
    container.appendChild(rows[5]);
    rows[0].focus();
    env.key(rows[0], "ArrowDown");
    assert.equal(env.doc.activeElement, rows[4]);
    assert.equal(rows[2].getAttribute("tabindex"), "-1");
    env.key(rows[4], "ArrowUp");
    assert.equal(env.doc.activeElement, rows[0]);
  });

  it("focus(key) moves the tab stop and focus to the row of that key", () => {
    const env = renderEnv();
    const { rows, nav } = staticList(env, 4);
    assert.equal(nav.focus("item-2"), true);
    assert.equal(env.doc.activeElement, rows[2]);
    assert.deepEqual(tabs(rows), ["-1", "-1", "0", "-1"]);
    assert.equal(nav.focus("missing"), false);
    assert.equal(env.doc.activeElement, rows[2]);
  });

  it("a click that focuses a row makes it the tab stop", () => {
    const env = renderEnv();
    const { rows } = staticList(env, 3);
    rows[2].focus();
    assert.deepEqual(tabs(rows), ["-1", "-1", "0"]);
    rows[1].querySelector(".action").focus();
    assert.deepEqual(tabs(rows), ["-1", "0", "-1"]);
  });

  it("a handler that throws is reported and the next key still works", () => {
    const env = renderEnv();
    const { rows } = staticList(env, 3, { onOpen: () => { throw new Error("open failed"); } });
    rows[0].focus();
    env.key(rows[0], "Enter");
    env.key(rows[0], "ArrowDown");
    assert.equal(env.doc.activeElement, rows[1]);
    assert.match(env.errors[0].message, /open failed/);
  });
});

describe("rowNav across list updates", () => {
  it("focus stays on the same key across a keyedList set() that moves its row", async () => {
    const env = renderEnv();
    const { list, container } = liveList(env);
    const data = items(8);
    list.set(data);
    await env.drain();
    list.nodeOf("item-3").focus();
    list.set([...data].reverse());
    await env.drain();
    assert.equal(activeKey(env), "item-3");
    assert.equal(container.querySelectorAll(".row[tabindex=\"0\"]").length, 1);
  });

  it("focus stays on the same key when its row is rebuilt as a new element", async () => {
    const env = renderEnv();
    const { list } = liveList(env, { rebuild: true });
    const data = items(5);
    list.set(data);
    await env.drain();
    const old = list.nodeOf("item-2");
    old.focus();
    list.set(data.map(item => (item.id === "item-2" ? { ...item, label: "renamed" } : item)));
    await env.drain();
    assert.notEqual(list.nodeOf("item-2"), old);
    assert.equal(env.doc.activeElement, list.nodeOf("item-2"));
  });

  it("focus stays on the same key when the whole list is drawn again", async () => {
    const env = renderEnv();
    const { container, rows } = staticList(env, 4);
    rows[2].focus();
    container.replaceChildren(...items(4).map(item => kitRow(env, item)));
    await env.settle();
    assert.equal(activeKey(env), "item-2");
    assert.notEqual(env.doc.activeElement, rows[2]);
  });

  it("when the focused row leaves, focus goes to the row that took its place", async () => {
    for (const blurOnRemove of [false, true]) {
      const env = renderEnv({ blurOnRemove });
      const { list } = liveList(env, { keep: 0 });
      const data = items(6);
      list.set(data);
      await env.drain();
      list.nodeOf("item-2").focus();
      list.set(data.filter(item => item.id !== "item-2"));
      await env.drain();
      assert.equal(activeKey(env), "item-3");
    }
  });

  it("focus the member moved elsewhere is never pulled back", async () => {
    const env = renderEnv();
    const outside = env.element("button", { parent: env.doc.body });
    const { list } = liveList(env);
    const data = items(4);
    list.set(data);
    await env.drain();
    list.nodeOf("item-1").focus();
    outside.focus();
    list.set(data.filter(item => item.id !== "item-1"));
    await env.drain();
    assert.equal(env.doc.activeElement, outside);
    list.nodeOf("item-2").focus();
    list.nodeOf("item-2").blur();
    await env.settle();
    list.set(data.filter(item => item.id !== "item-2"));
    await env.drain();
    assert.equal(env.doc.activeElement, env.doc.body);
  });

  it("new rows join with tabindex -1 and the tab stop survives a set() that removes it", async () => {
    const env = renderEnv();
    const { list, container } = liveList(env);
    list.set(items(3));
    await env.drain();
    assert.equal(list.nodeOf("item-0").getAttribute("tabindex"), "0");
    list.set(items(3).slice(1));
    list.append(items(2, "late"));
    await env.drain();
    const rows = container.querySelectorAll(".row");
    assert.deepEqual(rows.map(row => [row.dataset.key, row.getAttribute("tabindex")]), [
      ["item-1", "0"], ["item-2", "-1"], ["late-0", "-1"], ["late-1", "-1"],
    ]);
  });

  it("an empty list has no tab stop until rows arrive", async () => {
    const env = renderEnv();
    const { list, container } = liveList(env);
    assert.equal(container.querySelectorAll("[tabindex=\"0\"]").length, 0);
    list.set(items(2));
    await env.drain();
    assert.equal(list.nodeOf("item-0").getAttribute("tabindex"), "0");
    assert.equal(list.nodeOf("item-1").getAttribute("tabindex"), "-1");
  });

  it("rowNav adds orbit-ui-row-nav to its container, where the lists layer gives its rows one focus ring, and takes it away at dispose", () => {
    const env = renderEnv();
    const { container, nav } = staticList(env, 2);
    assert.equal(ROW_NAV_CLASS, "orbit-ui-row-nav");
    assert.ok(container.classList.contains("orbit-ui-row-nav"));
    assert.ok(container.classList.contains("list"));
    nav.dispose();
    assert.equal(container.classList.contains("orbit-ui-row-nav"), false);
    assert.ok(container.classList.contains("list"));
    const marked = env.element("div", { className: "list orbit-ui-row-nav", parent: env.doc.body });
    rowNav(marked, { rowSelector: ".row" }).dispose();
    assert.ok(marked.classList.contains("orbit-ui-row-nav"), "a class the caller set stays");
  });

  it("a tab stop that becomes hidden, inert or aria-hidden hands the stop to the next row that can take focus", async () => {
    const env = renderEnv();
    const { rows } = staticList(env, 4);
    rows[0].hidden = true;
    await env.settle();
    assert.deepEqual(tabs(rows), ["-1", "0", "-1", "-1"]);
    rows[1].setAttribute("aria-hidden", "true");
    await env.settle();
    assert.deepEqual(tabs(rows), ["-1", "-1", "0", "-1"]);
    rows[2].inert = true;
    await env.settle();
    assert.deepEqual(tabs(rows), ["-1", "-1", "-1", "0"]);
  });

  it("a row that is leaving through keyedList's exit is skipped by the arrow keys and never becomes the tab stop", async () => {
    const env = renderEnv();
    const exits = [];
    const { list, container } = liveList(env, { exit: (node, done) => exits.push(done) });
    const data = items(4);
    list.set(data);
    await env.drain();
    assert.equal(list.nodeOf("item-0").getAttribute("tabindex"), "0");
    list.set(data.slice(1));
    await env.settle();
    const leaving = container.querySelectorAll(".row").find(row => row.dataset.key === "item-0");
    assert.equal(leaving.inert, true);
    const stops = container.querySelectorAll(".row").filter(row => row.getAttribute("tabindex") === "0");
    assert.deepEqual(stops.map(row => row.dataset.key), ["item-1"]);
    list.nodeOf("item-2").focus();
    env.key(list.nodeOf("item-2"), "Home");
    assert.equal(activeKey(env), "item-1");
    for (const done of exits) done();
    await env.settle();
    assert.deepEqual(container.querySelectorAll(".row").filter(row => row.getAttribute("tabindex") === "0").map(row => row.dataset.key), ["item-1"]);
  });

  it("dispose removes every listener and the observer", async () => {
    const env = renderEnv();
    const { nav, container, rows } = staticList(env, 3);
    assert.equal(env.observers(), 1);
    assert.equal(container.listenerCount(), 3);
    nav.dispose();
    nav.dispose();
    assert.equal(env.observers(), 0);
    assert.equal(container.listenerCount(), 0);
    rows[0].focus();
    env.key(rows[0], "ArrowDown");
    assert.equal(env.doc.activeElement, rows[0]);
  });
});
