import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";

import loader from "../../orbit-testkit/loader.cjs";
import { createRandom, defaultSeed } from "../../orbit-testkit/random.mjs";
import { QUIET, openPage } from "./helpers/page.mjs";

const { source } = loader.createSandbox({});
const { fadeOutRow, KEYED_LIST_FIRST_PAINT_ROWS, KEYED_LIST_SLICE_MS, KEYED_LIST_KEEP_ROWS, KEYED_LIST_EXIT_MS, KEYED_LIST_EXIT_KEYFRAMES, KEYED_LIST_MOTION, KEYED_LIST_EXIT_EASING, KEYED_LIST_GLIDE_EASING,
  KEYED_LIST_TALL_EASING, KEYED_LIST_GLIDE_LONGEST_MS, glideTiming } = source("orbit-core/ui/keyed-list.js");

const sandboxes = new WeakMap();
function listFactory({ dom, win }, language) {
  if (!sandboxes.has(win)) sandboxes.set(win, loader.createSandbox({}, { globals: dom.globals() }));
  const { source } = sandboxes.get(win), { keyedList } = source("orbit-core/ui/keyed-list.js");
  if (language) source("orbit-core/runtime/i18n.js").configureI18n({ language, catalogs: [source("orbit-core/locales/shared/keyed-list.js")] });
  return keyedList;
}

const items = (count, prefix = "item") => Array.from({ length: count }, (_, index) => ({ id: `${prefix}-${index}`, label: `${prefix} ${index}` }));
const rowsOf = container => [...container.children].filter(node => node.classList.contains("row"));
const keysOf = container => rowsOf(container).map(node => node.dataset.key);
const ids = list => list.map(item => item.id);

function increasingRunLength(values) {
  const best = values.map(() => 1);
  for (let index = 0; index < values.length; index += 1) {
    for (let before = 0; before < index; before += 1) {
      if (values[before] < values[index]) best[index] = Math.max(best[index], best[before] + 1);
    }
  }
  return Math.max(0, ...best);
}

function resetCounts({ dom: { counts } }) {
  for (const name of Object.keys(counts)) counts[name] = 0;
}

function fixture(page, options = {}) {
  const { costMs = 1, failOn = null, parent = page.doc.body, language, ...listOptions } = options;
  const { counts } = page.dom;
  const keyedList = listFactory(page, language);
  const container = options.container || parent.createDiv("list");
  const calls = { create: 0, update: 0, created: [], updated: [], discarded: [] };
  const list = keyedList(container, {
    key: item => item.id,
    sig: item => `${item.id}|${item.label}`,
    create: (item, ctx) => {
      calls.create += 1;
      calls.created.push(item.id);
      page.clock.spend(costMs);
      if (failOn === item.id) throw new Error(`cannot build ${item.id}`);
      return Object.assign(page.win.createDiv({ cls: "row", text: item.label, attr: { tabindex: "-1" } }), { context: ctx });
    },
    update: (node, item) => {
      calls.update += 1;
      calls.updated.push(item.id);
      page.clock.spend(costMs);
      node.textContent = item.label;
    },
    discard: (node, key) => calls.discarded.push(key),
    ...listOptions,
  });
  const reset = () => {
    resetCounts(page);
    calls.create = 0;
    calls.update = 0;
    calls.created = [];
    calls.updated = [];
    calls.discarded = [];
  };
  return { container, list, calls, counts, reset };
}

const tallRows = page => page.dom.css(".row", { height: "50px" });
const scrollingList = page => page.dom.css(".list", { height: "100px", "overflow-y": "auto" });

const pressMore = container => container.querySelector(".orbit-ui-sentinel-more").click();

async function finish(page, ...promises) {
  await page.clock.drain();
  await Promise.all(promises);
}

describe("keyedList budgets", () => {
  it("exports the contract defaults: firstPaint 24 rows, 6 ms slices, 200 kept rows", () => {
    assert.equal(KEYED_LIST_FIRST_PAINT_ROWS, 24);
    assert.equal(KEYED_LIST_SLICE_MS, 6);
    assert.equal(KEYED_LIST_KEEP_ROWS, 200);
  });

  it("an unchanged set() creates no node, calls no update and moves nothing", async () => {
    const page = openPage();
    const { list, calls, counts, reset, container } = fixture(page);
    const data = items(60);
    await finish(page, list.set(data));
    reset();
    const done = list.set(data.map(item => ({ ...item })));
    await finish(page, done);
    assert.deepEqual([counts.created, counts.inserted, counts.removed], [0, 0, 0]);
    assert.equal(calls.update, 0);
    assert.equal(calls.create, 0);
    assert.deepEqual(keysOf(container), ids(data));
  });

  it("set() builds at most firstPaint rows synchronously and the rest in slices of budgetMs", async () => {
    const page = openPage();
    const { list, calls, container } = fixture(page, { costMs: 1 });
    const done = list.set(items(100));
    assert.equal(calls.create, KEYED_LIST_FIRST_PAINT_ROWS);
    assert.deepEqual(keysOf(container), ids(items(KEYED_LIST_FIRST_PAINT_ROWS)));
    const perTurn = [];
    while (calls.create < 100) {
      const before = calls.create;
      page.paint();
      await page.clock.settle();
      perTurn.push(calls.create - before);
      assert.ok(perTurn.length < 100, "the list stopped making progress");
    }
    assert.ok(perTurn.every(count => count <= KEYED_LIST_SLICE_MS), `a turn built ${Math.max(...perTurn)} rows`);
    await finish(page, done);
    assert.deepEqual(keysOf(container), ids(items(100)));
    assert.deepEqual(page.pending(), QUIET);
  });

  it("a build performs no layout read", async () => {
    const page = openPage();
    const { list } = fixture(page, { more: { page: 30 } });
    const data = items(80);
    await finish(page, list.set(data));
    await finish(page, list.set(createRandom(7).shuffle(data).slice(10)));
    await finish(page, list.append(items(20, "extra")));
    assert.equal(page.dom.counts.layoutReads, 0);
  });

  it("a hidden window still draws every row, through message turns instead of frames", async () => {
    const page = openPage({ hidden: true });
    const { list, container } = fixture(page);
    const done = list.set(items(100));
    assert.equal(page.pending().frames, 0);
    await finish(page, done);
    assert.deepEqual(keysOf(container), ids(items(100)));
    assert.deepEqual(page.pending(), QUIET);
  });

  it("a row that cannot be placed is reported and the list's promise still settles", async () => {
    const page = openPage();
    const container = page.doc.body.createDiv();
    const list = listFactory(page)(container, {
      key: item => item.id,
      sig: item => item.label,
      firstPaint: 1,
      create: item => (item.id === "item-2" ? page.doc.body : page.win.createDiv("row")),
    });
    await finish(page, list.set(items(4)));
    assert.equal(page.errors.length, 1);
    assert.match(page.errors[0], /contains the parent/);
    assert.deepEqual(page.pending(), QUIET);
  });

  it("a superseded set() builds nothing more", async () => {
    const page = openPage();
    const { list, calls, container } = fixture(page);
    const first = list.set(items(100, "old"));
    assert.equal(calls.create, KEYED_LIST_FIRST_PAINT_ROWS);
    const second = list.set(items(5, "new"));
    await finish(page, first, second);
    assert.equal(calls.created.filter(id => id.startsWith("old-")).length, KEYED_LIST_FIRST_PAINT_ROWS);
    assert.deepEqual(keysOf(container), ids(items(5, "new")));
    assert.deepEqual(page.pending(), QUIET);
  });

  it("a reorder of n rows moves at most n minus the longest increasing run", async () => {
    const random = createRandom(42);
    const base = items(40);
    const permutations = [
      [...base].reverse(),
      [base[39], ...base.slice(0, 39)],
      [...base.slice(1), base[0]],
      [base[1], base[0], ...base.slice(2)],
      ...Array.from({ length: 25 }, () => random.shuffle(base)),
    ];
    for (const permutation of permutations) {
      const page = openPage();
      const { list, counts, reset, container } = fixture(page, { firstPaint: 100 });
      await finish(page, list.set(base));
      reset();
      await finish(page, list.set(permutation));
      const oldIndex = new Map(base.map((item, index) => [item.id, index]));
      const bound = base.length - increasingRunLength(permutation.map(item => oldIndex.get(item.id)));
      assert.ok(counts.inserted <= bound, `moved ${counts.inserted} rows, bound ${bound}`);
      assert.deepEqual([counts.created, counts.removed], [0, counts.inserted]);
      assert.deepEqual(keysOf(container), ids(permutation));
    }
  });

  it("a reversal moves n minus one rows, and a rotation or a swap moves one", async () => {
    const base = items(40);
    const cases = [
      [[...base].reverse(), 39],
      [[base[39], ...base.slice(0, 39)], 1],
      [[...base.slice(1), base[0]], 1],
      [[base[1], base[0], ...base.slice(2)], 1],
    ];
    for (const [permutation, moves] of cases) {
      const page = openPage();
      const { list, counts, reset } = fixture(page, { firstPaint: 100 });
      await finish(page, list.set(base));
      reset();
      await finish(page, list.set(permutation));
      assert.deepEqual([counts.inserted, counts.removed], [moves, moves]);
    }
  });

  it("set() with a per-call firstPaint lets the lists of one view share one budget", () => {
    const page = openPage();
    const view = page.doc.body.createDiv();
    const first = fixture(page, { parent: view });
    const second = fixture(page, { parent: view });
    first.list.set(items(20, "a"), { firstPaint: 15 });
    second.list.set(items(20, "b"), { firstPaint: KEYED_LIST_FIRST_PAINT_ROWS - 15 });
    assert.equal(first.calls.create + second.calls.create, KEYED_LIST_FIRST_PAINT_ROWS);
  });
});

describe("keyedList diff", () => {
  it("rows end in the order of the items whatever happened in between", async () => {
    const random = createRandom(defaultSeed(2026));
    const page = openPage();
    const { list, container } = fixture(page, { firstPaint: 5, keep: 8 });
    let model = [];
    let serial = 0;
    const fresh = () => ({ id: `n-${serial}`, label: `n ${serial++}` });
    const change = () => {
      if (random.bool(0.55)) {
        const kept = model.filter(() => random.bool(0.8)).map(item => (random.bool(0.15) ? { ...item, label: `${item.label}*` } : item));
        const added = Array.from({ length: random.int(0, 5) }, fresh);
        model = random.shuffle([...kept, ...added]).slice(0, 30);
        if (random.bool(0.3)) model = model.reverse();
        list.set(model);
      } else {
        const chunk = Array.from({ length: random.int(1, 6) }, fresh);
        model = [...model, ...chunk];
        list.append(chunk);
      }
    };
    for (let check = 1; check <= 60; check += 1) {
      for (let round = random.int(1, 7); round > 0; round -= 1) {
        change();
        for (let step = random.int(0, 3); step > 0; step -= 1) {
          await page.clock.settle();
          if (random.bool()) page.clock.frameSync();
          else page.clock.advanceSync(0);
        }
      }
      await page.clock.drain();
      const place = `check ${check} with ORBIT_SEED=${random.seed}`;
      assert.deepEqual(rowsOf(container).map(row => [row.dataset.key, row.textContent]), model.map(item => [item.id, item.label]), place);
      assert.ok(model.every(item => list.nodeOf(item.id)?.dataset.key === item.id), place);
      assert.equal(list.size, model.length, place);
    }
  });

  it("a changed sig updates its row in place and costs nothing for the others", async () => {
    const page = openPage();
    const { list, calls, counts, reset } = fixture(page);
    const data = items(30);
    await finish(page, list.set(data));
    const before = list.nodeOf("item-7");
    reset();
    const changed = data.map(item => (item.id === "item-7" ? { ...item, label: "renamed" } : item));
    await finish(page, list.set(changed));
    assert.deepEqual(calls.updated, ["item-7"]);
    assert.equal(calls.create, 0);
    assert.ok(list.nodeOf("item-7") === before);
    assert.equal(before.textContent, "renamed");
    assert.equal(counts.created, 0);
  });

  it("update may return a new element, which takes the old row's place", async () => {
    const page = openPage();
    const container = page.doc.body.createDiv();
    const discarded = [];
    const list = listFactory(page)(container, {
      key: item => item.id,
      sig: item => item.label,
      create: item => page.win.createDiv({ cls: "row", title: item.label }),
      update: (node, item) => page.win.createDiv({ cls: "row", title: item.label }),
      discard: (node, key) => discarded.push(key),
    });
    await finish(page, list.set(items(3)));
    const old = list.nodeOf("item-1");
    await finish(page, list.set([items(3)[0], { id: "item-1", label: "new" }, items(3)[2]]));
    const fresh = list.nodeOf("item-1");
    assert.ok(fresh !== old);
    assert.equal(fresh.getAttribute("title"), "new");
    assert.ok(old.parentNode === null);
    assert.deepEqual(keysOf(container), ["item-0", "item-1", "item-2"]);
    assert.deepEqual(discarded, ["item-1"]);
  });

  it("redraw() shows an item at once, and the next set() with the item from before draws the row back", async () => {
    const page = openPage();
    const { list, calls, reset } = fixture(page);
    const data = items(3);
    await finish(page, list.set(data));
    const row = list.nodeOf("item-1");
    reset();
    assert.equal(list.redraw({ id: "item-1", label: "renamed" }), true);
    assert.equal(row.textContent, "renamed");
    assert.equal(list.redraw({ id: "item-9", label: "not in the list" }), false);
    await finish(page, list.set(data));
    assert.deepEqual(calls.updated, ["item-1", "item-1"]);
    assert.equal(calls.create, 0);
    assert.ok(list.nodeOf("item-1") === row);
    assert.equal(row.textContent, "item 1");
  });

  it("redraw() of a row that still waits for its slice is kept, and the next set() draws the item from before", async () => {
    const page = openPage();
    const { list, calls, reset } = fixture(page, { firstPaint: 1, costMs: KEYED_LIST_SLICE_MS });
    const data = items(12);
    await finish(page, list.set(data));
    reset();
    const drawing = list.set(data.map(item => ({ ...item, label: `${item.label} new` })));
    assert.deepEqual(calls.updated, ["item-0"]);
    assert.equal(list.redraw({ id: "item-11", label: "pending" }), true);
    await finish(page, drawing);
    assert.equal(list.nodeOf("item-10").textContent, "item 10 new");
    assert.equal(list.nodeOf("item-11").textContent, "pending");
    assert.equal(calls.updated.filter(id => id === "item-11").length, 1);
    await finish(page, list.set(data));
    assert.equal(list.nodeOf("item-11").textContent, "item 11");
  });

  it("an update that throws half way is reported, and the next set() draws the row again, also with the item from before", async () => {
    const page = openPage();
    const { list } = fixture(page, {
      update: (node, item) => {
        node.textContent = item.label;
        if (item.label === "broken") throw new Error("cannot draw");
      },
    });
    const data = items(2);
    await finish(page, list.set(data));
    await finish(page, list.set([data[0], { id: "item-1", label: "broken" }]));
    assert.deepEqual(page.errors, ["cannot draw"]);
    await finish(page, list.set(data));
    assert.equal(list.nodeOf("item-1").textContent, "item 1");
  });

  it("each row carries its key as data-key, duplicates keep the first item and size counts the items", async () => {
    const page = openPage();
    const { list, container } = fixture(page);
    const data = [...items(4), { id: "item-1", label: "duplicate" }];
    await finish(page, list.set(data));
    assert.deepEqual(keysOf(container), ["item-0", "item-1", "item-2", "item-3"]);
    assert.equal(list.nodeOf("item-1").textContent, "item 1");
    assert.equal(list.size, 4);
    assert.ok(list.nodeOf("missing") === null);
    await finish(page, list.set([]));
    assert.equal(list.size, 0);
    assert.deepEqual(keysOf(container), []);
  });

  it("create and update receive the key, the index and the call's context", async () => {
    const page = openPage();
    const { list } = fixture(page);
    const context = { snapshot: "s1" };
    await finish(page, list.set(items(3), { context }));
    assert.deepEqual(list.nodeOf("item-2").context, { key: "item-2", index: 2, context });
  });

  it("a create that throws is reported, the other rows still draw and the next set() tries again", async () => {
    const page = openPage();
    const { list, calls, container } = fixture(page, { failOn: "item-2" });
    await finish(page, list.set(items(6)));
    assert.deepEqual(keysOf(container), ["item-0", "item-1", "item-3", "item-4", "item-5"]);
    assert.deepEqual(page.errors, ["cannot build item-2"]);
    await finish(page, list.set(items(6)));
    assert.equal(calls.created.filter(id => id === "item-2").length, 2);
  });
});

describe("keyedList streaming and cache", () => {
  it("append adds rows at the end without touching the drawn rows and skips keys it holds", async () => {
    const page = openPage();
    const { list, calls, counts, reset, container } = fixture(page);
    await finish(page, list.set(items(5)));
    reset();
    await finish(page, list.append([...items(3, "more"), { id: "item-0", label: "again" }]));
    assert.deepEqual(keysOf(container), [...ids(items(5)), ...ids(items(3, "more"))]);
    assert.equal(calls.update, 0);
    assert.equal(counts.removed, 0);
    assert.equal(calls.create, 3);
    assert.equal(list.nodeOf("item-0").textContent, "item 0");
  });

  it("the first firstPaint rows of a stream draw synchronously, whichever call brings them", async () => {
    const page = openPage();
    const { list, calls, container } = fixture(page, { firstPaint: 4 });
    await finish(page, list.set([]));
    list.append(items(3, "a"));
    assert.equal(calls.create, 3);
    const rest = list.append(items(3, "b"));
    assert.equal(calls.create, 4);
    await finish(page, rest);
    assert.deepEqual(keysOf(container), [...ids(items(3, "a")), ...ids(items(3, "b"))]);
  });

  it("a stream chunk that arrives while rows are still pending queues behind them", async () => {
    for (const paint of [2, 0]) {
      const page = openPage();
      const { list, container } = fixture(page, { firstPaint: 2 });
      const first = list.set(items(10, "a"), { firstPaint: paint });
      const second = list.append(items(4, "b"));
      await finish(page, first, second);
      assert.deepEqual(keysOf(container), [...ids(items(10, "a")), ...ids(items(4, "b"))]);
    }
  });

  it("a row that leaves is kept detached and comes back without a build while its sig is unchanged", async () => {
    const page = openPage();
    const { list, calls, reset, container } = fixture(page);
    const data = items(10);
    await finish(page, list.set(data));
    await finish(page, list.set(data.slice(0, 5)));
    reset();
    await finish(page, list.set(data));
    assert.equal(calls.create, 0);
    assert.equal(calls.update, 0);
    assert.deepEqual(keysOf(container), ids(data));
    await finish(page, list.set(data.slice(0, 5)));
    reset();
    await finish(page, list.set(data.map(item => (item.id === "item-8" ? { ...item, label: "changed" } : item))));
    assert.equal(calls.create, 0);
    assert.deepEqual(calls.updated, ["item-8"]);
    await finish(page, list.set(data.slice(0, 5)));
    reset();
    await finish(page, list.append([{ id: "item-8", label: "changed again" }]));
    assert.equal(calls.create, 0);
    assert.equal(list.nodeOf("item-8").textContent, "changed again");
  });

  it("the cache keeps at most keep rows and discards the oldest", async () => {
    const page = openPage();
    const { list, calls, reset } = fixture(page, { keep: 3 });
    const data = items(10);
    await finish(page, list.set(data));
    reset();
    await finish(page, list.set([]));
    assert.deepEqual(calls.discarded, ids(data.slice(0, 7)));
    reset();
    await finish(page, list.set(data));
    assert.deepEqual(calls.created, ids(data.slice(0, 7)));
  });

  it("an aborted signal stops the pending slices and leaves no listener on it", async () => {
    const page = openPage();
    const { list, calls } = fixture(page);
    const controller = new AbortController();
    const done = list.set(items(100), { signal: controller.signal });
    assert.equal(getEventListeners(controller.signal, "abort").length, 1);
    controller.abort();
    await finish(page, done);
    assert.equal(calls.create, KEYED_LIST_FIRST_PAINT_ROWS);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    assert.deepEqual(page.pending(), QUIET);
    const ignored = list.set(items(3, "late"), { signal: controller.signal });
    await finish(page, ignored);
    assert.equal(calls.created.some(id => id.startsWith("late-")), false);
    const kept = new AbortController();
    await finish(page, list.set(items(100, "whole"), { signal: kept.signal }));
    assert.equal(calls.created.filter(id => id.startsWith("whole-")).length, 100);
    assert.equal(getEventListeners(kept.signal, "abort").length, 0);
  });
});

describe("keyedList windows, anchors, focus and disposal", () => {
  it("with more, one page is drawn and the sentinel draws the next page", async () => {
    const page = openPage();
    scrollingList(page);
    const { list, container } = fixture(page, { more: { page: 10 }, language: "zh-CN" });
    await finish(page, list.set(items(35)));
    const end = container.querySelector(".orbit-ui-sentinel");
    const button = end.querySelector(".orbit-ui-sentinel-more");
    assert.equal(rowsOf(container).length, 10);
    assert.ok(container.lastElementChild === end, "the same sentinel stays last");
    assert.equal(end.hidden, false);
    assert.equal(button.textContent, "再显示 25 条");
    assert.equal(list.size, 35);
    assert.ok(list.nodeOf("item-20") === null);
    page.dom.scroll(container, 200);
    await page.clock.drain();
    assert.deepEqual(keysOf(container), ids(items(20)));
    assert.equal(button.textContent, "再显示 15 条");
    button.click();
    await page.clock.drain();
    button.click();
    await page.clock.drain();
    assert.deepEqual(keysOf(container), ids(items(35)));
    assert.equal(end.hidden, true);
    await finish(page, list.set(items(35)));
    assert.equal(rowsOf(container).length, 35);
    assert.ok(container.lastElementChild === end, "the same sentinel stays last");
  });

  it("a sentinel that stays in view loads page after page, re-armed only once each page is drawn", async () => {
    const page = openPage();
    const { list, container } = fixture(page, { more: { page: 10 } });
    const end = container.querySelector(".orbit-ui-sentinel");
    await finish(page, list.set(items(35)));
    assert.deepEqual(keysOf(container), ids(items(35)));
    assert.equal(end.hidden, true);
  });

  it("with more, the end marker watches for the view only once the page's rows are drawn, so a page drawn in slices loads no second page", async () => {
    const page = openPage();
    tallRows(page);
    const { list, container } = fixture(page, { more: { page: 30 }, firstPaint: 10 });
    const end = container.querySelector(".orbit-ui-sentinel");
    await finish(page, list.set(items(500)));
    await page.clock.drain();
    assert.equal(rowsOf(container).length, 30);
    assert.equal(end.hidden, false);
  });

  it("with more, rows appended while a page is still drawn re-arm the end marker only once they are drawn", async () => {
    const page = openPage();
    tallRows(page);
    const { list, container } = fixture(page, { more: { page: 30 }, firstPaint: 10 });
    const first = list.append(items(20));
    const second = list.append(items(480).slice(20));
    await finish(page, first, second);
    await page.clock.drain();
    assert.equal(rowsOf(container).length, 30);
  });

  it("Show more pressed while the first page is still drawn in slices keeps every row, in order", async () => {
    const page = openPage();
    tallRows(page);
    const { list, container } = fixture(page, { more: { page: 30 }, firstPaint: 4, costMs: 5 });
    const data = items(90), first = list.set(data);
    while (rowsOf(container).length < 12) { page.paint(); await page.clock.settle(); }
    pressMore(container);
    await finish(page, first);
    await page.clock.drain();
    assert.deepEqual(keysOf(container), ids(data).slice(0, 60));
    assert.deepEqual(page.pending(), QUIET);
  });

  it("Show more pressed while a refresh is drawn leaves no row in its old state", async () => {
    const page = openPage();
    tallRows(page);
    const { list, calls, container } = fixture(page, { more: { page: 30 } });
    const data = items(400);
    await finish(page, list.set(data));
    for (let press = 0; press < 4; press += 1) { pressMore(container); await page.clock.drain(); }
    assert.equal(rowsOf(container).length, 150);
    const refresh = list.set(data.map(item => ({ ...item, label: `${item.label} changed` })));
    page.paint();
    pressMore(container);
    await finish(page, refresh);
    await page.clock.drain();
    assert.equal(calls.update, 150);
    assert.deepEqual(rowsOf(container).map(row => row.textContent), data.slice(0, 180).map(item => `${item.label} changed`));
  });

  it("the promise of a set() resolves only when all rows of its pass are drawn, also those that Show more added", async () => {
    const page = openPage();
    tallRows(page);
    const { list, container } = fixture(page, { more: { page: 30 }, firstPaint: 4, costMs: 5 });
    let drawnAt = null;
    const first = list.set(items(90)).then(() => { drawnAt = rowsOf(container).length; });
    page.paint();
    pressMore(container);
    await finish(page, first);
    assert.equal(drawnAt, 60);
  });

  it("reveal(key) widens the window to a row beyond it and resolves with the row", async () => {
    const page = openPage();
    scrollingList(page);
    const { list, container } = fixture(page, { more: { page: 10 }, language: "en" });
    await finish(page, list.set(items(50)));
    const revealed = list.reveal("item-27");
    await page.clock.drain();
    assert.ok((await revealed) === list.nodeOf("item-27"), "reveal resolves to the row it drew");
    assert.deepEqual(keysOf(container), ids(items(28)));
    assert.equal(container.querySelector(".orbit-ui-sentinel-more").textContent, "Show 22 more");
    assert.ok((await list.reveal("item-3")) === list.nodeOf("item-3"), "the existing row is returned");
    assert.ok((await list.reveal("missing")) === null);
  });

  it("reveal(key) waits for a row that is still being built", async () => {
    const page = openPage();
    const { list } = fixture(page);
    list.set(items(100));
    const revealed = list.reveal("item-90");
    assert.ok(list.nodeOf("item-90") === null);
    await page.clock.drain();
    assert.equal((await revealed)?.dataset.key, "item-90");
  });

  it("rows are inserted before the anchor and never before what precedes the list", async () => {
    const page = openPage();
    const container = page.doc.body.createDiv();
    const header = container.createEl("header");
    const footer = container.createEl("footer");
    const { list } = fixture(page, { container, anchor: footer });
    await finish(page, list.set(items(5)));
    await finish(page, list.set([...items(5)].reverse()));
    assert.ok(container.firstElementChild === header);
    assert.ok(container.lastElementChild === footer);
    assert.deepEqual(keysOf(container), ids([...items(5)].reverse()));
  });

  it("a moved row keeps focus, by moveBefore where the host has it and by refocusing where not", async () => {
    for (const moveBefore of [false, true]) {
      const page = openPage();
      if (!moveBefore) page.win.Element.prototype.moveBefore = undefined;
      const { list, counts, reset } = fixture(page);
      const data = items(8);
      await finish(page, list.set(data));
      const row = list.nodeOf("item-2");
      row.focus();
      reset();
      list.set([...data].reverse());
      assert.ok(page.doc.activeElement === row);
      assert.equal(counts.focusCalls, moveBefore ? 0 : 1);
    }
  });

  it("a leaving row stays for its exit hook, out of the list and out of reach, and goes at done()", async () => {
    const page = openPage();
    const exits = [];
    const { list, calls, container } = fixture(page, { exit: (node, done) => exits.push({ node, done }) });
    const data = items(5);
    await finish(page, list.set(data));
    const row = list.nodeOf("item-2");
    list.set(data.filter(item => item.id !== "item-2"));
    assert.equal(exits.length, 1);
    assert.ok(exits[0].node === row);
    assert.ok(row.parentNode === container);
    assert.ok(row.classList.contains("is-leaving"));
    assert.equal(row.inert, true);
    assert.equal(row.getAttribute("aria-hidden"), "true");
    assert.ok(list.nodeOf("item-2") === null);
    assert.equal(list.size, 4);
    assert.deepEqual(keysOf(container), ids(data));
    assert.deepEqual(calls.discarded, []);
    exits[0].done();
    assert.ok(row.parentNode === null);
    assert.deepEqual(keysOf(container), ids(data.filter(item => item.id !== "item-2")));
    exits[0].done();
    assert.deepEqual(calls.discarded, ["item-2"]);
    assert.deepEqual(page.pending(), QUIET);
  });

  it("a leaving row goes after KEYED_LIST_EXIT_MS, the fast motion token, when its exit never calls done()", async () => {
    const page = openPage();
    const { list, calls, container } = fixture(page, { exit: () => {} });
    const data = items(3);
    await finish(page, list.set(data));
    const row = list.nodeOf("item-1");
    list.set([data[0], data[2]]);
    page.clock.advanceSync(KEYED_LIST_EXIT_MS - 1);
    assert.ok(row.parentNode === container);
    page.clock.advanceSync(1);
    assert.ok(row.parentNode === null);
    assert.deepEqual(calls.discarded, ["item-1"]);
    assert.equal(KEYED_LIST_EXIT_MS, 100);
    assert.deepEqual(page.pending(), QUIET);
  });

  it("a key that comes back while its row leaves gets a fresh row, and the leaving one goes at once", async () => {
    const page = openPage();
    const exits = [];
    const { list, calls, container } = fixture(page, { exit: (node, done) => exits.push(done) });
    const data = items(3);
    await finish(page, list.set(data));
    const old = list.nodeOf("item-1");
    list.set([data[0], data[2]]);
    list.set(data);
    assert.ok(old.parentNode === null);
    const fresh = list.nodeOf("item-1");
    assert.ok(fresh !== old);
    assert.equal(fresh.classList.contains("is-leaving"), false);
    assert.deepEqual(keysOf(container), ids(data));
    exits[0]();
    assert.ok(fresh.parentNode === container);
    list.set([data[0], data[2]]);
    list.append([data[1]]);
    assert.equal(exits.length, 2);
    assert.deepEqual(keysOf(container), ["item-0", "item-2", "item-1"]);
    assert.deepEqual(calls.discarded, ["item-1", "item-1"]);
    assert.deepEqual(page.pending(), QUIET);
  });

  it("a row that holds the focus leaves at once, without an exit, so the focus can move on", async () => {
    const page = openPage();
    const exits = [];
    const { list } = fixture(page, { exit: (node, done) => exits.push(done) });
    const data = items(3);
    await finish(page, list.set(data));
    const focused = list.nodeOf("item-1");
    focused.focus();
    list.set([data[0], data[2]]);
    assert.equal(exits.length, 0);
    assert.ok(focused.parentNode === null);
  });

  it("an exit hook that throws is reported and its row goes at once", async () => {
    const page = openPage();
    const { list, calls } = fixture(page, { exit: () => { throw new Error("exit broke"); } });
    const data = items(2);
    await finish(page, list.set(data));
    const row = list.nodeOf("item-0");
    list.set([data[1]]);
    assert.ok(row.parentNode === null);
    assert.deepEqual(calls.discarded, ["item-0"]);
    assert.deepEqual(page.errors, ["exit broke"]);
    assert.deepEqual(page.pending(), QUIET);
  });

  it("dispose takes leaving rows away at once and leaves no exit timer", async () => {
    const page = openPage();
    const exits = [];
    const { list, calls, container } = fixture(page, { exit: (node, done) => exits.push(done) });
    await finish(page, list.set(items(3)));
    list.set([]);
    assert.equal(container.children.length, 3);
    list.dispose();
    assert.equal(container.childNodes.length, 0);
    assert.equal(calls.discarded.length, 3);
    for (const done of exits) done();
    assert.equal(calls.discarded.length, 3);
    assert.deepEqual(page.pending(), QUIET);
  });

  it("the kit's exit, fadeOutRow, animates only opacity and transform for KEYED_LIST_EXIT_MS, and leaves at once under reduced motion", async () => {
    const page = openPage();
    const { list, container } = fixture(page, { exit: fadeOutRow });
    const data = items(3);
    await finish(page, list.set(data));
    const row = list.nodeOf("item-0");
    list.set(data.slice(1));
    const [animation, ...others] = row.getAnimations();
    assert.equal(others.length, 0);
    assert.deepEqual([...new Set(animation.effect.getKeyframes().flatMap(frame => Object.keys(frame)))].sort(), ["opacity", "transform"]);
    assert.deepEqual(KEYED_LIST_EXIT_KEYFRAMES.map(frame => Object.keys(frame).sort()), [["opacity", "transform"], ["opacity", "transform"]]);
    assert.equal(animation.effect.getTiming().duration, KEYED_LIST_EXIT_MS);
    assert.ok(row.parentNode === container);
    animation.finish();
    assert.ok(row.parentNode === null);
    page.dom.setMedia({ reducedMotion: true });
    const still = list.nodeOf("item-1");
    list.set(data.slice(2));
    assert.deepEqual(still.getAnimations(), []);
    assert.ok(still.parentNode === null);
    page.dom.setMedia({ reducedMotion: false });
    const plain = list.nodeOf("item-2");
    plain.animate = undefined;
    list.set([]);
    assert.ok(plain.parentNode === null);
    assert.deepEqual(page.pending(), QUIET);
  });

  it("dispose removes the rows and the sentinel, stops pending slices and leaves nothing behind", async () => {
    const page = openPage();
    const { list, calls, container } = fixture(page, { more: { page: 60 } });
    await finish(page, list.set(items(10)));
    await finish(page, list.set(items(10, "gone")));
    const pending = list.set(items(100));
    const built = calls.create;
    calls.discarded = [];
    list.dispose();
    await finish(page, pending);
    assert.equal(calls.create, built);
    assert.equal(container.childNodes.length, 0);
    assert.equal(calls.discarded.length, KEYED_LIST_FIRST_PAINT_ROWS + 20);
    assert.equal(page.dom.observers().length, 0);
    assert.deepEqual(page.dom.listeners().filter(entry => entry.element).map(entry => entry.type), []);
    assert.deepEqual(page.pending(), QUIET);
    await finish(page, list.set(items(3)), list.append(items(3, "x")));
    assert.equal(container.childNodes.length, 0);
    assert.equal(list.size, 0);
  });
});

function watchAnimations(element, animations) {
  const { animate } = element;
  element.animate = (keyframes, options) => {
    const animation = animate.call(element, keyframes, options);
    animations.push({ row: element, keyframes, options, finish: () => animation.finish(), get cancelled() { return animation.playState === "idle"; } });
    return animation;
  };
  return element;
}

function motionFixture(page, { followers = () => [] } = {}) {
  page.dom.css(".row", { height: "40px" });
  const container = page.doc.body.createDiv("list");
  const animations = [];
  const list = listFactory(page)(container, {
    key: item => item.id,
    sig: item => `${item.id}|${item.label}`,
    create: item => watchAnimations(page.win.createDiv({ cls: "row", text: item.label, attr: { tabindex: "-1" } }), animations),
    motion: { followers },
  });
  const of = (key, kind) => animations.filter(animation => animation.row.dataset.key === key && (!kind || kindOf(animation) === kind));
  return { container, list, animations, of };
}
const kindOf = animation => (animation.keyframes[0].transform?.startsWith("translateY") ? "glide" : animation.keyframes[0].opacity === 1 ? "leave" : "enter");

describe("keyedList motion", () => {
  it("motion follows the kit's tokens: every phase lasts --orbit-ui-fast, with the kit's easing and exit easing", () => {
    const tokens = source("orbit-core/styles/tokens.css");
    const token = name => new RegExp(`${name}:\\s*([^;]+);`).exec(tokens)?.[1].trim();
    assert.equal(`${KEYED_LIST_MOTION.leaveMs}ms`, token("--orbit-ui-fast"));
    assert.equal(KEYED_LIST_MOTION.glideMs, KEYED_LIST_MOTION.leaveMs);
    assert.equal(KEYED_LIST_MOTION.enterMs, KEYED_LIST_MOTION.leaveMs);
    assert.equal(KEYED_LIST_GLIDE_EASING, token("--orbit-ui-ease"));
    assert.equal(KEYED_LIST_EXIT_EASING, token("--orbit-ui-ease-exit"));
  });

  it("a row that is put away slides sideways and fades in its place, and only after it has gone do the rows below glide up", async () => {
    const page = openPage();
    const { container, list, of } = motionFixture(page);
    const data = items(4);
    await finish(page, list.set(data));
    const row = list.nodeOf("item-1");
    resetCounts(page);
    list.set(data.filter(item => item.id !== "item-1"));
    assert.equal(page.dom.counts.layoutReads, 0, "starting the exit reads no layout");
    assert.ok(row.parentNode === container, "the row keeps its place while it fades");
    assert.deepEqual(of("item-1", "leave").map(animation => animation.keyframes), [[{ opacity: 1, transform: "translateX(0)" }, { opacity: 0, transform: `translateX(${KEYED_LIST_MOTION.slide}px)` }]]);
    page.paint();
    assert.ok(row.parentNode === container, "it stays until it has faded");
    assert.deepEqual(of("item-2"), [], "nothing below moves while it fades");
    of("item-1", "leave")[0].finish();
    assert.ok(row.parentNode === container, "it goes in the next frame, with the rows below");
    page.clock.frameSync();
    assert.ok(row.parentNode === null);
    for (const key of ["item-2", "item-3"]) assert.deepEqual(of(key, "glide").map(animation => animation.keyframes), [[{ transform: "translateY(40px)" }, { transform: "translateY(0)" }]], key);
    assert.deepEqual(of("item-0"), [], "a row above does not move");
    assert.equal(of("item-2", "glide")[0].options.duration, KEYED_LIST_MOTION.glideMs);
  });

  it("a new row waits until the rows below have glided down to open its gap, then slides in from the side while it fades in", async () => {
    const page = openPage();
    const { list, of } = motionFixture(page);
    const data = items(3);
    await finish(page, list.set(data));
    list.set([data[0], { id: "new", label: "new" }, data[1], data[2]]);
    await Promise.resolve();
    for (const key of ["item-1", "item-2"]) assert.deepEqual(of(key, "glide").map(animation => animation.keyframes[0]), [{ transform: "translateY(-40px)" }], key);
    const [entering] = of("new", "enter");
    assert.deepEqual(entering.keyframes, [{ opacity: 0, transform: `translateX(${-KEYED_LIST_MOTION.slide}px)` }, { opacity: 1, transform: "translateX(0)" }]);
    assert.equal(entering.options.delay, KEYED_LIST_MOTION.glideMs, "it starts once the gap is open");
    assert.equal(entering.options.fill, "backwards", "it stays invisible until then");
    assert.deepEqual(of("item-0"), []);
  });

  it("a row arriving at the end of a list moves nobody and slides in at once; the first drawing animates nothing", async () => {
    const page = openPage();
    const { list, animations, of } = motionFixture(page);
    const data = items(2);
    await finish(page, list.set(data));
    assert.deepEqual(animations, []);
    list.set([...data, { id: "last", label: "last" }]);
    await Promise.resolve();
    assert.equal(of("last", "enter")[0].options.delay, 0);
    assert.deepEqual(animations.filter(animation => kindOf(animation) === "glide"), []);
  });

  it("rows the list knew but had not drawn yet are no arrivals: drawing them later reads no layout and moves or slides in nothing", async () => {
    const page = openPage();
    const { list, animations } = motionFixture(page);
    await finish(page, list.set(items(2)));
    const data = items(KEYED_LIST_FIRST_PAINT_ROWS + 6);
    list.set(data);
    await Promise.resolve();
    assert.ok(list.nodeOf(data.at(-1).id) === null, "the rows past the first paint wait for a later slice");
    const seen = animations.length;
    resetCounts(page);
    list.set([...data]);
    await Promise.resolve();
    assert.ok(list.nodeOf(data.at(-1).id), "the next set() draws them");
    assert.equal(page.dom.counts.layoutReads, 0);
    assert.deepEqual(animations.slice(seen).map(kindOf), []);
  });

  it("rows put away in quick succession each fade, and the rows that remain glide once for the frame in which they went", async () => {
    const page = openPage();
    const { list, of } = motionFixture(page);
    const data = items(5);
    await finish(page, list.set(data));
    list.set(data.filter(item => item.id !== "item-1"));
    list.set(data.filter(item => !["item-1", "item-2"].includes(item.id)));
    of("item-1", "leave")[0].finish();
    of("item-2", "leave")[0].finish();
    page.clock.frameSync();
    assert.deepEqual(of("item-3", "glide").map(animation => animation.keyframes[0]), [{ transform: "translateY(80px)" }]);
    assert.deepEqual(of("item-4", "glide").map(animation => animation.keyframes[0]), [{ transform: "translateY(80px)" }]);
  });

  it("a glide lasts as many frames as its distance needs: at 60 Hz no frame moves a row more than 40 px up to 400 px, it ends within 280 ms, and a short glide keeps the fast token", () => {
    const FRAME = 1000 / 60;
    const bezier = text => {
      const [x1, y1, x2, y2] = /cubic-bezier\(([^)]+)\)/.exec(text)[1].split(",").map(Number);
      const along = (a, b, t) => 3 * a * (1 - t) * (1 - t) * t + 3 * b * (1 - t) * t * t + t * t * t;
      return x => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        let low = 0, high = 1;
        for (let step = 0; step < 40; step++) { const mid = (low + high) / 2; if (along(x1, x2, mid) < x) low = mid; else high = mid; }
        return along(y1, y2, (low + high) / 2);
      };
    };
    for (let distance = 1; distance <= 400; distance++) {
      const { duration, easing } = glideTiming(distance), curve = bezier(easing);
      assert.ok(duration <= KEYED_LIST_GLIDE_LONGEST_MS, `${distance} px lasts ${duration} ms`);
      let worst = 0;
      for (let phase = 0; phase < FRAME; phase += FRAME / 8) {
        let previous = 0;
        for (let time = phase; time <= duration + FRAME; time += FRAME) { const at = distance * curve(Math.min(1, time / duration)); worst = Math.max(worst, at - previous); previous = at; }
      }
      assert.ok(worst <= 40, `${distance} px moves ${worst.toFixed(1)} px in one frame`);
    }
    assert.deepEqual(glideTiming(40), { duration: KEYED_LIST_MOTION.glideMs, easing: KEYED_LIST_GLIDE_EASING });
    assert.ok(glideTiming(117).duration > KEYED_LIST_MOTION.glideMs, "a 117 px comment card glides longer than the fast token");
    assert.deepEqual(glideTiming(1200), { duration: KEYED_LIST_GLIDE_LONGEST_MS, easing: KEYED_LIST_TALL_EASING });
  });

  it("rows that glide farther glide longer, together: two rows put away close an 80 px gap more slowly than one", async () => {
    const page = openPage();
    const { list, of } = motionFixture(page);
    const data = items(5);
    await finish(page, list.set(data));
    list.set(data.filter(item => !["item-1", "item-2"].includes(item.id)));
    of("item-1", "leave")[0].finish();
    of("item-2", "leave")[0].finish();
    page.clock.frameSync();
    const expected = glideTiming(80);
    for (const key of ["item-3", "item-4"]) assert.deepEqual([of(key, "glide")[0].options.duration, of(key, "glide")[0].options.easing], [expected.duration, expected.easing], key);
    assert.ok(expected.duration > KEYED_LIST_MOTION.glideMs);
  });

  it("thirty rows put away at once leave together and the rest glide in one batch", async () => {
    const page = openPage();
    const { container, list, of } = motionFixture(page);
    const data = items(40);
    await finish(page, list.set(data));
    list.set(data.slice(30));
    for (const item of data.slice(0, 30)) of(item.id, "leave")[0].finish();
    page.clock.frameSync();
    assert.equal(container.querySelectorAll(".is-leaving").length, 0);
    assert.deepEqual(of("item-30", "glide").map(animation => animation.keyframes[0]), [{ transform: "translateY(1200px)" }]);
    assert.equal(of("item-39", "glide").length, 1);
  });

  it("a glide that is still running when the next change comes starts again from where the row is", async () => {
    const page = openPage();
    const { list, of } = motionFixture(page);
    const data = items(4);
    await finish(page, list.set(data));
    list.set(data.filter(item => item.id !== "item-0"));
    of("item-0", "leave")[0].finish();
    page.clock.frameSync();
    const first = of("item-3", "glide")[0];
    list.set(data.filter(item => !["item-0", "item-1"].includes(item.id)));
    of("item-1", "leave")[0].finish();
    page.clock.frameSync();
    assert.equal(first.cancelled, true);
    assert.equal(of("item-3", "glide").length, 2);
  });

  it("a row that holds the focus hands it to the next row before it fades out", async () => {
    const page = openPage();
    const { list } = motionFixture(page);
    const data = items(3);
    await finish(page, list.set(data));
    list.nodeOf("item-1").focus();
    const next = list.nodeOf("item-2");
    list.set([data[0], data[2]]);
    assert.ok(page.doc.activeElement === next);
  });

  it("elements after the list glide with its rows, so the next section follows a row that went", async () => {
    const page = openPage();
    let after = null;
    const glides = [];
    const { list, of } = motionFixture(page, { followers: () => [after] });
    after = watchAnimations(page.doc.body.createDiv({ cls: "next", text: "Next" }), glides);
    const data = items(3);
    await finish(page, list.set(data));
    list.set([data[0], data[2]]);
    of("item-1", "leave")[0].finish();
    page.clock.frameSync();
    assert.deepEqual(glides.map(glide => glide.keyframes[0]), [{ transform: "translateY(40px)" }]);
  });

  function sectionFixture(page, options = {}) {
    page.dom.css(".head", { height: "60px" });
    page.dom.setMedia({ reducedMotion: Boolean(options.reduce) });
    const glides = [], section = watchAnimations(page.win.createDiv({ cls: "next", text: "Next" }), glides);
    const made = motionFixture(page, { followers: () => [section] });
    page.doc.body.appendChild(section);
    const head = page.win.createDiv("head");
    return { ...made, glides, open: () => { made.container.parentNode.insertBefore(head, made.container); } };
  }

  it("around(change) lets a section open for its first row: what follows glides once from where it was, and the row slides in after it", async () => {
    const page = openPage();
    const { list, open, glides, of } = sectionFixture(page);
    await finish(page, list.set([]));
    const result = list.around(() => { open(); return list.set(items(1)); });
    assert.deepEqual(glides, [], "the glide starts after the caller's change, in the same task");
    await Promise.resolve();
    assert.deepEqual(glides.map(glide => glide.keyframes[0]), [{ transform: "translateY(-100px)" }]);
    assert.deepEqual(of("item-0", "enter").map(animation => [animation.options.delay, animation.options.fill]), [[glides[0].options.duration, "backwards"]]);
    await finish(page, result);
  });

  it("empty lists opening together wait for the same glide before their rows slide in", async () => {
    const page = openPage(), first = sectionFixture(page), second = motionFixture(page);
    first.list.around(() => {
      first.open();
      first.list.set(items(1));
      second.list.set(items(1));
    }, [second.list]);
    await Promise.resolve();
    assert.equal(first.glides.length, 1);
    for (const part of [first, second]) {
      assert.deepEqual(part.of("item-0", "enter").map(a => a.options.delay), [first.glides[0].options.duration]);
    }
  });

  it("a set() inside around() measures nothing of its own: the positions are read once before and once after", async () => {
    const page = openPage();
    const { list, open, glides } = sectionFixture(page);
    const data = items(4);
    await finish(page, list.set(data));
    resetCounts(page);
    list.around(() => { list.set([{ id: "new", label: "new" }, ...data]); open(); });
    await Promise.resolve();
    assert.equal(glides.length, 1);
    assert.equal(page.dom.counts.layoutReads, 2 * (data.length + 1));
  });

  it("around() gives the change's result, passes its error on and leaves the list usable, and only runs the change where nothing may move", async () => {
    const page = openPage();
    const { list, open, glides, container } = sectionFixture(page);
    await finish(page, list.set(items(1)));
    assert.equal(list.around(() => 7), 7);
    assert.throws(() => list.around(() => { throw new Error("the section did not open"); }), /did not open/);
    await Promise.resolve();
    assert.deepEqual(glides, []);
    await finish(page, list.around(() => { open(); return list.set(items(2)); }));
    assert.equal(rowsOf(container).length, 2);
    assert.equal(glides.length, 1);
    const still = openPage(), calm = sectionFixture(still, { reduce: true });
    await finish(still, calm.list.set([]));
    calm.list.around(() => { calm.open(); void calm.list.set(items(1)); });
    await Promise.resolve();
    assert.deepEqual([calm.glides, calm.animations], [[], []]);
    calm.list.dispose();
    assert.equal(calm.list.around(() => "still runs"), "still runs");
  });

  it("with reduced motion nothing animates: a row goes at once and a new row appears at once", async () => {
    const page = openPage();
    page.dom.setMedia({ reducedMotion: true });
    const { container, list, animations } = motionFixture(page);
    const data = items(3);
    await finish(page, list.set(data));
    const row = list.nodeOf("item-1");
    list.set([data[0], data[2], { id: "new", label: "new" }]);
    await Promise.resolve();
    assert.ok(row.parentNode === null);
    assert.ok(list.nodeOf("new").parentNode === container);
    assert.deepEqual(animations, []);
  });

  it("dispose ends every glide and takes leaving rows away", async () => {
    const page = openPage();
    const { container, list, of } = motionFixture(page);
    const data = items(3);
    await finish(page, list.set(data));
    list.set([data[0], { id: "new", label: "new" }, data[1], data[2]]);
    await Promise.resolve();
    list.set([data[0], data[1], data[2]]);
    list.dispose();
    assert.ok(of("item-1", "glide").every(animation => animation.cancelled));
    assert.equal(container.querySelectorAll(".is-leaving").length, 0);
  });
});
