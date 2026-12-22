import assert from "node:assert/strict";
import test from "node:test";
import { createSandbox } from "../../orbit-testkit/loader.cjs";

const L = { w: 1600, h: 900 };
const P = { w: 900, h: 1600 };
const S = { w: 1000, h: 1000 };
const W = { w: 3000, h: 1000 };

test("every ordered split into rows is considered", () => {
  const { source } = createSandbox({});
  const { compositions } = source("tweet-card/src/providers/x.js");
  assert.deepEqual(compositions(3).map((c) => [...c]), [[1, 1, 1], [1, 2], [2, 1], [3]]);
  assert.equal(compositions(4).length, 8);
});

test("a single item keeps its own aspect ratio", () => {
  const { source } = createSandbox({});
  const { mediaLayout } = source("tweet-card/src/providers/x.js");
  for (const item of [L, P, S, W, { w: 3641, h: 4096 }, { w: 208, h: 370 }]) {
    const layout = mediaLayout([item]);
    assert.ok(Math.abs(layout.aspect - item.w / item.h) < 1e-9);
    assert.deepEqual([...layout.rows], [1]);
  }
});

test("unknown dimensions fall back to 16:9", () => {
  const { source } = createSandbox({});
  const { mediaLayout } = source("tweet-card/src/providers/x.js");
  assert.ok(Math.abs(mediaLayout([{ w: 0, h: 0 }]).aspect - 16 / 9) < 1e-9);
});

test("several items share rows of equal height in a familiar arrangement", () => {
  const { source } = createSandbox({});
  const { mediaLayout } = source("tweet-card/src/providers/x.js");
  const rows = (items) => [...mediaLayout(items).rows];
  assert.deepEqual(rows([L, L]), [2], "two landscapes side by side");
  assert.deepEqual(rows([P, P]), [2], "two portraits side by side");
  assert.deepEqual(rows([L, P]), [2]);
  assert.deepEqual(rows([W, W]), [1, 1], "panoramas stack");
  assert.deepEqual(rows([L, L, L]), [1, 2], "one large, two below");
  assert.deepEqual(rows([P, P, P]), [3]);
  assert.deepEqual(rows([L, L, L, L]), [2, 2]);
  assert.deepEqual(rows([P, P, P, P]), [4]);
  assert.deepEqual(rows([P, L, L, L]), [2, 2]);
});

test("the arrangement's aspect ratio equals width over the summed row heights", () => {
  const { source } = createSandbox({});
  const { mediaLayout } = source("tweet-card/src/providers/x.js");
  const items = [L, P, S];
  const layout = mediaLayout(items);
  let index = 0;
  const heights = layout.rows.map((size) => {
    const sum = items.slice(index, index + size).reduce((total, item) => total + item.w / item.h, 0);
    index += size;
    return 1 / sum;
  });
  assert.ok(Math.abs(layout.aspect - 1 / heights.reduce((a, b) => a + b, 0)) < 1e-9);
  assert.deepEqual([...layout.heights].map((h) => h.toFixed(6)), heights.map((h) => h.toFixed(6)));
});
