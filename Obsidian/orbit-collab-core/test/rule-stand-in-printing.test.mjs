import { describe, it } from "node:test";
import assert from "node:assert/strict";
import util from "node:util";

import { SOURCE_ROOTS, checkSites, isMemberName, isName, isPunct, javaScriptOf, listFiles } from "./helpers/source-walk.mjs";
import { PRINTED_LENGTH_LIMIT } from "../../orbit-testkit/print.mjs";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { createEnvironment } from "../../orbit-core/test/helpers/kit-dom.mjs";
import { makeDom } from "../../orbit-core/test/helpers/kit-timeline-diff-dom.mjs";
import { createFakeWindow } from "../../orbit-core/test/kit/dom-stub.mjs";
import { createHost } from "../../orbit-core/test/helpers/runtime-host.mjs";
import { createListenerRegistry, createStubDocument } from "./helpers/stub-dom.mjs";
import { createBundleHost } from "./helpers/bundle-host.mjs";

const PRINTING_RULE = "A stand-in element, document, view, app or host of the tests prints itself in one short line (printsAs of orbit-testkit/print.mjs), because its links lead to the whole document; a test uses the kit's or a shared helper's stand-ins and defines none of its own.";
const TEST_EXTENSIONS = Object.freeze([".js", ".cjs", ".mjs"]);
const ELEMENT_MEMBERS = Object.freeze(["appendChild", "insertBefore"]);
const VIEW_NAMES = new Set(["View", "ItemView", "FileView", "TextFileView", "EditableFileView", "MarkdownView"]);
const HOST_PARTNERS = Object.freeze(["doc", "win"]);
const PRINTER = "printsAs";

const plainName = token => (token.type === "string" ? token.value.replace(/^["'`]|["'`]$/g, "") : token.value);

function membersByBlock({ tokens, partner, enclosing }) {
  const blocks = new Map();
  tokens.forEach((token, index) => {
    const open = enclosing[index];
    if (open < 0 || !isPunct(tokens[open], "{") || !(isName(token) || token.type === "string")) return;
    const [before, after] = [tokens[index - 1], tokens[index + 1]];
    const begins = index - 1 === open || [",", "}", ";"].some(value => isPunct(before, value)) || ["async", "get", "set", "static"].some(value => isName(before, value));
    if (!begins) return;
    const isMethod = isPunct(after, "(") && isPunct(tokens[partner[index + 1] + 1], "{");
    if (!isMethod && ![":", "=", ",", "}"].some(value => isPunct(after, value))) return;
    if (!blocks.has(open)) blocks.set(open, new Set());
    blocks.get(open).add(plainName(token));
  });
  return blocks;
}

function kindOf(members) {
  if (ELEMENT_MEMBERS.some(name => members.has(name))) return "element";
  if (members.has("createElement")) return "document";
  if (members.has("app") && HOST_PARTNERS.some(name => members.has(name))) return "host";
  if (members.has("workspace") && members.has("vault")) return "app";
  return "";
}

function nameBefore(tokens, open) {
  let cursor = open - 1;
  if (isPunct(tokens[cursor], ",") && isName(tokens[cursor - 1]) && isPunct(tokens[cursor - 2], "(") && isName(tokens[cursor - 3], "assign")) return tokens[cursor - 1].value;
  if (!isPunct(tokens[cursor], "=") && !isPunct(tokens[cursor], ":")) return "";
  const parts = [];
  for (cursor -= 1; isName(tokens[cursor]); cursor -= 2) {
    parts.unshift(tokens[cursor].value);
    if (!isPunct(tokens[cursor - 1], ".")) break;
  }
  return parts.join(".");
}

function printedNames({ tokens }) {
  const names = new Set();
  tokens.forEach((token, index) => {
    if (!isName(token, PRINTER) || !isPunct(tokens[index + 1], "(")) return;
    const parts = [];
    for (let cursor = index + 2; isName(tokens[cursor]); cursor += 2) {
      parts.push(tokens[cursor].value);
      if (!isPunct(tokens[cursor + 1], ".")) break;
    }
    const name = parts.filter(part => part !== "prototype").join(".");
    if (name) names.add(name);
  });
  return names;
}

function isParameterPattern({ tokens, partner, enclosing }, open) {
  const paren = enclosing[open];
  if (paren < 0 || !isPunct(tokens[paren], "(")) return false;
  const after = tokens[partner[paren] + 1];
  return isPunct(after, "=>") || (isPunct(after, "{") && !isPunct(tokens[paren - 1], ")"));
}

export function standInSites(model) {
  const { tokens, enclosing, classes } = model;
  const blocks = membersByBlock(model);
  const printed = printedNames(model);
  const classAt = new Map(classes.map(cls => [cls.bodyStart, cls]));
  const classNamed = new Map(classes.map(cls => [cls.name, cls]));
  const classPrints = (cls, seen = new Set()) => {
    if (!cls || seen.has(cls)) return false;
    seen.add(cls);
    return printed.has(cls.name) || classPrints(classNamed.get(cls.superName), seen);
  };
  const insidePrinter = index => {
    for (let open = enclosing[index]; open >= 0; open = enclosing[open]) if (isPunct(tokens[open], "(") && isName(tokens[open - 1], PRINTER)) return true;
    return false;
  };
  const sites = [];
  const add = (open, kind, name, cls = null) => sites.push({ open, kind, name, cls, file: model.rel, line: model.lineOf(open), key: `${kind} ${name || "without a name"}` });

  for (const [open, members] of [...blocks].sort((left, right) => left[0] - right[0])) {
    const cls = classAt.get(open);
    const kind = kindOf(members);
    if (cls) {
      const isView = VIEW_NAMES.has(cls.name) || (!cls.name && VIEW_NAMES.has(nameBefore(tokens, cls.keywordIndex)));
      if ((kind === "element" || kind === "document" || isView) && !classPrints(cls) && !insidePrinter(cls.keywordIndex)) add(open, isView ? "view" : kind, cls.name || nameBefore(tokens, cls.keywordIndex), cls);
      continue;
    }
    if (!kind || ["import", "export", "from"].some(word => isName(tokens[open - 1], word)) || isPunct(tokens[model.partner[open] + 1], "=") || isName(tokens[model.partner[open] + 1], "from")) continue;
    const isBlock = isPunct(tokens[open - 1], ")") || isPunct(tokens[open - 1], ";") || isPunct(tokens[open - 1], "}");
    if (isBlock || isParameterPattern(model, open)) continue;
    const name = nameBefore(tokens, open);
    if (!insidePrinter(open) && !(name && printed.has(name))) add(open, kind, name);
  }
  return sites;
}

export const unprintedStandIns = model => standInSites(model).map(({ file, line, key }) => ({ file, line, key }));

const testFiles = () => [...SOURCE_ROOTS, "orbit-testkit"].flatMap(root => listFiles(`${root}/test`, { extensions: TEST_EXTENSIONS, skipFolders: new Set(["node_modules"]) }));

const printsShort = (name, value) => {
  const text = util.inspect(value);
  assert.ok(!text.includes("\n") && text.length <= PRINTED_LENGTH_LIMIT, `${name} prints ${text.length} characters: ${text.slice(0, 200)}`);
  return text;
};

describe("stand-ins print themselves in one short line", () => {
  it("the check finds elements, documents, views, apps and hosts that do not, and accepts a class, its subclasses and objects that do", () => {
    const planted = javaScriptOf("orbit-board/test/planted.test.cjs", [
      "class Bare { appendChild(child) { return child; } }",
      "class Printed { insertBefore(child) { return child; } }",
      "printsAs(Printed.prototype, describeElement);",
      "class Child extends Printed { appendChild(child) { return child; } }",
      "const app = { workspace: {}, vault: {} };",
      "const shown = { workspace: {}, vault };",
      "printsAs(shown, describeApp);",
      "plugin.app = { workspace, vault: {} };",
      "const inline = printsAs({ workspace: {}, vault: {} }, describeApp);",
      "const doc = { createElement: tag => tag };",
      "const obsidian = { ItemView: class { constructor() { this.app = null; } onOpen() {} } };",
      "const host = { app, win: {} };",
      "const { workspace, vault } = app;",
      "function open({ workspace, vault }) { if (workspace) { vault.on(); } }",
      "class Plugin { onload() {} }",
    ].join("\n"));
    assert.deepEqual(unprintedStandIns(planted).map(site => `${site.line} ${site.key}`), [
      "1 element Bare", "5 app app", "8 app plugin.app", "10 document doc", "11 view ItemView", "12 host host",
    ]);
  });

  it("the shared stand-ins of the packages do, with a document of many elements behind them", () => {
    const documents = {
      "render-dom": renderEnv().doc,
      "kit-dom": createEnvironment().doc,
      "kit-timeline-diff-dom": makeDom().doc,
      "dom-stub": createFakeWindow().document,
      "stub-dom": createStubDocument(createListenerRegistry()),
    };
    for (const [name, doc] of Object.entries(documents)) {
      const list = doc.body.appendChild(doc.createElement("ul"));
      list.className = "rows";
      for (let index = 0; index < 60; index += 1) list.appendChild(doc.createElement("li")).textContent = `Row ${index}`;
      assert.equal(printsShort(`${name}: an element`, list), "<ul.rows \"Row 0\">");
      printsShort(`${name}: its document`, doc);
      printsShort(`${name}: a text`, doc.createTextNode("words"));
      if (doc.defaultView) printsShort(`${name}: its window`, doc.defaultView);
    }
    const host = createHost();
    for (const part of ["app", "win", "doc"]) printsShort(`runtime-host: ${part}`, host[part]);
    printsShort("runtime-host: the host", host);
    printsShort("bundle-host: the host", createBundleHost({ folder: "orbit-notify" }));
  });

  it(PRINTING_RULE, t => {
    const sites = testFiles().flatMap(rel => unprintedStandIns(javaScriptOf(rel)));
    const result = checkSites(t, { check: "stand-in-printing", rule: PRINTING_RULE, sites });
    assert.ok(result.ok, result.message);
  });
});
