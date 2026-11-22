import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { evaluateBundleTranslators } from "../../orbit-core/build/bundler.mjs";

const require = createRequire(import.meta.url);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const obsidianRoot = path.resolve(testDir, "../..");

const TASK_PLUGINS = Object.freeze(["orbit-identity", "orbit-board", "orbit-decisions", "orbit-comments", "orbit-notify", "orbit-sync"]);
const COLLAB_ONLY_TASK_REFUSALS = Object.freeze(["The two task notes use different line endings; nothing was moved."]);
const RETIRED_CATALOG_FOLDER = path.join(obsidianRoot, "orbit-collab-core/locales");
const LIVE_COLLAB_CATALOG_FOLDER = path.join(obsidianRoot, "orbit-core/locales/collab");

const translatorsOf = plugin => evaluateBundleTranslators(readFileSync(path.join(obsidianRoot, plugin, "main.js"), "utf8"), { instantiate: true });
const readsInChinese = (translators, key) => translators.some(translator => translator.hasTranslation(key) && translator.t(key) !== key);

describe("catalogs in the built Collab bundles", () => {
  it("Every Collab plugin that edits or shows tasks reads the refusals of the task sources in Chinese", async () => {
    const refusals = [...Object.keys(require("../../orbit-core/locales/shared/tasks.js")), ...COLLAB_ONLY_TASK_REFUSALS];
    const untranslated = {};
    for (const plugin of TASK_PLUGINS) {
      const translators = await translatorsOf(plugin);
      const missing = refusals.filter(key => !readsInChinese(translators, key));
      if (missing.length) untranslated[plugin] = missing;
    }
    assert.deepEqual(untranslated, {});
  });

  it("Every reason the task graph gives for a refused relation reads in Chinese on the Board", async () => {
    const { REASONS } = require("../task-graph.js");
    const translators = await translatorsOf("orbit-board");
    assert.deepEqual(Object.values(REASONS).filter(reason => !readsInChinese(translators, reason)), []);
  });

  it("A catalog left in orbit-collab-core/locales is its orbit-core catalog itself, never a second copy that can shadow it", () => {
    const left = existsSync(RETIRED_CATALOG_FOLDER) ? readdirSync(RETIRED_CATALOG_FOLDER).filter(name => name.endsWith(".js")) : [];
    for (const name of left) assert.equal(require(path.join(RETIRED_CATALOG_FOLDER, name)), require(path.join(LIVE_COLLAB_CATALOG_FOLDER, name)), name);
  });
});
