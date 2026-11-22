import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

function setup() {
  const environment = createEnvironment();
  const observers = [];
  environment.win.IntersectionObserver = class {
    constructor(callback, options) { this.callback = callback; this.options = options; this.targets = new Set(); observers.push(this); }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  };
  const list = loadOrbitModule("ui/windowed-list.js");
  const intersect = () => { for (const observer of observers) if (observer.targets.size) observer.callback([...observer.targets].map(target => ({ target, isIntersecting: true }))); };
  return Object.assign(environment, { list, observers, intersect });
}

const settle = () => new Promise(resolve => setImmediate(resolve));

describe("windowed list end marker", () => {
  it("more runs once at a time", async () => {
    const { list, element, intersect } = setup();
    let calls = 0, release;
    const end = list.sentinel(element("div"), { more: () => { calls++; return new Promise(resolve => { release = resolve; }); } });
    end.update(60);
    intersect();
    intersect();
    assert.equal(calls, 1);
    release();
    await settle();
  });

  it("an intersection that arrives while more is still running loads the next page once more settles", async () => {
    const { list, element, intersect } = setup();
    let calls = 0, release = null, drawn = 0;
    const host = element("div");
    const end = list.sentinel(host, {
      more: () => {
        calls++;
        drawn += 30;
        end.update(90 - drawn);
        intersect();
        return new Promise(resolve => { release = resolve; });
      },
    });
    end.update(90);
    intersect();
    assert.equal(calls, 1);
    release();
    await settle();
    assert.equal(calls, 2);
    release();
    await settle();
    assert.equal(calls, 3);
    release();
    await settle();
    assert.equal(calls, 3);
  });

  it("an end marker whose rows are still being drawn watches for the view only once they are drawn", async () => {
    const { list, element, observers } = setup();
    let finish;
    const drawing = new Promise(resolve => { finish = resolve; });
    const end = list.sentinel(element("div"), { more() {}, label: count => `Show ${count} more` });
    end.update(41, { after: drawing });
    const watched = () => observers.reduce((total, observer) => total + observer.targets.size, 0);
    assert.equal(end.el.hidden, false);
    assert.equal(end.el.querySelector(".orbit-ui-sentinel-more").textContent, "Show 41 more");
    assert.equal(watched(), 0, "nothing watches while the rows above it are pending");
    finish();
    await settle();
    assert.equal(watched(), 1);
  });

  it("a newer update of the end marker wins over one whose rows are still being drawn", async () => {
    const { list, element, observers } = setup();
    let finish;
    const drawing = new Promise(resolve => { finish = resolve; });
    const end = list.sentinel(element("div"), { more() {} });
    const watched = () => observers.reduce((total, observer) => total + observer.targets.size, 0);
    end.update(41, { after: drawing });
    end.update(0);
    finish();
    await settle();
    assert.equal(watched(), 0, "nothing is left to show, so nothing watches");
    assert.equal(end.el.hidden, true);
    const failing = Promise.reject(new Error("the drawing was cancelled"));
    end.update(11, { after: failing });
    await settle();
    assert.equal(watched(), 1, "a drawing that ends in an error still re-arms the marker");
  });

  it("reads no layout and keeps no timer", () => {
    const { list, element, counters, counts } = setup();
    const before = counts.layoutReads;
    const end = list.sentinel(element("div"), { more() {}, label: count => `Show ${count} more` });
    end.update(10);
    end.update(0);
    end.disconnect();
    assert.equal(counts.layoutReads, before);
    assert.equal(counters.timers, 0);
  });
});
