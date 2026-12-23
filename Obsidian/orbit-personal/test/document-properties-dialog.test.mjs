import { test } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const NOTES = {
  "Harness/Codex start.md": "---\ntags: [internals, codex]\nversion: 0.177.4\ncaptured: 2026-12-13\n---\nText.\n",
  "Harness/Pi start.md": "---\ntags: [internals, pi]\ncaptured: 2026-12-13\n---\nText.\n",
};

async function opened(t) {
  const host = createObsidian({ files: NOTES }), { app, clock, dom } = host;
  t.after(() => clock.until(host.dispose()));
  await clock.until(host.start());
  const sandbox = host.sandbox(), source = path => sandbox.source(`orbit-personal/plugins/orbit-personal/src/${path}`), errors = [];
  const plugin = { app, dialogs: new Set(), disposed: false, pluginFolder: () => ".obsidian/plugins/orbit-personal", notifyError: error => errors.push(error.message) };
  plugin.propertyService = new (source("property-service.js").PropertyService)(plugin);
  new (source("property-dialog.js").PropertyDialog)(plugin).open();
  await clock.advance(500);
  const root = dom.document.querySelector(".orbit-personal-properties");
  const act = async selector => { root.querySelector(selector).click(); await clock.advance(500); };
  return { host, plugin, errors, root, act, text: path => host.disk.text(path), says: () => root.querySelector(".orbit-personal-properties-sum").textContent };
}

test("the dialog lists what would change, removes only what is switched on, and brings it back", async t => {
  const { root, act, text, says, plugin, errors } = await opened(t), before = { ...NOTES };
  const isOn = name => root.querySelector(`[data-name="${name}"]`).getAttribute("aria-checked");
  assert.match(says(), /2/);
  assert.deepEqual(["codex", "pi", "internals", "version"].map(isOn), ["true", "true", "false", "false"]);
  await act('[data-name="internals"]');
  await act('[data-name="version"]');
  assert.deepEqual(Object.keys(NOTES).map(text), Object.values(before), "looking and choosing write nothing");
  await act('[data-action="primary"]');
  assert.equal(text("Harness/Codex start.md"), "---\nadded: 2026-12-13\nupdated: 2026-12-13\n---\nText.\n");
  assert.equal(root.querySelector('[data-action="primary"]').disabled, true);
  assert.equal(root.querySelectorAll("[data-name]").length, 0, "the result takes the place of the choices");
  assert.match(root.querySelector(".orbit-personal-properties-notes").textContent, /Codex start\.md.*captured → added.*Pi start\.md/s);
  await act('[data-action="undo"]');
  assert.deepEqual(Object.keys(NOTES).map(text), Object.values(before));
  assert.deepEqual(["codex", "version"].map(isOn), ["true", "false"], "the choices stand there again as at first");
  assert.deepEqual(errors, []);
  assert.equal(plugin.dialogs.size, 1);
  await act('[data-action="cancel"]');
  assert.equal(plugin.dialogs.size, 0);
});
