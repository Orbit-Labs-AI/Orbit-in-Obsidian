import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { access, constants, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isAscii } from "../../orbit-core/build/ascii.mjs";
import {
  KIT_STYLES_PATH,
  evaluateBundleTranslators,
  extractTranslationKeys,
  kitRulesInStylesheet,
  lexicalScanRequires,
  readKitStyleRules,
} from "../../orbit-core/build/bundler.mjs";
import { lowerTextFile, lowersRatchets, withLowerNumber } from "./helpers/ratchet.mjs";
import { PLUGIN_FOLDER_NAMES } from "../plugins.mjs";

const testFile = fileURLToPath(import.meta.url);
const testDir = path.dirname(testFile);
const obsidianRoot = path.resolve(testDir, "../..");
const { createSandbox } = createRequire(import.meta.url)("./load.cjs");

const COLLAB_PLUGINS = PLUGIN_FOLDER_NAMES;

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

const COLLAB_TOTAL_JS_BUDGET_BYTES = 13_300_000;
const KIT_TEXT_BUDGET_BYTES = 231_080;
const COLLAB_STYLESHEET_BUDGET_BYTES = 212_818;
const KIT_TOKENS_MODULE_ID = `${KIT_STYLES_PATH}/tokens.css`;
const KIT_TEXT_MODULE = /"orbit-core\/styles\/[^"]+\.css": \(module, exports\) => \{\nmodule\.exports = "(?:[^"\\]|\\.)*";\n\}/g;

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
    "Counting",
    "No votes by the deadline",
    "Too few voters by the deadline",
    "No votes by the deadline, extended to {date}",
    "Too few voters by the deadline, extended to {date}",
  ],
  "orbit-identity": [
    "Retired deleted-document log record",
    "Git ignores the journal's pack folder, so packing stopped before removing anything. Remove the ignore rule so packs reach the team.",
    "Git could not say whether it ignores the history packs, so nothing was removed.",
  ],
  "orbit-sync": [
    "untrusted configuration rolled back locally",
  ],
};

const BARREL_MODULE_ID = "orbit-collab-core/core.js";
const BARREL_OWNER = "orbit-identity";
const REEXPORT_SHIMS = Object.freeze([
  ["orbit-collab-core/ui-widgets.js", "orbit-core/ui/ui-widgets.js"],
  ["orbit-collab-core/windowed-list.js", "orbit-core/ui/windowed-list.js"],
  ["orbit-notify/src/stats-view.js", "orbit-core/stats/stats-view.js"],
  ["orbit-notify/src/stats-widgets.js", "orbit-core/stats/stats-widgets.js"],
]);
const stubObsidian = new Proxy({ Platform: { isDesktop: true, isMobile: false }, moment: Object.assign(() => ({}), { locale: () => "en" }) }, {
  get(target, name) {
    if (Object.hasOwn(target, name)) return target[name];
    if (typeof name !== "string") return undefined;
    return /^[A-Z]/.test(name) ? class {} : () => undefined;
  },
});

function catalogReport(bundle, translators, dynamicKeys = []) {
  const covered = key => translators.some(mod => mod.hasTranslation(key));
  return {
    missing: extractTranslationKeys(bundle).filter(key => !covered(key)),
    missingDynamic: dynamicKeys.filter(key => !covered(key)),
    untranslated: dynamicKeys.filter(key => covered(key) && !translators.some(mod => mod.hasTranslation(key) && mod.t(key) !== key && mod.t(key).length > 0)),
  };
}

function lowerByteBudgets(measured) {
  lowerTextFile(testFile, source => Object.entries(measured).reduce((text, [name, value]) => withLowerNumber(text, name, value), source));
}

function extractModuleIds(bundleText) {
  const mods = new Set();
  for (const match of bundleText.matchAll(/"([^"]+)": \(module, exports\) => \{/g)) {
    mods.add(match[1]);
  }
  return mods;
}

describe("Team bundles, installers and shared modules", () => {
  it("enforces leaf decoupling, i18n coverage, one-byte bundles that carry the kit text, plugin stylesheets with their own rules, and the byte budgets across all 10 Collab bundles", async () => {
    const kitRules = await readKitStyleRules(path.join(obsidianRoot, KIT_STYLES_PATH));
    let totalJsBytes = 0;
    let totalStylesheetBytes = 0;
    let largestKitTextBytes = 0;
    let evaluations = 0;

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
      if (plugin !== BARREL_OWNER) assert.equal(mods.has(BARREL_MODULE_ID), false, `${plugin}/main.js must not bundle the barrel ${BARREL_MODULE_ID}; only ${BARREL_OWNER} hosts the journal`);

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

      evaluations += 1;
      const catalogs = catalogReport(bundle, await evaluateBundleTranslators(bundle, { instantiate: true }), COLLAB_DYNAMIC_KEYS[plugin]);
      assert.deepEqual(catalogs.missing, [], `${plugin}/main.js missing catalog keys: ${catalogs.missing.join(", ")}`);
      assert.deepEqual(catalogs.missingDynamic, [], `${plugin}/main.js missing dynamic catalog keys: ${catalogs.missingDynamic.join(", ")}`);
      assert.deepEqual(catalogs.untranslated, [], `${plugin}/main.js dynamic keys must resolve to a non-identical zh-CN translation: ${catalogs.untranslated.join(", ")}`);

      assert.deepEqual(kitRulesInStylesheet(css, kitRules), [], `${plugin}/styles.css must hold its own rules only`);
      if (KIT_BUNDLE_PLUGINS.has(plugin)) {
        assert.equal(bundle.split(`"${KIT_TOKENS_MODULE_ID}": (module, exports) => {`).length - 1, 1, `${plugin}/main.js must carry the kit tokens once, as a string module`);
        assert.ok(kitTextBytes <= KIT_TEXT_BUDGET_BYTES, `${plugin}/main.js kit text ${kitTextBytes} must stay within ${KIT_TEXT_BUDGET_BYTES} bytes`);
        largestKitTextBytes = Math.max(largestKitTextBytes, kitTextBytes);
      } else {
        assert.equal(kitTextBytes, 0, `${plugin}/main.js must carry no kit text`);
      }
    }

    assert.equal(evaluations, COLLAB_PLUGINS.length, "each bundle is evaluated once for all its catalog checks");
    assert.ok(
      totalJsBytes <= COLLAB_TOTAL_JS_BUDGET_BYTES,
      `Collab total JS without the kit text ${totalJsBytes} must stay within ${COLLAB_TOTAL_JS_BUDGET_BYTES} bytes`,
    );
    assert.ok(
      totalStylesheetBytes <= COLLAB_STYLESHEET_BUDGET_BYTES,
      `Collab plugin stylesheets ${totalStylesheetBytes} must stay within ${COLLAB_STYLESHEET_BUDGET_BYTES} bytes`,
    );
    if (lowersRatchets()) {
      lowerByteBudgets({
        COLLAB_TOTAL_JS_BUDGET_BYTES: totalJsBytes,
        COLLAB_STYLESHEET_BUDGET_BYTES: totalStylesheetBytes,
        KIT_TEXT_BUDGET_BYTES: largestKitTextBytes,
      });
    }
  });

  it("prevents Collab or Notify from shadowing shared orbit-core UI, stats, task-graph, or Split Explorer modules", () => {
    const sandbox = createSandbox(stubObsidian);
    const load = rel => sandbox.require(path.join(obsidianRoot, rel));
    for (const [shim, shared] of REEXPORT_SHIMS) {
      if (!existsSync(path.join(obsidianRoot, shim))) continue;
      assert.equal(load(shim), load(shared), `${shim} must export ${shared} itself rather than a copy of its logic`);
    }
    const { createTaskGraph } = load("orbit-core/tasks/task-graph.js");
    assert.deepEqual(Object.keys(load("orbit-collab-core/task-graph.js")).sort(), Object.keys(createTaskGraph({ inlineReason: "Indent it in the note." })).sort(), "orbit-collab-core/task-graph.js must be orbit-core's createTaskGraph with Collab's options");
    const { SplitExplorerCorePlugin } = load("orbit-core/split-explorer/explorer-core.js");
    assert.equal(Object.getPrototypeOf(load("split-explorer/src/plugin.js")), SplitExplorerCorePlugin, "split-explorer/src/plugin.js must extend SplitExplorerCorePlugin from orbit-core/split-explorer/explorer-core");
  });

  it("keeps the root installer and every Team plugin installer executable", async () => {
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

  it("keeps reciprocal language links and valid local links/anchors in collaboration guides", async () => {
    const slug = heading => heading.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}_\-\s]/gu, "").replace(/\s/g, "-");
    const dirs = ["orbit-comments", "orbit-collab-core", "orbit-identity", "orbit-board", "orbit-decisions"];
    for (const dir of dirs) {
      for (const name of ["README.md", "README.zh-CN.md", "CHANGELOG.md", "CHANGELOG.zh-CN.md"]) {
        const file = path.join(obsidianRoot, dir, name);
        const text = await readFile(file, "utf8");
        const other = name.endsWith("zh-CN.md") ? name.replace(".zh-CN", "") : name.replace(".md", ".zh-CN.md");
        assert.ok(text.includes(`](${other})`) || text.includes(`](./${other})`), file);
        for (const match of text.matchAll(/\[[^\]\n]*\]\(([^\s)]+)\)/g)) {
          const href = match[1];
          if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
          const [relative, anchor] = href.split("#");
          const target = relative ? path.resolve(path.dirname(file), decodeURIComponent(relative)) : file;
          assert.ok(existsSync(target), `${file}: ${href}`);
          if (anchor && target.endsWith(".md")) {
            const body = await readFile(target, "utf8");
            assert.ok([...body.matchAll(/^#{1,6}\s+(.+)$/gm)].some(heading => slug(heading[1]) === decodeURIComponent(anchor)), `${file}: missing anchor ${href}`);
          }
        }
      }
    }
    const en = await readFile(path.join(obsidianRoot, "orbit-comments/README.md"), "utf8");
    const zh = await readFile(path.join(obsidianRoot, "orbit-comments/README.zh-CN.md"), "utf8");
    const commands = text => [...text.matchAll(/```sh\n([\s\S]*?)```/g)].map(match => match[1]);
    assert.deepEqual(commands(en), commands(zh));
  });

  it("the comment service, thread reader and writer use only literal require() calls so the bundle includes all lazy modules", async () => {
    const files = ["comments.js", "comment-threads.js", "comment-writes.js"];
    const src = (await Promise.all(files.map(file => readFile(path.join(obsidianRoot, "orbit-collab-core", file), "utf8")))).join("\n");
    for (const m of src.matchAll(/\brequire\s*\(\s*([^)]+)\s*\)/g)) {
      assert.match(m[1].trim(), /^["'][^"']+["']$/, `dynamic require found: require(${m[1]})`);
    }
    for (const target of [
      "./comment-threads", "./comment-writes", "./agent-identity", "../orbit-core/collab/document-state", "./comment-origin",
      "../orbit-core/collab/anchor-follow", "./comment-selector", "./comment-read-model",
    ]) {
      assert.ok(src.includes(`require("${target}")`), `missing static require for ${target}`);
    }
  });
});
