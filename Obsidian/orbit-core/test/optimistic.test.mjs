import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createHost, diagnosticsOf, drainMicrotasks } from "./helpers/runtime-host.mjs";
import { OPTIMISTIC_REASONS, OPTIMISTIC_TIMEOUT_MS, optimistic, optimisticLayer } from "../ui/optimistic.js";

const nothingPending = { timers: 0, frames: 0, idles: 0 };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function statusPatch(status) {
  return record => ({ ...record, values: { ...record.values, status } });
}

function statusIs(status) {
  return live => live?.values?.status === status;
}

function setup() {
  const host = createHost();
  const layer = optimisticLayer({ app: host.app });
  const events = [];
  layer.onChange(event => events.push(event));
  return { host, layer, events };
}

describe("orbit-core ui/optimistic", () => {
  it("gives up a patch after 15 s by default", () => {
    assert.equal(OPTIMISTIC_TIMEOUT_MS, 15000);
    assert.deepEqual(OPTIMISTIC_REASONS, ["applied", "written", "settled", "rolled-back", "expired"]);
  });

  it("the patch shows at once: onChange says applied before the write starts, and apply gives the patched record", async () => {
    const { layer, events } = setup();
    const live = { id: "task:1", values: { status: "open" } };
    const write = deferred();
    let eventsWhenWriteStarted = -1;
    const result = optimistic(layer, {
      key: "task:1",
      patch: statusPatch("done"),
      write: () => { eventsWhenWriteStarted = events.length; return write.promise; },
      settled: statusIs("done"),
    });
    assert.equal(eventsWhenWriteStarted, 1);
    assert.deepEqual(events, [{ key: "task:1", reason: "applied" }]);
    assert.equal(layer.apply("task:1", live).values.status, "done");
    assert.equal(live.values.status, "open");
    assert.deepEqual(layer.patches().map(patch => [patch.key, patch.state]), [["task:1", "pending"]]);
    write.resolve("saved");
    assert.equal(await result, "saved");
  });

  it("apply gives the very same record for a key without patches", () => {
    const { layer } = setup();
    const record = { id: "task:2" };
    assert.equal(layer.apply("task:2", record), record);
  });

  it("a rejected write rolls back its patch and the promise rejects with the write's error", async () => {
    const { host, layer, events } = setup();
    const write = deferred();
    const result = optimistic(layer, { key: "comment:1", patch: { body: "hello" }, write: () => write.promise });
    assert.equal(layer.apply("comment:1", { id: "comment:1", body: "" }).body, "hello");
    write.reject(new Error("offline"));
    await assert.rejects(result, /offline/);
    assert.equal(layer.apply("comment:1", { id: "comment:1", body: "" }).body, "");
    assert.deepEqual(events.map(event => event.reason), ["applied", "rolled-back"]);
    assert.deepEqual(layer.patches(), []);
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("a write that throws before it returns rolls back like a rejection", async () => {
    const { layer, events } = setup();
    const result = optimistic(layer, { key: "vote:1", patch: { chosen: true }, write: () => { throw new Error("refused"); } });
    await assert.rejects(result, /refused/);
    assert.equal(layer.apply("vote:1", { chosen: false }).chosen, false);
    assert.deepEqual(events.map(event => event.reason), ["applied", "rolled-back"]);
  });

  it("a written patch stays until settled(live) holds for the live record, then drops without a change event", async () => {
    const { layer, events } = setup();
    const before = { id: "task:3", values: { status: "open" } };
    const result = optimistic(layer, { key: "task:3", patch: statusPatch("done"), write: async () => "ok", settled: statusIs("done") });
    assert.equal(layer.apply("task:3", before).values.status, "done");
    await result;
    assert.deepEqual(events.map(event => event.reason), ["applied", "written"]);
    assert.equal(layer.apply("task:3", before).values.status, "done");
    assert.deepEqual(layer.patches().map(patch => patch.state), ["written"]);
    const after = { id: "task:3", values: { status: "done" } };
    assert.equal(layer.apply("task:3", after), after);
    assert.deepEqual(layer.patches(), []);
    assert.equal(events.length, 2);
  });

  it("a patch whose live record already shows it when the write resolves drops at once with settled", async () => {
    const { host, layer, events } = setup();
    const write = deferred();
    const result = optimistic(layer, { key: "task:4", patch: statusPatch("done"), write: () => write.promise, settled: statusIs("done") });
    const updated = { id: "task:4", values: { status: "done" } };
    assert.equal(layer.apply("task:4", updated).values.status, "done");
    assert.equal(layer.patches().length, 1);
    write.resolve();
    await result;
    assert.deepEqual(events.map(event => event.reason), ["applied", "settled"]);
    assert.deepEqual(layer.patches(), []);
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("a pending patch stays even when the live record matches it, and a settled newer patch retires the older ones", async () => {
    const { layer } = setup();
    const live = { id: "task:5", values: { status: "open" } };
    const first = deferred();
    const second = deferred();
    const done = optimistic(layer, { key: "task:5", patch: statusPatch("done"), write: () => first.promise, settled: statusIs("done") });
    const reopened = optimistic(layer, { key: "task:5", patch: statusPatch("open"), write: () => second.promise, settled: statusIs("open") });
    assert.equal(layer.apply("task:5", live).values.status, "open");
    assert.deepEqual(layer.patches().map(patch => patch.state), ["pending", "pending"]);
    first.resolve();
    await done;
    assert.deepEqual(layer.patches().map(patch => patch.state), ["written", "pending"]);
    assert.equal(layer.apply("task:5", live).values.status, "open");
    second.resolve();
    await reopened;
    assert.deepEqual(layer.patches(), []);
    assert.equal(layer.apply("task:5", live), live);
  });

  it("a failed edit in the middle removes only its own patch; the others keep their order", async () => {
    const { layer } = setup();
    const live = { id: "task:6", title: "Start", status: "open" };
    const writes = [deferred(), deferred(), deferred()];
    const results = [
      optimistic(layer, { key: "task:6", patch: { title: "A" }, write: () => writes[0].promise, settled: () => false }),
      optimistic(layer, { key: "task:6", patch: { status: "done" }, write: () => writes[1].promise, settled: () => false }),
      optimistic(layer, { key: "task:6", patch: { title: "C" }, write: () => writes[2].promise, settled: () => false }),
    ];
    writes[1].reject(new Error("permission"));
    await assert.rejects(results[1], /permission/);
    assert.deepEqual(layer.apply("task:6", live), { id: "task:6", title: "C", status: "open" });
    writes[0].resolve();
    writes[2].resolve();
    await Promise.all([results[0], results[2]]);
  });

  it("a patch drops at timeoutMs when the live record never settles it, also while its write is still pending", async () => {
    const { host, layer, events } = setup();
    const neverAnswers = optimistic(layer, { key: "task:7", patch: { title: "slow" }, write: () => new Promise(() => {}), settled: () => false, timeoutMs: 5000 });
    void neverAnswers;
    await host.clock.advance(4999);
    assert.equal(layer.apply("task:7", { title: "live" }).title, "slow");
    await host.clock.advance(1);
    assert.equal(layer.apply("task:7", { title: "live" }).title, "live");
    assert.deepEqual(events.map(event => event.reason), ["applied", "expired"]);
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("the default timeout is OPTIMISTIC_TIMEOUT_MS", async () => {
    const { host, layer } = setup();
    void optimistic(layer, { key: "task:8", patch: { title: "x" }, write: async () => {}, settled: () => false });
    await host.clock.advance(OPTIMISTIC_TIMEOUT_MS - 1);
    assert.equal(layer.patches().length, 1);
    await host.clock.advance(1);
    assert.equal(layer.patches().length, 0);
  });

  it("without settled, a patch drops as soon as its write resolves", async () => {
    const { host, layer, events } = setup();
    await optimistic(layer, { key: "read:1", patch: { read: true }, write: async () => true });
    assert.deepEqual(events.map(event => event.reason), ["applied", "settled"]);
    assert.deepEqual(layer.patches(), []);
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("onChange reports every reason with its key; a listener that throws never stops the others and is reported", async () => {
    const { host, layer } = setup();
    const reasons = new Set();
    layer.onChange(() => { throw new Error("listener broke"); });
    const off = layer.onChange(event => { assert.equal(typeof event.key, "string"); reasons.add(event.reason); });
    await optimistic(layer, { key: "a", patch: { x: 1 }, write: async () => {} });
    await optimistic(layer, { key: "b", patch: { x: 1 }, write: async () => {}, settled: () => false });
    await assert.rejects(optimistic(layer, { key: "c", patch: { x: 1 }, write: async () => { throw new Error("no"); } }));
    void optimistic(layer, { key: "d", patch: { x: 1 }, write: () => new Promise(() => {}), timeoutMs: 10 });
    await host.clock.advance(OPTIMISTIC_TIMEOUT_MS);
    assert.deepEqual([...reasons].sort(), [...OPTIMISTIC_REASONS].sort());
    assert.ok(diagnosticsOf(host.app, "optimistic.listener-failed").length >= 5);
    off();
    const before = reasons.size;
    reasons.clear();
    void optimistic(layer, { key: "e", patch: { x: 1 }, write: async () => {} });
    await drainMicrotasks();
    assert.equal(reasons.size, 0);
    assert.equal(before, OPTIMISTIC_REASONS.length);
  });

  it("an object patch merges shallowly, a function patch gets the record and the key, and a missing record gets the patch as a new one", async () => {
    const { layer } = setup();
    const write = deferred();
    void optimistic(layer, { key: "comment:new", patch: { id: "comment:new", body: "draft" }, write: () => write.promise, settled: live => Boolean(live) });
    assert.deepEqual(layer.apply("comment:new", undefined), { id: "comment:new", body: "draft" });
    assert.deepEqual(layer.patches().map(patch => patch.key), ["comment:new"]);
    void optimistic(layer, { key: "task:9", patch: { values: { status: "done" } }, write: () => write.promise });
    assert.deepEqual(layer.apply("task:9", { id: "task:9", values: { status: "open", title: "t" } }), { id: "task:9", values: { status: "done" } });
    void optimistic(layer, { key: "task:10", patch: (record, key) => ({ ...record, seenKey: key }), write: () => write.promise });
    assert.deepEqual(layer.apply("task:10", { id: "task:10" }), { id: "task:10", seenKey: "task:10" });
    write.resolve();
    await drainMicrotasks();
  });

  it("a key array patches every key with one write, and a rejection rolls them all back", async () => {
    const { layer } = setup();
    let writes = 0;
    const write = deferred();
    const result = optimistic(layer, {
      key: ["row:42", "timeline:42"],
      patch: record => ({ ...record, sending: true }),
      write: () => { writes += 1; return write.promise; },
    });
    assert.equal(writes, 1);
    assert.equal(layer.apply("row:42", { id: 42 }).sending, true);
    assert.equal(layer.apply("timeline:42", { id: 42 }).sending, true);
    write.reject(new Error("rate limited"));
    await assert.rejects(result, /rate limited/);
    assert.equal(layer.apply("row:42", { id: 42 }).sending, undefined);
    assert.equal(layer.apply("timeline:42", { id: 42 }).sending, undefined);
  });

  it("a patch that throws is skipped and reported once, and a settled predicate that throws counts as not settled", async () => {
    const { host, layer } = setup();
    void optimistic(layer, { key: "task:11", patch: () => { throw new Error("bad patch"); }, write: () => new Promise(() => {}) });
    const record = { id: "task:11" };
    assert.deepEqual(layer.apply("task:11", record), record);
    assert.deepEqual(layer.apply("task:11", record), record);
    assert.equal(diagnosticsOf(host.app, "optimistic.patch-failed").length, 1);
    await optimistic(layer, { key: "task:12", patch: { title: "x" }, write: async () => {}, settled: () => { throw new Error("bad judge"); } });
    assert.equal(layer.apply("task:12", { title: "live" }).title, "x");
  });

  it("patches lists pending and written patches in the order they were made", async () => {
    const { layer } = setup();
    const first = deferred();
    void optimistic(layer, { key: "b", patch: { x: 1 }, write: () => first.promise, settled: () => false });
    void optimistic(layer, { key: "a", patch: { x: 2 }, write: () => new Promise(() => {}) });
    void optimistic(layer, { key: "b", patch: { x: 3 }, write: () => new Promise(() => {}) });
    first.resolve();
    await drainMicrotasks();
    const listed = layer.patches();
    assert.deepEqual(listed.map(patch => [patch.key, patch.state]), [["b", "written"], ["a", "pending"], ["b", "pending"]]);
    assert.equal(new Set(listed.map(patch => patch.id)).size, 3);
    assert.ok(listed.every(patch => Object.isFrozen(patch) && patch.at === 1000));
  });

  it("dispose clears every timer and patch; a later write still runs, without a patch", async () => {
    const { host, layer, events } = setup();
    const pending = deferred();
    const result = optimistic(layer, { key: "task:13", patch: { title: "x" }, write: () => pending.promise });
    layer.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
    assert.deepEqual(layer.patches(), []);
    const record = { title: "live" };
    assert.equal(layer.apply("task:13", record), record);
    pending.resolve("late");
    assert.equal(await result, "late");
    let wrote = false;
    assert.equal(await optimistic(layer, { key: "task:14", patch: { title: "y" }, write: async () => { wrote = true; return "after"; } }), "after");
    assert.equal(wrote, true);
    assert.deepEqual(layer.patches(), []);
    assert.deepEqual(events.map(event => event.reason), ["applied"]);
    layer.onChange(() => assert.fail("a disposed layer has no listeners"));
    await drainMicrotasks();
  });

  it("optimistic refuses a missing layer, key, patch or write", () => {
    const { layer } = setup();
    const write = async () => {};
    assert.throws(() => optimistic({}, { key: "a", patch: {}, write }), TypeError);
    assert.throws(() => optimistic(layer, { patch: {}, write }), TypeError);
    assert.throws(() => optimistic(layer, { key: [], patch: {}, write }), TypeError);
    assert.throws(() => optimistic(layer, { key: "a", write }), TypeError);
    assert.throws(() => optimistic(layer, { key: "a", patch: {} }), TypeError);
    assert.throws(() => optimistic(layer, { key: "a", patch: {}, write, settled: true }), TypeError);
    assert.throws(() => layer.onChange(null), TypeError);
    assert.deepEqual(layer.patches(), []);
  });
});
