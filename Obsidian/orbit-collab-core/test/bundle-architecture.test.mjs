import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { checkBundleCatalogCoverage, lexicalScanRequires, stripCoreStyleBlock } from "../../orbit-core/build/bundler.mjs";

const execFileAsync = promisify(execFile);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const obsidianRoot = path.resolve(testDir, "../..");

const COLLAB_PLUGINS = [
  "orbit-identity",
  "orbit-board",
  "orbit-decisions",
  "orbit-comments",
  "orbit-notify",
  "orbit-sync",
  "orbit-projects",
  "tweet-card",
  "split-explorer",
  "diagrams",
];

const COLLAB_CORE_UI_STYLE_PLUGINS = new Set([
  "orbit-identity",
  "orbit-board",
  "orbit-decisions",
  "orbit-comments",
  "orbit-notify",
  "orbit-sync",
  "orbit-projects",
  "split-explorer",
]);

const PERSONAL_PLUGINS = [
  "orbit-personal",
  "orbit-board",
  "orbit-notify",
  "orbit-split-explorer",
  "orbit-pdf",
];

// Budget from Wave 3 pre-i18n/leaf-dedup baseline (`PERF-03`).
const COLLAB_TOTAL_JS_BUDGET_BYTES = 10_556_660;

function extractModuleIds(bundleText) {
  const mods = new Set();
  for (const match of bundleText.matchAll(/"([^"]+)": \(module, exports\) => \{/g)) {
    mods.add(match[1]);
  }
  return mods;
}

describe("Wave 3.5 bundle architecture invariants (#115.3)", () => {
  it("enforces leaf decoupling, i18n coverage, shared CSS tokens, and total JS budget across all 10 Collab bundles", async () => {
    let totalJsBytes = 0;

    for (const plugin of COLLAB_PLUGINS) {
      const mainPath = path.join(obsidianRoot, plugin, "main.js");
      const cssPath = path.join(obsidianRoot, plugin, "styles.css");
      const [bundle, css, info] = await Promise.all([
        readFile(mainPath, "utf8"),
        readFile(cssPath, "utf8"),
        stat(mainPath),
      ]);
      totalJsBytes += info.size;

      const mods = extractModuleIds(bundle);
      assert.ok(mods.size > 0, `${plugin}/main.js should expose bundled modules`);
      assert.deepEqual(
        lexicalScanRequires(bundle).filter(r => r.isRelative).map(r => r.specifier),
        [],
        `${plugin}/main.js must not leave unrewritten relative require() calls`,
      );

      const hasJournal = mods.has("orbit-core/collab/journal.js") || mods.has("orbit-collab-core/journal.js");
      if (plugin === "orbit-identity") {
        assert.equal(hasJournal, true, "orbit-identity should retain journal.js");
      } else {
        assert.equal(hasJournal, false, `${plugin}/main.js must not bundle journal.js`);
      }

      assert.equal(mods.has("orbit-collab-core/i18n.js"), false, `${plugin}/main.js must not bundle monolith orbit-collab-core/i18n.js`);

      if (plugin === "orbit-board" || plugin === "orbit-comments" || plugin === "orbit-decisions" || plugin === "orbit-sync" || plugin === "orbit-projects") {
        assert.equal(
          mods.has("orbit-core/collab/notifications.js") || mods.has("orbit-collab-core/notifications.js"),
          false,
          `${plugin}/main.js must not bundle notifications.js (use notification-links.js)`,
        );
      }

      if (plugin === "orbit-sync") {
        const decisionMods = [...mods].filter(id => id.startsWith("orbit-decisions/"));
        assert.deepEqual(decisionMods, [], "orbit-sync/main.js must not bundle modules from orbit-decisions/");
      }

      const cov = await checkBundleCatalogCoverage({ bundle });
      assert.deepEqual(cov.missing, [], `${plugin}/main.js missing catalog keys: ${cov.missing.join(", ")}`);
      assert.equal(cov.ok, true, `${plugin}/main.js failed checkBundleCatalogCoverage`);

      if (COLLAB_CORE_UI_STYLE_PLUGINS.has(plugin)) {
        assert.ok(css.includes("/* === orbit-core-styles:begin === */"), `${plugin}/styles.css missing orbit-core-styles block`);
        assert.ok(css.includes("--orbit-ui-radius-s:"), `${plugin}/styles.css missing tokens.css variables`);
        assert.ok(stripCoreStyleBlock(css).length < css.length, `${plugin}/styles.css core block must be strippable`);
      }
    }

    assert.ok(
      totalJsBytes < COLLAB_TOTAL_JS_BUDGET_BYTES,
      `Collab total JS ${totalJsBytes} must stay strictly below ${COLLAB_TOTAL_JS_BUDGET_BYTES} bytes`,
    );
  });

  it("enforces Collab isolation, i18n coverage, and shared CSS tokens across all 5 Personal bundles", async () => {
    const personalRoot = path.join(obsidianRoot, "orbit-personal");
    const dist = await mkdtemp(path.join(os.tmpdir(), "orbit-personal-arch-"));
    try {
      await execFileAsync(process.execPath, [path.join(personalRoot, "build.mjs"), "--out", dist], { cwd: personalRoot });

      for (const plugin of PERSONAL_PLUGINS) {
        const mainPath = path.join(dist, plugin, "main.js");
        const cssPath = path.join(dist, plugin, "styles.css");
        const [bundle, css] = await Promise.all([
          readFile(mainPath, "utf8"),
          readFile(cssPath, "utf8"),
        ]);

        const mods = extractModuleIds(bundle);
        assert.ok(mods.size > 0, `Personal ${plugin}/main.js should expose bundled modules`);
        assert.deepEqual(
          lexicalScanRequires(bundle).filter(r => r.isRelative).map(r => r.specifier),
          [],
          `Personal ${plugin}/main.js must not leave unrewritten relative require() calls`,
        );
        assert.equal(bundle.includes("orbit-collab-core"), false, `Personal ${plugin}/main.js must not reference orbit-collab-core`);

        for (const id of mods) {
          assert.equal(id.startsWith("orbit-core/collab/"), false, `Personal ${plugin} must not bundle Collab module ${id}`);
          assert.equal(id.startsWith("orbit-core/locales/collab/"), false, `Personal ${plugin} must not bundle Collab locale ${id}`);
        }

        const cov = await checkBundleCatalogCoverage({ bundle });
        assert.deepEqual(cov.missing, [], `Personal ${plugin}/main.js missing catalog keys: ${cov.missing.join(", ")}`);
        assert.equal(cov.ok, true, `Personal ${plugin}/main.js failed checkBundleCatalogCoverage`);

        assert.ok(css.includes("/* === orbit-core-styles:begin === */"), `Personal ${plugin}/styles.css missing orbit-core-styles block`);
        assert.ok(css.includes("--orbit-ui-radius-s:"), `Personal ${plugin}/styles.css missing tokens.css variables`);
      }
    } finally {
      await rm(dist, { recursive: true, force: true });
    }
  });
});
