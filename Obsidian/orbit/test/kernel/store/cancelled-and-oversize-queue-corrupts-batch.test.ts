import assert from "node:assert/strict";
import { test } from "node:test";
import { collection } from "../../../src/kernel/store/record.ts";
import { key, long, text } from "../../../src/kernel/store/schema.ts";
import { keysOf, newKeys, open } from "./adapter.ts";

test("cancelling a queued commit before it writes does not open a permanent sequence gap", async () => {
  const a = await open(1);
  try {
    const ctrl = new AbortController(), by = { person: "ann" };
    const first = a.store.commit({ by, via: "window", op: "tasks.create", do: [{ in: "tasks", id: "t1", made: true, seen: [], set: { title: "one", status: "open" } }] }, ctrl.signal);
    const second = a.store.commit({ by, via: "window", op: "tasks.create", do: [{ in: "tasks", id: "t2", made: true, seen: [], set: { title: "two", status: "open" } }] });
    ctrl.abort();
    const [a1, a2] = await Promise.allSettled([first, second]);
    assert.equal(a1.status, "rejected");
    assert.equal(a2.status, "fulfilled");
    if (a2.status === "fulfilled") assert.match(a2.value.act, /\.1$/);
    const health = await a.store.health();
    assert.deepEqual(health.missing, []);
  } finally {
    await a.close();
  }
});

test("a malformed act in a batch fails alone without dropping valid writes around it", async () => {
  const a = await open(1);
  try {
    const by = { person: "ann" };
    const write = (id: string, title: unknown = id) => a.store.commit({ by, via: "window", op: "tasks.create", do: [{ in: "tasks", id, made: true, seen: [], set: { title, status: "open" } }] });
    const first = write("t1");
    const unreadable = write("x".repeat(201), "bad");
    const middle = write("t2");
    const unstorable = write("t3", 1n);
    const last = write("t4");
    const results = await Promise.allSettled([first, unreadable, middle, unstorable, last]);
    assert.deepEqual(results.map(r => r.status), ["fulfilled", "rejected", "fulfilled", "rejected", "fulfilled"]);
    for (const index of [1, 3]) {
      const failed = results[index]!;
      if (failed.status === "rejected") assert.equal(failed.reason.code, "invalid");
    }
    const written = [results[0], results[2], results[4]];
    assert.deepEqual(written.map(r => r.status === "fulfilled" ? r.value.act.slice(-2) : ""), [".1", ".2", ".3"]);
    assert.equal(a.task("t1")?.title, "t1");
    assert.equal(a.task("t2")?.title, "t2");
    assert.equal(a.task("t4")?.title, "t4");
    assert.equal(a.store.log.waiting, 0);
    assert.deepEqual((await a.store.health()).missing, []);
  } finally {
    await a.close();
  }
});

test("a borderline oversize signed act does not fail an unrelated queued act behind it", async () => {
  const col = collection({ id: "t.big", feature: "t.big", key: { id: key("b") }, fields: { title: text(80), body: long(5_000_000) } });
  const pair = await newKeys();
  const a = await open(1, { keys: keysOf(pair, () => ({ open: pair.open })) });
  try {
    await a.store.load(col);
    const by = { person: "ann" };
    const huge = "a".repeat(5_000_000 - 300);
    const oversize = a.store.commit({ by, via: "window", op: "t.big", do: [{ in: "t.big", id: "b:1", made: true, seen: [], set: { title: "big", body: huge } }] });
    const innocent = a.store.commit({ by, via: "window", op: "t.big", do: [{ in: "t.big", id: "b:2", made: true, seen: [], set: { title: "small" } }] });
    const [r1, r2] = await Promise.allSettled([oversize, innocent]);
    assert.equal(r1.status, "rejected");
    if (r1.status === "rejected") assert.equal(r1.reason.code, "too-large");
    assert.equal(r2.status, "fulfilled");
  } finally {
    await a.close();
  }
});
