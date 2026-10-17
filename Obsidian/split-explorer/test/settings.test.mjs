import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

const { sanitizeSettings, DEFAULTS, STRINGS } = loadPlugin(["sanitizeSettings", "DEFAULTS", "STRINGS"]);

test("missing or invalid settings fall back to the defaults", () => {
  const settings = sanitizeSettings(undefined);
  assert.deepEqual(settings, { property: "workspace", rules: [...DEFAULTS.rules], labels: true, position: "below" });
  assert.deepEqual(sanitizeSettings({ property: "  ", rules: "AGENTS.md", labels: "no", position: "left", unknown: 1 }), settings);
});

test("valid settings are kept, with rule lines trimmed and blank lines dropped", () => {
  const settings = sanitizeSettings({ property: " audience ", rules: ["  /Specs ", "", 3, "# note"], labels: false, position: "above" });
  assert.deepEqual(settings, { property: "audience", rules: ["/Specs", "# note"], labels: false, position: "above" });
});

test("the defaults are not shared with the settings they produce", () => {
  const settings = sanitizeSettings(undefined);
  settings.rules.push("/Mine");
  assert.equal(DEFAULTS.rules.includes("/Mine"), false);
});

test("English and Chinese strings have the same keys", () => {
  const keys = (strings) => Object.entries(strings)
    .flatMap(([key, value]) => (typeof value === "object" ? Object.keys(value).map((inner) => `${key}.${inner}`) : [key]))
    .sort();
  assert.deepEqual(keys(STRINGS.zh), keys(STRINGS.en));
});

test("the interface follows Obsidian's language", () => {
  const chinese = loadPlugin(["T", "STRINGS"], { locale: "zh-cn" });
  assert.equal(chinese.T, chinese.STRINGS.zh);
  const english = loadPlugin(["T", "STRINGS"], { locale: "fr" });
  assert.equal(english.T, english.STRINGS.en);
});
