"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const { createSandbox } = require("../../orbit-collab-core/test/load.cjs");

const QUOTE_BEFORE = /[《「“"『]$/u, QUOTE_AFTER = /^[》」”"』]/u;

test("every Notify sentence that names an item keeps {item} in its Chinese text, without quotation marks around it: the item arrives quoted", () => {
  const catalog = require("../../orbit-core/locales/collab/notify");
  const wrong = [];
  for (const [key, value] of Object.entries(catalog)) {
    if (!key.includes("{item}")) continue;
    const at = value.indexOf("{item}");
    if (at < 0 || QUOTE_BEFORE.test(value.slice(0, at)) || QUOTE_AFTER.test(value.slice(at + "{item}".length))) wrong.push(`${key} → ${value}`);
  }
  assert.deepEqual(wrong, []);
});

test("the messages Notify shows from its delivery folder, access rules, providers and Git feed have Chinese texts in its own catalogs", () => {
  const sandbox = createSandbox({ Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {} });
  sandbox.require(path.resolve(__dirname, "../src/plugin.js"));
  const { t, configureI18n } = sandbox.require(path.resolve(__dirname, "../../orbit-core/runtime/i18n.js"));
  configureI18n(() => "zh-CN");
  for (const key of [
    "Notification state could not be loaded. Preserve the files in Orbit Notify's delivery folder; no receipts were reset and no banners will be sent.",
    "Access rules are still loading. Wait a moment and try again.",
    "This item is no longer available.",
    "Identity reported diagnostics during Git analysis; the cursor was kept.",
    "Orbit notifications",
    "Review requested",
    "Pull request",
  ]) assert.notEqual(t(key), key, key);
});

test("the local catalog no longer shadows the widgets' wording of a board size", () => {
  const sandbox = createSandbox({ Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {} });
  sandbox.require(path.resolve(__dirname, "../src/plugin.js"));
  const { t, configureI18n } = sandbox.require(path.resolve(__dirname, "../../orbit-core/runtime/i18n.js"));
  const widgets = require("../../orbit-core/locales/collab/ui-widgets");
  configureI18n(() => "zh-CN");
  assert.equal(t("{columns} × {rows}", { columns: 3, rows: 2 }), widgets["{columns} × {rows}"].replace("{columns}", "3").replace("{rows}", "2"));
});

test("the Access rules loading text reads as Orbit Identity's, so one key has one Chinese text in the suite", () => {
  const notify = require("../../orbit-core/locales/collab/notify"), identity = require("../../orbit-core/locales/collab/identity");
  const key = "Access rules are still loading. Wait a moment and try again.";
  assert.equal(notify[key], identity[key]);
});
