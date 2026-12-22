import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COMMENT_LANGUAGES,
  EXCERPT_MAX_CHARS,
  GENERATED_MIRRORS,
  SUITE_ROOTS,
  bundleCommentViolations,
  checkFiles,
  commentViolations,
  fixFiles,
  fixedText,
  generatedFiles,
  generatedMirrorText,
  languageOf,
  policyFiles,
  proveCss,
  proveFix,
  proveJavaScript,
  proveShell,
  runCommentTool,
  scanCss,
  scanJavaScript,
  scanShell,
  stripComments,
  suiteRootsOf,
} from "../build/comments.mjs";

const TOOL = fileURLToPath(new URL("../build/comments.mjs", import.meta.url));
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);
const BASH_AVAILABLE = ["/bin/bash", "/usr/bin/bash", "/usr/local/bin/bash", "/opt/homebrew/bin/bash"].some(existsSync);

const js = source => stripComments(source, { language: "javascript" });
const css = source => stripComments(source, { language: "css" });
const sh = source => stripComments(source, { language: "shell" });
const commentTexts = (source, scan = scanJavaScript) => scan(source).comments.map(comment => source.slice(comment.start, comment.end));

function temporaryTree(files) {
  const root = mkdtempSync(path.join(os.tmpdir(), "orbit-comments-test-"));
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return root;
}

function runTool(args, cwd) {
  return spawnSync(process.execPath, [TOOL, ...args], { cwd, encoding: "utf8" });
}

describe("scanJavaScript", () => {
  it("finds no comment in comment markers inside strings, templates and regular expressions", () => {
    const source = [
      "const url = \"https://example.com/a//b\";",
      "const quoted = '/* not a comment */ and // not either';",
      "const pattern = /\\/\\/+|\\/\\*/g;",
      "const classes = /[/*]+/; const escaped = /[\\]/]/;",
      "const template = `// text ${'/*'} */`;",
      "const raw = String.raw`C:\\path\\//x`;",
    ].join("\n");
    assert.deepEqual(scanJavaScript(source).comments, []);
  });

  it("starts a regular expression after the closing parenthesis of an if, while, for or with header, and divides after any other", () => {
    assert.deepEqual(commentTexts("if (ok) /[//]/.test(s); // real"), ["// real"]);
    assert.deepEqual(commentTexts("while (more()) /a\\/\\/b/.exec(s); // real"), ["// real"]);
    assert.deepEqual(commentTexts("async function f(y) { for await (const x of y) /[//]/.test(x); } // real"), ["// real"]);
    assert.deepEqual(commentTexts("const half = size(x) / 2 /* note */ / 1;"), ["/* note */"]);
  });

  it("starts a regular expression after a block's closing brace and divides after an object literal's", () => {
    assert.deepEqual(commentTexts("{ ; }\n/[//]/.test(s); // real"), ["// real"]);
    assert.deepEqual(commentTexts("const ratio = {} / 2 /* note */;"), ["/* note */"]);
  });

  it("keeps a regexp after case and label blocks but divides after object properties and conditional branches", () => {
    for (const source of [
      "switch (kind) { case ok ? 1 : 2: { work(); } /^https?:[//]{2}/.test(url) && open(); }",
      "switch (kind) { default: {} /[//]/.test(s); }",
      "outer: { inner: {} /[//]/.test(s); } /[//]/.test(s);",
      "const options = { ratio: {} / 2 };",
      "function f() { return ok ? 1 : {} / 2; }",
    ]) {
      assert.equal(js(source + " // remove"), source);
      assert.deepEqual(commentTexts(source), []);
    }
  });

  it("divides after function and class expressions but permits a regexp after declarations", () => {
    for (const value of ["function () { return 4; }", "async function* f(x = {}) {}", "class {}", "class C extends mixin(Base) {}"]) {
      const source = `const half = ${value} / 2;`;
      assert.equal(js(source + " // remove"), source);
      assert.deepEqual(commentTexts(source), []);
    }
    const declarations = "function f() {} /[//]/.test(s); class C {} /[//]/.test(s);";
    assert.equal(js(declarations + " // remove"), declarations);
  });

  it("reads a keyword after a dot as a property name, so a slash after it divides", () => {
    assert.deepEqual(commentTexts("const r = item.return / 2 // real\n/ 1;"), ["// real"]);
    assert.deepEqual(commentTexts("const k = typeof /[//]/; // real"), ["// real"]);
  });

  it("nests template literals through their substitutions and finds a real comment inside a substitution", () => {
    const source = "const t = `a ${ `b ${ \"//\" + `c /* text */ ${ 1 /* real */ + 2 }` }` } d`;";
    assert.deepEqual(commentTexts(source), ["/* real */"]);
    assert.deepEqual(commentTexts("const o = `${ { k: \"}\" }.k }`; // after"), ["// after"]);
  });

  it("reads a hashbang as a comment only at offset 0", () => {
    assert.deepEqual(scanJavaScript("#!/usr/bin/env node\nrun();").comments, [{ kind: "hashbang", start: 0, end: 19 }]);
    assert.deepEqual(scanJavaScript("run();\n#!shebang").comments, []);
  });

  it("ends a line comment at every line terminator, U+2028 and U+2029 included", () => {
    const source = `a(); // one${LINE_SEPARATOR}b(); // two${PARAGRAPH_SEPARATOR}c(); // three\r\nd(); // four\re();`;
    assert.deepEqual(commentTexts(source), ["// one", "// two", "// three", "// four"]);
  });

  it("reads ?. before a digit as a conditional and a decimal, and keeps private names and numbers whole", () => {
    const { tokens } = scanJavaScript("const v = a?.5:b; class C { #x = 1e-3; get y() { return this.#x ?? 0x1F; } }");
    const has = (type, value) => tokens.some(token => token.type === type && token.value === value);
    assert.ok(has("punct", "?"));
    assert.ok(has("number", ".5"));
    assert.ok(has("name", "#x"));
    assert.ok(has("number", "1e-3"));
    assert.ok(has("number", "0x1F"));
    assert.ok(has("punct", "??"));
  });

  it("reports strings, whole templates and the parts of a template with substitutions as tokens with their raw text", () => {
    const { tokens } = scanJavaScript("t(\"a\"); t(`b`); t(`c ${d} e`); require('./x');");
    assert.deepEqual(tokens.filter(token => token.type === "string" || token.type === "template").map(token => [token.type, token.value]), [
      ["string", "\"a\""],
      ["template", "`b`"],
      ["template", "`c ${"],
      ["template", "} e`"],
      ["string", "'./x'"],
    ]);
    assert.ok(tokens.every(token => token.value === "t(\"a\"); t(`b`); t(`c ${d} e`); require('./x');".slice(token.start, token.end)));
  });

  it("keeps a CRLF line continuation inside its string", () => {
    assert.deepEqual(commentTexts("const s = \"a\\\r\nb\"; // real"), ["// real"]);
  });

  it("throws on unterminated strings, templates, regular expressions and block comments, and on unbalanced brackets", () => {
    for (const broken of ["const s = \"open;", "const t = `open;", "const r = /open;", "/* open", "f(;", "f());", "{ {", "}"]) {
      assert.throws(() => scanJavaScript(broken), SyntaxError, broken);
    }
  });

  it("refuses HTML-like comments instead of misreading them", () => {
    assert.throws(() => scanJavaScript("x = 1 <!-- y\n"), /HTML-like/);
    assert.throws(() => scanJavaScript("x = 1;\n--> y\n"), /HTML-like/);
    assert.deepEqual(scanJavaScript("while (i --> 0) {}").comments, []);
  });
});

describe("scanCss", () => {
  it("finds no comment inside an unquoted url() or inside strings", () => {
    const source = ".a { background: url(https://example.com/a//b/*x*/.png); content: \"/* no */\"; font-family: 'A // B'; } /* yes */";
    assert.deepEqual(commentTexts(source, scanCss), ["/* yes */"]);
  });

  it("a fix preserves comment markers in CSS strings continued over CRLF on disk", t => {
    const literal = ".box::after { content: \"hello \\\r\nworld /* keep */ end\"; }\r\n";
    const source = "/* remove */\r\n" + literal;
    const cwd = temporaryTree({ "example.css": source });
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const result = runCommentTool(["--fix", "example.css"], { cwd });
    assert.equal(result.status, 0, result.lines.join("\n"));
    assert.equal(readFileSync(path.join(cwd, "example.css"), "utf8"), literal);
    assert.equal(proveCss(source, literal.replace("/* keep */", "")).ok, false);
  });

  it("throws on an unterminated comment", () => {
    assert.throws(() => scanCss(".a { color: red; } /* open"), SyntaxError);
  });
});

describe("scanShell", () => {
  it("starts a comment only at the start of a word", () => {
    const source = "#!/bin/sh\necho a#b # real\nx=#y\necho ok |# after a pipe\n";
    assert.deepEqual(scanShell(source).comments.map(comment => [comment.kind, source.slice(comment.start, comment.end)]), [
      ["shebang", "#!/bin/sh"],
      ["line", "# real"],
      ["line", "# after a pipe"],
    ]);
  });

  it("finds no comment inside quotes, parameter expansions, arithmetic, substitutions in double quotes or here-documents", () => {
    const source = [
      "echo '# single' \"# double\" $'# ansi \\' quote'",
      "echo ${#items[@]} ${value#prefix} $(( 16#ff ))",
      "version=\"$(sed -n 's/.*\"version\": *\"\\([^\"]*\\)\".*/\\1/p' manifest.json)\"",
      "cat <<'EOF'",
      "# here-document text",
      "EOF",
      "cat <<-DONE",
      "\t# indented here-document text",
      "\tDONE",
      "echo end # real",
    ].join("\n");
    assert.deepEqual(commentTexts(source, scanShell), ["# real"]);
  });

  it("finds a comment inside a command substitution", () => {
    assert.deepEqual(commentTexts("value=$(\n  # inside\n  echo hi\n)\n", scanShell), ["# inside"]);
  });

  it("keeps the word state across a backslash-newline continuation", () => {
    assert.deepEqual(commentTexts("echo a \\\n# comment\n", scanShell), ["# comment"]);
    assert.deepEqual(commentTexts("echo a\\\n#not-a-comment\n", scanShell), []);
  });

  it("throws on unterminated quotes, substitutions and here-documents", () => {
    for (const broken of ["echo 'open\n", "echo \"open\n", "cat <<EOF\nbody\n", "echo $(open\n"]) {
      assert.throws(() => scanShell(broken), SyntaxError, broken);
    }
  });
});

describe("stripComments", () => {
  it("drops the lines of a comment that stands alone on them", () => {
    assert.equal(js("a();\n// one\n/* two\n   three */\nb();\n"), "a();\nb();\n");
    assert.equal(css(".a {}\n/* note */\n.b {}\n"), ".a {}\n.b {}\n");
    assert.equal(sh("echo a\n# note\necho b\n"), "echo a\necho b\n");
  });

  it("drops a trailing comment together with the spaces before it", () => {
    assert.equal(js("const a = 1;   // why\nconst b = 2;\t/* why */\n"), "const a = 1;\nconst b = 2;\n");
    assert.equal(css(".a { color: red; } /* why */\n"), ".a { color: red; }\n");
    assert.equal(sh("echo a   # why\n"), "echo a\n");
  });

  it("collapses an inline comment to nothing, or to one space where a space existed or the neighbours would merge", () => {
    assert.equal(js("const a = 1 /**/ - /**/ -1;"), "const a = 1 - -1;");
    assert.equal(js("const b = 1/**/-/**/-1;"), "const b = 1- -1;");
    assert.equal(js("const c = 1/**/.toString();"), "const c = 1 .toString();");
    assert.equal(js("const d = 2/**/+/**/+3;"), "const d = 2+ +3;");
    assert.equal(js("const e = f(a/**/,b);"), "const e = f(a,b);");
    assert.equal(js("const g = typeof/**/value;"), "const g = typeof value;");
    assert.equal(css(".c/**/.d { margin: 1px/**/2px; }"), ".c.d { margin: 1px 2px; }");
    assert.equal(css(".e { grid-template-areas: \"a b\" /* note */ \"c d\"; }"), ".e { grid-template-areas: \"a b\" \"c d\"; }");
  });

  it("keeps one space when several comments in a row stood between spaced tokens, also when the space stood between the comments", () => {
    assert.equal(js("const a = b /* one *//* two */- c;"), "const a = b - c;");
    assert.equal(js("const c = b/* one */ /* two */-d;"), "const c = b -d;");
    assert.equal(css(".a { margin: 1px /* one *//* two */2px; }"), ".a { margin: 1px 2px; }");
    assert.equal(css(".a/* one */ /* two */.b {}"), ".a .b {}");
    assert.equal(proveCss(".a/* one */ /* two */.b {}", ".a .b {}").ok, true);
  });

  it("joins an empty pair when the comment between them goes, in JavaScript only", () => {
    assert.equal(js("try { run(); } catch { /* ignored */ }"), "try { run(); } catch {}");
    assert.equal(js("call( /* none */ );"), "call();");
    assert.equal(css(".a { /* empty */ }"), ".a { }");
  });

  it("turns a multi-line comment between code on both sides into a line break, which keeps automatic semicolon insertion", () => {
    const before = "function f() {\n  return /* the\n  value */ 42;\n}\n";
    assert.equal(js(before), "function f() {\n  return\n 42;\n}\n");
    assert.equal(proveJavaScript(before, js(before)).ok, true);
  });

  it("collapses a multi-line CSS comment between code like an inline one, so selectors keep their combinators", () => {
    assert.equal(css(".c/* one\n two */.d { color: red; }"), ".c.d { color: red; }");
    assert.equal(css(".c /* one\n two */ .d { color: red; }"), ".c .d { color: red; }");
  });

  it("collapses the blank lines a removal creates to one and leaves none before a closing bracket", () => {
    assert.equal(js("a();\n\n// one\n\nb();\n"), "a();\n\nb();\n");
    assert.equal(js("a();\n\n// one\n\n// two\n\nb();\n"), "a();\n\nb();\n");
    assert.equal(js("function f() {\n  // one\n\n  run();\n\n  // two\n}\n"), "function f() {\n  run();\n}\n");
    assert.equal(js("// header\n\nstart();\n"), "start();\n");
  });

  it("keeps CRLF line endings", () => {
    assert.equal(js("a(); // one\r\n// two\r\nb();\r\n"), "a();\r\nb();\r\n");
    assert.equal(js("return /* x\r\n */ 1;"), "return\r\n 1;");
    assert.equal(css(".a {}\r\n/* note */\r\n.b {}\r\n"), ".a {}\r\n.b {}\r\n");
  });

  it("keeps the hashbang and a /*! license notice that names an SPDX identifier, and removes every other comment", () => {
    const source = "#!/usr/bin/env node\n/*! Vendored 1.0 | SPDX-License-Identifier: MIT */\n/*! no identifier */\n/* SPDX-License-Identifier: MIT */\n// note\nrun();\n";
    assert.equal(js(source), "#!/usr/bin/env node\n/*! Vendored 1.0 | SPDX-License-Identifier: MIT */\nrun();\n");
    assert.equal(css("/*! Kit | SPDX-License-Identifier: MIT */\n/* note */\n.a {}\n"), "/*! Kit | SPDX-License-Identifier: MIT */\n.a {}\n");
  });

  it("keeps the shebang and the text of here-documents in shell", () => {
    const source = "#!/usr/bin/env bash\n# about\nset -e\ncat <<'EOF'\n# kept text\nEOF\necho done # why\n";
    assert.equal(sh(source), "#!/usr/bin/env bash\nset -e\ncat <<'EOF'\n# kept text\nEOF\necho done\n");
  });

  it("is idempotent", () => {
    const samples = [
      ["javascript", "a(); // one\n\n/* two */\nconst b = 1/**/-/**/-1;\nfunction f() { return /*\n*/ 1; }\n"],
      ["javascript", "#!/usr/bin/env node\n/*! x | SPDX-License-Identifier: MIT */\n// note\nrun();\n"],
      ["css", ".a {}\n\n/* note */\n\n.c/**/.d { margin: 1px/**/2px; }\n"],
      ["shell", "#!/bin/sh\n# note\necho a # why\n"],
    ];
    for (const [language, source] of samples) {
      const once = stripComments(source, { language });
      assert.equal(stripComments(once, { language }), once, source);
    }
  });

  it("needs a known language", () => {
    assert.deepEqual(COMMENT_LANGUAGES, ["javascript", "css", "shell"]);
    for (const options of [undefined, {}, { language: "js" }, { language: "constructor" }]) {
      assert.throws(() => stripComments("a();", options), TypeError);
    }
  });
});

describe("comment policy", () => {
  it("reports the line, column and excerpt of every forbidden comment", () => {
    const source = "#!/usr/bin/env node\nconst a = 1; // why\n  /* block\n  more */\n";
    assert.deepEqual(commentViolations("orbit-core/node/a.mjs", source), [
      { line: 2, column: 14, excerpt: "// why" },
      { line: 3, column: 3, excerpt: "/* block" },
    ]);
    assert.equal(commentViolations("orbit-core/a.js", `// ${"x".repeat(200)}`)[0].excerpt.length, EXCERPT_MAX_CHARS);
  });

  it("polices JavaScript, CSS and shell files and nothing else", () => {
    assert.equal(languageOf("orbit-core/ui/a.js"), "javascript");
    assert.equal(languageOf("orbit-core/build/a.mjs"), "javascript");
    assert.equal(languageOf("orbit-notify/test/a.test.cjs"), "javascript");
    assert.equal(languageOf("orbit-core/styles/panel.css"), "css");
    assert.equal(languageOf("orbit-board/install.sh"), "shell");
    assert.equal(languageOf("Tools/pre-commit"), "shell");
    assert.equal(languageOf("orbit-board/README.md"), null);
    assert.deepEqual(commentViolations("orbit-board/README.md", "<!-- note -->"), []);
  });

  it("reads the markers of the former core style block as ordinary comments in every stylesheet, since a plugin stylesheet holds its own rules only", () => {
    const formerlyMixed = "/* === orbit-core-styles:begin === */\n/* Generated header */\n.kit { color: red; }\n/* === orbit-core-styles:end === */\n/* own note */\n.own { margin: 0; }\n";
    for (const relPath of ["orbit-sync/styles.css", "orbit-personal/plugins/orbit-board/styles.css", "orbit-core/styles/panel.css"]) {
      assert.equal(commentViolations(relPath, formerlyMixed).length, 4, relPath);
    }
    assert.equal(fixedText("orbit-sync/styles.css", formerlyMixed), ".kit { color: red; }\n.own { margin: 0; }\n");
  });

  it("lists as generated the bundle of every plugin with src/plugin.js, every stylesheet built from styles/ and the declared mirrors that exist", () => {
    const root = temporaryTree({
      "plugin-a/src/plugin.js": "",
      "plugin-b/src/plugin.js": "",
      "plugin-b/styles/a.css": "",
      "prebuilt/main.js": "",
      "orbit-collab-core/native-notification.js": "",
      "orbit-core/ui/x.js": "",
    });
    try {
      assert.deepEqual(generatedFiles(root), [
        "orbit-collab-core/native-notification.js",
        "plugin-a/main.js",
        "plugin-b/main.js",
        "plugin-b/styles.css",
      ]);
      assert.deepEqual(GENERATED_MIRRORS.map(mirror => [mirror.suite, mirror.path, mirror.source]), [
        ["collab", "orbit-collab-core/native-notification.js", "Pi/pi-notify/shared/notification.js"],
        ["collab", "orbit-comments/styles.css", "Obsidian/orbit-core/comments/styles.css"],
        ["personal", "orbit-personal/plugins/orbit-notify/src/native-notification.js", "Pi/pi-notify/shared/notification.js"],
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("walks the roots in order, skips node_modules, coverage, dist and hidden folders, and marks generated files", () => {
    const root = temporaryTree({
      "orbit-board/src/plugin.js": "",
      "orbit-board/main.js": "",
      "orbit-board/README.md": "",
      "orbit-board/node_modules/x.js": "",
      "orbit-board/coverage/x.js": "",
      "orbit-board/dist/x.js": "",
      "orbit-board/.cache/x.js": "",
      "orbit-sync/src/plugin.js": "",
      "orbit-sync/styles/a.css": "",
      "orbit-collab-core/native-notification.js": "",
    });
    try {
      const files = policyFiles(root, ["orbit-board", "orbit-sync", "orbit-collab-core", "orbit-board/src/plugin.js"]);
      assert.deepEqual(files.map(file => [file.root, file.relPath, file.language, file.generated]), [
        ["orbit-board", "orbit-board/main.js", "javascript", true],
        ["orbit-board", "orbit-board/src/plugin.js", "javascript", false],
        ["orbit-sync", "orbit-sync/src/plugin.js", "javascript", false],
        ["orbit-sync", "orbit-sync/styles/a.css", "css", false],
        ["orbit-collab-core", "orbit-collab-core/native-notification.js", "javascript", true],
      ]);
      assert.deepEqual(checkFiles(files.filter(file => file.generated)).map(result => result.skipped), ["generated by the build", "generated by the build"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("takes the Collab roots for an Obsidian folder with orbit-collab-core and the Personal roots otherwise", () => {
    const collab = temporaryTree({ "orbit-core/a.js": "", "orbit-collab-core/b.js": "", "orbit-personal/c.js": "", "install.sh": "" });
    const personal = temporaryTree({ "orbit-core/a.js": "", "orbit-personal/c.js": "" });
    try {
      assert.deepEqual(suiteRootsOf(collab), ["orbit-core", "orbit-collab-core", "install.sh"]);
      assert.deepEqual(suiteRootsOf(personal), ["orbit-personal", "orbit-core"]);
      assert.ok(!SUITE_ROOTS.collab.includes("orbit-personal"));
    } finally {
      rmSync(collab, { recursive: true, force: true });
      rmSync(personal, { recursive: true, force: true });
    }
  });

  it("writes a generated mirror as its header followed by the source with its comments stripped", () => {
    const source = "\"use strict\";\n// note\nmodule.exports = 1; /* why */\n";
    assert.equal(
      generatedMirrorText("Pi/pi-notify/shared/notification.js", source),
      "// Generated from Pi/pi-notify/shared/notification.js. Do not edit.\n\"use strict\";\nmodule.exports = 1;\n",
    );
  });

  it("accepts in a bundle exactly the banner, the license block and SPDX notices, and reports a mirror's header like any comment", () => {
    const license = "MIT License\n\nCopyright (c) 2026 Orbit Labs";
    const bundle = [
      "// Generated by orbit-collab-core/build.mjs. Do not edit this installed copy.",
      `/*\n${license}\n*/`,
      "\"use strict\";",
      "const __orbitModules = {",
      "\"orbit-collab-core/native-notification.js\": (module, exports) => {",
      "/*! vendored | SPDX-License-Identifier: MIT */",
      "module.exports = 1;",
      "}",
      "};",
      "",
    ].join("\n");
    assert.deepEqual(bundleCommentViolations(bundle, { license }), []);
    const withMirrorHeader = bundle.replace("/*! vendored", "// Generated from Pi/pi-notify/shared/notification.js. Do not edit.\n/*! vendored");
    assert.deepEqual(bundleCommentViolations(withMirrorHeader, { license }).map(violation => violation.excerpt), ["// Generated from Pi/pi-notify/shared/notification.js. Do not edit."]);
    assert.deepEqual(bundleCommentViolations(bundle.replace("module.exports = 1;", "module.exports = 1; // leaked"), { license }).map(violation => violation.excerpt), ["// leaked"]);
    assert.deepEqual(bundleCommentViolations(bundle, { license: "Another license" }).map(violation => violation.excerpt), [
      "missing the license block after the banner",
      "/*",
    ]);
    assert.equal(bundleCommentViolations(bundle.slice(bundle.indexOf("\n") + 1), { license })[0].excerpt, "missing the generated bundle banner on line 1");
  });
});

describe("proofs", () => {
  it("accepts a correct JavaScript strip and names the checks it ran", () => {
    const before = "const a = 1; // why\nmodule.exports = a;\n";
    assert.deepEqual(proveJavaScript(before, js(before)), { ok: true, problems: [], checks: ["tokens", "v8"] });
  });

  it("refuses a JavaScript output whose tokens differ", () => {
    const proof = proveJavaScript("const a = 1; // why\n", "const a = 2;\n");
    assert.equal(proof.ok, false);
    assert.match(proof.problems[0], /significant tokens differ/);
  });

  it("refuses a JavaScript output that loses the line break automatic semicolon insertion needs", () => {
    const before = "function f() {\n  return /* the\n  value */ 42;\n}\n";
    const proof = proveJavaScript(before, "function f() {\n  return 42;\n}\n");
    assert.equal(proof.ok, false);
    assert.match(proof.problems[0], /significant tokens differ/);
  });

  it("refuses a JavaScript output that V8 rejects, as CommonJS and as a module", () => {
    assert.match(proveJavaScript("run(); // x\n", "run(;\n").problems.join("\n"), /V8 rejects the output/);
    assert.match(proveJavaScript("let x = ; // x\n", "let x = ;\n").problems.join("\n"), /V8 rejects the input as commonjs too/);
    assert.equal(proveJavaScript("import x from \"y\"; // x\nexport default x;\n", "import x from \"y\";\nexport default x;\n", { sourceType: "module" }).ok, true);
    assert.match(proveJavaScript("export const a = 1; // x\nexport const a = 2;\n", "export const a = 1;\nexport const a = 2;\n", { sourceType: "module" }).problems.join("\n"), /V8 rejects the input as module too/);
  });

  it("compares the syntax trees without positions when it is given a parser", () => {
    const before = "run(); // why\n";
    const positionsOnly = { version: "fixture", parse: text => ({ type: "Program", start: 0, end: text.length }) };
    assert.deepEqual(proveJavaScript(before, js(before), { acorn: positionsOnly }), { ok: true, problems: [], checks: ["tokens", "v8", "acorn fixture"] });
    const lengthSensitive = { version: "fixture", parse: text => ({ type: "Program", size: text.length }) };
    assert.deepEqual(proveJavaScript(before, js(before), { acorn: lengthSensitive }).problems, ["the syntax trees differ"]);
  });

  it("refuses a CSS output where a whitespace gap disappeared or a comment gap gained a combinator", () => {
    assert.equal(proveCss(".c/**/.d {}", ".c.d {}").ok, true);
    assert.equal(proveCss("a/**/b {}", "a b {}").ok, true);
    assert.equal(proveCss(".c .d {}", ".c.d {}").ok, false);
    assert.equal(proveCss(".c/**/.d {}", ".c .d {}").ok, false);
    assert.match(proveCss("a/**/b {}", "ab {}").problems[0], /CSS tokens differ/);
  });

  it("refuses a shell strip that changes what bash parses, and refuses without bash", { skip: !BASH_AVAILABLE && "bash is not installed" }, () => {
    const before = "#!/bin/bash\necho one # why\necho two\n";
    assert.deepEqual(proveShell(before, sh(before)), { ok: true, problems: [], checks: ["bash -n", "declare -f"] });
    assert.deepEqual(proveShell(before, "#!/bin/bash\necho one\n").problems, ["bash parses the input and the output differently"]);
    assert.match(proveShell(before, "echo 'open\n").problems.join("\n"), /bash rejects the output/);
    assert.deepEqual(proveShell(before, before, { bash: null }).problems, ["bash is not available to prove the shell strip"]);
  });

  it("refuses an output that still holds a forbidden comment", () => {
    const proof = proveFix("orbit-core/a.js", "a(); // x\n", "a(); // x\n");
    assert.equal(proof.ok, false);
    assert.match(proof.problems.join("\n"), /forbidden comments remain in the output: 1, the first at line 1/);
    assert.match(proof.problems.join("\n"), /stripping the output again changes it/);
  });
});

describe("fixFiles and the command line", () => {
  it("writes a file only after its proof passes and leaves a refused file untouched", () => {
    const original = "const a = 1; // why\nmodule.exports = a;\n";
    const root = temporaryTree({ "orbit-core/a.js": original });
    try {
      const files = policyFiles(root, ["orbit-core"]);
      const [refused] = fixFiles(files, { transform: (relPath, text) => fixedText(relPath, text).replace("1", "2") });
      assert.equal(refused.status, "refused");
      assert.match(refused.problems.join("\n"), /significant tokens differ/);
      assert.equal(readFileSync(path.join(root, "orbit-core/a.js"), "utf8"), original);
      const [fixed] = fixFiles(files);
      assert.deepEqual([fixed.status, fixed.removed], ["fixed", 1]);
      assert.equal(readFileSync(path.join(root, "orbit-core/a.js"), "utf8"), "const a = 1;\nmodule.exports = a;\n");
      assert.equal(fixFiles(files)[0].status, "clean");
      writeFileSync(path.join(root, "orbit-core/b.js"), original);
      const [dryRun] = fixFiles(policyFiles(root, ["orbit-core/b.js"]), { write: false });
      assert.equal(dryRun.status, "fixed");
      assert.equal(readFileSync(path.join(root, "orbit-core/b.js"), "utf8"), original);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses to write through a symbolic link", () => {
    const root = temporaryTree({ "orbit-core/target.js": "a(); // x\n" });
    try {
      symlinkSync(path.join(root, "orbit-core/target.js"), path.join(root, "orbit-core/link.js"));
      const [result] = fixFiles(policyFiles(root, ["orbit-core/link.js"]));
      assert.deepEqual([result.status, result.problems], ["refused", ["refusing to write through a symbolic link"]]);
      assert.equal(readFileSync(path.join(root, "orbit-core/target.js"), "utf8"), "a(); // x\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("checks with exit 1 and file:line:column lines, fixes every file it can prove, reports each refusal and keeps file modes", () => {
    const root = temporaryTree({
      "Obsidian/orbit-core/ui/a.js": "const a = 1; // why\nmodule.exports = a;\n",
      "Obsidian/orbit-core/styles/b.css": "/* note */\n.b { color: red; }\n",
      "Obsidian/orbit-core/node/c.mjs": "#!/usr/bin/env node\n// note\nexport const c = 1;\n",
      "Obsidian/orbit-collab-core/d.js": "module.exports = {};\n",
      "Obsidian/orbit-board/src/plugin.js": "module.exports = {}; /* why */\n",
      "Obsidian/orbit-board/main.js": "// Generated by test. Do not edit.\n/* generated */\n",
      "Obsidian/orbit-board/styles.css": ".kit {}\n/* own note */\n.own {}\n",
      "Obsidian/orbit-board/install.sh": "#!/usr/bin/env bash\n# note\necho hi # why\n",
      "Obsidian/orbit-board/broken.js": "const s = \"open;\n",
      "Obsidian/orbit-personal/stale.js": "// stale copy\n",
    });
    try {
      chmodSync(path.join(root, "Obsidian/orbit-board/install.sh"), 0o755);
      const check = runTool(["--check", "Obsidian"], root);
      assert.equal(check.status, 1, check.stderr);
      const lines = check.stdout.trim().split("\n");
      for (const expected of [
        "Obsidian/orbit-core/ui/a.js:1:14 // why",
        "Obsidian/orbit-core/styles/b.css:1:1 /* note */",
        "Obsidian/orbit-core/node/c.mjs:2:1 // note",
        "Obsidian/orbit-board/src/plugin.js:1:22 /* why */",
        "Obsidian/orbit-board/styles.css:2:1 /* own note */",
        "Obsidian/orbit-board/install.sh:2:1 # note",
        "Obsidian/orbit-board/install.sh:3:9 # why",
        "Obsidian/orbit-board/broken.js: cannot scan: Unterminated string at line 1, column 11",
      ]) assert.ok(lines.includes(expected), `missing ${expected} in\n${check.stdout}`);
      assert.ok(!check.stdout.includes("main.js"), "generated bundles are skipped");
      assert.ok(!check.stdout.includes("orbit-personal"), "the stale Personal copy is not a Collab root");
      assert.ok(lines.includes("Obsidian/orbit-core: 3 comments in 3 files of 3 files scanned"), check.stdout);

      const fix = runTool(["--fix", "Obsidian"], root);
      assert.equal(fix.status, 1, fix.stderr);
      assert.match(fix.stdout, /^refused Obsidian\/orbit-board\/broken\.js: Unterminated string at line 1, column 11$/m);
      assert.match(fix.stdout, /^fixed Obsidian\/orbit-board\/install\.sh: 2 comments removed$/m);
      assert.match(fix.stdout, /^6 files fixed \(7 comments removed\), 1 file refused, 1 file already clean; proofs: tokens, V8, acorn [\d.]+, bash for shell$/m);
      assert.equal(readFileSync(path.join(root, "Obsidian/orbit-core/node/c.mjs"), "utf8"), "#!/usr/bin/env node\nexport const c = 1;\n");
      assert.equal(readFileSync(path.join(root, "Obsidian/orbit-board/styles.css"), "utf8"), ".kit {}\n.own {}\n");
      assert.equal(readFileSync(path.join(root, "Obsidian/orbit-board/main.js"), "utf8"), "// Generated by test. Do not edit.\n/* generated */\n");
      assert.equal(readFileSync(path.join(root, "Obsidian/orbit-personal/stale.js"), "utf8"), "// stale copy\n");
      assert.equal(statSync(path.join(root, "Obsidian/orbit-board/install.sh")).mode & 0o777, 0o755);

      rmSync(path.join(root, "Obsidian/orbit-board/broken.js"));
      const recheck = runTool(["--check", "Obsidian"], root);
      assert.equal(recheck.status, 0, recheck.stdout);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("prints its usage and exits 2 without a mode, without roots or with a missing root", () => {
    assert.equal(runTool([], os.tmpdir()).status, 2);
    assert.match(runTool([], os.tmpdir()).stderr, /^Usage: node Obsidian\/orbit-core\/build\/comments\.mjs --check <roots\.\.\.> \| --fix <roots\.\.\.>$/m);
    assert.equal(runCommentTool(["--check"]).status, 2);
    assert.equal(runCommentTool(["--strip", "x"]).status, 2);
    const missing = runCommentTool(["--check", "no-such-folder-for-the-comment-tool"], { cwd: os.tmpdir() });
    assert.equal(missing.status, 2);
    assert.equal(missing.lines[0], "No such file or folder: no-such-folder-for-the-comment-tool");
  });
});
