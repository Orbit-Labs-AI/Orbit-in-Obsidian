import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkSites, isMemberName, isName, isPunct, javaScriptOf, literalText, sourceFiles } from "./helpers/source-walk.mjs";

const STORE_PATH_RULE = "Code names the store only through the layout modules: no literal Collaboration/ or collaboration/ path outside store-layout.js and vault-paths.js.";
const AGENT_FOLDER_RULE = "Code reaches the agent folders only through vault-paths.js: no literal path starts with an agent folder's name, because people may rename these folders and devices keep old spellings (development.md, Compatibility).";
const LAYOUT_MODULES = Object.freeze([
  "orbit-core/collab/store-layout.js",
  "orbit-core/storage/store-layout.js",
  "orbit-core/collab/vault-paths.js",
  "orbit-core/storage/vault-paths.js",
]);
const STORE_SEGMENT = /(?:^|\/)collaboration(?:\/|$)/i;
const AGENT_FOLDERS = new Set(["agent", "archive", "attachments", "guides", "materials", "memory", "templates", "tools"]);
const SITE_TEXT_MAX_CHARS = 80;

function isTranslationKey(model, index) {
  const { tokens } = model;
  if (!isPunct(tokens[index - 1], "(") || !isName(tokens[index - 2], "t")) return false;
  return !isMemberName(model, index - 2) || isName(tokens[index - 4], "i18n");
}

function pathLiterals(model) {
  const found = [];
  model.tokens.forEach((token, index) => {
    const text = literalText(token);
    if (text === null || isTranslationKey(model, index)) return;
    found.push({ index, text, opensLiteral: token.type === "string" || token.value.startsWith("`") });
  });
  return found;
}

const siteText = text => (text.length > SITE_TEXT_MAX_CHARS ? `${text.slice(0, SITE_TEXT_MAX_CHARS)}…` : text);

function storePathSites(model) {
  return pathLiterals(model).filter(literal => STORE_SEGMENT.test(literal.text))
    .map(literal => ({ file: model.rel, line: model.lineOf(literal.index), key: siteText(literal.text) }));
}

function agentFolderSites(model) {
  return pathLiterals(model).filter(literal => {
    if (!literal.opensLiteral || !literal.text.includes("/")) return false;
    const first = literal.text.split("/")[0].toLowerCase();
    return AGENT_FOLDERS.has(first);
  }).map(literal => ({ file: model.rel, line: model.lineOf(literal.index), key: siteText(literal.text) }));
}

const codeFiles = () => sourceFiles().filter(rel => !LAYOUT_MODULES.includes(rel) && !rel.includes("/locales/"));

describe("store and agent folder paths come from the layout modules", () => {
  it("the checks find planted literals and pass labels, keys and look-alikes", () => {
    const model = javaScriptOf("orbit-notify/src/planted.js", [
      "const team = \"Collaboration/team.json\";",
      "const roots = [\"agent/collaboration\", \"collaboration\"];",
      "const plugins = \"Tools/obsidian/collaboration-plugins.json\";",
      "const sync = `tools/obsidian/${file}`;",
      "const agent = row.sourcePath.startsWith(\"Agent/\");",
      "const label = t(\"Collaboration/ folder\");",
      "const word = \"Archive\";",
      "const nested = `${root}/Tools/x`;",
    ].join("\n"));
    assert.deepEqual(storePathSites(model).map(site => site.key), ["Collaboration/team.json", "agent/collaboration", "collaboration"]);
    assert.deepEqual(agentFolderSites(model).map(site => site.key), ["agent/collaboration", "Tools/obsidian/collaboration-plugins.json", "tools/obsidian/", "Agent/"]);
  });

  it("the layout modules exist", () => {
    const files = new Set(sourceFiles());
    for (const module of LAYOUT_MODULES) assert.ok(files.has(module), `${module} is a source file`);
  });

  it(STORE_PATH_RULE, t => {
    const sites = codeFiles().flatMap(rel => storePathSites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "store-path-literal", rule: STORE_PATH_RULE, sites });
    assert.ok(result.ok, result.message);
  });

  it(AGENT_FOLDER_RULE, t => {
    const sites = codeFiles().flatMap(rel => agentFolderSites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "agent-folder-literal", rule: AGENT_FOLDER_RULE, sites });
    assert.ok(result.ok, result.message);
  });
});
