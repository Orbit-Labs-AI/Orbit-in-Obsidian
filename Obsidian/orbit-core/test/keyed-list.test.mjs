import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import loader from "../../orbit-testkit/loader.cjs";
import { renderEnv } from "./helpers/render-dom.mjs";

const { fadeOutRow, KEYED_LIST_FIRST_PAINT_ROWS, KEYED_LIST_SLICE_MS, KEYED_LIST_KEEP_ROWS, KEYED_LIST_EXIT_MS, KEYED_LIST_EXIT_KEYFRAMES, KEYED_LIST_MOTION, KEYED_LIST_EXIT_EASING, KEYED_LIST_GLIDE_EASING,
  KEYED_LIST_TALL_EASING, KEYED_LIST_GLIDE_LONGEST_MS, glideTiming } = loader.createSandbox({}).source("orbit-core/ui/keyed-list.js");

function listFactory(env, language) {
  const { source } = env.sandbox ??= loader.createSandbox({}, { globals: { globalThis: env.win } });
  const { keyedList } = source("orbit-core/ui/keyed-list.js");
  if (language) source("orbit-core/runtime/i18n.js").configureI18n({ language, catalogs: [source("orbit-core/locales/shared/keyed-list.js")] });
  return keyedList;
}

const QUIET = { frames: 0, timers: 0, idles: 0, tasks: 0, ports: 0 };
const items = (count, prefix = "item") => Array.from({ length: count }, (_, index) => ({ id: `${prefix}-${index}`, label: `${prefix} ${index}` }));
const rowsOf = container => container.children.filter(node => node.classList.contains("row"));
const keysOf = container => rowsOf(container).map(node => node.dataset.key);
const ids = list => list.map(item => item.id);

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function shuffle(list, random) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

function increasingRunLength(values) {
  const best = values.map(() => 1);
  for (let index = 0; index < values.length; index += 1) {
    for (let before = 0; before < index; before += 1) {
      if (values[before] < values[index]) best[index] = Math.max(best[index], best[before] + 1);
    }
  }
  return Math.max(0, ...best);
}

function fixture(env, options = {}) {
  const { costMs = 1, failOn = null, parent = env.doc.body, language, ...listOptions } = options;
  const keyedList = listFactory(env, language);
  const container = options.container || env.element("div", { className: "list", parent });
  const calls = { create: 0, update: 0, created: [], updated: [], discarded: [] };
  const list = keyedList(container, {
    key: item => item.id,
    sig: item => `${item.id}|${item.label}`,
    create: (item, ctx) => {
      calls.create += 1;
      calls.created.push(item.id);
      env.spend(costMs);
      if (failOn === item.id) throw new Error(`cannot build ${item.id}`);
      const row = env.doc.createElement("div");
      row.className = "row";
      row.tabIndex = -1;
      row.textContent = item.label;
      row.context = ctx;
      return row;
    },
    update: (node, item) => {
      calls.update += 1;
      calls.updated.push(item.id);
      env.spend(costMs);
      node.textContent = item.label;
    },
    discard: (node, key) => calls.discarded.push(key),
    ...listOptions,
  });
  const reset = () => {
    env.resetCounts();
    calls.create = 0;
    calls.update = 0;
    calls.created = [];
    calls.updated = [];
    calls.discarded = [];
  };
  return { container, list, calls, reset };
}

const pressMore = (env, container) => container.querySelector(".orbit-ui-sentinel-more").dispatchEvent(env.event("click", { bubbles: true }));

async function finish(env, ...promises) {
  await env.drain();
  await Promise.all(promises);
}

describe("keyedList budgets", () => {
  it("exports the contract defaults: firstPaint 24 rows, 6 ms slices, 200 kept rows", () => {
    assert.equal(KEYED_LIST_FIRST_PAINT_ROWS, 24);
    assert.equal(KEYED_LIST_SLICE_MS, 6);
    assert.equal(KEYED_LIST_KEEP_ROWS, 200);
  });

  it("an unchanged set() creates no node, calls no update and moves nothing", async () => {
    const env = renderEnv();
    const { list, calls, reset, container } = fixture(env);
    const data = items(60);
    await finish(env, list.set(data));
    reset();
    const done = list.set(data.map(item => ({ ...item })));
    await finish(env, done);
    assert.equal(env.counts.created, 0);
    assert.equal(env.counts.inserted, 0);
    assert.equal(env.counts.moved, 0);
    assert.equal(env.counts.removed, 0);
    assert.equal(calls.update, 0);
    assert.equal(calls.create, 0);
    assert.deepEqual(keysOf(container), ids(data));
  });

  it("set() builds at most firstPaint rows synchronously and the rest in slices of budgetMs", async () => {
    const env = renderEnv();
    const { list, calls, container } = fixture(env, { costMs: 1 });
    const done = list.set(items(100));
    assert.equal(calls.create, KEYED_LIST_FIRST_PAINT_ROWS);
    assert.deepEqual(keysOf(container), ids(items(KEYED_LIST_FIRST_PAINT_ROWS)));
    const perTurn = [];
    while (calls.create < 100) {
      const before = calls.create;
      env.frame();
      env.tasks();
      await env.settle();
      perTurn.push(calls.create - before);
      assert.ok(perTurn.length < 100, "the list stopped making progress");
    }
    assert.ok(perTurn.every(count => count <= KEYED_LIST_SLICE_MS), `a turn built ${Math.max(...perTurn)} rows`);
    await finish(env, done);
    assert.deepEqual(keysOf(container), ids(items(100)));
    assert.deepEqual(env.pending(), QUIET);
  });

  it("a build performs no layout read", async () => {
    const env = renderEnv();
    const { list } = fixture(env, { more: { page: 30 } });
    const data = items(80);
    await finish(env, list.set(data));
    await finish(env, list.set(shuffle(data, seeded(7)).slice(10)));
    await finish(env, list.append(items(20, "extra")));
    assert.equal(env.counts.layoutReads, 0);
  });

  it("a hidden window still draws every row, through message turns instead of frames", async () => {
    const env = renderEnv({ hidden: true });
    const { list, container } = fixture(env);
    const done = list.set(items(100));
    assert.equal(env.pending().frames, 0);
    await finish(env, done);
    assert.deepEqual(keysOf(container), ids(items(100)));
    assert.deepEqual(env.pending(), QUIET);
  });

  it("a row that cannot be placed is reported and the list's promise still settles", async () => {
    const env = renderEnv();
    const container = env.element("div", { parent: env.doc.body });
    const list = listFactory(env)(container, {
      key: item => item.id,
      sig: item => item.label,
      firstPaint: 1,
      create: item => (item.id === "item-2" ? env.doc.body : env.element("div", { className: "row" })),
    });
    await finish(env, list.set(items(4)));
    assert.match(String(env.errors[0]?.message), /HierarchyRequestError/);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("a superseded set() builds nothing more", async () => {
    const env = renderEnv();
    const { list, calls, container } = fixture(env);
    const first = list.set(items(100, "old"));
    assert.equal(calls.create, KEYED_LIST_FIRST_PAINT_ROWS);
    const second = list.set(items(5, "new"));
    await finish(env, first, second);
    assert.equal(calls.created.filter(id => id.startsWith("old-")).length, KEYED_LIST_FIRST_PAINT_ROWS);
    assert.deepEqual(keysOf(container), ids(items(5, "new")));
    assert.deepEqual(env.pending(), QUIET);
  });

  it("a reorder of n rows moves at most n minus the longest increasing run", async () => {
    const random = seeded(42);
    const base = items(40);
    const permutations = [
      [...base].reverse(),
      [base[39], ...base.slice(0, 39)],
      [...base.slice(1), base[0]],
      [base[1], base[0], ...base.slice(2)],
      ...Array.from({ length: 25 }, () => shuffle(base, random)),
    ];
    for (const permutation of permutations) {
      const env = renderEnv();
      const { list, reset, container } = fixture(env, { firstPaint: 100 });
      await finish(env, list.set(base));
      reset();
      await finish(env, list.set(permutation));
      const oldIndex = new Map(base.map((item, index) => [item.id, index]));
      const bound = base.length - increasingRunLength(permutation.map(item => oldIndex.get(item.id)));
      assert.ok(env.counts.moved <= bound, `moved ${env.counts.moved} rows, bound ${bound}`);
      assert.equal(env.counts.created, 0);
      assert.equal(env.counts.removed, 0);
      assert.equal(env.counts.inserted, 0);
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
      const env = renderEnv();
      const { list, reset } = fixture(env, { firstPaint: 100 });
      await finish(env, list.set(base));
      reset();
      await finish(env, list.set(permutation));
      assert.equal(env.counts.moved, moves);
    }
  });

  it("set() with a per-call firstPaint lets the lists of one view share one budget", () => {
    const env = renderEnv();
    const view = env.element("div", { parent: env.doc.body });
    const first = fixture(env, { parent: view });
    const second = fixture(env, { parent: view });
    first.list.set(items(20, "a"), { firstPaint: 15 });
    second.list.set(items(20, "b"), { firstPaint: KEYED_LIST_FIRST_PAINT_ROWS - 15 });
    assert.equal(first.calls.create + second.calls.create, KEYED_LIST_FIRST_PAINT_ROWS);
  });
});

describe("keyedList diff", () => {
  it("rows end in the order of the items whatever happened in between", async () => {
    const random = seeded(2026);
    const env = renderEnv();
    const { list, container } = fixture(env, { firstPaint: 5, keep: 8 });
    let model = [];
    let serial = 0;
    const fresh = () => ({ id: `n-${serial}`, label: `n ${serial++}` });
    for (let round = 0; round < 250; round += 1) {
      const choice = random();
      if (choice < 0.55) {
        const kept = model.filter(() => random() < 0.8).map(item => (random() < 0.15 ? { ...item, label: `${item.label}*` } : item));
        const added = Array.from({ length: Math.floor(random() * 6) }, fresh);
        model = shuffle([...kept, ...added], random).slice(0, 30);
        if (random() < 0.3) model = model.reverse();
        list.set(model);
      } else {
        const chunk = Array.from({ length: 1 + Math.floor(random() * 6) }, fresh);
        model = [...model, ...chunk];
        list.append(chunk);
      }
      const steps = Math.floor(random() * 4);
      for (let step = 0; step < steps; step += 1) {
        await env.settle();
        if (random() < 0.5) env.frame();
        else env.tasks();
      }
    }
    await env.drain();
    assert.deepEqual(keysOf(container), ids(model));
    for (const item of model) {
      const node = list.nodeOf(item.id);
      assert.equal(node?.dataset.key, item.id);
      assert.equal(node.textContent, item.label);
    }
    assert.equal(list.size, model.length);
    assert.equal(new Set(rowsOf(container)).size, rowsOf(container).length);
  });

  it("a changed sig updates its row in place and costs nothing for the others", async () => {
    const env = renderEnv();
    const { list, calls, reset } = fixture(env);
    const data = items(30);
    await finish(env, list.set(data));
    const before = list.nodeOf("item-7");
    reset();
    const changed = data.map(item => (item.id === "item-7" ? { ...item, label: "renamed" } : item));
    await finish(env, list.set(changed));
    assert.deepEqual(calls.updated, ["item-7"]);
    assert.equal(calls.create, 0);
    assert.ok(list.nodeOf("item-7") === before);
    assert.equal(before.textContent, "renamed");
    assert.equal(env.counts.created, 0);
  });

  it("update may return a new element, which takes the old row's place", async () => {
    const env = renderEnv();
    const container = env.element("div", { parent: env.doc.body });
    const discarded = [];
    const list = listFactory(env)(container, {
      key: item => item.id,
      sig: item => item.label,
      create: item => env.element("div", { className: "row", attributes: { title: item.label } }),
      update: (node, item) => env.element("div", { className: "row", attributes: { title: item.label } }),
      discard: (node, key) => discarded.push(key),
    });
    await finish(env, list.set(items(3)));
    const old = list.nodeOf("item-1");
    await finish(env, list.set([items(3)[0], { id: "item-1", label: "new" }, items(3)[2]]));
    const fresh = list.nodeOf("item-1");
    assert.ok(fresh !== old);
    assert.equal(fresh.getAttribute("title"), "new");
    assert.ok(old.parentNode === null);
    assert.deepEqual(keysOf(container), ["item-0", "item-1", "item-2"]);
    assert.deepEqual(discarded, ["item-1"]);
  });

  it("each row carries its key as data-key, duplicates keep the first item and size counts the items", async () => {
    const env = renderEnv();
    const { list, container } = fixture(env);
    const data = [...items(4), { id: "item-1", label: "duplicate" }];
    await finish(env, list.set(data));
    assert.deepEqual(keysOf(container), ["item-0", "item-1", "item-2", "item-3"]);
    assert.equal(list.nodeOf("item-1").textContent, "item 1");
    assert.equal(list.size, 4);
    assert.ok(list.nodeOf("missing") === null);
    await finish(env, list.set([]));
    assert.equal(list.size, 0);
    assert.deepEqual(keysOf(container), []);
  });

  it("create and update receive the key, the index and the call's context", async () => {
    const env = renderEnv();
    const { list } = fixture(env);
    const context = { snapshot: "s1" };
    await finish(env, list.set(items(3), { context }));
    assert.deepEqual(list.nodeOf("item-2").context, { key: "item-2", index: 2, context });
  });

  it("a create that throws is reported, the other rows still draw and the next set() tries again", async () => {
    const env = renderEnv();
    const { list, calls, container } = fixture(env, { failOn: "item-2" });
    await finish(env, list.set(items(6)));
    assert.deepEqual(keysOf(container), ["item-0", "item-1", "item-3", "item-4", "item-5"]);
    assert.equal(env.errors.length, 1);
    assert.match(env.errors[0].message, /cannot build item-2/);
    await finish(env, list.set(items(6)));
    assert.equal(calls.created.filter(id => id === "item-2").length, 2);
  });
});

describe("keyedList streaming and cache", () => {
  it("append adds rows at the end without touching the drawn rows and skips keys it holds", async () => {
    const env = renderEnv();
    const { list, calls, reset, container } = fixture(env);
    await finish(env, list.set(items(5)));
    reset();
    await finish(env, list.append([...items(3, "more"), { id: "item-0", label: "again" }]));
    assert.deepEqual(keysOf(container), [...ids(items(5)), ...ids(items(3, "more"))]);
    assert.equal(calls.update, 0);
    assert.equal(env.counts.moved, 0);
    assert.equal(calls.create, 3);
    assert.equal(list.nodeOf("item-0").textContent, "item 0");
  });

  it("the first firstPaint rows of a stream draw synchronously, whichever call brings them", async () => {
    const env = renderEnv();
    const { list, calls, container } = fixture(env, { firstPaint: 4 });
    await finish(env, list.set([]));
    list.append(items(3, "a"));
    assert.equal(calls.create, 3);
    const rest = list.append(items(3, "b"));
    assert.equal(calls.create, 4);
    await finish(env, rest);
    assert.deepEqual(keysOf(container), [...ids(items(3, "a")), ...ids(items(3, "b"))]);
  });

  it("a stream chunk that arrives while rows are still pending queues behind them", async () => {
    for (const paint of [2, 0]) {
      const env = renderEnv();
      const { list, container } = fixture(env, { firstPaint: 2 });
      const first = list.set(items(10, "a"), { firstPaint: paint });
      const second = list.append(items(4, "b"));
      await finish(env, first, second);
      assert.deepEqual(keysOf(container), [...ids(items(10, "a")), ...ids(items(4, "b"))]);
    }
  });

  it("a row that leaves is kept detached and comes back without a build while its sig is unchanged", async () => {
    const env = renderEnv();
    const { list, calls, reset, container } = fixture(env);
    const data = items(10);
    await finish(env, list.set(data));
    await finish(env, list.set(data.slice(0, 5)));
    reset();
    await finish(env, list.set(data));
    assert.equal(calls.create, 0);
    assert.equal(calls.update, 0);
    assert.deepEqual(keysOf(container), ids(data));
    await finish(env, list.set(data.slice(0, 5)));
    reset();
    await finish(env, list.set(data.map(item => (item.id === "item-8" ? { ...item, label: "changed" } : item))));
    assert.equal(calls.create, 0);
    assert.deepEqual(calls.updated, ["item-8"]);
  });

  it("the cache keeps at most keep rows and discards the oldest", async () => {
    const env = renderEnv();
    const { list, calls, reset } = fixture(env, { keep: 3 });
    const data = items(10);
    await finish(env, list.set(data));
    reset();
    await finish(env, list.set([]));
    assert.deepEqual(calls.discarded, ids(data.slice(0, 7)));
    reset();
    await finish(env, list.set(data));
    assert.deepEqual(calls.created, ids(data.slice(0, 7)));
  });

  it("an aborted signal stops the pending slices and leaves no listener on it", async () => {
    const env = renderEnv();
    const { list, calls } = fixture(env);
    const controller = new AbortController();
    const done = list.set(items(100), { signal: controller.signal });
    assert.equal(getEventListeners(controller.signal, "abort").length, 1);
    controller.abort();
    await finish(env, done);
    assert.equal(calls.create, KEYED_LIST_FIRST_PAINT_ROWS);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    assert.deepEqual(env.pending(), QUIET);
    const ignored = list.set(items(3, "late"), { signal: controller.signal });
    await finish(env, ignored);
    assert.equal(calls.created.some(id => id.startsWith("late-")), false);
  });
});

describe("keyedList windows, anchors, focus and disposal", () => {
  it("with more, one page is drawn and the sentinel draws the next page", async () => {
    const env = renderEnv();
    const { list, container } = fixture(env, { more: { page: 10 }, language: "zh-CN" });
    await finish(env, list.set(items(35)));
    const end = container.querySelector(".orbit-ui-sentinel");
    const button = end.querySelector(".orbit-ui-sentinel-more");
    assert.equal(rowsOf(container).length, 10);
    assert.ok(container.lastElementChild === end, "the same sentinel stays last");
    assert.equal(end.hidden, false);
    assert.equal(button.textContent, "再显示 25 条");
    assert.equal(list.size, 35);
    assert.ok(list.nodeOf("item-20") === null);
    env.intersect(end, true);
    end.intersecting = false;
    await env.drain();
    assert.deepEqual(keysOf(container), ids(items(20)));
    assert.equal(button.textContent, "再显示 15 条");
    button.dispatchEvent(env.event("click", { bubbles: true }));
    await env.drain();
    button.dispatchEvent(env.event("click", { bubbles: true }));
    await env.drain();
    assert.deepEqual(keysOf(container), ids(items(35)));
    assert.equal(end.hidden, true);
    await finish(env, list.set(items(35)));
    assert.equal(rowsOf(container).length, 35);
    assert.ok(container.lastElementChild === end, "the same sentinel stays last");
  });

  it("a sentinel that stays in view loads page after page, re-armed only once each page is drawn", async () => {
    const env = renderEnv();
    const { list, container } = fixture(env, { more: { page: 10 } });
    const end = container.querySelector(".orbit-ui-sentinel");
    end.intersecting = true;
    await finish(env, list.set(items(35)));
    assert.deepEqual(keysOf(container), ids(items(35)));
    assert.equal(end.hidden, true);
  });

  it("with more, the end marker watches for the view only once the page's rows are drawn, so a page drawn in slices loads no second page", async () => {
    const env = renderEnv();
    const { list, container } = fixture(env, { more: { page: 30 }, firstPaint: 10 });
    const end = container.querySelector(".orbit-ui-sentinel");
    Object.defineProperty(end, "intersecting", { configurable: true, get: () => rowsOf(container).length < 30 });
    await finish(env, list.set(items(500)));
    await env.drain();
    assert.equal(rowsOf(container).length, 30);
    assert.equal(end.hidden, false);
  });

  it("with more, rows appended while a page is still drawn re-arm the end marker only once they are drawn", async () => {
    const env = renderEnv();
    const { list, container } = fixture(env, { more: { page: 30 }, firstPaint: 10 });
    const end = container.querySelector(".orbit-ui-sentinel");
    Object.defineProperty(end, "intersecting", { configurable: true, get: () => rowsOf(container).length < 30 });
    const first = list.append(items(20));
    const second = list.append(items(480).slice(20));
    await finish(env, first, second);
    await env.drain();
    assert.equal(rowsOf(container).length, 30);
  });

  it("Show more pressed while the first page is still drawn in slices keeps every row, in order", async () => {
    const env = renderEnv();
    const { list, container } = fixture(env, { more: { page: 30 }, firstPaint: 4, costMs: 5 });
    const data = items(90), first = list.set(data);
    while (rowsOf(container).length < 12) { env.frame(); env.task(); await env.settle(); }
    pressMore(env, container);
    await finish(env, first);
    await env.drain();
    assert.deepEqual(keysOf(container), ids(data).slice(0, 60));
    assert.deepEqual(env.pending(), QUIET);
  });

  it("Show more pressed while a refresh is drawn leaves no row in its old state", async () => {
    const env = renderEnv();
    const { list, calls, container } = fixture(env, { more: { page: 30 } });
    const data = items(400), press = () => pressMore(env, container);
    await finish(env, list.set(data));
    for (let page = 0; page < 4; page += 1) { press(); await env.drain(); }
    assert.equal(rowsOf(container).length, 150);
    const refresh = list.set(data.map(item => ({ ...item, label: `${item.label} changed` })));
    env.frame();
    env.task();
    press();
    await finish(env, refresh);
    await env.drain();
    assert.equal(calls.update, 150);
    assert.deepEqual(rowsOf(container).map(row => row.textContent), data.slice(0, 180).map(item => `${item.label} changed`));
  });

  it("the promise of a set() resolves only when all rows of its pass are drawn, also those that Show more added", async () => {
    const env = renderEnv();
    const { list, container } = fixture(env, { more: { page: 30 }, firstPaint: 4, costMs: 5 });
    let drawnAt = null;
    const first = list.set(items(90)).then(() => { drawnAt = rowsOf(container).length; });
    env.frame();
    env.task();
    pressMore(env, container);
    await finish(env, first);
    assert.equal(drawnAt, 60);
  });

  it("reveal(key) widens the window to a row beyond it and resolves with the row", async () => {
    const env = renderEnv();
    const { list, container } = fixture(env, { more: { page: 10 }, language: "en" });
    await finish(env, list.set(items(50)));
    const revealed = list.reveal("item-27");
    await env.drain();
    assert.ok((await revealed) === list.nodeOf("item-27"), "reveal resolves to the row it drew");
    assert.deepEqual(keysOf(container), ids(items(28)));
    assert.equal(container.querySelector(".orbit-ui-sentinel-more").textContent, "Show 22 more");
    assert.ok((await list.reveal("item-3")) === list.nodeOf("item-3"), "the existing row is returned");
    assert.ok((await list.reveal("missing")) === null);
  });

  it("reveal(key) waits for a row that is still being built", async () => {
    const env = renderEnv();
    const { list } = fixture(env);
    list.set(items(100));
    const revealed = list.reveal("item-90");
    assert.ok(list.nodeOf("item-90") === null);
    await env.drain();
    assert.equal((await revealed)?.dataset.key, "item-90");
  });

  it("rows are inserted before the anchor and never before what precedes the list", async () => {
    const env = renderEnv();
    const container = env.element("div", { parent: env.doc.body });
    const header = env.element("header", { parent: container });
    const footer = env.element("footer", { parent: container });
    const { list } = fixture(env, { container, anchor: footer });
    await finish(env, list.set(items(5)));
    await finish(env, list.set([...items(5)].reverse()));
    assert.ok(container.firstElementChild === header);
    assert.ok(container.lastElementChild === footer);
    assert.deepEqual(keysOf(container), ids([...items(5)].reverse()));
  });

  it("a moved row keeps focus, by moveBefore where the host has it and by refocusing where not", async () => {
    for (const moveBefore of [false, true]) {
      const env = renderEnv({ moveBefore });
      const { list } = fixture(env);
      const data = items(8);
      await finish(env, list.set(data));
      const row = list.nodeOf("item-2");
      row.focus();
      env.resetCounts();
      list.set([...data].reverse());
      assert.ok(env.doc.activeElement === row);
      assert.equal(env.counts.focusCalls, moveBefore ? 0 : 1);
    }
  });

  it("a leaving row stays for its exit hook, out of the list and out of reach, and goes at done()", async () => {
    const env = renderEnv();
    const exits = [];
    const { list, calls, container } = fixture(env, { exit: (node, done) => exits.push({ node, done }) });
    const data = items(5);
    await finish(env, list.set(data));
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
    assert.deepEqual(env.pending(), QUIET);
  });

  it("a leaving row goes after KEYED_LIST_EXIT_MS, the fast motion token, when its exit never calls done()", async () => {
    const env = renderEnv();
    const { list, calls, container } = fixture(env, { exit: () => {} });
    const data = items(3);
    await finish(env, list.set(data));
    const row = list.nodeOf("item-1");
    list.set([data[0], data[2]]);
    env.advance(KEYED_LIST_EXIT_MS - 1);
    assert.ok(row.parentNode === container);
    env.advance(1);
    assert.ok(row.parentNode === null);
    assert.deepEqual(calls.discarded, ["item-1"]);
    assert.equal(KEYED_LIST_EXIT_MS, 100);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("a key that comes back while its row leaves gets a fresh row, and the leaving one goes at once", async () => {
    const env = renderEnv();
    const exits = [];
    const { list, calls, container } = fixture(env, { exit: (node, done) => exits.push(done) });
    const data = items(3);
    await finish(env, list.set(data));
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
    assert.deepEqual(env.pending(), QUIET);
  });

  it("a row that holds the focus leaves at once, without an exit, so the focus can move on", async () => {
    const env = renderEnv();
    const exits = [];
    const { list } = fixture(env, { exit: (node, done) => exits.push(done) });
    const data = items(3);
    await finish(env, list.set(data));
    const focused = list.nodeOf("item-1");
    focused.focus();
    list.set([data[0], data[2]]);
    assert.equal(exits.length, 0);
    assert.ok(focused.parentNode === null);
  });

  it("an exit hook that throws is reported and its row goes at once", async () => {
    const env = renderEnv();
    const { list, calls } = fixture(env, { exit: () => { throw new Error("exit broke"); } });
    const data = items(2);
    await finish(env, list.set(data));
    const row = list.nodeOf("item-0");
    list.set([data[1]]);
    assert.ok(row.parentNode === null);
    assert.deepEqual(calls.discarded, ["item-0"]);
    assert.deepEqual(env.errors.map(error => error.message), ["exit broke"]);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("dispose takes leaving rows away at once and leaves no exit timer", async () => {
    const env = renderEnv();
    const exits = [];
    const { list, calls, container } = fixture(env, { exit: (node, done) => exits.push(done) });
    await finish(env, list.set(items(3)));
    list.set([]);
    assert.equal(container.children.length, 3);
    list.dispose();
    assert.equal(container.childNodes.length, 0);
    assert.equal(calls.discarded.length, 3);
    for (const done of exits) done();
    assert.equal(calls.discarded.length, 3);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("the kit's exit, fadeOutRow, animates only opacity and transform for KEYED_LIST_EXIT_MS, and leaves at once under reduced motion", async () => {
    const env = renderEnv();
    const animations = [];
    const animate = function (keyframes, options) {
      const animation = { keyframes, options, onfinish: null, oncancel: null };
      animations.push(animation);
      return animation;
    };
    const { list, container } = fixture(env, { exit: fadeOutRow });
    const data = items(3);
    await finish(env, list.set(data));
    const row = list.nodeOf("item-0");
    row.animate = animate;
    list.set(data.slice(1));
    assert.equal(animations.length, 1);
    assert.deepEqual([...new Set(animations[0].keyframes.flatMap(frame => Object.keys(frame)))].sort(), ["opacity", "transform"]);
    assert.deepEqual(KEYED_LIST_EXIT_KEYFRAMES.map(frame => Object.keys(frame).sort()), [["opacity", "transform"], ["opacity", "transform"]]);
    assert.equal(animations[0].options.duration, KEYED_LIST_EXIT_MS);
    assert.ok(row.parentNode === container);
    animations[0].onfinish();
    assert.ok(row.parentNode === null);
    env.win.matchMedia = query => ({ matches: query === "(prefers-reduced-motion: reduce)" });
    const still = list.nodeOf("item-1");
    still.animate = animate;
    list.set(data.slice(2));
    assert.equal(animations.length, 1);
    assert.ok(still.parentNode === null);
    const plain = list.nodeOf("item-2");
    delete env.win.matchMedia;
    list.set([]);
    assert.ok(plain.parentNode === null);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("dispose removes the rows and the sentinel, stops pending slices and leaves nothing behind", async () => {
    const env = renderEnv();
    const { list, calls, container } = fixture(env, { more: { page: 60 } });
    await finish(env, list.set(items(10)));
    await finish(env, list.set(items(10, "gone")));
    const pending = list.set(items(100));
    const built = calls.create;
    calls.discarded = [];
    list.dispose();
    await finish(env, pending);
    assert.equal(calls.create, built);
    assert.equal(container.childNodes.length, 0);
    assert.equal(calls.discarded.length, KEYED_LIST_FIRST_PAINT_ROWS + 20);
    assert.equal(env.observers(), 0);
    assert.equal(env.listeners({ connected: true }), 0);
    assert.deepEqual(env.pending(), QUIET);
    await finish(env, list.set(items(3)), list.append(items(3, "x")));
    assert.equal(container.childNodes.length, 0);
    assert.equal(list.size, 0);
  });
});

function motionFixture(env, { followers = () => [] } = {}) {
  const container = env.element("div", { className: "list", parent: env.doc.body });
  const animations = [];
  const list = listFactory(env)(container, {
    key: item => item.id,
    sig: item => `${item.id}|${item.label}`,
    create: item => {
      const row = env.doc.createElement("div");
      row.className = "row";
      row.tabIndex = -1;
      row.layoutHeight = 40;
      row.textContent = item.label;
      row.animate = (keyframes, options) => {
        const animation = { row, keyframes, options, cancelled: false, onfinish: null, oncancel: null };
        animation.cancel = () => { animation.cancelled = true; animation.oncancel?.(); };
        animation.finish = () => animation.onfinish?.();
        animations.push(animation);
        return animation;
      };
      return row;
    },
    motion: { followers },
  });
  const of = (key, kind) => animations.filter(animation => animation.row.dataset.key === key && (!kind || kindOf(animation) === kind));
  return { container, list, animations, of };
}
const kindOf = animation => (animation.keyframes[0].transform?.startsWith("translateY") ? "glide" : animation.keyframes[0].opacity === 1 ? "leave" : "enter");

describe("keyedList motion", () => {
  it("motion follows the kit's tokens: every phase lasts --orbit-ui-fast, with the kit's easing and exit easing", () => {
    const tokens = readFileSync(new URL("../styles/tokens.css", import.meta.url), "utf8");
    const token = name => new RegExp(`${name}:\\s*([^;]+);`).exec(tokens)?.[1].trim();
    assert.equal(`${KEYED_LIST_MOTION.leaveMs}ms`, token("--orbit-ui-fast"));
    assert.equal(KEYED_LIST_MOTION.glideMs, KEYED_LIST_MOTION.leaveMs);
    assert.equal(KEYED_LIST_MOTION.enterMs, KEYED_LIST_MOTION.leaveMs);
    assert.equal(KEYED_LIST_GLIDE_EASING, token("--orbit-ui-ease"));
    assert.equal(KEYED_LIST_EXIT_EASING, token("--orbit-ui-ease-exit"));
  });

  it("a row that is put away slides sideways and fades in its place, and only after it has gone do the rows below glide up", async () => {
    const env = renderEnv();
    const { container, list, of } = motionFixture(env);
    const data = items(4);
    await finish(env, list.set(data));
    const row = list.nodeOf("item-1");
    env.resetCounts();
    list.set(data.filter(item => item.id !== "item-1"));
    assert.equal(env.counts.layoutReads, 0, "starting the exit reads no layout");
    assert.ok(row.parentNode === container, "the row keeps its place while it fades");
    assert.deepEqual(of("item-1", "leave").map(animation => animation.keyframes), [[{ opacity: 1, transform: "translateX(0)" }, { opacity: 0, transform: `translateX(${KEYED_LIST_MOTION.slide}px)` }]]);
    assert.deepEqual(of("item-2"), [], "nothing below moves while it fades");
    of("item-1", "leave")[0].finish();
    assert.ok(row.parentNode === container, "it goes in the next frame, with the rows below");
    env.frame();
    assert.ok(row.parentNode === null);
    for (const key of ["item-2", "item-3"]) assert.deepEqual(of(key, "glide").map(animation => animation.keyframes), [[{ transform: "translateY(40px)" }, { transform: "translateY(0)" }]], key);
    assert.deepEqual(of("item-0"), [], "a row above does not move");
    assert.equal(of("item-2", "glide")[0].options.duration, KEYED_LIST_MOTION.glideMs);
  });

  it("a new row waits until the rows below have glided down to open its gap, then slides in from the side while it fades in", async () => {
    const env = renderEnv();
    const { list, of } = motionFixture(env);
    const data = items(3);
    await finish(env, list.set(data));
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
    const env = renderEnv();
    const { list, animations, of } = motionFixture(env);
    const data = items(2);
    await finish(env, list.set(data));
    assert.deepEqual(animations, []);
    list.set([...data, { id: "last", label: "last" }]);
    await Promise.resolve();
    assert.equal(of("last", "enter")[0].options.delay, 0);
    assert.deepEqual(animations.filter(animation => kindOf(animation) === "glide"), []);
  });

  it("rows the list knew but had not drawn yet are no arrivals: drawing them later reads no layout and moves or slides in nothing", async () => {
    const env = renderEnv();
    const { list, animations } = motionFixture(env);
    await finish(env, list.set(items(2)));
    const data = items(KEYED_LIST_FIRST_PAINT_ROWS + 6);
    list.set(data);
    await Promise.resolve();
    assert.ok(list.nodeOf(data.at(-1).id) === null, "the rows past the first paint wait for a later slice");
    const seen = animations.length;
    env.resetCounts();
    list.set([...data]);
    await Promise.resolve();
    assert.ok(list.nodeOf(data.at(-1).id), "the next set() draws them");
    assert.equal(env.counts.layoutReads, 0);
    assert.deepEqual(animations.slice(seen).map(kindOf), []);
  });

  it("rows put away in quick succession each fade, and the rows that remain glide once for the frame in which they went", async () => {
    const env = renderEnv();
    const { list, of } = motionFixture(env);
    const data = items(5);
    await finish(env, list.set(data));
    list.set(data.filter(item => item.id !== "item-1"));
    list.set(data.filter(item => !["item-1", "item-2"].includes(item.id)));
    of("item-1", "leave")[0].finish();
    of("item-2", "leave")[0].finish();
    env.frame();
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
    const env = renderEnv();
    const { list, of } = motionFixture(env);
    const data = items(5);
    await finish(env, list.set(data));
    list.set(data.filter(item => !["item-1", "item-2"].includes(item.id)));
    of("item-1", "leave")[0].finish();
    of("item-2", "leave")[0].finish();
    env.frame();
    const expected = glideTiming(80);
    for (const key of ["item-3", "item-4"]) assert.deepEqual([of(key, "glide")[0].options.duration, of(key, "glide")[0].options.easing], [expected.duration, expected.easing], key);
    assert.ok(expected.duration > KEYED_LIST_MOTION.glideMs);
  });

  it("thirty rows put away at once leave together and the rest glide in one batch", async () => {
    const env = renderEnv();
    const { container, list, of } = motionFixture(env);
    const data = items(40);
    await finish(env, list.set(data));
    list.set(data.slice(30));
    for (const item of data.slice(0, 30)) of(item.id, "leave")[0].finish();
    env.frame();
    assert.equal(container.children.filter(node => node.classList.contains("is-leaving")).length, 0);
    assert.deepEqual(of("item-30", "glide").map(animation => animation.keyframes[0]), [{ transform: "translateY(1200px)" }]);
    assert.equal(of("item-39", "glide").length, 1);
  });

  it("a glide that is still running when the next change comes starts again from where the row is", async () => {
    const env = renderEnv();
    const { list, of } = motionFixture(env);
    const data = items(4);
    await finish(env, list.set(data));
    list.set(data.filter(item => item.id !== "item-0"));
    of("item-0", "leave")[0].finish();
    env.frame();
    const first = of("item-3", "glide")[0];
    list.set(data.filter(item => !["item-0", "item-1"].includes(item.id)));
    of("item-1", "leave")[0].finish();
    env.frame();
    assert.equal(first.cancelled, true);
    assert.equal(of("item-3", "glide").length, 2);
  });

  it("a row that holds the focus hands it to the next row before it fades out", async () => {
    const env = renderEnv();
    const { list } = motionFixture(env);
    const data = items(3);
    await finish(env, list.set(data));
    list.nodeOf("item-1").focus();
    const next = list.nodeOf("item-2");
    list.set([data[0], data[2]]);
    assert.ok(env.doc.activeElement === next);
  });

  it("elements after the list glide with its rows, so the next section follows a row that went", async () => {
    const env = renderEnv();
    let after = null;
    const { list, of } = motionFixture(env, { followers: () => [after] });
    after = env.element("div", { className: "next", parent: env.doc.body, height: 30 });
    after.animate = (keyframes, options) => { after.glided = { keyframes, options }; return { cancel() {} }; };
    const data = items(3);
    await finish(env, list.set(data));
    list.set([data[0], data[2]]);
    of("item-1", "leave")[0].finish();
    env.frame();
    assert.deepEqual(after.glided.keyframes[0], { transform: "translateY(40px)" });
  });

  function sectionFixture(env, options = {}) {
    const section = env.element("div", { className: "next", parent: env.doc.body, height: 30 });
    const glides = [];
    const made = motionFixture(env, { followers: () => [section] });
    env.doc.body.appendChild(section);
    section.animate = (keyframes, timing) => { glides.push({ keyframes, timing }); return { cancel() {} }; };
    if (options.reduce) env.win.matchMedia = query => ({ matches: query.includes("reduce") });
    const head = env.doc.createElement("div");
    head.layoutHeight = 60;
    return { ...made, glides, open: () => { made.container.parentNode.insertBefore(head, made.container); } };
  }

  it("around(change) lets a section open for its first row: what follows glides once from where it was, and the row slides in after it", async () => {
    const env = renderEnv();
    const { list, open, glides, of } = sectionFixture(env);
    await finish(env, list.set([]));
    const result = list.around(() => { open(); return list.set(items(1)); });
    assert.deepEqual(glides, [], "the glide starts after the caller's change, in the same task");
    await Promise.resolve();
    assert.deepEqual(glides.map(glide => glide.keyframes[0]), [{ transform: "translateY(-100px)" }]);
    assert.deepEqual(of("item-0", "enter").map(animation => [animation.options.delay, animation.options.fill]), [[glides[0].timing.duration, "backwards"]]);
    await finish(env, result);
  });

  it("empty lists opening together wait for the same glide before their rows slide in", async () => {
    const env = renderEnv(), first = sectionFixture(env), second = motionFixture(env);
    first.list.around(() => {
      first.open();
      first.list.set(items(1));
      second.list.set(items(1));
    }, [second.list]);
    await Promise.resolve();
    assert.equal(first.glides.length, 1);
    for (const part of [first, second]) {
      assert.deepEqual(part.of("item-0", "enter").map(a => a.options.delay), [first.glides[0].timing.duration]);
    }
  });

  it("a set() inside around() measures nothing of its own: the positions are read once before and once after", async () => {
    const env = renderEnv();
    const { list, open, glides } = sectionFixture(env);
    const data = items(4);
    await finish(env, list.set(data));
    env.resetCounts();
    list.around(() => { list.set([{ id: "new", label: "new" }, ...data]); open(); });
    await Promise.resolve();
    assert.equal(glides.length, 1);
    assert.equal(env.counts.layoutReads, 2 * (data.length + 1));
  });

  it("around() gives the change's result, passes its error on and leaves the list usable, and only runs the change where nothing may move", async () => {
    const env = renderEnv();
    const { list, open, glides, container } = sectionFixture(env);
    await finish(env, list.set(items(1)));
    assert.equal(list.around(() => 7), 7);
    assert.throws(() => list.around(() => { throw new Error("the section did not open"); }), /did not open/);
    await Promise.resolve();
    assert.deepEqual(glides, []);
    await finish(env, list.around(() => { open(); return list.set(items(2)); }));
    assert.equal(rowsOf(container).length, 2);
    assert.equal(glides.length, 1);
    const still = renderEnv(), calm = sectionFixture(still, { reduce: true });
    await finish(still, calm.list.set([]));
    calm.list.around(() => { calm.open(); void calm.list.set(items(1)); });
    await Promise.resolve();
    assert.deepEqual([calm.glides, calm.animations], [[], []]);
    calm.list.dispose();
    assert.equal(calm.list.around(() => "still runs"), "still runs");
  });

  it("with reduced motion nothing animates: a row goes at once and a new row appears at once", async () => {
    const env = renderEnv();
    env.win.matchMedia = query => ({ matches: query.includes("reduce") });
    const { container, list, animations } = motionFixture(env);
    const data = items(3);
    await finish(env, list.set(data));
    const row = list.nodeOf("item-1");
    list.set([data[0], data[2], { id: "new", label: "new" }]);
    await Promise.resolve();
    assert.ok(row.parentNode === null);
    assert.ok(list.nodeOf("new").parentNode === container);
    assert.deepEqual(animations, []);
  });

  it("dispose ends every glide and takes leaving rows away", async () => {
    const env = renderEnv();
    const { container, list, of } = motionFixture(env);
    const data = items(3);
    await finish(env, list.set(data));
    list.set([data[0], { id: "new", label: "new" }, data[1], data[2]]);
    await Promise.resolve();
    list.set([data[0], data[1], data[2]]);
    list.dispose();
    assert.ok(of("item-1", "glide").every(animation => animation.cancelled));
    assert.equal(container.children.filter(node => node.classList.contains("is-leaving")).length, 0);
  });
});
