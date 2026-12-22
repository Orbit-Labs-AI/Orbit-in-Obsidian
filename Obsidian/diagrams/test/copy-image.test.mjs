import test from "node:test";
import assert from "node:assert/strict";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

test("DiagramsPlugin patches file-menu Copy image for SVG/WebP, skips PNG, and registers toolbar + FullView copy buttons", async () => {
  const dom = createDomHarness();
  const notices = [];
  const { DiagramsPlugin, FullView, restoreGlobals } = loadDiagrams(["DiagramsPlugin", "FullView"], {
    dom,
    host: {
      Notice: class FakeNotice {
        constructor(msg) { notices.push(msg); }
      },
    },
  });

  try {
    const app = createFakeApp();
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "0.0.2" });
    await plugin.onload();

    const makeMenu = () => {
      let orig = 0;
      const item = {
        section: "image",
        icon: "lucide-copy",
        callback: () => { orig += 1; },
        onClick(fn) { this.callback = fn; return this; },
      };
      return { menu: { items: [item], dom: dom.doc.body }, item, getOrig: () => orig };
    };

    const pngMenu = makeMenu();
    app.workspace.trigger("file-menu", pngMenu.menu, { extension: "png" }, "link-context-menu");
    pngMenu.item.callback();
    assert.equal(pngMenu.getOrig(), 1);

    const svgMenu = makeMenu();
    const origCb = svgMenu.item.callback;
    app.workspace.trigger("file-menu", svgMenu.menu, { extension: "svg", vault: { readBinary: async () => new Uint8Array() } }, "link-context-menu");
    assert.notEqual(svgMenu.item.callback, origCb, "SVG Copy image menu item should be patched");

    const hostDiv = dom.doc.createElement("div");
    hostDiv.className = "mermaid";
    const svg = dom.doc.createElement("svg");
    svg.setAttribute("viewBox", "0 0 200 100");
    svg.cloneNode = () => {
      const c = dom.doc.createElement("svg");
      c.setAttribute("viewBox", "0 0 200 100");
      return c;
    };
    hostDiv.appendChild(svg);
    dom.doc.body.appendChild(hostDiv);

    plugin.syncTools(hostDiv, true);
    const tools = hostDiv.querySelector(".orbit-diagrams-tools");
    assert.ok(tools);
    assert.ok(tools.querySelector('[data-action="copy"]'), "diagram hover toolbar should include copy button");
    assert.ok(tools.querySelector('[data-action="full"]'), "diagram hover toolbar should include full-view button");

    plugin.settings.fullView = false;
    plugin.syncTools(hostDiv, true);
    assert.ok(tools.querySelector('[data-action="copy"]'), "copy button stays visible when fullView is off");
    assert.equal(tools.querySelector('[data-action="full"]'), null, "full-view button hides when fullView is off");

    plugin.settings.fullView = true;
    plugin.syncTools(hostDiv, true);
    assert.ok(tools.querySelector('[data-action="full"]'));

    let copiedTarget = null;
    plugin.copyDiagram = async (target) => { copiedTarget = target; return true; };
    const modal = new FullView(plugin, svg);
    modal.open();
    const zoomBtns = [...modal.contentEl.querySelectorAll(".orbit-diagrams-zoombar button")];
    assert.equal(zoomBtns.length, 5, "FullView zoombar should have 4 zoom controls plus Copy image");
    zoomBtns[4].dispatchEvent({ type: "click", preventDefault() {}, stopPropagation() {} });
    assert.equal(copiedTarget, svg);
    modal.close();
    const open = new FullView(plugin, svg);
    open.open();
    assert.ok(open.contentEl.children.length > 0);
    plugin.onunload();
    assert.equal(open.contentEl.children.length, 0, "unload closes an open full-size diagram");
    assert.ok(!open.cancelFit, "a closed dialog does not keep a frame scheduled");
    assert.equal(notices.length, 0);
  } finally {
    restoreGlobals();
  }
});
