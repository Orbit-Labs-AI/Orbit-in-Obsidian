import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { access, constants, copyFile, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { checkBundleCatalogCoverage, evaluateBundleTranslators, lexicalScanRequires, stripCoreStyleBlock } from "../../orbit-core/build/bundler.mjs";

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

const PERSONAL_TASK_DYNAMIC_KEYS = [
  "Task content has an unclosed code fence.",
  "Invalid title.",
  "Invalid description.",
  "Invalid project.",
  "Invalid cycle.",
  "Invalid due.",
  "Invalid note.",
  "Invalid labels.",
  "Invalid blockedBy.",
  "Invalid watchedFolders; use safe vault-relative folder paths.",
  "Invalid excludedFolders; use safe vault-relative folder paths.",
];

const PERSONAL_DYNAMIC_KEYS = {
  "orbit-board": [
    "Rank",
    ...PERSONAL_TASK_DYNAMIC_KEYS,
  ],
  "orbit-personal": PERSONAL_TASK_DYNAMIC_KEYS,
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
      await assertDynamicTranslations(bundle, COLLAB_DYNAMIC_KEYS[plugin], `${plugin}/main.js`);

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
        await assertDynamicTranslations(bundle, PERSONAL_DYNAMIC_KEYS[plugin], `Personal ${plugin}/main.js`);

        assert.ok(css.includes("/* === orbit-core-styles:begin === */"), `Personal ${plugin}/styles.css missing orbit-core-styles block`);
        assert.ok(css.includes("--orbit-ui-radius-s:"), `Personal ${plugin}/styles.css missing tokens.css variables`);
      }
    } finally {
      await rm(dist, { recursive: true, force: true });
    }
  });

  it("enforces executable permissions on Collab installers and symlink/atomic safety on standalone installers (#92.5a)", async () => {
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

    const pluginInstallers = [
      { rel: "diagrams/install.sh", id: "orbit-diagrams", preserve: "data.json" },
      { rel: "split-explorer/install.sh", id: "orbit-split-explorer", preserve: "data.json" },
      { rel: "tweet-card/install.sh", id: "orbit-tweet-card", preserve: "cache.json" },
    ];
    for (const item of pluginInstallers) {
      const tmp = await mkdtemp(path.join(os.tmpdir(), `orbit-sh-${item.id}-`));
      try {
        const src = path.join(tmp, "src");
        const vault = path.join(tmp, "vault");
        const config = path.join(vault, ".obsidian");
        const target = path.join(config, "plugins", item.id);
        await mkdir(src, { recursive: true });
        await mkdir(config, { recursive: true });
        await copyFile(path.join(obsidianRoot, item.rel), path.join(src, "install.sh"));
        await writeFile(path.join(src, "manifest.json"), JSON.stringify({ id: item.id, version: "0.0.5" }));
        await writeFile(path.join(src, "main.js"), "// v1\n");
        await writeFile(path.join(src, "styles.css"), "/* v1 */\n");

        // Fresh install succeeds.
        execFileSync("bash", [path.join(src, "install.sh"), vault], { encoding: "utf8" });
        assert.equal(await readFile(path.join(target, "main.js"), "utf8"), "// v1\n");

        // Upgrade atomically replaces distribution files while preserving local state.
        await writeFile(path.join(target, item.preserve), '{"keep":true}\n');
        await writeFile(path.join(src, "main.js"), "// v2\n");
        execFileSync("bash", [path.join(src, "install.sh"), vault], { encoding: "utf8" });
        assert.equal(await readFile(path.join(target, "main.js"), "utf8"), "// v2\n");
        assert.equal(await readFile(path.join(target, item.preserve), "utf8"), '{"keep":true}\n');

        // Refuses symlinked vault and traversal config names.
        const linkVault = path.join(tmp, "link-vault");
        await symlink(vault, linkVault);
        assert.throws(() => execFileSync("bash", [path.join(src, "install.sh"), linkVault], { stdio: "pipe" }));
        assert.throws(() => execFileSync("bash", [path.join(src, "install.sh"), vault, "../escape"], { stdio: "pipe" }));

        // Refuses symlinked destination file without writing through the symlink.
        const outside = path.join(tmp, "outside.js");
        await writeFile(outside, "// untouched\n");
        await rm(path.join(target, "main.js"));
        await symlink(outside, path.join(target, "main.js"));
        assert.throws(() => execFileSync("bash", [path.join(src, "install.sh"), vault], { stdio: "pipe" }));
        assert.equal((await lstat(path.join(target, "main.js"))).isSymbolicLink(), true);
        assert.equal(await readFile(outside, "utf8"), "// untouched\n");

        // Refuses symlinked plugin directory.
        const symPluginDir = path.join(tmp, "linked-plugin-dir");
        await mkdir(symPluginDir);
        await rm(target, { recursive: true, force: true });
        await symlink(symPluginDir, target);
        assert.throws(() => execFileSync("bash", [path.join(src, "install.sh"), vault], { stdio: "pipe" }));
        assert.equal((await lstat(target)).isSymbolicLink(), true);
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }
  });
});
