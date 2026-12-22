import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { asciiJavaScript, isAscii, proveShippedJavaScript } from "../build/ascii.mjs";
import {
  KIT_BLOCK_MARKER,
  bundleCommonJs,
  bundleModuleIds,
  checkBundleCatalogCoverage,
  computeSuiteBuild,
  cssRuleTexts,
  extractTranslationKeys,
  kitRulesInStylesheet,
  lexicalScanRequires,
  readKitStyleRules,
  runSuiteBuild,
} from "../build/bundler.mjs";
import { bundleCommentViolations, stripComments } from "../build/comments.mjs";
import { GENERATED_MIRRORS, generatedFiles, suiteMirrors } from "../build/outputs.mjs";

const BUILD_FOLDER = fileURLToPath(new URL("../build/", import.meta.url));
const SAMPLE_LICENSE = "MIT License\n\nCopyright (c) 2026 Orbit Labs";
const CJK_HELLO = "\u4f60\u597d";
const CJK_MIDDLE = "\u4e2d";
const CJK_TEAM = "\u56e2\u961f";
const MIDDLE_DOT = "\u00b7";
const GRINNING = "\u{1f600}";
const LINE_SEPARATOR = "\u2028";

async function temporaryTree(files) {
  const root = await mkdtemp(path.join(os.tmpdir(), "orbit-bundler-tree-"));
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return root;
}

function evaluateBundle(bundle, requireExternal = () => ({})) {
  const sandboxModule = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports){ ${bundle}\n})`, {}, { filename: "bundle.js" })(requireExternal, sandboxModule, sandboxModule.exports);
  return sandboxModule.exports;
}

function evaluateModule(source, modules = {}) {
  const sandboxModule = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports){\n${source}\n})`, {}, { filename: "module.js" })(id => modules[id], sandboxModule, sandboxModule.exports);
  return sandboxModule.exports;
}

function nonAsciiOutside(text, allowed) {
  let rest = text;
  for (const span of allowed) rest = rest.split(span).join("");
  return [...rest].filter(character => !isAscii(character));
}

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
  it("a slash after a control header starts a regular expression, so text inside it is neither a require nor a key", () => {
    assert.deepEqual(lexicalScanRequires('if (ok) /require("y")/.test(s);'), []);
    assert.deepEqual(lexicalScanRequires('{ }\n/require("x")/.test(s);'), []);
    assert.deepEqual(extractTranslationKeys('if (ok) /t("phantom")/.test(s);'), []);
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

      await writeFile(path.join(sharedDir, "bad-cp.js"), `module.exports = require("child_process");`);
      await assert.rejects(
        bundleCommonJs({
          entryFile: path.join(sharedDir, "bad-cp.js"),
          sourceRoot: obsidianRoot,
          forbidChildProcess: true,
        }),
        /Disallowed external require|child_process/,
      );

      await writeFile(path.join(sharedDir, "bad-term.js"), `module.exports = { label: "team" };`);
      await assert.rejects(
        bundleCommonJs({
          entryFile: path.join(sharedDir, "bad-term.js"),
          sourceRoot: obsidianRoot,
          bannedPattern: /\bteam\b/i,
        }),
        /banned-content/,
      );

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

      const pureMissing = await checkBundleCatalogCoverage({
        bundle: okOut.bundle,
        catalogs: [{ Save: "保存" }],
      });
      assert.equal(pureMissing.ok, false);
      assert.deepEqual(pureMissing.missing, ["Cancel"]);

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
});

describe("shipped module text", () => {
  const plain = value => JSON.parse(JSON.stringify(value));
  const sampleModule = [
    "\"use strict\";",
    "// a note that stays in the source",
    "const data = require(\"./data.json\");",
    `const greeting = "${CJK_HELLO}" + '\\${CJK_MIDDLE}';`,
    `const continued = "a\\${LINE_SEPARATOR}b";`,
    `const line = \`${CJK_MIDDLE} \${1 + 1} \${\`${MIDDLE_DOT}\`}\`;`,
    `const han = /^[${"\u4e00"}-${"\u9fa5"}]+$/;`,
    `const faces = /^${GRINNING}+$/u;`,
    `const units = /^${GRINNING}$/;`,
    `const named = /(?<${CJK_MIDDLE}>\\d+)/;`,
    `const keys = { ${CJK_MIDDLE}: 1 };`,
    `const raw = String.raw\`${CJK_MIDDLE}\\n\`;`,
    `module.exports = { label: data.label, greeting, continued, line, han: han.test("${CJK_HELLO}"), faces: faces.test("${GRINNING}${GRINNING}"), units: units.test("${GRINNING}"), named: named.exec("x42").groups["${CJK_MIDDLE}"], keys: keys["${CJK_MIDDLE}"], raw };`,
    "",
  ].join("\n");
  const taggedTemplate = `String.raw\`${CJK_MIDDLE}\\n\``;

  it("bundles LF and CRLF JavaScript, required CSS and license text to the same bytes", async t => {
    const build = async eol => {
      const root = await temporaryTree({
        "entry.js": ['"use strict";', 'module.exports = require("./box.css");', ""].join(eol),
        "box.css": [".box {", "  color: red;", "}", ""].join(eol),
      });
      t.after(() => rm(root, { recursive: true, force: true }));
      return bundleCommonJs({ sourceRoot: root, entryFile: path.join(root, "entry.js"), license: SAMPLE_LICENSE.replaceAll("\n", eol) });
    };
    const [lf, crlf] = await Promise.all([build("\n"), build("\r\n")]);
    assert.equal(crlf.hash, lf.hash);
    assert.equal(crlf.bundle, lf.bundle);
    assert.equal(evaluateBundle(crlf.bundle), ".box {\n  color: red;\n}\n");
  });

  it("ships every module without its comments and as ASCII apart from tagged templates, and the shipped program computes what its source computes", async () => {
    const root = await temporaryTree({
      "Obsidian/sample-plugin/src/plugin.js": sampleModule,
      "Obsidian/sample-plugin/src/data.json": JSON.stringify({ label: CJK_HELLO }),
    });
    try {
      const obsidianRoot = path.join(root, "Obsidian");
      const { bundle } = await bundleCommonJs({
        entryFile: path.join(obsidianRoot, "sample-plugin/src/plugin.js"),
        sourceRoot: obsidianRoot,
        license: SAMPLE_LICENSE,
        banner: "// Generated by a test. Do not edit.",
      });
      assert.deepEqual(bundleCommentViolations(bundle, { license: SAMPLE_LICENSE }), []);
      assert.ok(bundle.includes(taggedTemplate));
      assert.deepEqual(nonAsciiOutside(bundle, [taggedTemplate]), []);
      const fromSource = evaluateModule(sampleModule, { "./data.json": { label: CJK_HELLO } });
      assert.deepEqual(plain(evaluateBundle(bundle)), plain(fromSource));
      assert.equal(fromSource.raw, `${CJK_MIDDLE}\\n`);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("escapes templates following await, yield and for-of without changing their values", async t => {
    const source = [
      "async function run() {",
      `  const text = await \`${CJK_MIDDLE}\${1}\`;`,
      `  for (const ch of \`${CJK_HELLO}\`) if (ch) return text + ch;`,
      "}",
      `function* generate() { yield \`${CJK_TEAM}\`; }`,
      "module.exports = { run, generate };",
    ].join("\n");
    const root = await temporaryTree({ "entry.js": source });
    t.after(() => rm(root, { recursive: true, force: true }));
    assert.ok(isAscii(asciiJavaScript(source)));
    const { bundle } = await bundleCommonJs({ entryFile: path.join(root, "entry.js"), sourceRoot: root });
    assert.ok(isAscii(bundle));
    const shipped = evaluateBundle(bundle);
    assert.equal(await shipped.run(), CJK_MIDDLE + "1" + CJK_HELLO[0]);
    assert.equal(shipped.generate().next().value, CJK_TEAM);
  });

  it("keeps raw text when a contextual keyword names a tag or a property", () => {
    const source = [
      "const of = String.raw, await = String.raw;",
      "const tags = { await: of, yield: of, of, return: of };",
      `for (const ch of of\`${CJK_MIDDLE}\`) void ch;`,
      `module.exports = [await\`${CJK_MIDDLE}\`, of\`${CJK_MIDDLE}\`, tags.await\`${CJK_MIDDLE}\`, tags.yield\`${CJK_MIDDLE}\`, tags.of\`${CJK_MIDDLE}\`, tags.return\`${CJK_MIDDLE}\`];`,
    ].join("\n");
    assert.equal(asciiJavaScript(source), source);
    assert.equal(proveShippedJavaScript(source, source.replaceAll(CJK_MIDDLE, "\\u4e2d")).ok, false);
  });

  it("escapes non-ASCII text in strings, untagged templates, regular expressions, identifiers and whitespace, and keeps comments and tagged templates as written", () => {
    assert.equal(asciiJavaScript(`x = "${CJK_MIDDLE}";`), "x = \"\\u4e2d\";");
    assert.equal(asciiJavaScript(`x = "\\${CJK_MIDDLE}" + "a\\${LINE_SEPARATOR}b";`), "x = \"\\u4e2d\" + \"ab\";");
    assert.equal(asciiJavaScript(`x = \`${CJK_MIDDLE}\${y}${GRINNING}\`;`), "x = `\\u4e2d${y}\\u{1f600}`;");
    assert.equal(asciiJavaScript(`x = /${GRINNING}/u;`), "x = /\\u{1f600}/u;");
    assert.equal(asciiJavaScript(`x = /${GRINNING}/;`), "x = /\\ud83d\\ude00/;");
    assert.equal(asciiJavaScript(`x = { ${CJK_MIDDLE}: 1 };`), "x = { \\u4e2d: 1 };");
    assert.equal(asciiJavaScript(`a();${LINE_SEPARATOR}b();\u00a0c();`), "a();\nb(); c();");
    assert.equal(asciiJavaScript(`x = tag\`${CJK_MIDDLE}\`;`), `x = tag\`${CJK_MIDDLE}\`;`);
    assert.equal(asciiJavaScript(`x = f()\`${CJK_MIDDLE}\`;`), `x = f()\`${CJK_MIDDLE}\`;`);
    const notice = `/*! kit | SPDX-License-Identifier: MIT ${MIDDLE_DOT} */\nx = 1;`;
    assert.equal(asciiJavaScript(notice), notice);
    const asciiOnly = "const a = 1; // only ASCII\n";
    assert.equal(asciiJavaScript(asciiOnly), asciiOnly);
  });

  it("refuses a shipped text whose meaning differs: another value, another pattern, a tagged template's raw text, or a lost line break", () => {
    const accepts = (before, after) => assert.deepEqual(proveShippedJavaScript(before, after), { ok: true, problems: [], checks: ["tokens", "v8"] }, after);
    const refuses = (before, after) => assert.equal(proveShippedJavaScript(before, after).ok, false, after);
    accepts(`x = "${CJK_MIDDLE}"; // note`, "x = \"\\u4e2d\";");
    accepts(`x = /${GRINNING}/u;`, "x = /\\ud83d\\ude00/u;");
    accepts(`x = /(?<${CJK_MIDDLE}>a)/;`, "x = /(?<\\u4e2d>a)/;");
    refuses(`x = "${CJK_MIDDLE}";`, "x = \"\\u4e2e\";");
    refuses(`x = /${GRINNING}/;`, "x = /\\u{1f600}/;");
    refuses(`x = String.raw\`${CJK_MIDDLE}\`;`, "x = String.raw`\\u4e2d`;");
    refuses("function f() {\n  return /* the\n  value */ 42;\n}\n", "function f() {\n  return 42;\n}\n");
  });

  it("with Node's acorn, accepts a shipped text only when its syntax tree equals the source's apart from raw text", async t => {
    const cases = [
      [`x = "${CJK_MIDDLE}"; // note`, "x = \"\\u4e2d\";"],
      [`x = /${GRINNING}/u;`, "x = /\\u{1f600}/u;"],
      [`x = { ${CJK_MIDDLE}: \`${MIDDLE_DOT}\${y}\` };`, "x = { \\u4e2d: `\\u00b7${y}` };"],
      [`x = "${CJK_MIDDLE}";`, "x = \"\\u4e2e\";"],
      [`x = /${GRINNING}/;`, "x = /\\u{1f600}/;"],
      [`x = String.raw\`${CJK_MIDDLE}\`;`, "x = String.raw`\\u4e2d`;"],
      ["function f() {\n  return /* the\n  value */ 42;\n}\n", "function f() {\n  return 42;\n}\n"],
      ["x = 1000;", "x = 1e3;"],
    ];
    const script = [
      `import { loadAcorn } from ${JSON.stringify(new URL("comments.mjs", `file://${BUILD_FOLDER}`).href)};`,
      `import { proveShippedJavaScript } from ${JSON.stringify(new URL("ascii.mjs", `file://${BUILD_FOLDER}`).href)};`,
      "const acorn = loadAcorn();",
      "const proofs = acorn ? JSON.parse(process.argv[1]).map(([before, after]) => proveShippedJavaScript(before, after, { acorn })) : null;",
      "process.stdout.write(JSON.stringify(proofs));",
    ].join("\n");
    const run = spawnSync(process.execPath, ["--expose-internals", "--input-type=module", "-e", script, JSON.stringify(cases)], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const proofs = JSON.parse(run.stdout);
    if (proofs === null) {
      t.skip("this Node ships no internal acorn");
      return;
    }
    assert.deepEqual(proofs.map(proof => proof.ok), [true, true, true, false, false, false, false, false]);
    assert.ok(proofs.every(proof => proof.checks.length === 1 && proof.checks[0].startsWith("acorn ")));
  });

  it("finds a banned word through the ASCII escape of a JavaScript, JSON or CSS module's text", async () => {
    const root = await temporaryTree({
      "Obsidian/sample-plugin/src/code.js": `module.exports = { label: "${CJK_TEAM}" };\n`,
      "Obsidian/sample-plugin/src/data.js": "module.exports = require(\"./data.json\");\n",
      "Obsidian/sample-plugin/src/data.json": JSON.stringify({ label: CJK_TEAM }),
      "Obsidian/sample-plugin/src/style.js": "module.exports = require(\"./look.css\");\n",
      "Obsidian/sample-plugin/src/look.css": `.a::after { content: "${CJK_TEAM}"; }\n`,
    });
    try {
      const obsidianRoot = path.join(root, "Obsidian");
      for (const entry of ["code.js", "data.js", "style.js"]) {
        const options = { entryFile: path.join(obsidianRoot, "sample-plugin/src", entry), sourceRoot: obsidianRoot };
        const { bundle } = await bundleCommonJs(options);
        assert.ok(isAscii(bundle), entry);
        await assert.rejects(bundleCommonJs({ ...options, bannedPattern: new RegExp(CJK_TEAM) }), /banned-content/, entry);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("plugin stylesheets, kit text and generated outputs", () => {
  const KIT_TOKENS = `body { --orbit-ui-radius-s: 4px; }\n.orbit-ui-dot::after { content: "${MIDDLE_DOT}"; }\n`;
  const ALPHA_OWN = ".alpha-own { margin: 0; }\n";
  const BETA_STYLESHEET = "/* Generated from beta-plugin/styles/*.css. Edit those files, not this one. */\n\n/* --- styles/10-own.css --- */\n.beta-own { padding: 0; }\n";

  async function kitFixture() {
    const root = await temporaryTree({
      "Obsidian/orbit-core/styles/tokens.css": `/* about the tokens */\n${KIT_TOKENS}`,
      "Obsidian/orbit-core/ui/kit.js": "module.exports = () => require(\"../styles/tokens.css\");\n",
      "Obsidian/alpha-plugin/src/plugin.js": "module.exports = require(\"../../orbit-core/ui/kit\")();\n",
      "Obsidian/alpha-plugin/manifest.json": JSON.stringify({ id: "alpha-plugin", version: "1.0.0" }),
      "Obsidian/alpha-plugin/styles.css": ALPHA_OWN,
      "Obsidian/beta-plugin/src/plugin.js": "module.exports = 2;\n",
      "Obsidian/beta-plugin/manifest.json": JSON.stringify({ id: "beta-plugin", version: "1.0.0" }),
      "Obsidian/beta-plugin/styles/10-own.css": ".beta-own { padding: 0; }\n",
    });
    const obsidianRoot = path.join(root, "Obsidian");
    const build = args => runSuiteBuild({
      obsidianRoot,
      repoRoot: root,
      sourcePlugins: ["alpha-plugin", "beta-plugin"],
      suiteBuild: "1.0.0+2026.11.22",
      args,
    });
    return { root, obsidianRoot, build, outDir: path.join(root, "dist") };
  }

  it("turns a required .css file into a string module without comments, carries the build stamp, and leaves each plugin stylesheet with its own rules", async () => {
    const { root, obsidianRoot, build, outDir } = await kitFixture();
    try {
      await chmod(path.join(obsidianRoot, "alpha-plugin/styles.css"), 0o444);
      await build([]);
      await build(["--check"]);
      const alphaBundle = await readFile(path.join(obsidianRoot, "alpha-plugin/main.js"), "utf8");
      assert.equal(evaluateBundle(alphaBundle), KIT_TOKENS);
      assert.ok(alphaBundle.includes("\"orbit-core/styles/tokens.css\": (module, exports) => {\nmodule.exports = \"body {"));
      assert.ok(alphaBundle.includes("const __ORBIT_SUITE_BUILD__ = \"1.0.0+2026.11.22\";"));
      assert.ok(isAscii(alphaBundle));
      assert.equal(await readFile(path.join(obsidianRoot, "alpha-plugin/styles.css"), "utf8"), ALPHA_OWN);
      assert.equal(await readFile(path.join(obsidianRoot, "beta-plugin/styles.css"), "utf8"), BETA_STYLESHEET);
      assert.deepEqual(generatedFiles(obsidianRoot), ["alpha-plugin/main.js", "beta-plugin/main.js", "beta-plugin/styles.css"]);
      await build(["--out", outDir]);
      assert.equal(await readFile(path.join(outDir, "alpha-plugin/styles.css"), "utf8"), ALPHA_OWN);
      assert.equal(await readFile(path.join(outDir, "beta-plugin/styles.css"), "utf8"), BETA_STYLESHEET);
      assert.equal(await readFile(path.join(outDir, "alpha-plugin/main.js"), "utf8"), alphaBundle);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses to ship a non-ASCII suite bundle instead of rewriting a tag's raw text", async t => {
    const { root, obsidianRoot, build, outDir } = await kitFixture();
    t.after(() => rm(root, { recursive: true, force: true }));
    await writeFile(path.join(obsidianRoot, "alpha-plugin/src/plugin.js"), `module.exports = String.raw\`${CJK_MIDDLE}\`;`);
    for (const args of [[], ["--check"], ["--out", outDir]]) {
      await assert.rejects(build(args), /alpha-plugin.*non-ASCII/);
    }
    await assert.rejects(readFile(path.join(obsidianRoot, "alpha-plugin/main.js")), { code: "ENOENT" });
  });

  it("fails the build, --check and --out when a plugin stylesheet carries a kit rule or the former core block marker, and accepts a plugin's own override", async () => {
    const { root, obsidianRoot, build, outDir } = await kitFixture();
    try {
      await build([]);
      const alphaSheet = path.join(obsidianRoot, "alpha-plugin/styles.css");
      await writeFile(alphaSheet, `${ALPHA_OWN}body {\n  --orbit-ui-radius-s: 4px;\n}\n`);
      for (const args of [[], ["--check"], ["--out", outDir]]) {
        await assert.rejects(build(args), /Plugin stylesheet carries kit rules: alpha-plugin\/styles\.css holds 1 rule\(s\) of orbit-core\/styles \(tokens\.css: body\{--orbit-ui-radius-s: 4px\}\)/);
      }
      await writeFile(alphaSheet, `${ALPHA_OWN}body { --orbit-ui-radius-s: 2px; }\n`);
      await build([]);
      await writeFile(path.join(obsidianRoot, "beta-plugin/styles/10-own.css"), "/* === orbit-core-styles:begin === */\n.beta-own { padding: 0; }\n");
      await assert.rejects(build(["--check"]), /beta-plugin\/styles\.css holds 1 rule\(s\) of orbit-core\/styles \(the core block marker orbit-core-styles:\)/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("hands the real kit-styles.js its deterministic build stamp and the text of every kit layer, without comments, through string modules of the bundle", async () => {
    const obsidianRoot = path.resolve(BUILD_FOLDER, "../..");
    const { bundle, modules } = await bundleCommonJs({
      entryFile: path.join(obsidianRoot, "orbit-core/ui/kit-styles.js"),
      sourceRoot: obsidianRoot,
      suiteBuild: computeSuiteBuild({ suiteVersion: "9.9.9", suiteDate: "2026-11-22" }),
    });
    const kit = evaluateBundle(bundle);
    assert.equal(kit.KIT_BUILD, "9.9.9+2026.11.22");
    const tokensSource = await readFile(path.join(obsidianRoot, "orbit-core/styles/tokens.css"), "utf8");
    assert.equal(kit.kitLayerText("tokens"), stripComments(tokensSource, { language: "css" }));
    for (const layer of kit.KIT_LAYER_ORDER) assert.ok(kit.kitLayerText(layer).length > 0, `${layer} has text in the bundle`);
    assert.ok(modules.includes("orbit-core/styles/tokens.css"));
    assert.ok(isAscii(bundle));
  });

  it("reads a stylesheet as rules with their at-rule context, so equal declarations under another keyframe or media query are another rule", async () => {
    const css = "@keyframes a { to { opacity: 0; } }\n@media (min-width: 1px) { .b { color: red; } }\n.c {\n  color: red;\n}\n";
    assert.deepEqual(cssRuleTexts(css), ["@keyframes a > to{opacity: 0}", "@media (min-width: 1px) > .b{color: red}", ".c{color: red}"]);
    const kitRules = new Map([[".c{color: red}", "panel.css"], ["@keyframes a > to{opacity: 0}", "loading.css"]]);
    assert.deepEqual(kitRulesInStylesheet(".c { color: red; }", kitRules), [{ layer: "panel.css", rule: ".c{color: red}" }]);
    assert.deepEqual(kitRulesInStylesheet("@keyframes b { to { opacity: 0; } }\n.plugin .c { color: red; }", kitRules), []);
    assert.deepEqual(kitRulesInStylesheet("/* === orbit-core-styles:end === */\n", kitRules), [{ layer: null, rule: KIT_BLOCK_MARKER }]);
    const root = await temporaryTree({ "styles/a.css": ".c { color: red; }\n", "styles/b.css": ".c { color: red; }\n.d { margin: 0; }\n" });
    try {
      assert.deepEqual([...await readKitStyleRules(path.join(root, "styles"))], [[".c{color: red}", "a.css"], [".d{margin: 0}", "b.css"]]);
      assert.deepEqual([...await readKitStyleRules(path.join(root, "missing"))], []);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("checks a Git autocrlf checkout and exports the same bundles, stylesheets and manifests as the LF tree", async t => {
    const { root, obsidianRoot } = await kitFixture();
    t.after(() => rm(root, { recursive: true, force: true }));
    const mirror = GENERATED_MIRRORS[0];
    await mkdir(path.dirname(path.join(root, mirror.source)), { recursive: true });
    await mkdir(path.dirname(path.join(obsidianRoot, mirror.path)), { recursive: true });
    await writeFile(path.join(root, mirror.source), "module.exports = 1;\n");
    await writeFile(path.join(root, "LICENSE"), SAMPLE_LICENSE);
    await writeFile(path.join(obsidianRoot, "alpha-plugin/manifest.json"), '{\n  "id": "alpha-plugin"\n}\n');
    const sourcePlugins = ["alpha-plugin", "beta-plugin"];
    const build = (dir, args) => runSuiteBuild({
      obsidianRoot: path.join(dir, "Obsidian"), repoRoot: dir, sourcePlugins, mirrors: [mirror], args,
    });
    const baseline = await build(root, []);
    const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
    git("init", "-q");
    git("-c", "core.autocrlf=false", "add", ".");
    git("-c", "core.autocrlf=true", "checkout-index", "--all", "--prefix=crlf/");
    const checkout = path.join(root, "crlf"), out = path.join(root, "dist");
    assert.ok((await readFile(path.join(checkout, mirror.source), "utf8")).includes("\r\n"));
    assert.deepEqual(await build(checkout, ["--check"]), baseline);
    assert.deepEqual(await build(checkout, ["--out", out]), baseline);
    for (const plugin of sourcePlugins) for (const file of ["styles.css", "manifest.json"]) {
      assert.equal(await readFile(path.join(out, plugin, file), "utf8"), await readFile(path.join(obsidianRoot, plugin, file), "utf8"));
    }
  });

  it("writes each declared mirror as its source without comments, refuses a stale mirror under --check and --out, and refuses a mirror that outputs.mjs does not declare", async () => {
    const root = await temporaryTree({
      "Pi/pi-notify/shared/notification.js": "\"use strict\";\n// how it works\nmodule.exports = 1;\n",
      "Obsidian/orbit-collab-core/core.js": "module.exports = {};\n",
      "Obsidian/orbit-core/comments/styles.css": ".a { color: red; }\n",
      "Obsidian/orbit-comments/manifest.json": "{}\n",
    });
    try {
      const obsidianRoot = path.join(root, "Obsidian");
      const build = (args, mirrors = suiteMirrors("collab")) => runSuiteBuild({ obsidianRoot, repoRoot: root, sourcePlugins: [], mirrors, args });
      await build([]);
      await build(["--check"]);
      assert.equal(
        await readFile(path.join(obsidianRoot, "orbit-collab-core/native-notification.js"), "utf8"),
        "// Generated from Pi/pi-notify/shared/notification.js. Do not edit.\n\"use strict\";\nmodule.exports = 1;\n",
      );
      assert.equal(
        await readFile(path.join(obsidianRoot, "orbit-comments/styles.css"), "utf8"),
        "/* Generated from Obsidian/orbit-core/comments/styles.css. Do not edit. */\n.a { color: red; }\n",
      );
      assert.deepEqual(generatedFiles(obsidianRoot), ["orbit-collab-core/native-notification.js", "orbit-comments/styles.css"]);
      await writeFile(path.join(root, "Pi/pi-notify/shared/notification.js"), "\"use strict\";\nmodule.exports = 2;\n");
      await assert.rejects(build(["--check"]), /^Error: Stale generated mirror: orbit-collab-core\/native-notification\.js$/);
      await assert.rejects(build(["--out", path.join(root, "dist")]), /Stale generated mirror: orbit-collab-core\/native-notification\.js; run node build\.mjs first/);
      await assert.rejects(build([], [{ ...GENERATED_MIRRORS[0] }]), /Unknown generated mirror "orbit-collab-core\/native-notification\.js"/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("orbit-core bundler entry points and loader", () => {
  it("refuses an unknown first argument before it writes anything", async () => {
    const root = await temporaryTree({
      "Obsidian/alpha-plugin/src/plugin.js": "module.exports = 1;\n",
      "Obsidian/alpha-plugin/manifest.json": JSON.stringify({ id: "alpha-plugin", version: "1.0.0" }),
    });
    try {
      const obsidianRoot = path.join(root, "Obsidian");
      for (const args of [["--chek"], ["--bogus", "--check"], ["--out"], ["--check", "--out", "dist"]]) {
        await assert.rejects(runSuiteBuild({ obsidianRoot, repoRoot: root, sourcePlugins: ["alpha-plugin"], args }), /Usage: node build\.mjs/, args.join(" "));
      }
      await assert.rejects(readFile(path.join(obsidianRoot, "alpha-plugin", "main.js")), { code: "ENOENT" });
      await runSuiteBuild({ obsidianRoot, repoRoot: root, sourcePlugins: ["alpha-plugin"], args: ["--out", path.join(root, "dist")] });
      await readFile(path.join(root, "dist", "alpha-plugin", "main.js"), "utf8");
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("a module whose factory throws is evaluated again at its next require instead of returning half-made exports", async () => {
    const root = await temporaryTree({
      "src/plugin.js": "module.exports = { load: () => require(\"./flaky\") };\n",
      "src/flaky.js": "if (!globalThis.flakyReady) throw new Error(\"not ready\");\nmodule.exports = { ok: true };\n",
    });
    try {
      const { bundle } = await bundleCommonJs({ entryFile: path.join(root, "src/plugin.js"), sourceRoot: root });
      const sandbox = { module: { exports: {} }, globalThis: {} };
      sandbox.globalThis = sandbox;
      vm.runInNewContext(bundle, sandbox);
      const plugin = sandbox.module.exports;
      assert.throws(() => plugin.load(), /not ready/);
      assert.throws(() => plugin.load(), /not ready/);
      sandbox.flakyReady = true;
      assert.deepEqual({ ...plugin.load() }, { ok: true });
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("stamps a development build with its build label so the next development build sorts after it", async () => {
    assert.equal(computeSuiteBuild({ suiteVersion: "0.0.9", suiteDate: "2026-10-29", build: "2026.11.22-dev.12" }), "0.0.9+2026.11.22-dev.12");
    assert.equal(computeSuiteBuild({ suiteVersion: "0.0.9", suiteDate: "2026-10-29" }), "0.0.9+2026.10.29");
    const { readBuildLabel } = await import("../build/bundler.mjs");
    const root = await temporaryTree({
      "plugin.js": "\"use strict\";\nconst BUILD_NOTE = \"x\";\nconst BUILD = \"2026.11.22-dev.12\";\nmodule.exports = BUILD;\n",
      "missing.js": "const build = \"2026.11.22\";\n",
      "computed.js": "const BUILD = `2026.11.${22}`;\n",
    });
    try {
      assert.equal(await readBuildLabel(path.join(root, "plugin.js")), "2026.11.22-dev.12");
      await assert.rejects(readBuildLabel(path.join(root, "missing.js")), /BUILD/);
      await assert.rejects(readBuildLabel(path.join(root, "computed.js")), /BUILD/);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

describe("orbit-core bundle module table", () => {
  it("bundleModuleIds names every module of a bundle from the bundler's own frame, also when a module's text looks like a module header", async () => {
    const root = await temporaryTree({
      "orbit-core/shared/decoy.js": 'module.exports = "\\n\\"fake.js\\": (module, exports) => {\\n";\n',
      "orbit-demo/src/plugin.js": 'const decoy = require("../../orbit-core/shared/decoy");\nmodule.exports = { decoy };\n',
    });
    try {
      const out = await bundleCommonJs({ entryFile: path.join(root, "orbit-demo/src/plugin.js"), sourceRoot: root });
      assert.deepEqual(bundleModuleIds(out.bundle).sort(), [...out.modules].sort());
      assert.equal(bundleModuleIds(out.bundle).includes("fake.js"), false);
      assert.throws(() => bundleModuleIds("module.exports = 1;"), /not a bundle written by the Orbit bundler/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses dynamic require(...) expressions inside bundled modules while allowing static literals, properties, and declarations", async () => {
    const root = await temporaryTree({
      "src/dyn-var.js": "const lazy = p => () => require(p);\nmodule.exports = lazy(\"./ok\");\n",
      "src/dyn-tpl.js": "const n = \"ok\";\nmodule.exports = require(`./${n}`);\n",
      "src/ok.js": "module.exports = { value: 1 };\n",
      "src/static.js": "const ok = require(\"./ok\");\nconst obj = { require: x => x };\nfunction require(x) { return x; }\nmodule.exports = { ok, prop: obj.require(2), fn: typeof require };\n",
    });
    try {
      await assert.rejects(
        bundleCommonJs({ entryFile: path.join(root, "src/dyn-var.js"), sourceRoot: root }),
        /Dynamic require\(\.\.\.\) is not supported in bundled module src\/dyn-var\.js:1/,
      );
      await assert.rejects(
        bundleCommonJs({ entryFile: path.join(root, "src/dyn-tpl.js"), sourceRoot: root }),
        /Dynamic require\(\.\.\.\) is not supported in bundled module src\/dyn-tpl\.js:2/,
      );
      const out = await bundleCommonJs({ entryFile: path.join(root, "src/static.js"), sourceRoot: root });
      assert.ok(out.modules.includes("src/ok.js"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
