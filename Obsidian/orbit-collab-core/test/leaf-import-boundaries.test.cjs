"use strict";
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { createFolderDisk } = require("../../orbit-testkit/disk.mjs");
const { createSandbox } = require("../../orbit-testkit/loader.cjs");
const { createObsidian } = require("../../orbit-testkit/obsidian.mjs");

const COLLAB_CORE = path.resolve(__dirname, "..");
const HEAVY_FILES = Object.freeze([path.join(COLLAB_CORE, "../orbit-core/collab/journal.js"), path.join(COLLAB_CORE, "i18n.js")]);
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
    return HEAVY_FILES.filter(heavy => loaded.has(heavy)).map(heavy => path.basename(heavy));
  };
}

describe("leaf modules load without evaluating the journal and the i18n.js barrel", () => {
  it("the check finds what a module pulls in, however the require names it", t => {
    const heavyPulledBy = leafProbe(t);
    const { base: folder, fs } = createFolderDisk(t);
    const planted = path.join(folder, "planted.js");
    const viaFolder = path.relative(folder, path.join(COLLAB_CORE, "i18n"));
    fs.writeFileSync(planted, `module.exports = require(${JSON.stringify(viaFolder)});\n`);
    assert.deepEqual(heavyPulledBy(planted), ["i18n.js"]);
    const harmless = path.join(folder, "harmless.js");
    fs.writeFileSync(harmless, "module.exports = { journal: \"./journal\", i18n: \"../i18n\" };\n");
    assert.deepEqual(heavyPulledBy(harmless), []);
  });

  for (const leaf of LEAF_MODULES) {
    it(`${leaf} loads without evaluating journal.js or i18n.js`, t => {
      const heavyPulledBy = leafProbe(t);
      assert.deepEqual(heavyPulledBy(path.join(COLLAB_CORE, leaf)), []);
    });
  }
});
