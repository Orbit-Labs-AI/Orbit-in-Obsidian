import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  PELE_CLASSES,
  PELE_GLOBAL,
  PELE_PRIVATE_VARS,
  isPeleEngine,
  peleCacheKey,
  peleErrorDetails,
  probePele,
  watchPeleGlobal,
  wrapPeleGlobal,
  type PeleEngine,
} from "../../../src/shared/diagram/pele.ts";
import { ByteLruCache, MAX_CACHE_BYTES, MAX_CACHE_ENTRY_BYTES, isolateSvgIds, normalizeSvgMarkup, parseViewBox } from "../../../src/shared/diagram/svg.ts";

function fakePele(): PeleEngine {
  return {
    mount(_el, text) { return { source: text, result: { svg: "<svg></svg>", type: "flowchart" }, update() {}, refresh() {}, destroy() {} }; },
    render(text) { return { svg: `<svg id="m1"><defs><marker id="a1"></marker></defs><path marker-end="url(#a1)"/></svg>`, type: text.includes("sequence") ? "sequence" : "flowchart" }; },
  };
}

describe("Pele private dependency isolation, stylesheet classes, and SVG cache", () => {
  test("probePele checks all 14 Pele classes and --_r; missing CSS only degrades colours and never blocks diagrams", { tags: ["diagram.pele", "diagram.classes", "diagram.theme"] }, () => {
    const css = readFileSync(new URL("../../../src/modules/diagram/styles.css", import.meta.url), "utf8");
    const globalObj: Record<string, unknown> = { [PELE_GLOBAL]: fakePele() };
    const healthy = probePele(globalObj, css);
    assert.equal(healthy.available, true);
    assert.equal(healthy.canMount, true);
    assert.equal(healthy.canRender, true);
    assert.equal(healthy.canWrapGlobal, true);
    assert.equal(healthy.stylesDegraded, false);
    assert.deepEqual(healthy.missingClasses, []);
    assert.deepEqual(healthy.missingVars, []);

    const degraded = probePele(globalObj, ".pele { color: inherit; }");
    assert.equal(degraded.available, true);
    assert.equal(degraded.canMount, true);
    assert.equal(degraded.canRender, true);
    assert.equal(degraded.stylesDegraded, true);
    assert.ok(degraded.missingClasses.length > 0);
    assert.deepEqual(degraded.missingVars, [...PELE_PRIVATE_VARS]);
    assert.equal(PELE_CLASSES.length, 14);

    for (const cls of [".accent", ".ok", ".warn", ".crit", ".muted"]) assert.ok(css.includes(cls), `missing class ${cls}`);
    for (let i = 1; i <= 8; i += 1) assert.ok(css.includes(`--mermaid-color-${i}`), `missing series color ${i}`);
    assert.match(css, /@media\s*\(hover:\s*none\)[\s\S]*width:\s*44px/);
    assert.match(css, /@media\s+print/);
  });

  test("wrapPeleGlobal wraps a frozen getter-only Pele namespace without mutating exports and restores cleanly", { tags: ["diagram.pele"] }, () => {
    const base = fakePele();
    const ns = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(ns, "mount", { enumerable: true, get: () => base.mount });
    Object.defineProperty(ns, "render", { enumerable: true, get: () => base.render });
    Object.freeze(ns);
    assert.equal(isPeleEngine(ns), true);

    const g: Record<string, unknown> = { [PELE_GLOBAL]: ns };
    const seen: string[] = [];
    const wrapped = wrapPeleGlobal(g, ns as unknown as PeleEngine, {
      mount(el, text, opts) { seen.push(`mount:${text}`); return (ns as unknown as PeleEngine).mount(el, text, opts); },
      render(text, opts) { seen.push(`render:${text}`); return (ns as unknown as PeleEngine).render(text, opts); },
    });
    assert.ok(wrapped);
    assert.notEqual(g[PELE_GLOBAL], ns);
    (g[PELE_GLOBAL] as PeleEngine).render("flowchart LR\nA-->B");
    assert.deepEqual(seen, ["render:flowchart LR\nA-->B"]);
    wrapped.restore();
    assert.equal(g[PELE_GLOBAL], ns);

    const ro: Record<string, unknown> = {};
    Object.defineProperty(ro, PELE_GLOBAL, { value: ns, writable: false, configurable: false });
    assert.equal(probePele(ro).canWrapGlobal, false);
    assert.equal(wrapPeleGlobal(ro, ns as unknown as PeleEngine, { mount: base.mount, render: base.render }), null);
  });

  test("watchPeleGlobal traps late assignment once and removes trap cleanly when cancelled", { tags: ["diagram.pele", "diagram.lazy"] }, () => {
    const g1: Record<string, unknown> = {};
    let arrived: unknown = null;
    const stop1 = watchPeleGlobal(g1, v => { arrived = v; });
    assert.ok(stop1);
    const engine = fakePele();
    g1[PELE_GLOBAL] = engine;
    assert.equal(arrived, engine);
    assert.equal(g1[PELE_GLOBAL], engine);

    const g2: Record<string, unknown> = {};
    const stop2 = watchPeleGlobal(g2, () => { throw new Error("should not fire"); });
    assert.ok(stop2);
    stop2();
    assert.equal(Object.getOwnPropertyDescriptor(g2, PELE_GLOBAL), undefined);
  });

  test("ByteLruCache enforces 4 MB cap, 400 KB single-entry cap, LRU promotion and peleCacheKey sensitivity", { tags: ["diagram.cache"] }, () => {
    assert.equal(MAX_CACHE_BYTES, 4 * 1024 * 1024);
    assert.equal(MAX_CACHE_ENTRY_BYTES, 400 * 1024);
    const lru = new ByteLruCache<string>(100, 60);
    lru.put("oversized", "x", 61);
    assert.equal(lru.size, 0);
    lru.put("a", "A", 40);
    lru.put("b", "B", 40);
    assert.equal(lru.get("a"), "A");
    lru.put("c", "C", 40);
    assert.equal(lru.get("b"), undefined);
    assert.equal(lru.get("a"), "A");
    assert.equal(lru.get("c"), "C");
    assert.equal(lru.bytes, 80);

    const k1 = peleCacheKey(true, "flowchart LR\nA-->B", { fontSize: 14 });
    const k2 = peleCacheKey(false, "flowchart LR\nA-->B", { fontSize: 14 });
    const k3 = peleCacheKey(true, "flowchart LR\nA-->B", { fontSize: 16 });
    assert.ok(k1 && k2 && k3);
    assert.notEqual(k1, k2);
    assert.notEqual(k1, k3);
    assert.equal(peleCacheKey(true, "flowchart LR\nclick A callback", {}), null);
    assert.equal(peleCacheKey(true, "flowchart LR\nA-->B", { math: true }), null);
    assert.equal(peleCacheKey(true, "flowchart LR\nA-->B", { fn: () => {} }), null);
  });

  test("isolateSvgIds rewrites id, url(#...), href, aria-labelledby and <style> selectors without collisions", { tags: ["diagram.no-trace", "diagram.cache"] }, () => {
    const svg = '<svg id="root" aria-labelledby="t1"><style>#root .node { fill: red; } #root-other { fill: blue; }</style><defs><linearGradient id="g1"></linearGradient></defs><rect fill="url(#g1)"/><use href="#g1" xlink:href="#g1"/><title id="t1">Hi</title></svg>';
    const first = isolateSvgIds(svg, "c1");
    const second = isolateSvgIds(svg, "c2");
    assert.notEqual(first, second);
    assert.match(first, /id="c1-root"/);
    assert.match(first, /url\(#c1-g1\)/);
    assert.match(first, /href="#c1-g1"/);
    assert.match(first, /xlink:href="#c1-g1"/);
    assert.match(first, /aria-labelledby="c1-t1"/);
    assert.match(first, /#c1-root \.node/);
    assert.match(first, /#root-other/);

    const norm = normalizeSvgMarkup('<svg viewBox="-10 -20 300 150"></svg>');
    assert.equal(norm.width, 300);
    assert.equal(norm.height, 150);
    assert.match(norm.markup, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.deepEqual(parseViewBox("-10 -20 300 150"), { x: -10, y: -20, w: 300, h: 150 });
    assert.deepEqual(peleErrorDetails(Object.assign(new Error("Parse error\nExpecting 'EOF'"), { line: 4, column: 9 })), {
      message: "Parse error Expecting 'EOF'", line: 4, column: 9,
    });
  });
});
