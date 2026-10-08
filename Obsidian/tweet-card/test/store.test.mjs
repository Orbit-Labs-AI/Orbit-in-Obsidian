import assert from "node:assert/strict";
import test from "node:test";
import * as fixtures from "./fixtures.mjs";
import { loadPlugin, network, response } from "./load-plugin.mjs";

const { PostStore } = loadPlugin(["PostStore"]);

test("the store shares requests, caps parallelism, caches and expires failures", async () => {
  let active = 0;
  let peak = 0;
  let calls = 0;
  network.handler = async ({ url }) => {
    calls += 1;
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 15));
    active -= 1;
    const id = /id=(\d+)/.exec(url)?.[1];
    if (!id) return response(500, "");
    return id === "13" ? response(500, "") : response(200, { ...fixtures.reply, id_str: id });
  };
  let saves = 0;
  const store = new PostStore({}, () => { saves += 1; });
  const results = await Promise.all(["1", "2", "3", "4", "5", "6", "7", "8", "1", "2"].map((id) => store.load(id)));
  assert.ok(results.every((result) => result.state === "ok"));
  assert.equal(calls, 8, "duplicate IDs share one request");
  assert.ok(peak <= 4, `at most four requests at once (saw ${peak})`);
  assert.equal(store.peek("3").state, "ok");
  assert.ok(saves >= 8);

  const failure = await store.load("13");
  assert.equal(failure.state, "error");
  assert.equal(store.peek("13").state, "error", "a failure is remembered briefly");
  store.failures.get("13").at -= 61e3;
  assert.equal(store.peek("13"), null, "and retried after a minute");
});

test("saved posts survive a reload; other cache schemas are dropped", async () => {
  network.handler = async () => response(200, { ...fixtures.reply, id_str: "21" });
  const store = new PostStore({}, () => {});
  await store.load("21");
  const saved = JSON.parse(JSON.stringify(store.toJSON()));
  saved.old = { post: { v: 0 }, fetched: 0, used: 0 };
  const reloaded = new PostStore(saved, () => {});
  assert.equal(reloaded.peek("21").state, "ok");
  assert.equal(reloaded.peek("old"), null);
});

test("the cache keeps the most recently used posts", () => {
  const store = new PostStore({}, () => {});
  for (let i = 0; i < 305; i += 1) store.posts.set(String(i), { post: {}, fetched: Date.now(), used: i });
  store.trim();
  assert.equal(store.posts.size, 300);
  assert.ok(!store.posts.has("0") && store.posts.has("304"));
});
