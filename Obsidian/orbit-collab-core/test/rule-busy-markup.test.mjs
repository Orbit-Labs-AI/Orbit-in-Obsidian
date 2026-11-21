import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  COLLAB_PLUGINS,
  checkSites,
  cssOf,
  isKitPath,
  isName,
  isPunct,
  javaScriptOf,
  literalText,
  pluginStylesheets,
  sourceFiles,
} from "./helpers/source-walk.mjs";

const BUSY_RULE = "Only the kit marks a control busy: is-loading, aria-busy and spinner( appear nowhere outside orbit-core/ui/ and its style layers, and a control turns busy through runBusy.";
const BUSY_WORDS = /(?<![\w-])(?:is-loading|aria-busy)(?![\w-])/g;

function busyCodeSites(model) {
  const { tokens } = model;
  const sites = [];
  tokens.forEach((token, index) => {
    const text = literalText(token);
    if (text !== null) {
      for (const match of text.matchAll(BUSY_WORDS)) sites.push({ file: model.rel, line: model.lineOf(index), key: match[0] });
      return;
    }
    if (isName(token, "ariaBusy")) {
      sites.push({ file: model.rel, line: model.lineOf(index), key: "ariaBusy" });
      return;
    }
    if (!isName(token, "spinner") || !isPunct(tokens[index + 1], "(")) return;
    if (isName(tokens[index - 1], "function") || model.functions.some(fn => fn.nameIndex === index)) return;
    sites.push({ file: model.rel, line: model.lineOf(index), key: "spinner(" });
  });
  return sites;
}

function busyStyleSites(sheet) {
  const sites = [];
  sheet.tokens.forEach((token, index) => {
    if (token.type !== "name") return;
    const previous = sheet.tokens[index - 1];
    const marksClass = token.value === "is-loading" && previous?.type === "delim" && previous.value === ".";
    const marksAttribute = token.value === "aria-busy";
    if (marksClass || marksAttribute) sites.push({ file: sheet.rel, line: sheet.lineAt(token.start), key: token.value });
  });
  return sites;
}

describe("busy markup belongs to the kit", () => {
  it("the check finds planted markup in code and styles and ignores comments", () => {
    const code = javaScriptOf("orbit-board/src/planted.js", [
      "button.addClass(\"is-loading\");",
      "button.setAttribute(\"aria-busy\", \"true\");",
      "button.ariaBusy = \"true\";",
      "const icon = kit.spinner(button);",
      "const other = spinner(button);",
      "const note = \"is-loadingish\";",
      "/* is-loading aria-busy spinner( */",
      "function spinner() { return null; }",
    ].join("\n"));
    assert.deepEqual(busyCodeSites(code).map(site => site.key), ["is-loading", "aria-busy", "ariaBusy", "spinner(", "spinner("]);
    const sheet = cssOf("orbit-board/styles/99-planted.css", [
      ".orbit-board-save.is-loading { opacity: .5; }",
      ".orbit-board-row[aria-busy=\"true\"] { cursor: wait; }",
      "/* .is-loading */",
      ".orbit-board-is-loading-note { color: red; }",
    ].join("\n"));
    assert.deepEqual(busyStyleSites(sheet).map(site => site.key), ["is-loading", "aria-busy"]);
  });

  it(BUSY_RULE, t => {
    const code = sourceFiles().filter(rel => !isKitPath(rel)).flatMap(rel => busyCodeSites(javaScriptOf(rel)));
    const styles = COLLAB_PLUGINS.flatMap(plugin => pluginStylesheets(plugin)).flatMap(rel => busyStyleSites(cssOf(rel)));
    const result = checkSites(t, { check: "busy-markup", rule: BUSY_RULE, sites: [...code, ...styles] });
    assert.ok(result.ok, result.message);
  });
});
