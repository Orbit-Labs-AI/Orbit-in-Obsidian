import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { policyFiles, scanJavaScript, suiteRootsOf } from "../build/comments.mjs";
import { loadOrbitModule } from "./helpers/kit-dom.mjs";

const OBSIDIAN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const UNREADABLE_SHARE_MAX = 0.02;
const DECLARATIONS = new Set(["const", "let", "var"]);
const OPENERS = new Set(["{", "(", "["]);
const CLOSERS = new Set(["}", ")", "]"]);

const unquote = value => value.slice(1, -1);

function createImportCheck() {
  const tokenCache = new Map();
  const exportCache = new Map();
  const tokensOf = file => {
    if (!tokenCache.has(file)) tokenCache.set(file, scanJavaScript(fs.readFileSync(file, "utf8")).tokens);
    return tokenCache.get(file);
  };
  const lineOf = (file, offset) => fs.readFileSync(file, "utf8").slice(0, offset).split("\n").length;

  function resolveTarget(from, specifier) {
    if (!specifier.startsWith(".")) return null;
    const base = path.resolve(path.dirname(from), specifier);
    const extension = path.extname(base);
    if (extension && extension !== ".js" && extension !== ".cjs") return null;
    const candidates = extension ? [base] : [`${base}.js`, `${base}.cjs`, path.join(base, "index.js")];
    const found = candidates.find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    return found ? { file: found } : { missing: base };
  }

  function requireBindings(tokens) {
    const bound = new Map();
    for (let index = 0; index + 6 < tokens.length; index++) {
      const [declaration, name, assign, call, open, specifier, close] = tokens.slice(index, index + 7);
      if (DECLARATIONS.has(declaration.value) && name.type === "name" && assign.value === "=" && call.value === "require"
        && open.value === "(" && specifier.type === "string" && close.value === ")" && tokens[index + 7]?.value !== ".") {
        bound.set(name.value, unquote(specifier.value));
      }
    }
    return bound;
  }

  function spreadNames(file, tokens, at, visiting) {
    let specifier = null;
    if (tokens[at + 1]?.value === "require" && tokens[at + 2]?.value === "(" && tokens[at + 3]?.type === "string") specifier = unquote(tokens[at + 3].value);
    else if (tokens[at + 1]?.type === "name" && [",", "}"].includes(tokens[at + 2]?.value)) specifier = requireBindings(tokens).get(tokens[at + 1].value) ?? null;
    const target = specifier ? resolveTarget(file, specifier) : null;
    return target?.file ? exportNames(target.file, visiting) : null;
  }

  function objectKeys(file, tokens, start, visiting) {
    const names = new Set();
    let depth = 0;
    let expectKey = true;
    for (let index = start; index < tokens.length; index++) {
      const token = tokens[index];
      if (OPENERS.has(token.value)) {
        depth++;
        if (depth === 1) expectKey = true;
        continue;
      }
      if (CLOSERS.has(token.value)) {
        depth--;
        if (depth === 0) return names;
        continue;
      }
      if (depth !== 1) continue;
      if (token.value === ",") {
        expectKey = true;
        continue;
      }
      if (!expectKey) continue;
      expectKey = false;
      if (token.value === "...") {
        const spread = spreadNames(file, tokens, index, visiting);
        if (!spread) return null;
        for (const name of spread) names.add(name);
      } else if (["get", "set", "async"].includes(token.value) && tokens[index + 1]?.type === "name" && tokens[index + 2]?.value === "(") {
        names.add(tokens[index + 1].value);
      } else if (token.type === "name") {
        names.add(token.value);
      } else if (token.type === "string") {
        names.add(unquote(token.value));
      }
    }
    return names;
  }

  function exportNames(file, visiting = new Set()) {
    if (exportCache.has(file)) return exportCache.get(file);
    if (visiting.has(file)) return null;
    visiting.add(file);
    const tokens = tokensOf(file);
    let names = new Set();
    let declared = false;
    const merge = found => {
      if (!found) return false;
      for (const name of found) names.add(name);
      declared = true;
      return true;
    };
    for (let index = 0; index + 3 < tokens.length && names; index++) {
      const moduleExports = tokens[index].value === "module" && tokens[index + 1].value === "." && tokens[index + 2].value === "exports";
      if (moduleExports && tokens[index + 3].value === "=" && tokens[index - 1]?.value !== ".") {
        const reexport = tokens[index + 4]?.value === "require" && tokens[index + 5]?.value === "(" && tokens[index + 6]?.type === "string";
        if (reexport) {
          const target = resolveTarget(file, unquote(tokens[index + 6].value));
          if (!merge(target?.file ? exportNames(target.file, visiting) : null)) names = null;
        } else if (tokens[index + 4]?.value !== "{" || !merge(objectKeys(file, tokens, index + 4, visiting))) {
          names = null;
        }
      } else if (moduleExports && tokens[index + 3].value === "." && tokens[index + 4]?.type === "name" && tokens[index + 5]?.value === "=") {
        merge([tokens[index + 4].value]);
      } else if (tokens[index].value === "Object" && tokens[index + 2]?.value === "assign" && tokens[index + 4]?.value === "module"
        && tokens[index + 6]?.value === "exports" && tokens[index + 7]?.value === ",") {
        if (tokens[index + 8]?.value !== "{" || !merge(objectKeys(file, tokens, index + 8, visiting))) names = null;
      }
    }
    visiting.delete(file);
    const result = declared ? names : null;
    exportCache.set(file, result);
    return result;
  }

  function importsOf(file) {
    const tokens = tokensOf(file);
    const found = [];
    for (let index = 0; index < tokens.length; index++) {
      if (!DECLARATIONS.has(tokens[index].value) || tokens[index + 1]?.value !== "{") continue;
      const keys = [];
      let depth = 0;
      let expectKey = true;
      let end = index + 1;
      for (; end < tokens.length; end++) {
        const token = tokens[end];
        if (token.value === "{") {
          depth++;
          if (depth === 1) expectKey = true;
          continue;
        }
        if (token.value === "}") {
          depth--;
          if (depth === 0) break;
          continue;
        }
        if (depth !== 1) continue;
        if (token.value === ",") {
          expectKey = true;
          continue;
        }
        if (!expectKey) continue;
        expectKey = false;
        if (token.type === "name" || token.type === "string") keys.push({ name: token.type === "string" ? unquote(token.value) : token.value, offset: token.start });
      }
      const [assign, call, open, specifier, close, after] = tokens.slice(end + 1, end + 7);
      if (assign?.value !== "=" || call?.value !== "require" || open?.value !== "(" || specifier?.type !== "string" || close?.value !== ")" || after?.value === ".") continue;
      found.push({ specifier: unquote(specifier.value), keys });
    }
    for (let index = 0; index + 5 < tokens.length; index++) {
      const [call, open, specifier, close, dot, name] = tokens.slice(index, index + 6);
      if (call.value === "require" && open.value === "(" && specifier.type === "string" && close.value === ")" && dot.value === "." && name.type === "name") {
        found.push({ specifier: unquote(specifier.value), keys: [{ name: name.value, offset: name.start }] });
      }
    }
    return found;
  }

  return function check(files, root) {
    const problems = [];
    let checked = 0;
    let unreadable = 0;
    for (const file of files) {
      for (const { specifier, keys } of importsOf(file)) {
        const target = resolveTarget(file, specifier);
        if (!target) continue;
        const where = path.relative(root, file).split(path.sep).join("/");
        if (target.missing) {
          problems.push(`${where}: require("${specifier}") names no module`);
          continue;
        }
        const names = exportNames(target.file);
        if (!names) {
          unreadable += keys.length;
          continue;
        }
        for (const key of keys) {
          checked++;
          if (!names.has(key.name)) {
            problems.push(`${where}:${lineOf(file, key.offset)}: "${key.name}" is not exported by ${path.relative(root, target.file).split(path.sep).join("/")}`);
          }
        }
      }
    }
    return { problems, checked, unreadable };
  };
}

function suiteSources(obsidianRoot) {
  return policyFiles(obsidianRoot, suiteRootsOf(obsidianRoot))
    .filter(file => file.language === "javascript" && !file.generated && /\.c?js$/.test(file.relPath))
    .map(file => file.absolutePath);
}

function writeTree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-named-imports-"));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

class TFile {}
class TFolder {}

describe("named imports between the modules of the suite", () => {
  it("every name destructured from a relative require exists in the exports of the module it names", () => {
    const { problems, checked, unreadable } = createImportCheck()(suiteSources(OBSIDIAN_ROOT), OBSIDIAN_ROOT);
    assert.deepEqual(problems, []);
    assert.ok(checked > 0);
    assert.ok(unreadable / (checked + unreadable) < UNREADABLE_SHARE_MAX, `${unreadable} of ${checked + unreadable} imported names could not be read`);
  });

  it("the check follows re-exports, spreads and Object.assign additions, and reports a name that no module exports", () => {
    const root = writeTree({
      "base.js": "module.exports = { fromBase };",
      "lib.js": "const base = require('./base');\nmodule.exports = { own, ...base, ...require('./extra') };\nObject.assign(module.exports, { added });\nmodule.exports.assigned = 1;",
      "extra.js": "module.exports = { fromExtra };",
      "shim.js": "module.exports = require('./lib');",
      "use.js": "const { own, fromBase, fromExtra, added, assigned, gone } = require('./shim');\nconst lost = require('./lib').lost;\nconst { x } = require('./missing');",
    });
    try {
      const files = ["base.js", "lib.js", "extra.js", "shim.js", "use.js"].map(name => path.join(root, name));
      const { problems, checked } = createImportCheck()(files, root);
      assert.deepEqual(problems.sort(), [
        'use.js: require("./missing") names no module',
        'use.js:1: "gone" is not exported by shim.js',
        'use.js:2: "lost" is not exported by lib.js',
      ]);
      assert.equal(checked, 7);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the split-explorer core exports the names that both suites import", () => {
  it("disk-move re-exports errorInfo, which keeps only an error's name and message, capped", () => {
    const diskMove = loadOrbitModule("split-explorer/disk-move.js", { obsidian: { TFile, TFolder } });
    const settingsCore = loadOrbitModule("split-explorer/settings-core.js");
    assert.equal(typeof diskMove.errorInfo, "function");
    const error = Object.assign(new Error("x".repeat(400)), { name: "N".repeat(80), stack: "secret stack", path: "Private/note.md" });
    const info = diskMove.errorInfo(error);
    assert.deepEqual(Object.keys(info).sort(), ["message", "name"]);
    assert.equal(info.name.length, 60);
    assert.equal(info.message.length, 300);
    assert.deepEqual(info, settingsCore.errorInfo(error));
  });

  it("isChinese follows the interface language that strings-core was set to", () => {
    const strings = loadOrbitModule("split-explorer/strings-core.js", { obsidian: { moment: { locale: () => "en" } } });
    assert.equal(strings.isChinese(), false);
    strings.setLanguage("zh-cn");
    assert.equal(strings.isChinese(), true);
    assert.equal(strings.getT(), strings.STRINGS.zh);
    strings.setLanguage("de");
    assert.equal(strings.isChinese(), false);
  });

  it("storedEntry keeps only the fields of the history format, so a field that another build added does not move with an entry", () => {
    const history = loadOrbitModule("split-explorer/history.js", { obsidian: { TFile, TFolder, moment: { locale: () => "en" } } });
    const entry = {
      v: 1, id: "k1-aaaaaa-0", time: "2026-11-01T10:00:00.000Z", sequence: 0, clock: 3, refs: ["k0-aaaaaa-0"], device: "aaaaaa",
      author: "someone", extra: { nested: true }, type: "drop", target: "Projects", archive: true, section: "agent",
      items: [{ path: "a.md", to: "Projects/a.md", kind: "note" }], changes: [{ kind: "path", from: "a.md", to: "Projects/a.md", folder: false }],
    };
    const before = structuredClone(entry);
    const stored = history.storedEntry(entry);
    assert.deepEqual(entry, before);
    assert.deepEqual(Object.keys(stored), ["v", "id", "time", "sequence", "clock", "refs", "device", "type", "target", "archive", "section", "items", "changes"]);
    assert.equal(history.actionableEntry(stored), true);
    const newer = { v: 2, id: "k2-aaaaaa-0", time: "2026-11-01T10:00:00.000Z", device: "aaaaaa", type: "moved", author: "someone" };
    assert.deepEqual(history.storedEntry(newer), newer);
    assert.notEqual(history.storedEntry(newer), newer);
  });
});
