import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COMMENT_TOOL_PATH,
  GENERATED_MIRRORS,
  SUITE_ROOTS,
  bundleCommentViolations,
  commentViolations,
  fixedText,
  generatedFiles,
  policyFiles,
  proveFix,
  stripComments,
} from "../../orbit-core/build/comments.mjs";
import { pluginOutputs, suiteMirrors } from "../../orbit-core/build/outputs.mjs";
import { lowerTextFile, lowersRatchets, withoutStringEntries } from "./helpers/ratchet.mjs";
import { PLUGIN_FOLDER_NAMES } from "../plugins.mjs";

const testFile = fileURLToPath(import.meta.url);
const testDir = path.dirname(testFile);
const obsidianRoot = path.resolve(testDir, "../..");
const repoRoot = path.resolve(obsidianRoot, "..");

const COLLAB_PLUGINS = PLUGIN_FOLDER_NAMES;

const PENDING_BUNDLES = Object.freeze([]);

const PENDING_ROOTS = Object.freeze([]);

const HARD_CASES_JS = [
  "\"use strict\";",
  "// leading line comment",
  "const url = \"https://example.com/a//b\"; // trailing after a URL string",
  "const protocolRelative = '//cdn.example.com/x.js'; /* block after a string */",
  "const notComment = \"/* not a comment */ and // not either\";",
  "const regexWithSlashes = /\\/\\/+|\\/\\*/g; // regex holding comment openers",
  "const regexClass = /[/*]+/; const regexClass2 = /[\\]/]/;",
  "const division = 10 / 2 / 5; // two divisions",
  "const ratio = (division) / 2 /* divide after a paren */ / 1;",
  "const objectThenDivide = { a: 1 }.a / 2;",
  "function f(x) { if (x) /re/.test(\"re\"); return x / 2; }",
  "{",
  "  ;",
  "}",
  "/foo/.test(\"foo\");",
  "const afterKeyword = typeof /x/;",
  "const template = `line ${ `nested ${ \"//\" + `deep /* not */ ${ 1 /* real comment */ + 2 }` } // still text` } end`;",
  "const templateWithBraces = `${ { k: \"}\" }.k }`;",
  "const tagged = String.raw`C:\\path\\//not-comment`;",
  "const asi = function () {",
  "  return /* multi",
  "  line */ 42;",
  "};",
  "const merge = 1 /**/ - /**/ -1;",
  "const tight = 1/**/-/**/-1;",
  "const dot = 1/**/.toString();",
  "const plus = 2/**/+/**/+3;",
  "let counter = 0; counter++/**/; counter--",
  "/**/;",
  "const html = \"<!-- not a comment -->\";",
  "const privateClass = class { #secret = 1; get value() { return this.#secret / 1; } };",
  "const optional = globalThis?.foo?.[0] ?? 0.5;",
  "const spread = [...[1, 2]];",
  "const regexAfterArrow = () => /=>/.test(\"=>\");",
  "const unicode = \"\\u2028 inside string\";",
  "const regexFlags = /a/gimsuyd;",
  "x: for (;;) { break x; }",
  "module.exports = { url, protocolRelative, notComment, regexWithSlashes, regexClass, regexClass2, division, ratio, objectThenDivide, f, afterKeyword, template, templateWithBraces, tagged, asi, merge, tight, dot, plus, html, privateClass, optional, spread, regexAfterArrow, unicode, regexFlags, counter };",
  "",
].join("\n");

const HARD_CASES_JS_STRIPPED = [
  "\"use strict\";",
  "const url = \"https://example.com/a//b\";",
  "const protocolRelative = '//cdn.example.com/x.js';",
  "const notComment = \"/* not a comment */ and // not either\";",
  "const regexWithSlashes = /\\/\\/+|\\/\\*/g;",
  "const regexClass = /[/*]+/; const regexClass2 = /[\\]/]/;",
  "const division = 10 / 2 / 5;",
  "const ratio = (division) / 2 / 1;",
  "const objectThenDivide = { a: 1 }.a / 2;",
  "function f(x) { if (x) /re/.test(\"re\"); return x / 2; }",
  "{",
  "  ;",
  "}",
  "/foo/.test(\"foo\");",
  "const afterKeyword = typeof /x/;",
  "const template = `line ${ `nested ${ \"//\" + `deep /* not */ ${ 1 + 2 }` } // still text` } end`;",
  "const templateWithBraces = `${ { k: \"}\" }.k }`;",
  "const tagged = String.raw`C:\\path\\//not-comment`;",
  "const asi = function () {",
  "  return",
  " 42;",
  "};",
  "const merge = 1 - -1;",
  "const tight = 1- -1;",
  "const dot = 1 .toString();",
  "const plus = 2+ +3;",
  "let counter = 0; counter++; counter--",
  ";",
  "const html = \"<!-- not a comment -->\";",
  "const privateClass = class { #secret = 1; get value() { return this.#secret / 1; } };",
  "const optional = globalThis?.foo?.[0] ?? 0.5;",
  "const spread = [...[1, 2]];",
  "const regexAfterArrow = () => /=>/.test(\"=>\");",
  "const unicode = \"\\u2028 inside string\";",
  "const regexFlags = /a/gimsuyd;",
  "x: for (;;) { break x; }",
  "module.exports = { url, protocolRelative, notComment, regexWithSlashes, regexClass, regexClass2, division, ratio, objectThenDivide, f, afterKeyword, template, templateWithBraces, tagged, asi, merge, tight, dot, plus, html, privateClass, optional, spread, regexAfterArrow, unicode, regexFlags, counter };",
  "",
].join("\n");

const HARD_CASES_CSS = [
  "/* leading block */",
  ".a { background: url(https://example.com/a//b/*not-comment*/.png); } /* trailing */",
  ".b { content: \"/* not a comment */\"; font-family: 'A // B'; }",
  ".c/**/.d { color: red; }",
  ".e { margin: 1px/**/2px; }",
  ".f { grid-template-areas: \"a b\" /* inline between values */ \"c d\"; }",
  "@media (min-width: 100px) { /* inside a block */",
  "  .g { --token: /* empty-ish */ 1px; }",
  "}",
  ".h::after { content: \"\\\"/*\"; }",
  ".i { background: url( \"x/*y*/.png\" ); }",
  "/* === orbit-core-styles:begin === */",
  ".former-core-block { color: blue; }",
  "/* === orbit-core-styles:end === */",
  "",
].join("\n");

const HARD_CASES_CSS_STRIPPED = [
  ".a { background: url(https://example.com/a//b/*not-comment*/.png); }",
  ".b { content: \"/* not a comment */\"; font-family: 'A // B'; }",
  ".c.d { color: red; }",
  ".e { margin: 1px 2px; }",
  ".f { grid-template-areas: \"a b\" \"c d\"; }",
  "@media (min-width: 100px) {",
  "  .g { --token: 1px; }",
  "}",
  ".h::after { content: \"\\\"/*\"; }",
  ".i { background: url( \"x/*y*/.png\" ); }",
  ".former-core-block { color: blue; }",
  "",
].join("\n");

const pendingRootOf = relPath => PENDING_ROOTS.find(root => relPath === root || relPath.startsWith(`${root}/`));
const insideCollabRoots = relPath => SUITE_ROOTS.collab.some(root => relPath === root || relPath.startsWith(`${root}/`));

describe("comment policy of the Collab roots", () => {
  it("names only pending roots that exist inside the Collab roots, sorted and once each", t => {
    const missing = PENDING_ROOTS.filter(root => !existsSync(path.join(obsidianRoot, root)));
    if (missing.length && lowersRatchets()) {
      lowerTextFile(testFile, source => withoutStringEntries(source, "PENDING_ROOTS", missing));
      t.diagnostic(`Lowered PENDING_ROOTS: removed ${missing.join(", ")}`);
    } else {
      assert.deepEqual(missing, [], `Remove from PENDING_ROOTS what no longer exists:\n${missing.join("\n")}`);
    }
    assert.deepEqual(PENDING_ROOTS.filter(root => !insideCollabRoots(root)), []);
    assert.deepEqual([...PENDING_ROOTS].sort(), [...PENDING_ROOTS]);
    assert.equal(new Set(PENDING_ROOTS).size, PENDING_ROOTS.length);
  });

  it("holds no comment outside the allow-list in any file of the Collab roots that is not pending", t => {
    const failures = [];
    const pendingWithComments = new Set();
    for (const file of policyFiles(obsidianRoot, SUITE_ROOTS.collab)) {
      if (file.generated) continue;
      let violations;
      try {
        violations = commentViolations(file.relPath, readFileSync(file.absolutePath, "utf8"));
      } catch (error) {
        failures.push(`${file.relPath}: cannot scan: ${error.message}`);
        continue;
      }
      if (!violations.length) continue;
      const pendingRoot = pendingRootOf(file.relPath);
      if (pendingRoot) {
        pendingWithComments.add(pendingRoot);
        continue;
      }
      for (const violation of violations) failures.push(`${file.relPath}:${violation.line}:${violation.column} ${violation.excerpt}`);
    }
    const ready = PENDING_ROOTS.filter(root => !pendingWithComments.has(root) && existsSync(path.join(obsidianRoot, root)));
    if (ready.length && lowersRatchets()) {
      lowerTextFile(testFile, source => withoutStringEntries(source, "PENDING_ROOTS", ready));
      t.diagnostic(`Lowered PENDING_ROOTS: removed ${ready.join(", ")}`);
    } else if (ready.length) {
      t.diagnostic(`Pending roots that hold no comment and can leave PENDING_ROOTS: ${ready.join(", ")}`);
    }
    assert.deepEqual(failures, [], `Forbidden comments:\n${failures.join("\n")}\nStrip them with: node ${COMMENT_TOOL_PATH} --fix <file or folder>`);
  });

  it("skips exactly what the Collab build writes: each plugin's bundle, the stylesheets built from a styles folder and the Collab mirror", () => {
    const written = [
      ...COLLAB_PLUGINS.flatMap(plugin => pluginOutputs(obsidianRoot, plugin).map(output => output.path)),
      ...suiteMirrors("collab").map(mirror => mirror.path),
    ].sort();
    for (const plugin of COLLAB_PLUGINS) assert.ok(written.includes(`${plugin}/main.js`), `${plugin}/main.js is a build output`);
    assert.deepEqual(generatedFiles(obsidianRoot).filter(insideCollabRoots), written);
    assert.deepEqual(GENERATED_MIRRORS.filter(mirror => insideCollabRoots(mirror.path)), suiteMirrors("collab"));
    for (const mirror of suiteMirrors("collab")) {
      const text = readFileSync(path.join(obsidianRoot, mirror.path), "utf8");
      const header = mirror.path.endsWith(".css") ? `/* Generated from ${mirror.source}. Do not edit. */\n` : `// Generated from ${mirror.source}. Do not edit.\n`;
      assert.ok(text.startsWith(header), `${mirror.path} starts with its generated header`);
    }
  });

  it("ships in every built main.js that is not pending only the bundle banner and the license block as comments", t => {
    const license = readFileSync(path.join(repoRoot, "LICENSE"), "utf8");
    const failures = [];
    for (const plugin of COLLAB_PLUGINS) {
      const pending = PENDING_BUNDLES.includes(plugin);
      const violations = bundleCommentViolations(readFileSync(path.join(obsidianRoot, plugin, "main.js"), "utf8"), { license });
      if (pending && !violations.length && lowersRatchets()) lowerTextFile(testFile, source => withoutStringEntries(source, "PENDING_BUNDLES", [plugin]));
      else if (pending && !violations.length) t.diagnostic(`${plugin}/main.js holds only the banner and the license block and can leave PENDING_BUNDLES`);
      if (pending) continue;
      for (const violation of violations) failures.push(`${plugin}/main.js:${violation.line}:${violation.column} ${violation.excerpt}`);
    }
    assert.deepEqual(failures, [], `Comments in shipped bundles:\n${failures.slice(0, 40).join("\n")}\nRebuild with node Obsidian/orbit-collab-core/build.mjs after stripping the sources.`);
  });

  it("strips the hard cases exactly as expected and proves each strip", () => {
    const javascript = stripComments(HARD_CASES_JS, { language: "javascript" });
    assert.equal(javascript, HARD_CASES_JS_STRIPPED);
    assert.deepEqual(proveFix("orbit-core/hard-cases.js", HARD_CASES_JS, javascript).problems, []);
    assert.equal(stripComments(javascript, { language: "javascript" }), javascript);
    const stylesheet = fixedText("orbit-sync/styles.css", HARD_CASES_CSS);
    assert.equal(stylesheet, HARD_CASES_CSS_STRIPPED);
    assert.deepEqual(proveFix("orbit-sync/styles.css", HARD_CASES_CSS, stylesheet).problems, []);
    assert.equal(fixedText("orbit-sync/styles.css", stylesheet), stylesheet);
  });
});
