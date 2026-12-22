import test from "node:test";
import assert from "node:assert/strict";
import { startDiagrams } from "./load-plugin.mjs";

test("Copy image patches SVG and WebP but not PNG and stays available on the toolbar and in FullView", async t => {
  const files = { "image.png": "", "image.svg": "<svg/>", "image.webp": "" };
  const { plugin, source, doc, workspace, obsidian, vault, unload, notices } = await startDiagrams(t, { files });
  const { FullView } = source("diagrams/src/full-view.js");
  for (const ext of ["png", "svg", "webp"]) {
    const menu = new obsidian.Menu();
    const original = t.mock.fn();
    menu.addItem(item => {
      item.setSection("image").setIcon("lucide-copy").onClick(original);
      item.icon = "lucide-copy";
    });
    const [item] = menu.items;
    workspace.trigger("file-menu", menu, vault.getFileByPath(`image.${ext}`), "link-context-menu");
    if (ext === "png") {
      item.callback();
      assert.equal(original.mock.callCount(), 1);
    } else {
      assert.notEqual(item.callback, original, `Copy image should be patched for ${ext}`);
    }
  }

  const hostDiv = doc.body.createDiv("mermaid");
  const svg = hostDiv.createSvg("svg", { attr: { viewBox: "0 0 200 100" } });
  plugin.syncTools(hostDiv, true);
  const tools = hostDiv.querySelector(".orbit-diagrams-tools");
  assert.ok(tools);
  assert.ok(tools.querySelector('[data-action="copy"]'), "diagram hover toolbar should include copy button");
  assert.ok(tools.querySelector('[data-action="full"]'), "diagram hover toolbar should include full-view button");

  plugin.settings.fullView = false;
  plugin.syncTools(hostDiv, true);
  assert.ok(tools.querySelector('[data-action="copy"]'), "copy button stays visible when fullView is off");
  assert.ok(!tools.querySelector('[data-action="full"]'), "full-view button hides when fullView is off");

  plugin.settings.fullView = true;
  plugin.syncTools(hostDiv, true);
  assert.ok(tools.querySelector('[data-action="full"]'));

  let copiedTarget = null;
  plugin.copyDiagram = async (target) => { copiedTarget = target; return true; };
  const modal = new FullView(plugin, svg);
  modal.open();
  const zoomBtns = [...modal.contentEl.querySelectorAll(".orbit-diagrams-zoombar button")];
  assert.equal(zoomBtns.length, 5, "FullView zoombar should have 4 zoom controls plus Copy image");
  zoomBtns[4].click();
  assert.ok(copiedTarget === svg, "FullView copies the original drawing");
  modal.close();
  const open = new FullView(plugin, svg);
  open.open();
  assert.ok(open.contentEl.children.length > 0);
  await unload();
  assert.equal(open.contentEl.children.length, 0, "unload closes an open full-size diagram");
  assert.ok(!open.cancelFit, "a closed dialog does not keep a frame scheduled");
  assert.equal(notices.length, 0);
});
