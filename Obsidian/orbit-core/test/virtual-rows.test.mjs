import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { renderEnv } from "./helpers/render-dom.mjs";

const require = createRequire(import.meta.url);
const { virtualRows, VIRTUAL_ROWS_OVERSCAN_ROWS } = require("../ui/virtual-rows.js");

const QUIET = { frames: 0, timers: 0, idles: 0, tasks: 0, ports: 0 };
const ROW_PX = 20;
const VIEW_PX = 200;
const items = (count, prefix = "item") => Array.from({ length: count }, (_, index) => ({ id: `${prefix}-${index}`, label: `${prefix} ${index}` }));

function fixture(env, { overscan = 2, header = 0, failOn = null, tag = "div" } = {}) {
  const scroller = env.element("div", { className: "scroller", parent: env.doc.body });
  scroller.viewportHeight = VIEW_PX;
  if (header) env.element("header", { parent: scroller, height: header });
  const container = env.element(tag, { className: "list", parent: scroller });
  const calls = { create: 0, update: 0 };
  const rows = virtualRows(container, {
    rowHeight: ROW_PX,
    overscan,
    root: scroller,
    key: item => item.id,
    sig: item => item.label,
    create: item => {
      calls.create += 1;
      if (failOn === item.id) throw new Error(`cannot build ${item.id}`);
      const row = env.element("div", { className: "row", height: ROW_PX, attributes: { role: "listitem", tabindex: "-1" } });
      row.textContent = item.label;
      return row;
    },
    update: (node, item) => {
      calls.update += 1;
      node.textContent = item.label;
    },
  });
  const drawn = () => container.children.filter(node => node.classList.contains("row")).map(node => node.dataset.key);
  const pads = () => container.children.filter(node => node.classList.contains("orbit-ui-virtual-pad")).map(node => node.style.height);
  return { scroller, container, rows, calls, drawn, pads };
}

const keyRange = (first, last) => Array.from({ length: last - first }, (_, offset) => `item-${first + offset}`);

describe("virtualRows", () => {
  it("only the rows in view plus overscan exist, and the pads keep the full height", () => {
    const env = renderEnv();
    const { rows, drawn, pads, container } = fixture(env);
    rows.set(items(1000));
    assert.deepEqual(drawn(), []);
    env.frame();
    assert.deepEqual(drawn(), keyRange(0, VIEW_PX / ROW_PX + 2));
    assert.deepEqual(pads(), ["0px", `${(1000 - 12) * ROW_PX}px`]);
    assert.equal(container.contentHeightPx(), 1000 * ROW_PX);
    assert.equal(VIRTUAL_ROWS_OVERSCAN_ROWS, 6);
  });

  it("layout is read only in the scheduler's read phase, never by set() or a build, and never after a write", async () => {
    const env = renderEnv();
    const { rows, scroller } = fixture(env);
    rows.set(items(1000));
    assert.equal(env.counts.layoutReads, 0);
    env.frame();
    env.scroll(scroller, 1234);
    env.frame();
    rows.set(items(900));
    const done = rows.scrollToKey("item-700");
    await env.drain();
    assert.equal(await done, true);
    assert.ok(env.counts.layoutReads > 0);
    assert.equal(env.counts.layoutReadsOutsideFrame, 0);
    assert.equal(env.counts.thrash, 0);
  });

  it("scrolling draws the new range in the next frame and keeps the rows that stay in place", () => {
    const env = renderEnv();
    const { rows, scroller, drawn, pads } = fixture(env);
    rows.set(items(1000));
    env.frame();
    env.resetCounts();
    env.scroll(scroller, 100);
    env.frame();
    assert.deepEqual(drawn(), keyRange(3, 17));
    assert.deepEqual(pads(), [`${3 * ROW_PX}px`, `${(1000 - 17) * ROW_PX}px`]);
    assert.equal(env.counts.moved, 0);
    assert.equal(env.counts.created, 5);
  });

  it("several scroll events in one frame cost one read phase and one write", () => {
    const env = renderEnv();
    const { rows, scroller, drawn } = fixture(env);
    rows.set(items(1000));
    env.frame();
    env.resetCounts();
    env.scroll(scroller, 40);
    env.scroll(scroller, 80);
    env.scroll(scroller, 2000);
    env.frame();
    assert.equal(env.counts.layoutReads, 5);
    assert.deepEqual(drawn(), keyRange(98, 112));
  });

  it("set() keeps the nodes of keys that stay and updates only rows whose sig changed", () => {
    const env = renderEnv();
    const { rows, calls, container } = fixture(env);
    const data = items(1000);
    rows.set(data);
    env.frame();
    const before = container.children.find(node => node.dataset.key === "item-4");
    calls.create = 0;
    rows.set(data.map(item => (item.id === "item-4" ? { ...item, label: "changed" } : { ...item })));
    env.frame();
    assert.equal(calls.create, 0);
    assert.equal(calls.update, 1);
    assert.equal(container.children.find(node => node.dataset.key === "item-4"), before);
    assert.equal(before.textContent, "changed");
  });

  it("scrollToKey scrolls the nearest edge to the row and resolves once the row is drawn", async () => {
    const env = renderEnv();
    const { rows, scroller, drawn } = fixture(env);
    rows.set(items(1000));
    env.frame();
    const below = rows.scrollToKey("item-500");
    env.frame();
    assert.equal(await below, true);
    assert.equal(scroller.scrollOffset, 501 * ROW_PX - VIEW_PX);
    assert.ok(drawn().includes("item-500"));
    const above = rows.scrollToKey("item-400");
    env.frame();
    assert.equal(await above, true);
    assert.equal(scroller.scrollOffset, 400 * ROW_PX);
    const visible = rows.scrollToKey("item-402");
    env.frame();
    assert.equal(await visible, true);
    assert.equal(scroller.scrollOffset, 400 * ROW_PX);
    assert.equal(await rows.scrollToKey("missing"), false);
  });

  it("a list that shrinks under the scroll position draws its last rows, not a blank range", () => {
    const env = renderEnv();
    const { rows, scroller, drawn } = fixture(env);
    rows.set(items(1000));
    env.frame();
    env.scroll(scroller, 9000);
    env.frame();
    rows.set(items(100));
    env.frame();
    assert.deepEqual(drawn(), keyRange(88, 100));
  });

  it("the list may start below other content of the scroller", () => {
    const env = renderEnv();
    const { rows, drawn } = fixture(env, { header: 100 });
    rows.set(items(1000));
    env.frame();
    assert.deepEqual(drawn(), keyRange(0, (VIEW_PX - 100) / ROW_PX + 2));
  });

  it("a larger viewport draws more rows after the ResizeObserver reports it", () => {
    const env = renderEnv();
    const { rows, scroller, drawn } = fixture(env);
    rows.set(items(1000));
    env.frame();
    env.resize(scroller, 400);
    env.frame();
    env.frame();
    assert.deepEqual(drawn(), keyRange(0, 400 / ROW_PX + 2));
  });

  it("rows with a list role carry aria-posinset and aria-setsize", () => {
    const env = renderEnv();
    const { rows, container } = fixture(env);
    rows.set(items(1000));
    env.frame();
    const row = container.children.find(node => node.dataset.key === "item-3");
    assert.equal(row.getAttribute("aria-posinset"), "4");
    assert.equal(row.getAttribute("aria-setsize"), "1000");
    rows.set(items(500));
    env.frame();
    assert.equal(row.getAttribute("aria-setsize"), "500");
  });

  it("the focused row stays while it scrolls out of range, so focus is never lost", () => {
    const env = renderEnv();
    const { rows, scroller, drawn, pads, container } = fixture(env);
    rows.set(items(1000));
    env.frame();
    const focused = container.children.find(node => node.dataset.key === "item-3");
    focused.focus();
    env.scroll(scroller, 5000);
    env.frame();
    assert.equal(env.doc.activeElement, focused);
    assert.deepEqual(drawn(), ["item-3", ...keyRange(248, 262)]);
    assert.deepEqual(pads(), [`${247 * ROW_PX}px`, `${(1000 - 262) * ROW_PX}px`]);
    assert.equal(container.contentHeightPx(), 1000 * ROW_PX);
    env.scroll(scroller, 0);
    env.frame();
    assert.deepEqual(drawn(), keyRange(0, 12));
  });

  it("a create that throws leaves a row-high placeholder, so the rows below keep their place", () => {
    const env = renderEnv();
    const { rows, container, pads } = fixture(env, { failOn: "item-2" });
    rows.set(items(1000));
    env.frame();
    assert.equal(env.errors.length, 1);
    assert.equal(container.contentHeightPx(), 1000 * ROW_PX);
    assert.equal(pads().length, 3);
  });

  it("a placeholder is built again with create, never handed to update, once its item changes", () => {
    const env = renderEnv();
    const scroller = env.element("div", { parent: env.doc.body });
    scroller.viewportHeight = VIEW_PX;
    const container = env.element("div", { parent: scroller });
    let broken = true;
    const updated = [];
    const rows = virtualRows(container, {
      rowHeight: ROW_PX,
      root: scroller,
      key: item => item.id,
      sig: item => item.label,
      create: item => (broken && item.id === "item-1" ? null : env.element("div", { className: "row", height: ROW_PX })),
      update: (node, item) => updated.push(item.id),
    });
    const data = items(5);
    rows.set(data);
    env.frame();
    assert.match(env.errors[0].message, /returned no element for "item-1"/);
    broken = false;
    rows.set(data.map(item => ({ ...item, label: `${item.label}!` })));
    env.frame();
    assert.deepEqual(updated, ["item-0", "item-2", "item-3", "item-4"]);
    assert.equal(container.children.filter(node => node.classList.contains("row")).length, 5);
  });

  it("pads take the tag their container allows: li in lists and tr in tables", () => {
    const env = renderEnv();
    assert.equal(fixture(env, { tag: "ul" }).container.firstElementChild.tagName, "LI");
    assert.equal(fixture(env, { tag: "tbody" }).container.firstElementChild.tagName, "TR");
    assert.equal(fixture(env).container.firstElementChild.tagName, "DIV");
  });

  it("one ResizeObserver and one scroll listener, both released by dispose with the rows and pads", async () => {
    const env = renderEnv();
    const { rows, scroller, container } = fixture(env);
    assert.equal(env.observers(), 1);
    assert.equal(scroller.listenerCount(), 1);
    rows.set(items(1000));
    env.frame();
    const late = rows.scrollToKey("item-900");
    rows.dispose();
    rows.dispose();
    assert.equal(await late, false);
    assert.equal(env.observers(), 0);
    assert.equal(env.listeners({ connected: true }), 0);
    assert.equal(container.childNodes.length, 0);
    await env.drain();
    assert.deepEqual(env.pending(), QUIET);
    rows.set(items(10));
    await env.drain();
    assert.equal(container.childNodes.length, 0);
  });
});
