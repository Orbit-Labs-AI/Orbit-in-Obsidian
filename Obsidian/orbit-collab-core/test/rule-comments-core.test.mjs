import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { javaScriptOf, listFiles, literalText, requiresOf, resolveSpecifier } from "./helpers/source-walk.mjs";

const NO_TEAM_PIECES_RULE = "Nothing in orbit-core/comments requires the journal, Identity, the permission rules, the workspace service, Orbit Sync, the Git history, the store layout, a plugin's files or a catalog, and no code there names an edition's plugin, its events or its startup phases: the edition's adapter gives them.";
const NO_PEOPLE_WORDS_RULE = "No text in orbit-core/comments carries a word for people, roles or teams: a text that needs one comes from the edition's adapter.";
const CORE_FOLDER = "orbit-core/comments";
const FORBIDDEN_TARGETS = Object.freeze([
  ["a plugin's files", /^orbit-(?!core\/)[^/]+\//],
  ["the journal", /^orbit-core\/collab\/journal\.js$/],
  ["the permission rules", /^orbit-core\/collab\/(permissions|access)\.js$/],
  ["the store layout", /^orbit-core\/collab\/(store-layout|markdown)\.js$/],
  ["the Git history", /(^|\/)(git-history|changes|changes-view|changes-people)\.js$/],
  ["a catalog", /^orbit-core\/locales\//],
]);
const FORBIDDEN_PACKAGES = /^(node:)?child_process$/;
const TEAM_NAMES = /^orbit-(identity|sync|collab|workspace)(:|$)|^identity:/;
const TEAM_PLUGINS = /\bOrbit (?:Sync|Decisions|Projects)\b|\w Identity\b/;
const PEOPLE_WORDS = /\b(members?|admins?|administrators?|owners?|maintainers?|teams?|teammates?|colleagues?|assignees?|authors?|people|persons?|everyone|someone)\b|成员|管理员|所有者|维护者|团队|同事|负责人|作者/i;
const CODE_LIKE = /^[\s./#>*+~,()[\]="':a-z0-9_-]*$/;

const isText = value => /[A-Za-z一-鿿]{2}/.test(value) && !CODE_LIKE.test(value);
const coreModels = () => listFiles(CORE_FOLDER, { extensions: [".js"] }).map(rel => javaScriptOf(rel));

function requireSites(model) {
  return requiresOf(model).flatMap(reference => {
    const target = resolveSpecifier(model.rel, reference.specifier);
    if (!target) return FORBIDDEN_PACKAGES.test(reference.specifier) ? [`${model.rel}:${reference.line} requires ${reference.specifier} (the Git history)`] : [];
    const hit = FORBIDDEN_TARGETS.find(([, pattern]) => pattern.test(target));
    return hit ? [`${model.rel}:${reference.line} requires ${reference.specifier} (${hit[0]})`] : [];
  });
}
function nameSites(model) {
  return model.tokens.flatMap((token, index) => {
    const value = literalText(token);
    return value !== null && (TEAM_NAMES.test(value) || TEAM_PLUGINS.test(value)) ? [`${model.rel}:${model.lineOf(index)} names ${value}`] : [];
  });
}
function wordSites(model) {
  return model.tokens.flatMap((token, index) => {
    const value = literalText(token);
    if (value === null || !isText(value)) return [];
    const word = value.match(PEOPLE_WORDS);
    return word ? [`${model.rel}:${model.lineOf(index)} "${value}" (${word[0]})`] : [];
  });
}

describe("the comment interface in orbit-core/comments is edition-neutral", () => {
  it("the checks find planted Team requires, names and people words and pass neutral code", () => {
    const planted = javaScriptOf(`${CORE_FOLDER}/planted.js`, [
      "const { canEdit } = require(\"../collab/permissions\");",
      "const journal = require(\"../collab/journal\");",
      "const workspace = require(\"../../orbit-collab-core/workspace\");",
      "const catalog = () => require(\"../locales/collab/discussion\");",
      "const layout = require(\"../collab/store-layout\");",
      "const git = require(\"../node/git-history\");",
      "const kit = require(\"../collab/ui-kit\");",
      "const api = app.plugins.plugins[\"orbit-identity\"].api;",
      "const events = [\"orbit-collab:changed\", \"orbit-comments:changed\"];",
      "const after = [\"identity:journal\"];",
      "const title = t(\"As an admin, you can resolve {member}'s thread.\");",
      "const missing = t(\"Refresh Identity to read comments.\"), changed = \"Identity or view changed.\";",
      "const label = `Replying to ${\"\"}`;",
      "const key = \"owner\", css = \".orbit-comments-owner .orbit-discussion\";",
      "const quiet = t(\"Comment on selection\"), style = require(\"../collab/person-style\");",
    ].join("\n"));
    assert.deepEqual(requireSites(planted).map(site => site.replace(/^[^ ]+ /, "")), [
      "requires ../collab/permissions (the permission rules)",
      "requires ../collab/journal (the journal)",
      "requires ../../orbit-collab-core/workspace (a plugin's files)",
      "requires ../locales/collab/discussion (a catalog)",
      "requires ../collab/store-layout (the store layout)",
      "requires ../node/git-history (the Git history)",
    ]);
    assert.deepEqual(nameSites(planted).map(site => site.replace(/^[^ ]+ /, "")), ["names orbit-identity", "names orbit-collab:changed", "names identity:journal", "names Refresh Identity to read comments."]);
    assert.deepEqual(wordSites(planted).map(site => site.replace(/^[^ ]+ /, "")), ["\"As an admin, you can resolve {member}'s thread.\" (admin)"]);
  });

  it(NO_TEAM_PIECES_RULE, () => {
    const models = coreModels();
    assert.ok(models.length >= 10, "the core folder holds the comment interface");
    assert.deepEqual(models.flatMap(model => [...requireSites(model), ...nameSites(model)]), []);
  });

  it(NO_PEOPLE_WORDS_RULE, () => {
    assert.deepEqual(coreModels().flatMap(wordSites), []);
  });
});
