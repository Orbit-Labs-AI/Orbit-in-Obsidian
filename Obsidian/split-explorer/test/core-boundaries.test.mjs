import test from "node:test";
import assert from "node:assert/strict";

import { javaScriptOf, listFiles, requiresOf, resolveSpecifier } from "../../orbit-collab-core/test/helpers/source-walk.mjs";
import { loadModules } from "./modules.mjs";

const CORE = "orbit-core/split-explorer";
const COLLAB_WORDS = /\b(?:teams?|teammates?|collaborat\w*|members?|assignees?|assigned|owners?|authors?|mentions?|mentioned|permissions?|decisions?|votes?|voting|comments?|maintainers?|admins?)\b|团队|协作|成员|负责人|所有者|作者|提及|权限|决策|投票|评论|讨论|分配|与我相关|维护者|管理员/i;

function reachedFrom(folder) {
  const reached = new Map(listFiles(folder).map(file => [file, "the folder"]));
  const asked = [];
  for (const [file] of reached) {
    if (!file.endsWith(".js")) continue;
    for (const { specifier } of requiresOf(javaScriptOf(file))) {
      asked.push([file, specifier]);
      const target = specifier.startsWith(".") ? resolveSpecifier(file, specifier) : null;
      if (target && !reached.has(target)) reached.set(target, file);
    }
  }
  return { reached: [...reached.keys()], asked };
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

test("the shared explorer core reaches no Collab module and no child_process, also not lazily or through another module, so Orbit in Obsidian Personal can ship it", () => {
  const { reached, asked } = reachedFrom(CORE);
  assert.ok(reached.length > listFiles(CORE).length, "the imports are followed");
  assert.deepEqual(reached.filter(file => /collab/i.test(file)), []);
  assert.deepEqual(asked.filter(([, specifier]) => /child_process/.test(specifier)), []);
});

test("the strings of the shared explorer core speak of no team, member or other Collab notion, in either language", () => {
  const { STRINGS } = loadModules().core("strings-core");
  for (const language of ["en", "zh"]) {
    const all = texts(STRINGS[language]);
    assert.ok(all.length > 100, language);
    for (const text of all) assert.equal(COLLAB_WORDS.exec(text), null, `${language}: ${text}`);
  }
});
