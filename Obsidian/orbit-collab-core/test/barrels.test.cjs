"use strict";
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { loadLocal } = require("./load.cjs");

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

const stubHost = new Proxy({ Platform: { isDesktop: true, isMobile: false } }, {
  get(target, name) {
    if (Object.hasOwn(target, name)) return target[name];
    if (typeof name !== "string") return undefined;
    return /^[A-Z]/.test(name) ? class {} : () => undefined;
  },
});

function barrelsPulledBy(file) {
  const loaded = new Set();
  loadLocal(file, stubHost, { onModule: filename => loaded.add(filename) });
  return BARREL_FILES.filter(barrel => loaded.has(barrel)).map(barrel => path.relative(COLLAB_CORE, barrel));
}

describe("leaf modules of orbit-collab-core never pull the barrels core.js and i18n.js (PERF-03)", () => {
  it("the check finds a barrel that a module pulls in, however the require names it", t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-barrels-"));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    const planted = path.join(folder, "planted.js");
    const viaFolder = path.relative(folder, path.join(COLLAB_CORE, "i18n"));
    fs.writeFileSync(planted, `module.exports = require(${JSON.stringify(viaFolder)});\n`);
    assert.deepEqual(barrelsPulledBy(planted), ["i18n.js"]);
    const harmless = path.join(folder, "harmless.js");
    fs.writeFileSync(harmless, "module.exports = { core: \"./core\", i18n: \"../i18n\" };\n");
    assert.deepEqual(barrelsPulledBy(harmless), []);
  });

  for (const leaf of LEAF_MODULES) {
    it(`${leaf} loads without evaluating core.js or i18n.js`, () => {
      assert.deepEqual(barrelsPulledBy(path.join(COLLAB_CORE, leaf)), []);
    });
  }
});
