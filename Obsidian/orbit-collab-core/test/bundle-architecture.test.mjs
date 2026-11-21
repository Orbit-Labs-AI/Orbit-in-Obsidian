import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { access, constants, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isAscii } from "../../orbit-core/build/ascii.mjs";
import {
  KIT_STYLES_PATH,
  checkBundleCatalogCoverage,
  evaluateBundleTranslators,
  kitRulesInStylesheet,
  lexicalScanRequires,
  readKitStyleRules,
} from "../../orbit-core/build/bundler.mjs";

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

const KIT_BUNDLE_PLUGINS = new Set([
  "orbit-identity",
  "orbit-board",
  "orbit-decisions",
  "orbit-comments",
  "orbit-notify",
  "orbit-sync",
  "orbit-projects",
  "split-explorer",
]);

const COLLAB_TOTAL_JS_BUDGET_BYTES = 9_200_000;
const KIT_TEXT_BUDGET_BYTES = 225_000;
const COLLAB_STYLESHEET_BUDGET_BYTES = 260_000;
const KIT_TOKENS_MODULE_ID = `${KIT_STYLES_PATH}/tokens.css`;
const KIT_TEXT_MODULE = /"orbit-core\/styles\/[^"]+\.css": \(module, exports\) => \{\nmodule\.exports = "(?:[^"\\]|\\.)*";\n\}/g;

// Runtime-constructed / error-thrown `t(...)` keys not visible to literal AST extraction.
const COLLAB_DYNAMIC_KEYS = {
  "orbit-projects": [
    "Related to me",
  ],
  "orbit-decisions": [
    "Loading…",
    "Show {count} older decisions",
    "Open task source note",
    "This identity is not eligible for this decision.",
    "Unknown ballot option.",
    "Choose the required number of options.",
    "This decision is archived. Restore it before changing it, voting or commenting.",
    "Decision editing is not switched on for this team yet.",
  ],
  "orbit-board": [
    "1 comment",
    "Authors",
  ],
  "orbit-notify": [
    "Authors",
    "Waiting for your acceptance",
    "Update Orbit",
  ],
  "orbit-identity": [
    "Retired deleted-document log record",
  ],
  "orbit-sync": [
    "untrusted configuration rolled back locally",
  ],
};

async function assertDynamicTranslations(bundle, keys, label) {
  if (!keys?.length) return;
  const dyn = await checkBundleCatalogCoverage({ bundle, keys });
  assert.deepEqual(dyn.missing, [], `${label} missing dynamic catalog keys: ${dyn.missing.join(", ")}`);
  const translators = await evaluateBundleTranslators(bundle, { instantiate: true });
  for (const key of keys) {
    const translated = translators.some(mod => mod.hasTranslation(key) && mod.t(key) !== key && mod.t(key).length > 0);
    assert.equal(translated, true, `${label} dynamic key "${key}" must resolve to a non-identical zh-CN translation`);
  }
}

function extractModuleIds(bundleText) {
  const mods = new Set();
  for (const match of bundleText.matchAll(/"([^"]+)": \(module, exports\) => \{/g)) {
    mods.add(match[1]);
  }
  return mods;
}

describe("Wave 3.5 bundle architecture invariants (#115.3)", () => {
  it("enforces leaf decoupling, i18n coverage, one-byte bundles that carry the kit text, plugin stylesheets with their own rules, and the byte budgets across all 10 Collab bundles", async () => {
    const kitRules = await readKitStyleRules(path.join(obsidianRoot, KIT_STYLES_PATH));
    let totalJsBytes = 0;
    let totalStylesheetBytes = 0;

    for (const plugin of COLLAB_PLUGINS) {
      const mainPath = path.join(obsidianRoot, plugin, "main.js");
      const cssPath = path.join(obsidianRoot, plugin, "styles.css");
      const [bundle, css, info, cssInfo] = await Promise.all([
        readFile(mainPath, "utf8"),
        readFile(cssPath, "utf8"),
        stat(mainPath),
        stat(cssPath),
      ]);
      const kitTextBytes = [...bundle.matchAll(KIT_TEXT_MODULE)].reduce((sum, match) => sum + match[0].length, 0);
      totalJsBytes += info.size - kitTextBytes;
      totalStylesheetBytes += cssInfo.size;
      assert.ok(isAscii(bundle), `${plugin}/main.js must hold only ASCII, so that V8 keeps its source as a one-byte string`);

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
      await assertDynamicTranslations(bundle, COLLAB_DYNAMIC_KEYS[plugin], `${plugin}/main.js`);

      assert.deepEqual(kitRulesInStylesheet(css, kitRules), [], `${plugin}/styles.css must hold its own rules only`);
      if (KIT_BUNDLE_PLUGINS.has(plugin)) {
        assert.equal(bundle.split(`"${KIT_TOKENS_MODULE_ID}": (module, exports) => {`).length - 1, 1, `${plugin}/main.js must carry the kit tokens once, as a string module`);
        assert.ok(kitTextBytes <= KIT_TEXT_BUDGET_BYTES, `${plugin}/main.js kit text ${kitTextBytes} must stay within ${KIT_TEXT_BUDGET_BYTES} bytes`);
      } else {
        assert.equal(kitTextBytes, 0, `${plugin}/main.js must carry no kit text`);
      }
    }

    assert.ok(
      totalJsBytes < COLLAB_TOTAL_JS_BUDGET_BYTES,
      `Collab total JS without the kit text ${totalJsBytes} must stay strictly below ${COLLAB_TOTAL_JS_BUDGET_BYTES} bytes`,
    );
    assert.ok(
      totalStylesheetBytes < COLLAB_STYLESHEET_BUDGET_BYTES,
      `Collab plugin stylesheets ${totalStylesheetBytes} must stay strictly below ${COLLAB_STYLESHEET_BUDGET_BYTES} bytes`,
    );
  });

  it("prevents Collab or Notify from shadowing shared orbit-core UI, stats, task-graph, or Split Explorer modules", async () => {
    const thinShims = [
      ["orbit-collab-core/ui-charts.js", "orbit-core/ui/ui-charts"],
      ["orbit-collab-core/ui-widgets.js", "orbit-core/ui/ui-widgets"],
      ["orbit-collab-core/windowed-list.js", "orbit-core/ui/windowed-list"],
      ["orbit-collab-core/task-graph.js", "orbit-core/tasks/task-graph"],
      ["orbit-notify/src/stats-view.js", "orbit-core/stats/stats-view"],
      ["orbit-notify/src/stats-widgets.js", "orbit-core/stats/stats-widgets"],
    ];
    for (const [relPath, expectedTarget] of thinShims) {
      const code = await readFile(path.join(obsidianRoot, relPath), "utf8");
      const lineCount = code.trim().split("\n").length;
      assert.ok(
        lineCount <= 15,
        `${relPath} grew to ${lineCount} lines; keep shared logic in orbit-core/ rather than shadowing it`,
      );
      assert.ok(
        code.includes(expectedTarget),
        `${relPath} must delegate to ${expectedTarget}`,
      );
    }

    const splitPluginCode = await readFile(path.join(obsidianRoot, "split-explorer/src/plugin.js"), "utf8");
    assert.ok(
      splitPluginCode.includes("orbit-core/split-explorer/explorer-core"),
      "split-explorer/src/plugin.js must extend SplitExplorerCorePlugin from orbit-core/split-explorer/explorer-core",
    );
  });

  it("keeps the root installer and every Collab plugin installer executable (#92.5a)", async () => {
    const installers = [
      "install.sh",
      "diagrams/install.sh",
      "orbit-board/install.sh",
      "orbit-comments/install.sh",
      "orbit-decisions/install.sh",
      "orbit-identity/install.sh",
      "orbit-notify/install.sh",
      "orbit-projects/install.sh",
      "orbit-sync/install.sh",
      "split-explorer/install.sh",
      "tweet-card/install.sh",
    ];
    for (const rel of installers) {
      await access(path.join(obsidianRoot, rel), constants.X_OK);
    }
  });
});
