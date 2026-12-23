"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { notifyHost } = require("./helpers/notify.cjs");

const QUOTE_BEFORE = /[《「“"『]$/u, QUOTE_AFTER = /^[》」”"』]/u;
const SRC = path.resolve(__dirname, "../src");
const sources = () => fs.readdirSync(SRC).filter(name => name.endsWith(".js")).map(name => [name, fs.readFileSync(path.join(SRC, name), "utf8")]);

function wording(t, language, options) {
  const { source } = notifyHost(t, options);
  source("orbit-notify/src/plugin.js");
  const i18n = source("orbit-core/runtime/i18n.js");
  i18n.configureI18n(() => language);
  return i18n;
}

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

test("the messages Notify shows from its delivery folder, access rules, providers and Git feed have Chinese texts in its own catalogs", context => {
  const { t } = wording(context, "zh-CN");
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

test("the local catalog no longer shadows the widgets' wording of a board size", context => {
  const { t } = wording(context, "zh-CN");
  const widgets = require("../../orbit-core/locales/collab/ui-widgets");
  assert.equal(t("{columns} × {rows}", { columns: 3, rows: 2 }), widgets["{columns} × {rows}"].replace("{columns}", "3").replace("{rows}", "2"));
});

test("the Access rules loading text reads as Orbit Identity's, so one key has one Chinese text in the suite", () => {
  const notify = require("../../orbit-core/locales/collab/notify"), identity = require("../../orbit-core/locales/collab/identity");
  const key = "Access rules are still loading. Wait a moment and try again.";
  assert.equal(notify[key], identity[key]);
});

test("every text that Notify's code names has a translation, and the texts of the statistics board come along", context => {
  const { t, hasTranslation, configureI18n } = wording(context, "en");
  const missing = [];
  for (const [name, code] of sources()) {
    const keys = [...[...code.matchAll(/\bt\(\s*("(?:[^"\\]|\\.)*")/g)].map(match => JSON.parse(match[1])), ...[...code.matchAll(/\bt\(\s*'((?:[^\\']|\\.)*)'/g)].map(match => match[1])];
    for (const key of keys) if (!hasTranslation(key)) missing.push(name + ": " + key);
  }
  assert.deepEqual(missing, []);
  configureI18n(() => "zh-CN");
  assert.equal(t("Start voting"), "开始投票");
  assert.equal(t("No widgets on the board."), "面板上没有组件。");
  assert.equal(t("{columns} × {rows}", { columns: 3, rows: 2 }), "3 列 × 2 行");
});

test("Notify speaks the language chosen in Orbit Identity, and Obsidian's own without that choice", context => {
  const { languageResolver } = wording(context, "en", { obsidian: { getLanguage: () => "en" } });
  const languageOf = app => languageResolver(app, { preferredBy: "orbit-identity" })();
  assert.equal(languageOf({}), "en");
  assert.equal(languageOf({ plugins: { plugins: { "orbit-identity": { settings: { language: "zh-CN" } } } } }), "zh-CN");
});

test("Notify requires the modules it uses, never the collected core or i18n module of orbit-collab-core", () => {
  assert.deepEqual(sources().filter(([, code]) => /orbit-collab-core\/(?:core|i18n)\b/.test(code)).map(([name]) => name), []);
});
