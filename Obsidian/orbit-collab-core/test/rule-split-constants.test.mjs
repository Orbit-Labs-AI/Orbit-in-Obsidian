import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { absolutePath, isMemberName, isName, isPunct, javaScriptOf, listFiles, literalText } from "./helpers/source-walk.mjs";

const require = createRequire(import.meta.url);
const SPLIT_FOLDER = "orbit-core/split-explorer";
const CONSTANTS_MODULE = `${SPLIT_FOLDER}/constants.js`;
const CONSTANTS_SPECIFIER = "./constants";
const DECLARING_KEYWORDS = new Set(["const", "let", "var", "function", "class"]);
const RULE = "A module of orbit-core/split-explorer uses a name of ./constants only after importing it or declaring its own, so a name that leaves an import fails this check instead of throwing at run time.";

function importedNames(model) {
  const { tokens, partner } = model;
  const names = new Set();
  tokens.forEach((token, index) => {
    if (!isName(token, "require") || !isPunct(tokens[index + 1], "(") || literalText(tokens[index + 2]) !== CONSTANTS_SPECIFIER) return;
    if (!isPunct(tokens[index - 1], "=") || !isPunct(tokens[index - 2], "}")) return;
    const open = partner[index - 2];
    for (let at = open + 1; at < index - 2; at += 1) {
      if (!isName(tokens[at])) continue;
      if (isPunct(tokens[at + 1], ":")) { if (isName(tokens[at + 2])) names.add(tokens[at + 2].value); at += 2; continue; }
      names.add(tokens[at].value);
    }
  });
  return names;
}

function declaredNames(model) {
  const { tokens } = model;
  const names = new Set();
  tokens.forEach((token, index) => {
    if (isName(token) && DECLARING_KEYWORDS.has(token.value) && isName(tokens[index + 1])) names.add(tokens[index + 1].value);
  });
  return names;
}

export function unimportedConstants(model, constants) {
  const { tokens } = model;
  const known = new Set([...importedNames(model), ...declaredNames(model)]);
  const found = [];
  tokens.forEach((token, index) => {
    if (!isName(token) || !constants.has(token.value) || known.has(token.value) || isMemberName(model, index)) return;
    if (isPunct(tokens[index + 1], ":") && (isPunct(tokens[index - 1], "{") || isPunct(tokens[index - 1], ","))) return;
    found.push(`${model.rel}:${model.lineOf(index)} ${token.value}`);
  });
  return found;
}

describe("Split View's shared constants", () => {
  const constants = new Set(Object.keys(require(absolutePath(CONSTANTS_MODULE))));

  it("the check finds a constant a module uses without importing it, and accepts an import, a renamed import, a local declaration, a member and a key", () => {
    const planted = javaScriptOf(`${SPLIT_FOLDER}/planted.js`, [
      "const { AGENT, HUMAN: human } = require('./constants');",
      "const SECTIONS = [AGENT, human];",
      "const sizes = { PANE_SIZES: 1, other: settings.PANE_SIZES };",
      "module.exports = () => [SECTIONS, sizes, CORE_VIEW];",
    ].join("\n"));
    assert.deepEqual(unimportedConstants(planted, constants), [`${SPLIT_FOLDER}/planted.js:4 CORE_VIEW`]);
  });

  it(RULE, () => {
    const modules = listFiles(SPLIT_FOLDER).filter(rel => rel !== CONSTANTS_MODULE);
    assert.ok(modules.length > 0, `${SPLIT_FOLDER} holds modules to check`);
    assert.deepEqual(modules.flatMap(rel => unimportedConstants(javaScriptOf(rel), constants)), []);
  });
});
