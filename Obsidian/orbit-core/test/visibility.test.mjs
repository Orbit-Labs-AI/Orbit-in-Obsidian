import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createElement, createHost, createView, createWindow, diagnosticsOf } from "./helpers/runtime-host.mjs";
import { createRequire } from "node:module";
import {
  POLL_MIN_INTERVAL_MS,
  VISIBILITY_WORKSPACE_EVENTS,
  documentOf,
  leafVisible,
  pollWhileVisible,
  whenVisible,
  windowHidden,
  windowOf,
} from "../runtime/visibility.js";

const nothingPending = { timers: 0, frames: 0, idles: 0 };

function listenersLeft(host) {
  return host.workspace.listenerCount() + host.doc.listenerCount() + host.win.observers.size;
}

describe("orbit-core runtime/visibility", () => {
  it("windowHidden reads the document of the window, document, element, view or app it is given", () => {
    const host = createHost();
    const view = createView(host);
    const targets = [host.win, host.doc, view.containerEl, view, view.leaf && { view }, host.app];
    for (const target of targets) assert.equal(windowHidden(target), false);
    host.doc.setHidden(true);
    for (const target of targets) assert.equal(windowHidden(target), true);
    assert.equal(windowHidden(null), false);
    assert.equal(windowHidden({}), false);
    assert.equal(windowOf(view), host.win);
    assert.equal(windowOf(host.win), host.win);
    assert.equal(documentOf(host.app), host.doc);
    assert.equal(documentOf(view.containerEl), host.doc);
  });

  it("a view in a pop-out window answers for its own window, never for the main one", () => {
    const host = createHost();
    const popout = createWindow(host.clock);
    const view = { app: host.app, containerEl: createElement(popout.document) };
    host.doc.setHidden(true);
    assert.equal(windowHidden(view), false);
    assert.equal(leafVisible(view), true);
    popout.document.setHidden(true);
    assert.equal(leafVisible(view), false);
  });

  it("leafVisible is false for a background tab, a collapsed sidedock, a hidden window or a detached view", () => {
    const host = createHost();
    const view = createView(host);
    assert.equal(leafVisible(view), true);
    view.containerEl.shown = false;
    assert.equal(leafVisible(view), false);
    view.containerEl.shown = true;
    view.root.collapsed = true;
    assert.equal(leafVisible(view), false);
    assert.equal(leafVisible({ view, getRoot: () => view.root }), false);
    view.root.collapsed = false;
    host.doc.setHidden(true);
    assert.equal(leafVisible(view), false);
    host.doc.setHidden(false);
    view.containerEl.connected = false;
    assert.equal(leafVisible(view), false);
    assert.equal(leafVisible(null), false);
    assert.equal(leafVisible({}), false);
  });

  it("whenVisible runs the work at once when the view is visible, and leaves nothing behind", () => {
    const host = createHost({ resizeObserver: true });
    const view = createView(host);
    const ran = [];
    const cancel = whenVisible(view, () => ran.push("render"));
    assert.deepEqual(ran, ["render"]);
    cancel();
    assert.equal(listenersLeft(host), 0);
  });

  for (const trigger of [...VISIBILITY_WORKSPACE_EVENTS, "visibilitychange", "resize observer"]) {
    it(`whenVisible runs skipped work once when the view shows again (${trigger})`, () => {
      const host = createHost({ resizeObserver: true });
      const view = createView(host, { shown: trigger === "visibilitychange" });
      if (trigger === "visibilitychange") host.doc.setHidden(true);
      const ran = [];
      whenVisible(view, () => ran.push("render"));
      assert.deepEqual(ran, []);
      assert.ok(listenersLeft(host) > 0);
      host.workspace.trigger("layout-change");
      host.win.resize(view.containerEl);
      assert.deepEqual(ran, []);
      if (trigger === "visibilitychange") {
        host.doc.setHidden(false);
      } else {
        view.containerEl.shown = true;
        if (trigger === "resize observer") host.win.resize(view.containerEl);
        else host.workspace.trigger(trigger);
      }
      assert.deepEqual(ran, ["render"]);
      host.workspace.trigger("layout-change");
      assert.deepEqual(ran, ["render"]);
      assert.equal(listenersLeft(host), 0);
    });
  }

  it("whenVisible runs the same work once however often it was asked, and different works in order", () => {
    const host = createHost();
    const view = createView(host, { shown: false });
    const ran = [];
    const render = () => ran.push("render");
    whenVisible(view, render);
    whenVisible(view, render);
    whenVisible(view, () => ran.push("counts"));
    view.containerEl.shown = true;
    host.workspace.trigger("resize");
    assert.deepEqual(ran, ["render", "counts"]);
  });

  it("cancel drops the work, and the last cancel removes every listener and observer", () => {
    const host = createHost({ resizeObserver: true });
    const view = createView(host, { shown: false });
    const ran = [];
    const cancelRender = whenVisible(view, () => ran.push("render"));
    const cancelCounts = whenVisible(view, () => ran.push("counts"));
    cancelRender();
    cancelRender();
    assert.ok(listenersLeft(host) > 0);
    cancelCounts();
    assert.equal(listenersLeft(host), 0);
    view.containerEl.shown = true;
    host.workspace.trigger("active-leaf-change");
    assert.deepEqual(ran, []);
  });

  it("closing the view drops its pending work and every listener", () => {
    const host = createHost({ resizeObserver: true });
    const view = createView(host, { shown: false });
    const ran = [];
    whenVisible(view, () => ran.push("render"));
    view.close();
    assert.equal(listenersLeft(host), 0);
    view.containerEl.connected = true;
    view.containerEl.shown = true;
    host.workspace.trigger("layout-change");
    assert.deepEqual(ran, []);
  });

  it("a work that throws is reported to diagnostics and the other works still run", () => {
    const host = createHost();
    const view = createView(host, { shown: false });
    const ran = [];
    whenVisible(view, () => { throw new Error("render failed"); });
    whenVisible(view, () => ran.push("second"));
    view.containerEl.shown = true;
    host.workspace.trigger("layout-change");
    assert.deepEqual(ran, ["second"]);
    const reports = diagnosticsOf(host.app, "visibility.work-failed");
    assert.equal(reports.length, 1);
    assert.match(reports[0].data.error.message, /render failed/);
  });

  it("whenVisible on a window waits for its visibilitychange", () => {
    const host = createHost({ hidden: true });
    const ran = [];
    whenVisible(host.win, () => ran.push("refresh"));
    assert.deepEqual(ran, []);
    host.doc.setHidden(false);
    assert.deepEqual(ran, ["refresh"]);
    assert.equal(host.doc.listenerCount(), 0);
    assert.throws(() => whenVisible(host.win, null), TypeError);
  });

  it("pollWhileVisible runs every intervalMs while the view is visible, and stop ends it", async () => {
    const host = createHost();
    const view = createView(host);
    const runs = [];
    const stop = pollWhileVisible(context => runs.push(context.visible), { intervalMs: 1000, view });
    await host.clock.advance(999);
    assert.deepEqual(runs, []);
    await host.clock.advance(1);
    assert.deepEqual(runs, [true]);
    await host.clock.advance(1000);
    assert.deepEqual(runs, [true, true]);
    stop();
    stop();
    await host.clock.advance(10000);
    assert.equal(runs.length, 2);
    assert.deepEqual(host.clock.pending(), nothingPending);
    assert.equal(listenersLeft(host), 0);
  });

  it("pollWhileVisible skips while hidden, keeps no timer then, and runs the skipped work once when the view shows again", async () => {
    const host = createHost();
    const view = createView(host);
    const runs = [];
    const stop = pollWhileVisible(() => runs.push(host.clock.now), { intervalMs: 1000, view });
    view.containerEl.shown = false;
    await host.clock.advance(5000);
    assert.deepEqual(runs, []);
    assert.deepEqual(host.clock.pending(), nothingPending);
    view.containerEl.shown = true;
    host.workspace.trigger("active-leaf-change");
    await host.clock.advance(0);
    assert.deepEqual(runs, [6000]);
    await host.clock.advance(999);
    assert.equal(runs.length, 1);
    await host.clock.advance(1);
    assert.deepEqual(runs, [6000, 7000]);
    stop();
    assert.equal(listenersLeft(host), 0);
  });

  it("a view that shows again before its next run is due keeps its period instead of running at once", async () => {
    const host = createHost();
    const view = createView(host, { shown: false });
    const runs = [];
    const stop = pollWhileVisible(() => runs.push(host.clock.now), { intervalMs: 1000, view });
    await host.clock.advance(500);
    view.containerEl.shown = true;
    host.workspace.trigger("layout-change");
    await host.clock.advance(0);
    assert.deepEqual(runs, []);
    await host.clock.advance(500);
    assert.deepEqual(runs, [2000]);
    stop();
  });

  it("pollWhileVisible runs at idleIntervalMs while the window is hidden and returns to intervalMs when it shows", async () => {
    const host = createHost();
    const runs = [];
    const stop = pollWhileVisible(context => runs.push([host.clock.now, context.visible]), { intervalMs: 1000, idleIntervalMs: 10000, win: host.win });
    host.doc.setHidden(true);
    await host.clock.advance(1000);
    assert.deepEqual(runs, [[2000, false]]);
    await host.clock.advance(9999);
    assert.equal(runs.length, 1);
    await host.clock.advance(1);
    assert.deepEqual(runs.at(-1), [12000, false]);
    host.doc.setHidden(false);
    await host.clock.advance(1000);
    assert.deepEqual(runs.at(-1), [13000, true]);
    stop();
    assert.deepEqual(host.clock.pending(), nothingPending);
    assert.equal(host.doc.listenerCount(), 0);
  });

  it("a run never overlaps the one before it", async () => {
    const host = createHost();
    let started = 0;
    let finish = () => {};
    const stop = pollWhileVisible(() => {
      started += 1;
      return new Promise(resolve => { finish = resolve; });
    }, { intervalMs: 1000, win: host.win });
    await host.clock.advance(1000);
    assert.equal(started, 1);
    await host.clock.advance(5000);
    assert.equal(started, 1);
    assert.deepEqual(host.clock.pending(), nothingPending);
    finish();
    await host.clock.advance(999);
    assert.equal(started, 1);
    await host.clock.advance(1);
    assert.equal(started, 2);
    stop();
    finish();
  });

  it("a failing run is reported to diagnostics and the poll goes on", async () => {
    const host = createHost();
    const view = createView(host);
    let runs = 0;
    const stop = pollWhileVisible(() => { runs += 1; throw new Error("poll failed"); }, { intervalMs: 1000, view });
    await host.clock.advance(2000);
    assert.equal(runs, 2);
    const reports = diagnosticsOf(host.app, "visibility.poll-failed");
    assert.equal(reports.length, 2);
    stop();
  });

  it("closing the view stops its poll", async () => {
    const host = createHost();
    const view = createView(host);
    let runs = 0;
    pollWhileVisible(() => { runs += 1; }, { intervalMs: 1000, view });
    view.close();
    await host.clock.advance(5000);
    assert.equal(runs, 0);
    assert.deepEqual(host.clock.pending(), nothingPending);
    assert.equal(listenersLeft(host), 0);
  });

  it("pollWhileVisible refuses a missing work and an interval below POLL_MIN_INTERVAL_MS", () => {
    assert.throws(() => pollWhileVisible(null, { intervalMs: 1000 }), TypeError);
    assert.throws(() => pollWhileVisible(() => {}, { intervalMs: POLL_MIN_INTERVAL_MS - 1 }), RangeError);
    assert.throws(() => pollWhileVisible(() => {}, {}), RangeError);
  });

  it("visibility.js keeps visibility only: frame, idle and turn timing come from frame.js", () => {
    const exported = Object.keys(createRequire(import.meta.url)("../runtime/visibility.js")).sort();
    assert.deepEqual(exported, ["POLL_MIN_INTERVAL_MS", "VISIBILITY_WORKSPACE_EVENTS", "documentOf", "leafVisible", "pollWhileVisible", "whenVisible", "windowHidden", "windowOf"]);
  });
});
