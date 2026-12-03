import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Module, { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const coreDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../orbit-core/split-explorer");
const COLLAB_WORDS = /\b(?:teams?|teammates?|collaborat\w*|members?|assignees?|assigned|owners?|authors?|mentions?|mentioned|permissions?|decisions?|votes?|voting|comments?|maintainers?|admins?)\b|团队|协作|成员|负责人|所有者|作者|提及|权限|决策|投票|评论|讨论|分配|与我相关|维护者|管理员/i;

class TAbstractFile {}
class TFile extends TAbstractFile {}
class TFolder extends TAbstractFile {}
const obsidian = new Proxy({ TAbstractFile, TFile, TFolder, moment: { locale: () => "en" }, debounce: fn => fn, normalizePath: p => p }, {
  get: (target, name) => (name in target ? target[name] : class {}),
});

function loadCore() {
  const requests = [];
  const original = Module._load;
  Module._load = function (request, parent, ...rest) {
    if (parent?.filename?.startsWith(coreDir + path.sep)) requests.push([path.basename(parent.filename), request]);
    if (request === "obsidian") return obsidian;
    return original.call(this, request, parent, ...rest);
  };
  try {
    const modules = Object.fromEntries(readdirSync(coreDir).filter(name => name.endsWith(".js")).map(name => [name, require(path.join(coreDir, name))]));
    return { modules, requests };
  } finally {
    Module._load = original;
  }
}

function texts(value, out = [], seen = new Set()) {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "function") {
    try { texts(value("A", "B", "C"), out, seen); } catch { return out; }
  } else if (value && typeof value === "object" && !seen.has(value)) {
    seen.add(value);
    for (const each of Object.values(value)) texts(each, out, seen);
  }
  return out;
}

test("the shared explorer core loads no Collab module and no child_process, so Orbit in Obsidian Personal can ship it", () => {
  const { modules, requests } = loadCore();
  assert.ok(Object.keys(modules).length >= 10);
  assert.ok(requests.length >= 10);
  for (const [file, request] of requests) {
    assert.equal(/child_process/.test(request), false, `${file} requires ${request}`);
    assert.equal(/collab/i.test(request), false, `${file} requires ${request}`);
  }
});

test("the strings of the shared explorer core speak of no team, member or other Collab notion, in either language", () => {
  const { modules } = loadCore();
  const { STRINGS } = modules["strings-core.js"];
  for (const language of ["en", "zh"]) {
    const all = texts(STRINGS[language]);
    assert.ok(all.length > 100, language);
    for (const text of all) assert.equal(COLLAB_WORDS.exec(text), null, `${language}: ${text}`);
  }
});
