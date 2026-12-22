import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { bundleCommonJs, computeSuiteBuild } from "../build/bundler.mjs";
import { ORBIT_CORE_ROOT, createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

const REGISTRY_KEY = Symbol.for("orbit.kitStyles.v1");
const BUILD = "0.1.0-dev.11+2026.11.22";
const STYLES = path.join(ORBIT_CORE_ROOT, "styles");

const EAGER = ["tokens", "base", "loading", "overlay", "controls"];
const LAYER_FILES = Object.freeze({
  tokens: ["tokens.css"], base: ["panel.css", "modals.css", "cards.css", "markdown.css"], loading: ["loading.css"], overlay: ["overlay.css"],
  controls: ["controls.css"], people: ["collab-people.css"], structures: ["structures.css"], charts: ["charts.css"], stats: ["stats.css"], dates: ["date-picker.css"],
  pickers: ["pickers.css"], review: ["trajectory.css"], lists: ["windowed-list.css"], diff: ["changes.css", "diff-view.css"], timeline: ["timeline.css"],
  explorer: ["split-explorer.css"],
});

function styleBundles() {
  const realm = {};
  const bundle = path => options => loadOrbitModule(path, { build: BUILD, globals: { globalThis: realm }, ...options });
  return { loadKit: bundle("ui/kit-styles.js"), loadRuntime: bundle("ui/kit-styles-runtime.js"), realm };
}

const kitElements = doc => doc.head.children.filter(node => node.tagName === "STYLE" && node.getAttribute("data-orbit-kit"));
const layersOf = doc => kitElements(doc).map(node => node.getAttribute("data-orbit-kit"));
const fileText = name => fs.readFileSync(path.join(STYLES, name), "utf8");

function pageWithObsidianHead(environment = createEnvironment()) {
  const { doc } = environment;
  environment.element("meta", { parent: doc.head, attributes: { charset: "utf-8" } });
  environment.element("link", { parent: doc.head, attributes: { rel: "stylesheet", href: "app.css", type: "text/css" } });
  environment.element("style", { parent: doc.head, attributes: { "data-plugin": "orbit-board" }, text: ".orbit-board {}" });
  return environment;
}

function countingStyles() {
  const reads = new Map();
  const overrides = {};
  for (const name of Object.values(LAYER_FILES).flat()) {
    Object.defineProperty(overrides, name, { enumerable: true, get() { reads.set(name, (reads.get(name) || 0) + 1); return fileText(name); } });
  }
  return { reads, overrides, total: () => [...reads.values()].reduce((sum, count) => sum + count, 0) };
}

function relayKitStyles(from, to) {
  const base = to.doc.createElement("base");
  to.doc.head.appendChild(base);
  for (const node of kitElements(from.doc)) {
    const copy = to.doc.createElement("style");
    for (const [name, value] of node.attributeMap) copy.setAttribute(name, value);
    copy.textContent = node.textContent;
    to.doc.head.appendChild(copy);
  }
}

describe("kit-styles: one kit stylesheet per document", () => {
  it("names the layers in the contract's order: tokens, base, loading, overlay, controls, people, then the lazy layers with stats after charts", () => {
    const { loadKit } = styleBundles();
    const kit = loadKit();
    assert.deepEqual([...kit.KIT_LAYER_ORDER], [
      "tokens", "base", "loading", "overlay", "controls", "people",
      "structures", "charts", "stats", "dates", "pickers", "review", "lists", "diff", "timeline", "explorer", "flash",
    ]);
    assert.ok(Object.isFrozen(kit.KIT_LAYER_ORDER));
  });

  it("inserts tokens, base, loading, overlay and controls together at the first use, in that order", () => {
    const { loadKit, realm } = styleBundles();
    const kit = loadKit();
    assert.deepEqual([...kit.KIT_EAGER_LAYERS], EAGER);
    assert.ok(Object.isFrozen(kit.KIT_EAGER_LAYERS));
    for (const layer of EAGER) {
      delete realm[REGISTRY_KEY];
      const { doc } = createEnvironment();
      loadKit().ensureKitStyles(doc, layer);
      assert.deepEqual(layersOf(doc), EAGER, layer);
    }
  });

  it("keeps every other layer lazy: a layer is inserted only when something asks for it", () => {
    const { loadKit } = styleBundles();
    const { doc } = createEnvironment();
    const kit = loadKit();
    kit.ensureKitStyles(doc);
    assert.deepEqual(layersOf(doc), EAGER);
    for (const layer of kit.KIT_LAYER_ORDER.filter(name => !EAGER.includes(name))) {
      kit.ensureKitStyles(doc, layer);
      assert.equal(layersOf(doc).at(-1), layer);
    }
    assert.deepEqual(layersOf(doc), [...kit.KIT_LAYER_ORDER]);
  });

  it("requires a layer's text when the layer is first inserted, not when the module loads", () => {
    const { loadKit } = styleBundles();
    const counting = countingStyles();
    const kit = loadKit({ cssOverrides: counting.overrides });
    assert.equal(counting.total(), 0);
    const { doc } = createEnvironment();
    kit.ensureKitStyles(doc);
    assert.deepEqual([...counting.reads.keys()].sort(), EAGER.flatMap(layer => LAYER_FILES[layer]).sort());
    assert.ok([...counting.reads.values()].every(count => count === 1));
    kit.ensureKitStyles(doc, "charts");
    kit.ensureKitStyles(createEnvironment().doc, "charts");
    assert.equal(counting.reads.get("charts.css"), 1);
    assert.equal(counting.reads.has("split-explorer.css"), false);
    assert.equal(counting.total(), EAGER.flatMap(layer => LAYER_FILES[layer]).length + 1);
  });

  it("never reads its own text for a layer that a newer build already inserted", () => {
    const { loadKit } = styleBundles();
    const { doc } = createEnvironment();
    loadKit({ build: "0.1.0-dev.12+2026.11.23" }).ensureKitStyles(doc, "charts");
    const counting = countingStyles();
    const older = loadKit({ cssOverrides: counting.overrides });
    older.ensureKitStyles(doc, "charts");
    assert.equal(counting.total(), 0);
    assert.ok(kitElements(doc).every(node => node.getAttribute("data-build") === "0.1.0-dev.12+2026.11.23"));
  });

  it("reads each layer from its files in orbit-core/styles without the bundler", () => {
    const { loadKit } = styleBundles();
    const kit = loadKit();
    assert.equal(kit.kitLayerText("tokens"), fileText("tokens.css"));
    assert.equal(kit.kitLayerText("base"), ["panel.css", "modals.css", "cards.css", "markdown.css"].map(fileText).join("\n"));
    assert.equal(kit.kitLayerText("charts"), fileText("charts.css"));
    assert.equal(kit.kitLayerText("overlay"), fileText("overlay.css"));
    assert.equal(kit.kitLayerText("explorer"), fileText("split-explorer.css"));
    const { doc } = createEnvironment();
    assert.equal(kit.ensureKitStyles(doc, "dates").textContent, fileText("date-picker.css"));
  });

  it("puts one style per layer at the start of head in the canonical order, whatever the order of the requests", () => {
    const { loadKit } = styleBundles();
    const environment = pageWithObsidianHead();
    const { doc } = environment;
    const kit = loadKit();
    for (const layer of ["charts", "overlay", "pickers", "base", "tokens", "loading", "charts", "explorer", "dates"]) kit.ensureKitStyles(doc, layer);
    assert.deepEqual(layersOf(doc), [...EAGER, "charts", "dates", "pickers", "explorer"]);
    const order = doc.head.children.map(node => node.getAttribute("data-orbit-kit") || node.tagName);
    assert.deepEqual(order.slice(-3), ["META", "LINK", "STYLE"]);
    assert.ok(kitElements(doc).every(node => node.getAttribute("data-build") === BUILD));
  });

  it("ensures the eager layers with every layer and returns the style of the layer asked for", () => {
    const { loadKit } = styleBundles();
    const { doc } = createEnvironment();
    const kit = loadKit();
    const style = kit.ensureKitStyles(doc, "review");
    assert.equal(style.getAttribute("data-orbit-kit"), "review");
    assert.deepEqual(layersOf(doc), [...EAGER, "review"]);
    const fresh = createEnvironment();
    assert.equal(kit.ensureKitStyles(fresh.doc).getAttribute("data-orbit-kit"), "base");
    assert.deepEqual(layersOf(fresh.doc), EAGER);
  });

  it("does the DOM work once per document and layer, not once per element", () => {
    const { loadKit } = styleBundles();
    const environment = pageWithObsidianHead();
    const { doc } = environment;
    const kit = loadKit();
    kit.ensureKitStyles(doc, "base");
    kit.ensureKitStyles(doc, "charts");
    const before = { ...environment.counts };
    let headReads = 0;
    const children = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(doc.head), "children");
    Object.defineProperty(doc.head, "children", { get() { headReads++; return children.get.call(this); }, configurable: true });
    for (let index = 0; index < 1000; index++) {
      kit.ensureKitStyles(doc);
      kit.ensureKitStyles(doc.body, "charts");
    }
    assert.deepEqual(environment.counts, before);
    assert.equal(headReads, 0);
  });

  it("accepts an element and styles that element's document", () => {
    const { loadKit } = styleBundles();
    const main = createEnvironment();
    const popout = createEnvironment();
    const kit = loadKit();
    const button = popout.element("button");
    kit.ensureKitStyles(button, "overlay");
    assert.deepEqual(layersOf(popout.doc), EAGER);
    assert.deepEqual(layersOf(main.doc), []);
  });

  it("gives a pop-out document the layers that views there ask for", () => {
    const { loadKit } = styleBundles();
    const main = pageWithObsidianHead();
    const popout = createEnvironment();
    const kit = loadKit();
    kit.ensureKitStyles(main.doc, "base");
    kit.ensureKitStyles(popout.doc, "charts");
    assert.deepEqual(layersOf(main.doc), EAGER);
    assert.deepEqual(layersOf(popout.doc), [...EAGER, "charts"]);
  });

  it("adopts the copies of kit styles that Obsidian relayed into a pop-out instead of adding its own", () => {
    const { loadKit } = styleBundles();
    const main = pageWithObsidianHead();
    const popout = createEnvironment();
    const kit = loadKit();
    kit.ensureKitStyles(main.doc, "overlay");
    relayKitStyles(main, popout);
    const relayed = kitElements(popout.doc);
    const style = kit.ensureKitStyles(popout.doc, "overlay");
    assert.ok(style === relayed.find(node => node.getAttribute("data-orbit-kit") === "overlay"), "the relayed style is reused");
    assert.deepEqual(layersOf(popout.doc), EAGER);
    kit.ensureKitStyles(popout.doc, "charts");
    assert.deepEqual(layersOf(popout.doc).sort(), [...EAGER, "charts"].sort());
    assert.equal(popout.doc.head.firstChild.getAttribute("data-orbit-kit"), "charts");
  });

  it("upgrades a relayed copy of an older build in place and never duplicates it", () => {
    const { loadKit } = styleBundles();
    const main = createEnvironment();
    const popout = createEnvironment();
    const older = loadKit({ build: "0.1.0-dev.10+2026.11.20", cssOverrides: { "panel.css": ".old {}" } });
    older.ensureKitStyles(main.doc);
    relayKitStyles(main, popout);
    const newer = loadKit();
    const style = newer.ensureKitStyles(popout.doc);
    assert.equal(kitElements(popout.doc).filter(node => node.getAttribute("data-orbit-kit") === "base").length, 1);
    assert.equal(style.getAttribute("data-build"), BUILD);
    assert.equal(style.textContent, newer.kitLayerText("base"));
  });

  it("drops a pop-out's own copy of a layer once Obsidian relays the main document's copy", async () => {
    const { loadKit } = styleBundles();
    const main = pageWithObsidianHead();
    const popout = createEnvironment();
    const kit = loadKit();
    kit.ensureKitStyles(main.doc);
    relayKitStyles(main, popout);
    kit.ensureKitStyles(popout.doc, "charts");
    const own = kitElements(popout.doc).find(node => node.getAttribute("data-orbit-kit") === "charts");
    let relayQueued = false;
    main.onInsert = parent => {
      if (parent !== main.doc.head || relayQueued) return;
      relayQueued = true;
      queueMicrotask(() => {
        const copy = popout.doc.createElement("style");
        const original = kitElements(main.doc).find(node => node.getAttribute("data-orbit-kit") === "charts");
        for (const [name, value] of original.attributeMap) copy.setAttribute(name, value);
        copy.textContent = original.textContent;
        popout.doc.head.appendChild(copy);
      });
    };
    kit.ensureKitStyles(main.doc, "charts");
    await new Promise(resolve => setImmediate(resolve));
    const charts = kitElements(popout.doc).filter(node => node.getAttribute("data-orbit-kit") === "charts");
    assert.equal(charts.length, 1);
    assert.ok(charts[0] !== own, "the relayed style replaces the pop-out’s copy");
    assert.equal(own.isConnected, false);
    assert.ok(kit.ensureKitStyles(popout.doc, "charts") === charts[0], "a repeat request reuses the relayed style");
  });

  it("keeps a pop-out's own copy when no relayed copy arrives", async () => {
    const { loadKit } = styleBundles();
    const main = createEnvironment();
    const popout = createEnvironment();
    const kit = loadKit();
    const own = kit.ensureKitStyles(popout.doc, "charts");
    kit.ensureKitStyles(main.doc, "charts");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(own.isConnected, true);
  });

  it("lets the newest build's text win and never downgrades a style", () => {
    const { loadKit, realm } = styleBundles();
    for (const order of [["older", "newer"], ["newer", "older"]]) {
      delete realm[REGISTRY_KEY];
      const { doc } = createEnvironment();
      const bundles = {
        older: loadKit({ build: "0.1.0-dev.11+2026.11.20", cssOverrides: { "tokens.css": "body { --old: 1; }" } }),
        newer: loadKit({ build: "0.1.0-dev.12+2026.11.21", cssOverrides: { "tokens.css": "body { --new: 1; }" } }),
      };
      for (const name of order) bundles[name].ensureKitStyles(doc, "tokens");
      const fresh = createEnvironment();
      for (const name of [...order].reverse()) bundles[name].ensureKitStyles(fresh.doc, "tokens");
      for (const target of [doc, fresh.doc]) {
        const tokens = kitElements(target).filter(node => node.getAttribute("data-orbit-kit") === "tokens");
        assert.equal(tokens.length, 1);
        assert.equal(tokens[0].textContent, "body { --new: 1; }");
        assert.ok(kitElements(target).every(node => node.getAttribute("data-build") === "0.1.0-dev.12+2026.11.21"));
        assert.deepEqual(layersOf(target), EAGER);
      }
    }
  });

  it("rewrites a style at most once when two builds alternate", () => {
    const { loadKit } = styleBundles();
    const environment = createEnvironment();
    const { doc } = environment;
    const older = loadKit({ build: "0.1.0-dev.11+2026.11.20", cssOverrides: { "panel.css": ".a {}" } });
    const newer = loadKit({ build: "0.1.0-dev.12+2026.11.20", cssOverrides: { "panel.css": ".b {}" } });
    older.ensureKitStyles(doc);
    const created = environment.counts.textWrites;
    for (let index = 0; index < 50; index++) {
      newer.ensureKitStyles(doc);
      older.ensureKitStyles(doc);
      older.ensureKitStyles(createEnvironment().doc);
    }
    const base = kitElements(doc).find(node => node.getAttribute("data-orbit-kit") === "base");
    assert.match(base.textContent, /\.b \{\}/);
    assert.equal(environment.counts.textWrites - created, 1);
  });

  it("settles builds with equal stamps and different text on one text whatever the order", () => {
    const { loadKit, realm } = styleBundles();
    const texts = [];
    for (const order of [[0, 1], [1, 0]]) {
      delete realm[REGISTRY_KEY];
      const { doc } = createEnvironment();
      const bundles = [
        loadKit({ cssOverrides: { "tokens.css": "body { --first: 1; }" } }),
        loadKit({ cssOverrides: { "tokens.css": "body { --second: 1; }" } }),
      ];
      for (let round = 0; round < 3; round++) for (const index of order) bundles[index].ensureKitStyles(createEnvironment().doc, "tokens");
      for (const index of order) bundles[index].ensureKitStyles(doc, "tokens");
      for (const index of order) bundles[index].ensureKitStyles(doc, "tokens");
      texts.push(kitElements(doc).find(node => node.getAttribute("data-orbit-kit") === "tokens").textContent);
    }
    assert.equal(texts[0], texts[1]);
  });

  it("orders build stamps by version, prerelease and date, with unreadable stamps lowest", () => {
    const { loadKit } = styleBundles();
    const { compareKitBuild } = loadKit();
    const ascending = [
      "not a stamp",
      "0.0.6+2026.11.03",
      "0.0.6+2026.11.21",
      "0.1.0-dev.9+2026.11.20",
      "0.1.0-dev.11+2026.11.14",
      "0.1.0-dev.11+2026.11.22",
      "0.1.0-rc.1+2026.11.01",
      "0.1.0+2026.10.01",
      "0.1.1",
      "1.0.0+2025.01.01",
    ];
    for (let left = 0; left < ascending.length; left++) {
      for (let right = 0; right < ascending.length; right++) {
        const expected = Math.sign(left - right);
        assert.equal(Math.sign(compareKitBuild(ascending[left], ascending[right])), expected, `${ascending[left]} vs ${ascending[right]}`);
      }
    }
    assert.equal(compareKitBuild(undefined, null), 0);
    assert.equal(compareKitBuild("0.1.0+2026.11.22", "0.1.0+2026.11.22"), 0);
  });

  it("stamps the bundle's deterministic suite build, and a build without one as 0.0.0+0", () => {
    const { loadKit } = styleBundles();
    assert.equal(loadKit().KIT_BUILD, BUILD);
    assert.equal(loadKit().KIT_BUILD, loadKit().KIT_BUILD);
    assert.equal(loadKit({ build: undefined }).KIT_BUILD, "0.0.0+0");
  });

  it("keeps the styles until the last owner releases, then removes them from every document", () => {
    const { loadKit } = styleBundles();
    const main = pageWithObsidianHead();
    const popout = createEnvironment();
    const kit = loadKit();
    const identity = { id: "orbit-identity" };
    const board = { id: "orbit-board" };
    kit.ensureKitStyles(main.doc, "base", identity);
    kit.ensureKitStyles(popout.doc, "charts", board);
    relayKitStyles(main, popout);
    assert.equal(kit.releaseKitStyles(identity), false);
    assert.deepEqual(layersOf(main.doc), EAGER);
    assert.equal(kit.releaseKitStyles(board), true);
    assert.deepEqual(layersOf(main.doc), []);
    assert.deepEqual(layersOf(popout.doc), []);
    assert.equal(main.doc.head.children.length, 3);
  });

  it("holds the styles for a bundle that asked without an owner until that bundle releases", () => {
    const { loadKit } = styleBundles();
    const { doc } = createEnvironment();
    const drawing = loadKit();
    const owning = loadKit();
    const plugin = { id: "orbit-notify" };
    drawing.ensureKitStyles(doc);
    owning.ensureKitStyles(doc, "charts", plugin);
    assert.equal(owning.releaseKitStyles(plugin), false);
    assert.deepEqual(layersOf(doc), [...EAGER, "charts"]);
    assert.equal(drawing.releaseKitStyles(), true);
    assert.deepEqual(layersOf(doc), []);
  });

  it("injects the layers again after the last release", () => {
    const { loadKit } = styleBundles();
    const { doc } = createEnvironment();
    const kit = loadKit();
    kit.ensureKitStyles(doc, "overlay");
    kit.releaseKitStyles();
    assert.deepEqual(layersOf(doc), []);
    kit.ensureKitStyles(doc, "overlay");
    assert.deepEqual(layersOf(doc), EAGER);
  });

  it("forgets closed pop-out documents", () => {
    const { loadKit, realm } = styleBundles();
    const kit = loadKit();
    const popout = createEnvironment();
    kit.ensureKitStyles(popout.doc);
    popout.win.closed = true;
    const main = createEnvironment();
    kit.ensureKitStyles(main.doc);
    const tracked = [...realm[REGISTRY_KEY].documents].map(reference => reference.deref?.() ?? reference);
    assert.equal(tracked.length, 1);
    assert.ok(tracked[0] === main.doc, "only the main document stays registered");
  });

  it("gives a loader that cannot read CSS empty layers instead of an exception", () => {
    const { loadKit } = styleBundles();
    const { doc } = createEnvironment();
    const kit = loadKit({ css: false });
    const style = kit.ensureKitStyles(doc, "charts");
    assert.equal(style.textContent, "");
    assert.deepEqual(layersOf(doc), [...EAGER, "charts"]);
    const reader = loadKit();
    assert.equal(reader.ensureKitStyles(doc, "charts").textContent, fileText("charts.css"));
  });

  it("refuses a layer name outside the contract", () => {
    const { loadKit } = styleBundles();
    const { doc } = createEnvironment();
    const kit = loadKit();
    assert.throws(() => kit.ensureKitStyles(doc, "diff-view"), RangeError);
  });

  it("removes the style elements of the old run-time injectors", () => {
    const { loadKit } = styleBundles();
    const environment = createEnvironment();
    const { doc } = environment;
    for (const id of ["orbit-ui-core-style", "orbit-pickers-style", "orbit-live-editor-style", "orbit-changes-style"]) {
      environment.element("style", { parent: doc.head, attributes: { id } });
    }
    environment.element("style", { parent: doc.head, attributes: { id: "someone-else" } });
    loadKit().ensureKitStyles(doc);
    assert.deepEqual(doc.head.children.map(node => node.id || node.getAttribute("data-orbit-kit")), [...EAGER, "someone-else"]);
  });

  it("returns null for a document without a head", () => {
    const { loadKit } = styleBundles();
    const kit = loadKit();
    assert.equal(kit.ensureKitStyles({ nodeType: 9, head: null, createElement() {} }), null);
    assert.equal(kit.ensureKitStyles(null), null);
  });

  it("leaves no listener, observer, frame or timer behind", () => {
    const { loadKit } = styleBundles();
    const environment = pageWithObsidianHead();
    const kit = loadKit();
    kit.ensureKitStyles(environment.doc, "charts");
    kit.ensureKitStyles(environment.doc, "explorer");
    kit.releaseKitStyles();
    assert.deepEqual(environment.counters, { listeners: 0, timers: 0, frames: 0, observers: 0, mutationObservers: 0, intervals: 0 });
  });
});

describe("kit-styles-runtime: selective layer registration and build precedence", () => {
  it("registers only the 5 eager layers by default and exposes frozen KIT_LAYER_SOURCES view", () => {
    const { loadRuntime } = styleBundles();
    const runtime = loadRuntime();
    assert.ok(Object.isFrozen(runtime.KIT_LAYER_SOURCES));
    assert.deepEqual(Object.keys(runtime.KIT_LAYER_SOURCES), [...runtime.KIT_LAYER_ORDER]);
    for (const layer of EAGER) {
      assert.ok(runtime.KIT_LAYER_SOURCES[layer].length > 0, layer);
      assert.ok(runtime.kitLayerText(layer).length > 0, layer);
    }
    for (const layer of runtime.KIT_LAYER_ORDER.filter(name => !EAGER.includes(name))) {
      assert.deepEqual([...runtime.KIT_LAYER_SOURCES[layer]], [], layer);
      assert.equal(runtime.kitLayerText(layer), "", layer);
    }
  });

  it("supports registerKitLayer for selective lazy layers and rejects unknown layer names", () => {
    const { loadRuntime } = styleBundles();
    const runtime = loadRuntime();
    assert.throws(() => runtime.registerKitLayer("unknown-layer", [() => ".x{}"]), RangeError);
    const { doc } = createEnvironment();
    runtime.registerKitLayer("charts", [() => ".selective-chart { color: red; }"]);
    assert.equal(runtime.KIT_LAYER_SOURCES.charts.length, 1);
    assert.equal(runtime.kitLayerText("charts"), ".selective-chart { color: red; }");
    const style = runtime.ensureKitStyles(doc, "charts");
    assert.equal(style.textContent, ".selective-chart { color: red; }");
    assert.deepEqual(layersOf(doc), [...EAGER, "charts"]);
    runtime.registerKitLayer("stats", () => ".selective-stats { color: blue; }");
    assert.equal(runtime.ensureKitStyles(doc, "stats").textContent, ".selective-stats { color: blue; }");
    assert.deepEqual(layersOf(doc), [...EAGER, "charts", "stats"]);
  });

  it("never clobbers an already-injected lazy layer from an unregistered selective bundle, and honors build precedence when registered", () => {
    const { loadKit, loadRuntime } = styleBundles();
    const { doc } = createEnvironment();
    const olderFull = loadKit({ build: "0.1.0-dev.11+2026.11.20", cssOverrides: { "charts.css": ".older-charts {}" } });
    const newerSlim = loadRuntime({ build: "0.1.0-dev.12+2026.11.21" });
    olderFull.ensureKitStyles(doc, "charts");
    newerSlim.ensureKitStyles(doc, "base");
    const charts = kitElements(doc).find(node => node.getAttribute("data-orbit-kit") === "charts");
    assert.equal(charts.textContent, ".older-charts {}");
    assert.equal(charts.getAttribute("data-build"), "0.1.0-dev.11+2026.11.20");
    newerSlim.registerKitLayer("charts", [() => ".newer-charts {}"]);
    newerSlim.ensureKitStyles(doc, "charts");
    assert.equal(charts.textContent, ".newer-charts {}");
    assert.equal(charts.getAttribute("data-build"), "0.1.0-dev.12+2026.11.21");
  });

  it("converges equal-stamp registered selective layers regardless of load order", () => {
    const { loadRuntime, realm } = styleBundles();
    const texts = [];
    for (const order of [[0, 1], [1, 0]]) {
      delete realm[REGISTRY_KEY];
      const { doc } = createEnvironment();
      const a = loadRuntime({ build: BUILD });
      const b = loadRuntime({ build: BUILD });
      a.registerKitLayer("charts", [() => ".chart-alpha { color: red; }"]);
      b.registerKitLayer("charts", [() => ".chart-beta { color: blue; }"]);
      const pair = [a, b];
      for (const index of order) pair[index].ensureKitStyles(doc, "charts");
      texts.push(kitElements(doc).find(node => node.getAttribute("data-orbit-kit") === "charts").textContent);
    }
    assert.equal(texts[0], texts[1]);
  });

  it("bundles only the 5 eager layers (with tokens.css once) when bundling kit-styles-runtime.js", async () => {
    const obsidianRoot = path.resolve(ORBIT_CORE_ROOT, "..");
    const { bundle, modules } = await bundleCommonJs({
      entryFile: path.join(ORBIT_CORE_ROOT, "ui/kit-styles-runtime.js"),
      sourceRoot: obsidianRoot,
      suiteBuild: computeSuiteBuild({ suiteVersion: "9.9.9", suiteDate: "2026-12-04" }),
    });
    const cssModules = modules.filter(id => id.endsWith(".css")).sort();
    assert.deepEqual(cssModules, [
      "orbit-core/styles/cards.css",
      "orbit-core/styles/controls.css",
      "orbit-core/styles/loading.css",
      "orbit-core/styles/markdown.css",
      "orbit-core/styles/modals.css",
      "orbit-core/styles/overlay.css",
      "orbit-core/styles/panel.css",
      "orbit-core/styles/tokens.css",
    ]);
    const mod = { exports: {} };
    new Function("require", "module", "exports", bundle)(() => ({}), mod, mod.exports);
    const runtime = mod.exports;
    assert.equal(runtime.KIT_BUILD, "9.9.9+2026.12.04");
    assert.equal(runtime.kitLayerText("charts"), "");
    assert.ok(runtime.kitLayerText("tokens").length > 0);
  });
});
