import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, constants, copyFile, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  bundleCommonJs,
  checkBundleCatalogCoverage,
  collectCoreStyles,
  computeSuiteBuild,
  extractTranslationKeys,
  lexicalScanRequires,
  runSuiteBuild,
  stripCoreStyleBlock,
  styleLayersForModules,
} from "../build/bundler.mjs";

describe("orbit-core bundler lexical scanner", () => {
  it("ignores require calls inside comments, strings, regexes, and property accesses", () => {
    const src = `
      // require("./commented-single")
      /*
        require("./commented-block")
      */
      const s1 = 'require("./single-quoted")';
      const s2 = "require(\\"./double-quoted\\")";
      const s3 = \`require("./plain-template")\`;
      const r1 = /require("\\.\\/regex")/;
      const div = 10 / 2;
      const afterDiv = a / require("./real-after-div");
      const prop = obj.require("./method-call");
      const optProp = obj?.require("./optional-method");
      function require(x) { return x; }
      const nested = \`prefix \${\`inner \${require("./in-nested-tpl")}\`} suffix \${require("./in-tpl-2")}\`;
      const json = require('./data.json');
    `;
    const found = lexicalScanRequires(src).map(r => r.specifier);
    assert.deepEqual(found, [
      "./real-after-div",
      "./in-nested-tpl",
      "./in-tpl-2",
      "./data.json",
    ]);
  });

  it("handles escaped quotes and regex character classes before real requires", () => {
    const src = `
      const re = /[\\/require("./not-a-require")]/g;
      const esc = "foo\\\\";
      const ok = require("./after-escape");
      const spread = { ...require("./spread-a"), ...require("./spread-b") };
    `;
    const found = lexicalScanRequires(src).map(r => r.specifier);
    assert.deepEqual(found, ["./after-escape", "./spread-a", "./spread-b"]);
  });
});

describe("orbit-core bundler", () => {
  it("bundles relative CJS, .json, dedupes symlink/duplicate modules, injects SUITE_BUILD, and rejects disallowed imports", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-bundler-"));
    try {
      const obsidianRoot = path.join(tmp, "Obsidian");
      const pluginDir = path.join(obsidianRoot, "sample-plugin", "src");
      const sharedDir = path.join(obsidianRoot, "orbit-core", "shared");
      await mkdir(pluginDir, { recursive: true });
      await mkdir(sharedDir, { recursive: true });

      await writeFile(path.join(sharedDir, "meta.json"), JSON.stringify({ name: "Orbit", count: 2 }));
      await writeFile(path.join(sharedDir, "counter.js"), `
        let hits = 0;
        const meta = require("./meta.json");
        exports.bump = () => (++hits) + ":" + meta.count;
      `);
      await symlink(path.join(sharedDir, "counter.js"), path.join(sharedDir, "counter-alias.js"));
      await writeFile(path.join(pluginDir, "helper.js"), `
        const counter = require("../../orbit-core/shared/counter-alias");
        exports.help = () => counter.bump();
      `);
      await writeFile(path.join(pluginDir, "plugin.js"), `
        const obsidian = require("obsidian");
        const c1 = require("../../orbit-core/shared/counter");
        const helper = require("./helper");
        const ignored = "require('./nope')";
        module.exports = { obsidian, a: c1.bump(), b: helper.help(), build: __ORBIT_SUITE_BUILD__, ignored };
      `);

      const out = await bundleCommonJs({
        entryFile: path.join(pluginDir, "plugin.js"),
        sourceRoot: obsidianRoot,
        suiteBuild: "0.1.0+2026.11.14.abc1234",
      });

      assert.equal(out.modules.length, 4);
      const sandboxModule = { exports: {} };
      const fn = vm.runInNewContext(
        `(function(require, module, exports){ ${out.bundle} })`,
        {},
        { filename: "bundle.js" },
      );
      fn((id) => ({ id }), sandboxModule, sandboxModule.exports);
      assert.equal(sandboxModule.exports.a, "1:2");
      assert.equal(sandboxModule.exports.b, "2:2");
      assert.equal(sandboxModule.exports.build, "0.1.0+2026.11.14.abc1234");
      assert.equal(sandboxModule.exports.ignored, "require('./nope')");

      // Rejects child_process when forbidChildProcess is set.
      await writeFile(path.join(sharedDir, "bad-cp.js"), `module.exports = require("child_process");`);
      await assert.rejects(
        bundleCommonJs({
          entryFile: path.join(sharedDir, "bad-cp.js"),
          sourceRoot: obsidianRoot,
          forbidChildProcess: true,
        }),
        /Disallowed external require|child_process/,
      );

      // Rejects banned content inside personal-like builds.
      await writeFile(path.join(sharedDir, "bad-term.js"), `module.exports = { label: "team" };`);
      await assert.rejects(
        bundleCommonJs({
          entryFile: path.join(sharedDir, "bad-term.js"),
          sourceRoot: obsidianRoot,
          bannedPattern: /\bteam\b/i,
        }),
        /banned-content/,
      );

      // Rejects escapes outside allowed source roots.
      const outside = path.join(tmp, "outside.js");
      await writeFile(outside, `module.exports = 42;`);
      await writeFile(path.join(pluginDir, "escape.js"), `module.exports = require("../../../outside");`);
      await assert.rejects(
        bundleCommonJs({
          entryFile: path.join(pluginDir, "escape.js"),
          sourceRoot: obsidianRoot,
          allowedRoots: [obsidianRoot],
        }),
        /escaped allowed source roots/,
      );
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("collects and strips shared CSS layers and supports runSuiteBuild --out and --check", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-suite-build-"));
    try {
      const obsidianRoot = path.join(tmp, "Obsidian");
      const stylesDir = path.join(obsidianRoot, "orbit-core", "styles");
      const uiDir = path.join(obsidianRoot, "orbit-core", "ui");
      const pluginDir = path.join(obsidianRoot, "alpha-plugin", "src");
      const outDir = path.join(tmp, "dist");
      await mkdir(stylesDir, { recursive: true });
      await mkdir(uiDir, { recursive: true });
      await mkdir(pluginDir, { recursive: true });

      for (const file of ["tokens.css", "panel.css", "modals.css", "cards.css", "markdown.css"]) {
        await writeFile(path.join(stylesDir, file), `.${file.replace(".", "-")}{color:red;}`);
      }
      await writeFile(path.join(uiDir, "ui-kit.js"), `exports.tag = "kit";`);
      await writeFile(path.join(pluginDir, "plugin.js"), `const kit = require("../../orbit-core/ui/ui-kit"); module.exports = kit;`);
      await writeFile(path.join(obsidianRoot, "alpha-plugin", "manifest.json"), JSON.stringify({ id: "alpha-plugin", version: "1.0.0" }));
      await writeFile(path.join(obsidianRoot, "alpha-plugin", "styles.css"), ".alpha-own{margin:0;}\n");

      const layers = styleLayersForModules(["orbit-core/ui/ui-kit.js"]);
      assert.deepEqual(layers, ["tokens.css", "panel.css", "modals.css", "cards.css", "markdown.css"]);
      const collected = await collectCoreStyles(stylesDir, layers);
      assert.ok(collected.includes(".tokens-css{color:red;}"));
      assert.equal(stripCoreStyleBlock(`${collected}.alpha-own{margin:0;}\n`), ".alpha-own{margin:0;}\n");

      await runSuiteBuild({
        obsidianRoot,
        repoRoot: tmp,
        sourcePlugins: ["alpha-plugin"],
        suiteBuild: computeSuiteBuild({ suiteVersion: "1.0.0", suiteDate: "2026-11-14" }),
        args: [],
      });
      await runSuiteBuild({
        obsidianRoot,
        repoRoot: tmp,
        sourcePlugins: ["alpha-plugin"],
        suiteBuild: computeSuiteBuild({ suiteVersion: "1.0.0", suiteDate: "2026-11-14" }),
        args: ["--check"],
      });

      const builtCss = await readFile(path.join(obsidianRoot, "alpha-plugin", "styles.css"), "utf8");
      assert.ok(builtCss.includes("orbit-core-styles:begin"));
      assert.ok(builtCss.endsWith(".alpha-own{margin:0;}\n"));

      await runSuiteBuild({
        obsidianRoot,
        repoRoot: tmp,
        sourcePlugins: ["alpha-plugin"],
        suiteBuild: computeSuiteBuild({ suiteVersion: "1.0.0", suiteDate: "2026-11-14" }),
        args: ["--out", outDir],
      });
      const outMain = await readFile(path.join(outDir, "alpha-plugin", "main.js"), "utf8");
      assert.ok(outMain.includes("1.0.0+2026.11.14"));

      // Path-aware CSS selection: shared orbit-core/ui/* never injects collab-people.css, while orbit-core/collab/* does.
      assert.ok(!styleLayersForModules(["orbit-core/ui/ui-kit.js"]).includes("collab-people.css"));
      assert.ok(!styleLayersForModules(["orbit-core/ui/pickers.js"]).includes("collab-people.css"));
      assert.ok(!styleLayersForModules(["orbit-core/ui/trajectory.js"]).includes("collab-people.css"));
      assert.ok(styleLayersForModules(["orbit-core/collab/ui-kit.js"]).includes("collab-people.css"));
      assert.ok(styleLayersForModules(["orbit-core/collab/pickers.js"]).includes("collab-people.css"));
      assert.ok(styleLayersForModules(["orbit-core/collab/trajectory.js"]).includes("collab-people.css"));
      assert.ok(styleLayersForModules(["orbit-core/collab/changes.js"]).includes("collab-people.css"));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("keeps computeSuiteBuild deterministic across git commits so build --check stays valid (#90.1)", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-build-sha-"));
    try {
      const obsidianRoot = path.join(tmp, "Obsidian");
      const pluginDir = path.join(obsidianRoot, "alpha-plugin", "src");
      await mkdir(pluginDir, { recursive: true });
      await writeFile(path.join(pluginDir, "plugin.js"), `module.exports = { build: __ORBIT_SUITE_BUILD__ };\n`);
      await writeFile(path.join(obsidianRoot, "alpha-plugin", "manifest.json"), JSON.stringify({ id: "alpha-plugin", version: "0.0.9" }));
      await writeFile(path.join(obsidianRoot, "alpha-plugin", "styles.css"), "");

      execFileSync("git", ["-C", tmp, "init", "-q"]);
      execFileSync("git", ["-C", tmp, "config", "user.name", "Test"]);
      execFileSync("git", ["-C", tmp, "config", "user.email", "test@example.com"]);

      const buildA = computeSuiteBuild({ repoRoot: tmp, suiteVersion: "0.0.9", suiteDate: "2026-10-29" });
      assert.equal(buildA, "0.0.9+2026.10.29");

      await runSuiteBuild({
        obsidianRoot,
        repoRoot: tmp,
        sourcePlugins: ["alpha-plugin"],
        suiteBuild: buildA,
        args: [],
      });

      execFileSync("git", ["-C", tmp, "add", "."]);
      execFileSync("git", ["-C", tmp, "commit", "-qm", "initial build"]);
      await writeFile(path.join(tmp, "README.md"), "extra commit moving HEAD\n");
      execFileSync("git", ["-C", tmp, "add", "README.md"]);
      execFileSync("git", ["-C", tmp, "commit", "-qm", "move HEAD"]);

      const buildB = computeSuiteBuild({ repoRoot: tmp, suiteVersion: "0.0.9", suiteDate: "2026-10-29" });
      assert.equal(buildB, buildA);

      await runSuiteBuild({
        obsidianRoot,
        repoRoot: tmp,
        sourcePlugins: ["alpha-plugin"],
        suiteBuild: buildB,
        args: ["--check"],
      });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("extracts literal t() keys lexically and checks registered catalog coverage in bundles", async () => {
    const sample = `
      // t("In comment")
      /* t('In block comment') */
      const skipped = "t('In string')";
      const re = /t("In regex")/;
      function t(k) { return k; }
      const otherObj = { t: k => k };
      otherObj.t("Ignored member call");
      const interp = t(\`Dynamic \${x}\`);
      const a = t("Save");
      const b = t('Show {count} more', { count: 3 });
      const c = i18n.t(\`Plain template\`);
      const d = \`Prefix \${t("Nested template call")}\`;
    `;
    assert.deepEqual(extractTranslationKeys(sample), [
      "Save",
      "Show {count} more",
      "Plain template",
      "Nested template call",
    ]);

    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-i18n-cov-"));
    try {
      const obsidianRoot = path.join(tmp, "Obsidian");
      const runtimeDir = path.join(obsidianRoot, "orbit-core", "runtime");
      const localesDir = path.join(obsidianRoot, "orbit-core", "locales");
      const pluginDir = path.join(obsidianRoot, "beta-plugin", "src");
      await mkdir(runtimeDir, { recursive: true });
      await mkdir(localesDir, { recursive: true });
      await mkdir(pluginDir, { recursive: true });

      const coreI18nPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../runtime/i18n.js");
      await copyFile(coreI18nPath, path.join(runtimeDir, "i18n.js"));
      await writeFile(path.join(localesDir, "common.js"), `module.exports = { "Save": "保存", "Cancel": "取消" };\n`);
      await writeFile(path.join(pluginDir, "helper.js"), `
        const { t } = require("../../orbit-core/runtime/i18n");
        exports.label = () => t("Cancel");
      `);
      await writeFile(path.join(pluginDir, "plugin.js"), `
        const { Plugin } = require("obsidian");
        const { t, registerCatalogs } = require("../../orbit-core/runtime/i18n");
        const helper = require("./helper");
        class BetaPlugin extends Plugin {
          onload() {
            registerCatalogs([require("../../orbit-core/locales/common")]);
            this.msg = t("Save") + ":" + helper.label();
          }
        }
        module.exports = BetaPlugin;
      `);

      const okOut = await bundleCommonJs({
        entryFile: path.join(pluginDir, "plugin.js"),
        sourceRoot: obsidianRoot,
      });
      const okCov = await checkBundleCatalogCoverage({ bundle: okOut.bundle });
      assert.equal(okCov.ok, true);
      assert.deepEqual(okCov.missing, []);
      assert.deepEqual(okCov.keys.sort(), ["Cancel", "Save"]);

      // Explicit pure catalog check catches missing keys without VM evaluation.
      const pureMissing = await checkBundleCatalogCoverage({
        bundle: okOut.bundle,
        catalogs: [{ Save: "保存" }],
      });
      assert.equal(pureMissing.ok, false);
      assert.deepEqual(pureMissing.missing, ["Cancel"]);

      // Omitting an entry in the registered bundle catalog fails bundle coverage check.
      await writeFile(path.join(pluginDir, "helper.js"), `
        const { t } = require("../../orbit-core/runtime/i18n");
        exports.label = () => t("Unregistered key");
      `);
      const badOut = await bundleCommonJs({
        entryFile: path.join(pluginDir, "plugin.js"),
        sourceRoot: obsidianRoot,
      });
      const badCov = await checkBundleCatalogCoverage({ bundle: badOut.bundle });
      assert.equal(badCov.ok, false);
      assert.deepEqual(badCov.missing, ["Unregistered key"]);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("enforces executable permissions on all installers and symlink/atomic safety on standalone installers (#92.5a)", async () => {
    const obsidianRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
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
