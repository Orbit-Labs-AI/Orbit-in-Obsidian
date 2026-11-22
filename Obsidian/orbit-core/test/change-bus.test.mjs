import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createHost, diagnosticsOf, freshModule } from "./helpers/runtime-host.mjs";
import {
  CHANGE_BUS_FALLBACK_MS,
  CHANGE_KINDS,
  CHANGE_LISTENER_REPORT_INTERVAL_MS,
  changeBus,
  createChangeBus,
} from "../runtime/change-bus.js";
import { FRAME_FALLBACK_MS, frameScheduler } from "../runtime/frame.js";

const busModuleUrl = new URL("../runtime/change-bus.js", import.meta.url);
const nothingPending = { timers: 0, frames: 0, idles: 0 };

function recorder() {
  const calls = [];
  const listener = (detail, kind) => calls.push([kind, detail]);
  return { calls, listener };
}

describe("orbit-core runtime/change-bus", () => {
  it("names the kinds of the contract's table", () => {
    assert.deepEqual(CHANGE_KINDS, ["vault.content", "vault.metadata", "store.records", "git.head", "sync.state", "sync.delivery", "identity.actor", "settings"]);
  });

  it("one bus per app is shared by every bundle copy under Symbol.for(\"orbit.changes.v1\")", async () => {
    const host = createHost();
    const firstBundle = freshModule(busModuleUrl);
    const secondBundle = freshModule(busModuleUrl);
    const publisher = firstBundle.changeBus(host.app);
    const listener = secondBundle.changeBus(host.app);
    assert.equal(publisher, listener);
    assert.equal(host.app[Symbol.for("orbit.changes.v1")], publisher);
    assert.ok(Object.isFrozen(publisher));
    assert.deepEqual(Object.keys(publisher).sort(), ["kinds", "publish", "revision", "subscribe"]);
    const { calls, listener: record } = recorder();
    const unsubscribe = listener.subscribe("identity.actor", record);
    publisher.publish("identity.actor", {});
    await host.clock.frame();
    assert.equal(calls.length, 1);
    unsubscribe();
    await host.clock.advance(CHANGE_BUS_FALLBACK_MS);
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("changeBus needs the app", () => {
    assert.throws(() => changeBus(undefined), TypeError);
  });

  it("publish never calls a listener synchronously; one dispatch per frame delivers every kind published in it", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe(CHANGE_KINDS, listener);
    bus.publish("vault.content", { paths: ["a.md"] });
    bus.publish("sync.state", { state: "syncing" });
    bus.publish("identity.actor", {});
    assert.equal(calls.length, 0);
    assert.deepEqual(host.clock.pending(), { timers: 2, frames: 1, idles: 0 });
    assert.deepEqual(host.clock.timerDelays(), [CHANGE_BUS_FALLBACK_MS, FRAME_FALLBACK_MS]);
    assert.equal(await host.clock.frame(), 1);
    assert.deepEqual(calls.map(([kind]) => kind), ["vault.content", "sync.state", "identity.actor"]);
    assert.deepEqual(host.clock.pending(), nothingPending);
    bus.dispose();
  });

  it("the bus dispatches through the main window's frame scheduler: in the write phase of the frame its reads share, and a read a listener asks for goes to the next frame", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const scheduler = frameScheduler(host.win);
    const log = [];
    bus.subscribe("vault.content", () => {
      log.push("dispatch");
      scheduler.read(() => log.push("read after the dispatch"));
    });
    bus.publish("vault.content", { paths: ["a.md"] });
    scheduler.read(() => log.push("read"));
    scheduler.write(() => log.push("write"));
    assert.equal(host.clock.pending().frames, 1);
    assert.equal(await host.clock.frame(), 1);
    assert.deepEqual(log, ["read", "dispatch", "write"]);
    assert.equal(await host.clock.frame(), 1);
    assert.deepEqual(log, ["read", "dispatch", "write", "read after the dispatch"]);
    assert.deepEqual(host.clock.pending(), nothingPending);
    bus.dispose();
  });

  it("details of one kind merge within a frame: the union of paths, keys and places", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe(["vault.content", "store.records"], listener);
    bus.publish("vault.content", { paths: ["a.md", "b.md"] });
    bus.publish("vault.content", { paths: ["b.md", "c.md"] });
    bus.publish("store.records", { keys: ["task:1"], places: ["events"] });
    bus.publish("store.records", { keys: ["task:2", "task:1"], places: ["flags"] });
    await host.clock.frame();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], ["vault.content", { paths: ["a.md", "b.md", "c.md"] }]);
    assert.deepEqual(calls[1], ["store.records", { keys: ["task:1", "task:2"], places: ["events", "flags"] }]);
    bus.dispose();
  });

  it("a detail without its list means everything changed, and stays so after a merge", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe("vault.metadata", listener);
    bus.publish("vault.metadata", { paths: ["a.md"] });
    bus.publish("vault.metadata", {});
    bus.publish("vault.metadata", { paths: ["b.md"] });
    await host.clock.frame();
    assert.deepEqual(calls, [["vault.metadata", { paths: null }]]);
    bus.dispose();
  });

  it("git.head moves of one frame compose into one move from the first before to the last after", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe("git.head", listener);
    bus.publish("git.head", { before: "h0", after: "h1", added: ["new.md", "gone.md"], modified: ["kept.md"], deleted: ["back.md"], own: true });
    bus.publish("git.head", { before: "h1", after: "h2", added: ["back.md"], modified: ["new.md", "kept.md"], deleted: ["gone.md", "old.md"], own: false });
    await host.clock.frame();
    assert.equal(calls.length, 1);
    const [, move] = calls[0];
    assert.equal(move.before, "h0");
    assert.equal(move.after, "h2");
    assert.equal(move.own, false);
    assert.deepEqual([...move.added].sort(), ["new.md"]);
    assert.deepEqual([...move.modified].sort(), ["back.md", "kept.md"]);
    assert.deepEqual([...move.deleted].sort(), ["old.md"]);
    bus.dispose();
  });

  it("git.head moves that do not follow each other, or that lack their lists, merge into unknown lists", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe("git.head", listener);
    bus.publish("git.head", { before: "h0", after: "h1", added: ["a.md"], modified: [], deleted: [], own: true });
    bus.publish("git.head", { before: "h7", after: "h8", added: [], modified: ["b.md"], deleted: [], own: true });
    await host.clock.frame();
    assert.deepEqual(calls[0][1], { before: "h0", after: "h8", own: true, added: null, modified: null, deleted: null });
    bus.publish("git.head", { before: "h8", after: "h9" });
    await host.clock.frame();
    assert.deepEqual(calls[1][1], { before: "h8", after: "h9", own: false, added: null, modified: null, deleted: null });
    bus.dispose();
  });

  it("sync.delivery keeps each path's latest state and dispatches one detail per state", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe("sync.delivery", listener);
    bus.publish("sync.delivery", { paths: ["a.md", "b.md"], state: "committed" });
    bus.publish("sync.delivery", { paths: ["a.md"], state: "pushed" });
    bus.publish("sync.delivery", { paths: ["c.md"], state: "committed" });
    bus.publish("sync.delivery", { paths: [], state: "pushed" });
    bus.publish("sync.delivery", { paths: ["d.md"] });
    await host.clock.frame();
    assert.deepEqual(calls, [
      ["sync.delivery", { paths: ["b.md", "c.md"], state: "committed" }],
      ["sync.delivery", { paths: ["a.md"], state: "pushed" }],
    ]);
    bus.dispose();
  });

  it("sync.state keeps the latest state of the frame, and settings merge per plugin", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe(["sync.state", "settings"], listener);
    bus.publish("sync.state", { state: "syncing" });
    bus.publish("settings", { plugin: "orbit-board" });
    bus.publish("sync.state", { state: "synced" });
    bus.publish("settings", { plugin: "orbit-notify" });
    bus.publish("settings", { plugin: "orbit-board" });
    await host.clock.frame();
    assert.deepEqual(calls, [
      ["sync.state", { state: "synced" }],
      ["settings", { plugin: "orbit-board" }],
      ["settings", { plugin: "orbit-notify" }],
    ]);
    bus.dispose();
  });

  it("a path filter delivers only details with a path under one of its folders, narrowed to those paths", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const filtered = recorder();
    const everything = recorder();
    bus.subscribe(["vault.content", "git.head", "sync.delivery"], filtered.listener, { paths: ["Collaboration/", "/产品与研发/Orbit"] });
    bus.subscribe(["vault.content", "git.head", "sync.delivery"], everything.listener);
    bus.publish("vault.content", { paths: ["Collaboration/events/a.json", "Collaborations/x.md", "产品与研发/Orbit/plan.md", "产品与研发/Orbit", "notes.md"] });
    bus.publish("git.head", { before: "h0", after: "h1", added: ["notes.md"], modified: ["Collaboration/team.json"], deleted: [], own: false });
    bus.publish("sync.delivery", { paths: ["notes.md"], state: "pushed" });
    await host.clock.frame();
    assert.deepEqual(filtered.calls, [
      ["vault.content", { paths: ["Collaboration/events/a.json", "产品与研发/Orbit/plan.md", "产品与研发/Orbit"] }],
      ["git.head", { before: "h0", after: "h1", added: [], modified: ["Collaboration/team.json"], deleted: [], own: false }],
    ]);
    assert.equal(everything.calls.length, 3);
    assert.deepEqual(everything.calls[0][1].paths, ["Collaboration/events/a.json", "Collaborations/x.md", "产品与研发/Orbit/plan.md", "产品与研发/Orbit", "notes.md"]);
    bus.dispose();
  });

  it("a filtered listener still receives unknown paths and the kinds that carry no paths", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe(["vault.content", "store.records", "identity.actor"], listener, { paths: ["Boards"] });
    bus.publish("vault.content", {});
    bus.publish("store.records", { keys: ["task:1"], places: ["events"] });
    bus.publish("identity.actor", {});
    await host.clock.frame();
    assert.deepEqual(calls.map(([kind, detail]) => [kind, detail.paths ?? detail.keys ?? null]), [
      ["vault.content", null],
      ["store.records", ["task:1"]],
      ["identity.actor", null],
    ]);
    bus.dispose();
  });

  it("a listener that throws never stops the others and reports to diagnostics at most once a minute", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe("vault.content", () => { throw new Error("listener broke"); });
    bus.subscribe("vault.content", listener);
    for (let round = 0; round < 3; round++) {
      bus.publish("vault.content", { paths: [`n${round}.md`] });
      await host.clock.frame();
    }
    assert.equal(calls.length, 3);
    let reports = diagnosticsOf(host.app, "changes.listener-failed");
    assert.equal(reports.length, 1);
    assert.equal(reports[0].data.kind, "vault.content");
    assert.match(reports[0].data.error.message, /listener broke/);
    host.clock.tick(CHANGE_LISTENER_REPORT_INTERVAL_MS);
    bus.publish("vault.content", { paths: ["later.md"] });
    await host.clock.frame();
    reports = diagnosticsOf(host.app, "changes.listener-failed");
    assert.equal(reports.length, 2);
    assert.equal(reports[1].data.suppressed, 2);
    bus.dispose();
  });

  it("unsubscribe stops delivery, also for the rest of the dispatch that is running", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const late = recorder();
    let unsubscribeLate = () => {};
    bus.subscribe("identity.actor", () => unsubscribeLate());
    unsubscribeLate = bus.subscribe("identity.actor", late.listener);
    bus.publish("identity.actor", {});
    await host.clock.frame();
    assert.equal(late.calls.length, 0);
    unsubscribeLate();
    bus.dispose();
  });

  it("a publish from a listener goes to the next frame, never into the running dispatch", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const seen = [];
    bus.subscribe("vault.content", detail => {
      seen.push(detail.paths);
      if (detail.paths[0] === "first.md") bus.publish("vault.content", { paths: ["second.md"] });
    });
    bus.publish("vault.content", { paths: ["first.md"] });
    await host.clock.frame();
    assert.deepEqual(seen, [["first.md"]]);
    await host.clock.frame();
    assert.deepEqual(seen, [["first.md"], ["second.md"]]);
    bus.dispose();
  });

  it("a hidden window dispatches after CHANGE_BUS_FALLBACK_MS without asking for a frame", async () => {
    const host = createHost({ hidden: true });
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe("sync.state", listener);
    bus.publish("sync.state", { state: "synced" });
    assert.deepEqual(host.clock.pending(), { timers: 1, frames: 0, idles: 0 });
    await host.clock.advance(CHANGE_BUS_FALLBACK_MS - 1);
    assert.equal(calls.length, 0);
    await host.clock.advance(1);
    assert.equal(calls.length, 1);
    assert.deepEqual(host.clock.pending(), nothingPending);
    bus.dispose();
  });

  it("a frame that never comes is replaced by the fallback timer", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe("identity.actor", listener);
    bus.publish("identity.actor", {});
    host.doc.setHidden(true);
    await host.clock.advance(CHANGE_BUS_FALLBACK_MS);
    assert.equal(calls.length, 1);
    assert.deepEqual(host.clock.pending(), nothingPending);
    bus.dispose();
  });

  it("details are frozen, so one listener cannot change what the next one sees", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const seen = [];
    bus.subscribe("vault.content", detail => {
      assert.ok(Object.isFrozen(detail));
      assert.ok(Object.isFrozen(detail.paths));
      assert.throws(() => detail.paths.push("x.md"), TypeError);
    });
    bus.subscribe("vault.content", detail => seen.push(detail.paths));
    bus.publish("vault.content", { paths: ["a.md"] });
    await host.clock.frame();
    assert.deepEqual(seen, [["a.md"]]);
    bus.dispose();
  });

  it("publish refuses a kind that is not a string; a kind outside the table passes with a generic merge", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    assert.throws(() => bus.publish(""), TypeError);
    assert.throws(() => bus.publish(null, {}), TypeError);
    assert.throws(() => bus.subscribe([], () => {}), TypeError);
    assert.throws(() => bus.subscribe("vault.content", null), TypeError);
    const { calls, listener } = recorder();
    bus.subscribe("future.kind", listener);
    bus.publish("future.kind", { ids: ["a"], note: "first", extra: 1 });
    bus.publish("future.kind", { ids: ["b", "a"], note: "second" });
    await host.clock.frame();
    assert.deepEqual(calls, [["future.kind", { ids: ["a", "b"], note: "second", extra: 1 }]]);
    bus.dispose();
  });

  it("with no subscriber a publish schedules nothing, and the last unsubscribe drops what waits: a plugin that publishes while it unloads leaves no frame or timer behind", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    bus.publish("store.records", { keys: ["task/1"] });
    assert.deepEqual(host.clock.pending(), nothingPending);
    const first = recorder();
    const unsubscribe = bus.subscribe("store.records", first.listener);
    await host.clock.advance(CHANGE_BUS_FALLBACK_MS);
    assert.equal(first.calls.length, 0);
    bus.publish("store.records", { keys: ["task/2"] });
    assert.notDeepEqual(host.clock.pending(), nothingPending);
    unsubscribe();
    assert.deepEqual(host.clock.pending(), nothingPending);
    const second = recorder();
    bus.subscribe("store.records", second.listener);
    await host.clock.advance(CHANGE_BUS_FALLBACK_MS);
    assert.equal(second.calls.length, 0);
    bus.publish("store.records", { keys: ["task/3"] });
    await host.clock.frame();
    assert.deepEqual(second.calls.map(([, detail]) => detail.keys), [["task/3"]]);
    bus.dispose();
  });

  it("nothing is scheduled while nothing is pending, and dispose cancels a pending dispatch", async () => {
    const host = createHost();
    const bus = createChangeBus(host.app);
    const { calls, listener } = recorder();
    bus.subscribe("vault.content", listener);
    assert.deepEqual(host.clock.pending(), nothingPending);
    bus.publish("vault.content", { paths: ["a.md"] });
    bus.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
    bus.publish("vault.content", { paths: ["b.md"] });
    await host.clock.advance(CHANGE_BUS_FALLBACK_MS);
    assert.equal(calls.length, 0);
    assert.deepEqual(host.clock.pending(), nothingPending);
  });
});
