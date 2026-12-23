import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { listenersOf } from "../../orbit-testkit/dom/events.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { openPage } from "./helpers/page.mjs";

const { source } = loader.createSandbox({});
const { rowNav, ROW_NAV_CLASS } = source("orbit-core/ui/row-nav.js");
const { keyedList } = source("orbit-core/ui/keyed-list.js");

const items = (count, prefix = "item") => Array.from({ length: count }, (_, index) => ({ id: `${prefix}-${index}`, label: `${prefix} ${index}` }));

function rowFor({ win }, item) {
  const row = win.createDiv({ cls: "row", attr: { role: "listitem", tabindex: "0", "data-key": item.id } });
  row.createEl("button", { cls: "action", text: item.label });
  return row;
}

function staticList(page, count, handlers = {}) {
  const container = page.doc.body.createDiv("list");
  const rows = items(count).map(item => container.appendChild(rowFor(page, item)));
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

function liveList(page, options = {}) {
  const container = page.doc.body.createDiv("list");
  const list = keyedList(container, {
    key: item => item.id,
    sig: item => item.label,
    create: item => rowFor(page, item),
    update: (node, item) => (options.rebuild ? rowFor(page, item) : undefined),
    keep: options.keep ?? 200,
    exit: options.exit ?? null,
  });
  const nav = rowNav(container, { rowSelector: ".row" });
  const rows = () => [...container.querySelectorAll(".row")];
  return { container, list, nav, rows, stops: () => rows().filter(row => row.getAttribute("tabindex") === "0").map(row => row.dataset.key) };
}

function press({ dom, win }, key, options) {
  let taken = null;
  win.addEventListener("keydown", event => { taken = event.defaultPrevented; }, { once: true });
  dom.press(key, options);
  return taken;
}

const tabs = rows => rows.map(row => row.getAttribute("tabindex"));
const activeKey = page => page.doc.activeElement?.dataset?.key ?? null;

describe("rowNav roving tabindex and keys", () => {
  it("one row is the tab stop: the first row gets tabindex 0 and the others -1", () => {
    const { rows } = staticList(openPage(), 4);
    assert.deepEqual(tabs(rows), ["0", "-1", "-1", "-1"]);
  });

  it("ArrowDown and ArrowUp move focus to the next and previous row, Home and End to the ends", () => {
    const page = openPage();
    const { rows } = staticList(page, 5);
    rows[0].focus();
    const walk = [["ArrowDown", "item-1"], ["End", "item-4"], ["ArrowDown", "item-4"], ["ArrowUp", "item-3"], ["Home", "item-0"], ["ArrowUp", "item-0"]];
    for (const [key, focused] of walk) {
      assert.equal(press(page, key), true, key);
      assert.equal(activeKey(page), focused, key);
      assert.deepEqual(tabs(rows), rows.map(row => (row.dataset.key === focused ? "0" : "-1")), key);
    }
  });

  it("Enter opens, Space toggles and Escape calls onEscape, each with the row", () => {
    const page = openPage();
    const { rows, calls } = staticList(page, 3);
    rows[1].focus();
    for (const key of ["Enter", " ", "Escape"]) assert.equal(press(page, key), true, key);
    assert.deepEqual(calls, [["open", "item-1", "Enter"], ["toggle", "item-1", " "], ["escape", "item-1", "Escape"]]);
  });

  it("a key without its handler is left to the host", () => {
    const page = openPage();
    const { rows } = staticList(page, 2, { onToggle: null, onEscape: null });
    rows[0].focus();
    for (const key of [" ", "Escape"]) assert.equal(press(page, key), false, key);
  });

  it("keys on a control inside a row are left to the control", () => {
    const page = openPage();
    const { rows, calls } = staticList(page, 3);
    const action = rows[0].querySelector(".action");
    let clicks = 0;
    action.addEventListener("click", () => { clicks += 1; });
    action.focus();
    for (const key of ["ArrowDown", "Enter", " "]) assert.equal(press(page, key), false, key);
    assert.equal(clicks, 2);
    assert.ok(page.doc.activeElement === action, "the control keeps the focus");
    assert.deepEqual(calls, []);
  });

  it("a key that another handler took, or that has a modifier, is ignored", () => {
    const page = openPage();
    const { rows, calls } = staticList(page, 3);
    let ownOpen = 0;
    rows[0].addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      ownOpen += 1;
    });
    rows[0].focus();
    press(page, "Enter");
    assert.equal(ownOpen, 1);
    assert.deepEqual(calls, []);
    for (const modifier of ["shift", "alt", "ctrl", "meta"]) {
      assert.equal(press(page, "ArrowDown", { [modifier]: true }), false, modifier);
      assert.equal(activeKey(page), "item-0", modifier);
    }
    rows[0].dispatchEvent(new page.win.KeyboardEvent("keydown", { key: "ArrowDown", isComposing: true, bubbles: true, cancelable: true }));
    assert.equal(activeKey(page), "item-0");
  });

  it("hidden rows and rows that cannot take focus are skipped", () => {
    const page = openPage();
    const { container, rows } = staticList(page, 6);
    rows[1].hidden = true;
    rows[2].style.visibility = "hidden";
    const group = container.createDiv({ attr: { hidden: "" } });
    group.appendChild(rows[3]);
    container.appendChild(rows[4]);
    container.appendChild(rows[5]);
    rows[0].focus();
    press(page, "ArrowDown");
    assert.equal(activeKey(page), "item-4");
    assert.equal(rows[2].getAttribute("tabindex"), "-1");
    press(page, "ArrowUp");
    assert.equal(activeKey(page), "item-0");
  });

  it("focus(key) moves the tab stop and focus to the row of that key", () => {
    const page = openPage();
    const { rows, nav } = staticList(page, 4);
    assert.equal(nav.focus("item-2"), true);
    assert.equal(activeKey(page), "item-2");
    assert.deepEqual(tabs(rows), ["-1", "-1", "0", "-1"]);
    assert.equal(nav.focus("missing"), false);
    assert.equal(activeKey(page), "item-2");
  });

  it("a click that focuses a row makes it the tab stop", () => {
    const page = openPage();
    const { rows } = staticList(page, 3);
    page.dom.click(rows[2]);
    assert.equal(activeKey(page), "item-2");
    assert.deepEqual(tabs(rows), ["-1", "-1", "0"]);
    page.dom.click(rows[1].querySelector(".action"));
    assert.deepEqual(tabs(rows), ["-1", "0", "-1"]);
  });

  it("a handler that throws is reported and the next key still works", () => {
    const page = openPage();
    const { rows } = staticList(page, 3, { onOpen: () => { throw new Error("open failed"); } });
    rows[0].focus();
    press(page, "Enter");
    press(page, "ArrowDown");
    assert.equal(activeKey(page), "item-1");
    assert.deepEqual(page.errors, ["open failed"]);
  });
});

describe("rowNav across list updates", () => {
  it("focus stays on the same key across a keyedList set() that moves its row", async () => {
    const page = openPage();
    const { list, stops } = liveList(page);
    const data = items(8);
    list.set(data);
    await page.clock.drain();
    list.nodeOf("item-3").focus();
    list.set([...data].reverse());
    await page.clock.drain();
    assert.equal(activeKey(page), "item-3");
    assert.deepEqual(stops(), ["item-3"]);
  });

  it("focus stays on the same key when its row is rebuilt as a new element", async () => {
    const page = openPage();
    const { list } = liveList(page, { rebuild: true });
    const data = items(5);
    list.set(data);
    await page.clock.drain();
    const old = list.nodeOf("item-2");
    old.focus();
    list.set(data.map(item => (item.id === "item-2" ? { ...item, label: "renamed" } : item)));
    await page.clock.drain();
    assert.ok(list.nodeOf("item-2") !== old, "the row was built again");
    assert.ok(page.doc.activeElement === list.nodeOf("item-2"), "the new row has the focus");
  });

  it("focus stays on the same key when the whole list is drawn again", async () => {
    const page = openPage();
    const { container, rows } = staticList(page, 4);
    rows[2].focus();
    container.replaceChildren(...items(4).reverse().map(item => rowFor(page, item)));
    await page.clock.settle();
    assert.equal(activeKey(page), "item-2");
    assert.ok(page.doc.activeElement !== rows[2], "a row drawn again has the focus");
  });

  it("when the focused row leaves, focus goes to the row that took its place", async () => {
    for (const tellsOfRemoval of [true, false]) {
      const page = openPage();
      if (!tellsOfRemoval) for (const type of ["blur", "focusout"]) page.win.addEventListener(type, event => event.stopImmediatePropagation(), true);
      const { list } = liveList(page, { keep: 0 });
      const data = items(6);
      list.set(data);
      await page.clock.drain();
      list.nodeOf("item-2").focus();
      list.set(data.filter(item => item.id !== "item-2"));
      await page.clock.drain();
      assert.equal(activeKey(page), "item-3");
    }
  });

  it("focus the member moved elsewhere is never pulled back", async () => {
    const page = openPage();
    const outside = page.doc.body.createEl("button", { text: "Outside" });
    const { list } = liveList(page);
    let data = items(4);
    list.set(data);
    await page.clock.drain();
    const without = async key => {
      data = data.filter(item => item.id !== key);
      list.set(data);
      await page.clock.drain();
    };
    list.nodeOf("item-1").focus();
    outside.focus();
    await without("item-1");
    assert.ok(page.doc.activeElement === outside, "the member's choice stays");
    const ways = { "item-2": row => row.blur(), "item-3": () => { outside.focus(); outside.blur(); } };
    for (const [key, leave] of Object.entries(ways)) {
      const row = list.nodeOf(key);
      row.focus();
      leave(row);
      await page.clock.settle();
      await without(key);
      assert.ok(page.doc.activeElement === page.doc.body, `nothing takes the focus back when ${key} goes`);
    }
  });

  it("new rows join with tabindex -1 and the tab stop survives a set() that removes it", async () => {
    const page = openPage();
    const { list, rows } = liveList(page);
    list.set(items(3));
    await page.clock.drain();
    assert.equal(list.nodeOf("item-0").getAttribute("tabindex"), "0");
    list.set(items(3).slice(1));
    list.append(items(2, "late"));
    await page.clock.drain();
    assert.deepEqual(rows().map(row => [row.dataset.key, row.getAttribute("tabindex")]), [
      ["item-1", "0"], ["item-2", "-1"], ["late-0", "-1"], ["late-1", "-1"],
    ]);
  });

  it("an empty list has no tab stop until rows arrive", async () => {
    const page = openPage();
    const { list, rows, stops } = liveList(page);
    assert.deepEqual(stops(), []);
    list.set(items(2));
    await page.clock.drain();
    assert.deepEqual(tabs(rows()), ["0", "-1"]);
  });

  it("rowNav adds orbit-ui-row-nav to its container, where the lists layer gives its rows one focus ring, and takes it away at dispose", () => {
    const page = openPage();
    const { container, nav } = staticList(page, 2);
    assert.equal(ROW_NAV_CLASS, "orbit-ui-row-nav");
    assert.ok(container.classList.contains("orbit-ui-row-nav"));
    assert.ok(container.classList.contains("list"));
    nav.dispose();
    assert.equal(container.classList.contains("orbit-ui-row-nav"), false);
    assert.ok(container.classList.contains("list"));
    const marked = page.doc.body.createDiv("list orbit-ui-row-nav");
    rowNav(marked, { rowSelector: ".row" }).dispose();
    assert.ok(marked.classList.contains("orbit-ui-row-nav"), "a class the caller set stays");
  });

  it("a tab stop that becomes hidden, inert or aria-hidden hands the stop to the next row that can take focus", async () => {
    const page = openPage();
    const { rows } = staticList(page, 4);
    rows[0].hidden = true;
    await page.clock.settle();
    assert.deepEqual(tabs(rows), ["-1", "0", "-1", "-1"]);
    rows[1].setAttribute("aria-hidden", "true");
    await page.clock.settle();
    assert.deepEqual(tabs(rows), ["-1", "-1", "0", "-1"]);
    rows[2].inert = true;
    await page.clock.settle();
    assert.deepEqual(tabs(rows), ["-1", "-1", "-1", "0"]);
  });

  it("a row that is leaving through keyedList's exit is skipped by the arrow keys and never becomes the tab stop", async () => {
    const page = openPage();
    const exits = [];
    const { list, rows, stops } = liveList(page, { exit: (node, done) => exits.push(done) });
    const data = items(4);
    list.set(data);
    await page.clock.drain();
    assert.equal(list.nodeOf("item-0").getAttribute("tabindex"), "0");
    list.set(data.slice(1));
    await page.clock.settle();
    assert.equal(rows().find(row => row.dataset.key === "item-0").inert, true);
    assert.deepEqual(stops(), ["item-1"]);
    list.nodeOf("item-2").focus();
    press(page, "Home");
    assert.equal(activeKey(page), "item-1");
    for (const done of exits) done();
    await page.clock.settle();
    assert.deepEqual(stops(), ["item-1"]);
  });

  it("dispose removes every listener and the observer", async () => {
    const page = openPage();
    const { nav, container, rows } = staticList(page, 3);
    assert.equal(page.dom.observers().length, 1);
    assert.equal(listenersOf(container).length, 3);
    nav.dispose();
    nav.dispose();
    assert.equal(page.dom.observers().length, 0);
    assert.equal(listenersOf(container).length, 0);
    rows[0].focus();
    assert.equal(press(page, "ArrowDown"), false);
    assert.equal(activeKey(page), "item-0");
  });
});
