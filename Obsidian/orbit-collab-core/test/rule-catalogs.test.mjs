import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkSites, isPunct, javaScriptOf, literalText, sourceFiles } from "./helpers/source-walk.mjs";

const CATALOG_RULE = "Every catalog entry has a translation, and the translation uses the same {placeholders} as its key.";
const PLACEHOLDER = /\{(\w+)\}/g;
const SITE_KEY_MAX_CHARS = 80;

const placeholders = text => [...new Set([...text.matchAll(PLACEHOLDER)].map(match => match[1]))].sort().join(",");

function catalogEntries(model) {
  const { tokens } = model;
  const entries = [];
  tokens.forEach((token, index) => {
    if (token.type !== "string" || !isPunct(tokens[index + 1], ":")) return;
    const value = tokens[index + 2];
    const after = tokens[index + 3];
    if (value?.type !== "string" || !(isPunct(after, ",") || isPunct(after, "}"))) return;
    entries.push({ key: literalText(token), translation: literalText(value), line: model.lineOf(index) });
  });
  return entries;
}

function catalogSites(model) {
  return catalogEntries(model).filter(entry => !entry.translation.trim() || placeholders(entry.key) !== placeholders(entry.translation)).map(entry => ({
    file: model.rel,
    line: entry.line,
    key: entry.key.length > SITE_KEY_MAX_CHARS ? `${entry.key.slice(0, SITE_KEY_MAX_CHARS)}…` : entry.key,
  }));
}

describe("locale catalogs", () => {
  it("the check finds a planted empty translation and a lost placeholder and passes a reordered one", () => {
    const model = javaScriptOf("orbit-core/locales/shared/planted.js", [
      "module.exports = {",
      "  \"Saved {count} of {total}\": \"已保存 {total} 中的 {count}\",",
      "  \"Hello {name}\": \"你好\",",
      "  \"Retry\": \"\",",
      "};",
    ].join("\n"));
    assert.equal(catalogEntries(model).length, 3);
    assert.deepEqual(catalogSites(model).map(site => site.key), ["Hello {name}", "Retry"]);
  });

  it(CATALOG_RULE, t => {
    const catalogs = sourceFiles().filter(rel => rel.includes("/locales/"));
    assert.ok(catalogs.length > 0, "the suite has catalogs");
    const entries = catalogs.reduce((sum, rel) => sum + catalogEntries(javaScriptOf(rel)).length, 0);
    t.diagnostic(`${catalogs.length} catalogs, ${entries} entries`);
    const result = checkSites(t, { check: "catalog-placeholders", rule: CATALOG_RULE, sites: catalogs.flatMap(rel => catalogSites(javaScriptOf(rel))) });
    assert.ok(result.ok, result.message);
  });
});
