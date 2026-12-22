import test from "node:test";
import assert from "node:assert/strict";
import { startDiagrams } from "./load-plugin.mjs";

test("the render cache reuses heatmaps only at the same width and flowcharts across widths", async t => {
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

  const { plugin, doc, dom } = await startDiagrams(t, { mermaid: fakeMermaid });
  assert.ok(await plugin.loadRenderer());
  const hmSource = "heatmap\n  columns [A, B]\n  row R1 [1, 2]";
  const makeContainer = (w) => {
    const el = doc.body.createDiv();
    dom.place(el, { width: w });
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
});

test("Pele reuses only drawings with the same rendering options and passes opaque options through", async t => {
  let calls = 0;
  const pele = {
    mount() {},
    render() { return { svg: `<svg data-call="${++calls}"></svg>` }; },
  };
  const { win } = await startDiagrams(t, { pele });
  const render = options => win.pele.render("flowchart TD\nA-->B", options).svg;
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

test("Pele SVG LRU cache hits isolate DOM id, url(#...), href, and <style> references across duplicate diagrams", async t => {
  let mountCalls = 0;
  let renderCalls = 0;
  const sampleSvg = (rootId) => (
    `<svg${rootId ? ` id="${rootId}"` : ""} class="pele" viewBox="0 0 100 60">`
    + `<style>${rootId ? `#${rootId} ` : ""}#arrow { fill: red; }</style>`
    + `<defs><marker id="arrow"><path d="M0 0 L10 5"/></marker></defs>`
    + `<g id="nodeA" aria-labelledby="lbl"><path marker-end="url(#arrow)"/><use href="#arrow"/><title id="lbl">A</title></g>`
    + `</svg>`
  );
  const pele = {
    mount(el, text) {
      mountCalls += 1;
      const svg = sampleSvg(text.includes("WITH_ID") ? "pele-root" : "");
      el.innerHTML = svg;
      return { source: text, result: { svg, mermaidType: "flowchart-v2" }, update() {}, refresh() {}, destroy() {} };
    },
    render(text) {
      renderCalls += 1;
      return { svg: sampleSvg("pele-render"), mermaidType: "flowchart-v2" };
    },
  };
  const { doc, win } = await startDiagrams(t, { pele });
  for (const src of ["flowchart LR\n  A --> B", "flowchart LR\n  WITH_ID --> B"]) {
    const mountsBefore = mountCalls;
    const boxes = [0, 1, 2].map(() => {
      const div = doc.createElement("div");
      div.className = "mermaid";
      doc.body.appendChild(div);
      win.pele.mount(div, src, { zoom: false });
      return div;
    });
    assert.equal(mountCalls, mountsBefore + 1, "second and third identical diagrams hit svgLru");
    const markerIds = boxes.map((b) => b.querySelector("marker").id);
    assert.equal(new Set(markerIds).size, 3, "every cached copy gets a unique marker id");
    const nodeIds = boxes.map((b) => b.querySelector("g").id);
    assert.equal(new Set(nodeIds).size, 3, "unreferenced child ids are unique too");
    boxes.forEach((b, i) => {
      const mid = markerIds[i];
      const edge = b.querySelector("path[marker-end]");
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

  const r1 = win.pele.render("flowchart TD\n  X --> Y", {});
  const r2 = win.pele.render("flowchart TD\n  X --> Y", {});
  assert.equal(renderCalls, 1, "pele.render hits svgLru");
  const id1 = /<marker[^>]+id="([^"]+)"/.exec(r1.svg)?.[1];
  const id2 = /<marker[^>]+id="([^"]+)"/.exec(r2.svg)?.[1];
  assert.ok(id1 && id2 && id1 !== id2, "pele.render cache hit isolates marker id");
  assert.ok(r2.svg.includes(`url(#${id2})`), "pele.render cache hit rewrites url(#...)");
  assert.ok(r2.svg.includes(`href="#${id2}"`), "pele.render cache hit rewrites href");
});
