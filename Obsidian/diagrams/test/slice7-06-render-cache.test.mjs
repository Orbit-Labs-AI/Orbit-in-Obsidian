import test from "node:test";
import assert from "node:assert/strict";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

test("SLICE7-06: renderCache key isolates heatmap renders by container width while reusing identical widths", async () => {
  const dom = createDomHarness();
  const renderedCalls = [];
  const fakeMermaid = {
    detectType(src) {
      return /^\s*heatmap\b/i.test(src) ? "heatmap" : "flowchart-v2";
    },
    initialize() {},
    registerExternalDiagrams() {},
    async render(id, text, container) {
      renderedCalls.push({ id, text, width: parseFloat(container?.style?.width) || container?.clientWidth || 0 });
      return {
        svg: `<svg id="${id}" width="${container?.clientWidth || 300}" height="180"></svg>`,
        diagramType: this.detectType(text),
      };
    },
  };

  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid: fakeMermaid });
  try {
    const app = createFakeApp();
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "0.0.2" });
    await plugin.onload();
    await plugin.loadRenderer();

    const hmSource = "heatmap\n  columns [A, B]\n  row R1 [1, 2]";
    const makeContainer = (w) => {
      const el = dom.doc.createElement("div");
      el.clientWidth = w;
      return el;
    };

    const r1 = await plugin.mermaid.render("id-aaaaaaaa", hmSource, makeContainer(400));
    assert.equal(renderedCalls.length, 1);
    assert.match(r1.svg, /width="400"/);

    const r2 = await plugin.mermaid.render("id-bbbbbbbb", hmSource, makeContainer(800));
    assert.equal(renderedCalls.length, 2, "wide heatmap must bypass narrow cache entry");
    assert.match(r2.svg, /width="800"/);

    const r3 = await plugin.mermaid.render("id-cccccccc", hmSource, makeContainer(400));
    assert.equal(renderedCalls.length, 2, "same-width heatmap should hit renderCache");
    assert.match(r3.svg, /id="id-cccccccc"/);
    assert.match(r3.svg, /width="400"/);

    const flow = "flowchart LR\n  A --> B";
    await plugin.mermaid.render("flow-11111111", flow, makeContainer(350));
    await plugin.mermaid.render("flow-22222222", flow, makeContainer(750));
    assert.equal(renderedCalls.length, 3, "non-width-driven flowchart stays cached across widths");

    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("Pele reuses only drawings with the same rendering options and passes opaque options through", async (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "pele");
  let calls = 0;
  globalThis.pele = {
    mount() {},
    render() { return { svg: `<svg data-call="${++calls}"></svg>` }; },
  };
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"]);
  const plugin = new DiagramsPlugin(createFakeApp());
  t.after(() => {
    plugin.onunload();
    restoreGlobals();
    if (before) Object.defineProperty(globalThis, "pele", before);
    else delete globalThis.pele;
  });
  await plugin.onload();
  const render = options => globalThis.pele.render("flowchart TD\nA-->B", options).svg;
  const light = render({ darkMode: false });
  assert.notEqual(render({ darkMode: true }), light);
  assert.notEqual(render({ theme: "forest" }), render({ theme: "default" }));
  assert.notEqual(render({ width: 300 }), render({ width: 800 }));
  assert.equal(render({ darkMode: false }), light);
  assert.equal(calls, 6);
  const opaque = {};
  opaque.config = opaque;
  assert.notEqual(render(opaque), render(opaque));
});

test("Pele SVG LRU cache hits isolate DOM id, url(#...), href, and <style> references across duplicate diagrams", async () => {
  const beforePele = Object.getOwnPropertyDescriptor(globalThis, "pele");
  const dom = createDomHarness();
  const buildFromMarkup = (doc, markup) => {
    const stack = [doc.createElement("body")];
    const tokenRe = /<style([^>]*)>([\s\S]*?)<\/style>|<\/([a-zA-Z][\w:-]*)>|<([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
    let m;
    while ((m = tokenRe.exec(markup))) {
      if (m[2] !== undefined) {
        const s = doc.createElement("style");
        s.textContent = m[2];
        stack[stack.length - 1].appendChild(s);
      } else if (m[3]) {
        if (stack.length > 1) stack.pop();
      } else {
        const el = doc.createElement(m[4]);
        for (const a of (m[5] || "").matchAll(/([a-zA-Z_:][\w:.-]*)="([^"]*)"/g)) el.setAttribute(a[1], a[2]);
        stack[stack.length - 1].appendChild(el);
        if (!m[6]) stack.push(el);
      }
    }
    return stack[0];
  };
  dom.doc.importNode = (node) => node.cloneNode(true);
  let mountCalls = 0;
  let renderCalls = 0;
  const sampleSvg = (rootId) => (
    `<svg${rootId ? ` id="${rootId}"` : ""} class="pele" viewBox="0 0 100 60">`
    + `<style>${rootId ? `#${rootId} ` : ""}#arrow { fill: red; }</style>`
    + `<defs><marker id="arrow"><path d="M0 0 L10 5"/></marker></defs>`
    + `<g id="nodeA" aria-labelledby="lbl"><path marker-end="url(#arrow)"/><use href="#arrow"/><title id="lbl">A</title></g>`
    + `</svg>`
  );
  globalThis.pele = {
    mount(el, text) {
      mountCalls += 1;
      const svg = sampleSvg(text.includes("WITH_ID") ? "pele-root" : "");
      const body = buildFromMarkup(el.ownerDocument, svg);
      el.replaceChildren(body.firstElementChild);
      return { source: text, result: { svg, mermaidType: "flowchart-v2" }, update() {}, refresh() {}, destroy() {} };
    },
    render(text) {
      renderCalls += 1;
      return { svg: sampleSvg("pele-render"), mermaidType: "flowchart-v2" };
    },
  };
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
  globalThis.DOMParser = class {
    parseFromString(html) {
      return { body: buildFromMarkup(dom.doc, html) };
    }
  };
  try {
    const plugin = new DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "0.0.2" });
    await plugin.onload();
    for (const src of ["flowchart LR\n  A --> B", "flowchart LR\n  WITH_ID --> B"]) {
      const mountsBefore = mountCalls;
      const boxes = [0, 1, 2].map(() => {
        const div = dom.doc.createElement("div");
        div.className = "mermaid";
        dom.doc.body.appendChild(div);
        globalThis.pele.mount(div, src, { zoom: false });
        return div;
      });
      assert.equal(mountCalls, mountsBefore + 1, "second and third identical diagrams hit svgLru");
      const markerIds = boxes.map((b) => b.querySelector("marker").id);
      assert.equal(new Set(markerIds).size, 3, "every cached copy gets a unique marker id");
      const nodeIds = boxes.map((b) => b.querySelector("g").id);
      assert.equal(new Set(nodeIds).size, 3, "unreferenced child ids are unique too");
      boxes.forEach((b, i) => {
        const mid = markerIds[i];
        const edge = b.querySelectorAll("path").find((p) => p.getAttribute("marker-end"));
        assert.equal(edge.getAttribute("marker-end"), `url(#${mid})`);
        assert.equal(b.querySelector("use").getAttribute("href"), `#${mid}`);
        assert.ok(b.querySelector("style").textContent.includes(`#${mid}`), "style selector updated");
        const g = b.querySelector("g");
        const title = b.querySelector("title");
        assert.equal(g.getAttribute("aria-labelledby"), title.id);
      });
      if (src.includes("WITH_ID")) {
        const rootIds = boxes.map((b) => b.querySelector("svg").id);
        assert.equal(new Set(rootIds).size, 3, "root svg ids never collide");
      }
    }

    const r1 = globalThis.pele.render("flowchart TD\n  X --> Y", {});
    const r2 = globalThis.pele.render("flowchart TD\n  X --> Y", {});
    assert.equal(renderCalls, 1, "pele.render hits svgLru");
    const id1 = /<marker[^>]+id="([^"]+)"/.exec(r1.svg)?.[1];
    const id2 = /<marker[^>]+id="([^"]+)"/.exec(r2.svg)?.[1];
    assert.ok(id1 && id2 && id1 !== id2, "pele.render cache hit isolates marker id");
    assert.ok(r2.svg.includes(`url(#${id2})`), "pele.render cache hit rewrites url(#...)");
    assert.ok(r2.svg.includes(`href="#${id2}"`), "pele.render cache hit rewrites href");
    plugin.onunload();
  } finally {
    restoreGlobals();
    if (beforePele) Object.defineProperty(globalThis, "pele", beforePele);
    else delete globalThis.pele;
  }
});
