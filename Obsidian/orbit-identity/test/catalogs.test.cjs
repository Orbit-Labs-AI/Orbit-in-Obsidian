"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { OBSIDIAN_ROOT, createSandbox } = require("../../orbit-testkit/loader.cjs");

const CATALOGS = [
  "shared/common",
  ...["common", "identity", "storage", "properties", "reviews", "notify", "changes", "store", "board-panels", "board-posts", "decisions", "discussion", "ui-dialogs", "lifecycle"].map(name => "collab/" + name),
];
const PLUGIN = "orbit-identity/src";
const SOURCES = [
  ...["people", "identity-extension", "member-folders", "review"].map(name => "orbit-collab-core/" + name + ".js"),
  ...fs.readdirSync(path.join(OBSIDIAN_ROOT, PLUGIN)).filter(name => name.endsWith(".js")).map(name => PLUGIN + "/" + name),
];
const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test("Identity catalogs cover all literal t calls and preserve interpolation variables", () => {
  const { source } = createSandbox({}), catalogOf = name => source("orbit-core/locales/" + name + ".js");
  const known = Object.assign({}, ...CATALOGS.map(catalogOf));
  for (const file of SOURCES) {
    const calls = fs.readFileSync(path.join(OBSIDIAN_ROOT, file), "utf8").matchAll(/\bt\(("(?:[^"\\]|\\.)*")/g);
    for (const [, literal] of calls) assert.ok(Object.hasOwn(known, JSON.parse(literal)), file + ": " + literal);
  }
  for (const [text, translation] of Object.entries(catalogOf("collab/identity"))) {
    assert.deepEqual(placeholders(translation), placeholders(text), text);
    assert.ok(translation.length > 0, text);
  }
});
