"use strict";
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { createFolderDisk } = require("../../orbit-testkit/disk.mjs");
const { createSandbox } = require("../../orbit-testkit/loader.cjs");
const { createObsidian } = require("../../orbit-testkit/obsidian.mjs");

const COLLAB_CORE = path.resolve(__dirname, "..");
const BARREL_FILES = Object.freeze([path.join(COLLAB_CORE, "core.js"), path.join(COLLAB_CORE, "i18n.js")]);
const LEAF_MODULES = Object.freeze([
  "changes.js",
  "../orbit-core/comments/comment-panel.js",
  "../orbit-core/comments/comment-selection.js",
  "../orbit-core/comments/discussion.js",
  "history-compact.js",
  "history-store.js",
  "member-folders.js",
  "reminders.js",
]);

function leafProbe(t) {
  const host = createObsidian();
  t.after(() => host.dispose());
  return file => {
    const loaded = new Set();
    const sandbox = createSandbox(host.obsidian, { globals: host.dom.globals(), onModule: filename => loaded.add(filename) });
    sandbox.require(file);
    return BARREL_FILES.filter(barrel => loaded.has(barrel)).map(barrel => path.relative(COLLAB_CORE, barrel));
  };
}

describe("leaf modules load without evaluating the core.js and i18n.js barrels", () => {
  it("the check finds a barrel that a module pulls in, however the require names it", t => {
    const barrelsPulledBy = leafProbe(t);
    const { base: folder, fs } = createFolderDisk(t);
    const planted = path.join(folder, "planted.js");
    const viaFolder = path.relative(folder, path.join(COLLAB_CORE, "i18n"));
    fs.writeFileSync(planted, `module.exports = require(${JSON.stringify(viaFolder)});\n`);
    assert.deepEqual(barrelsPulledBy(planted), ["i18n.js"]);
    const harmless = path.join(folder, "harmless.js");
    fs.writeFileSync(harmless, "module.exports = { core: \"./core\", i18n: \"../i18n\" };\n");
    assert.deepEqual(barrelsPulledBy(harmless), []);
  });

  for (const leaf of LEAF_MODULES) {
    it(`${leaf} loads without evaluating core.js or i18n.js`, t => {
      const barrelsPulledBy = leafProbe(t);
      assert.deepEqual(barrelsPulledBy(path.join(COLLAB_CORE, leaf)), []);
    });
  }
});
