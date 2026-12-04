import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

const { sanitizeSettings, DEFAULTS, matchLinkLine, STRINGS } = loadPlugin(["sanitizeSettings", "DEFAULTS", "matchLinkLine", "STRINGS"]);

test("missing or unknown settings fall back to the defaults", () => {
  assert.deepEqual({ ...sanitizeSettings(undefined) }, { ...DEFAULTS });
  assert.equal(DEFAULTS.language, "zh");
  assert.equal(sanitizeSettings({ language: "en" }).language, "en");
  assert.equal(sanitizeSettings({ language: "auto" }).language, "auto");
  const settings = sanitizeSettings({ unknown: 1, livePreview: "yes", align: "right" });
  assert.equal("unknown" in settings, false);
  assert.equal(settings.livePreview, true);
  assert.equal(settings.align, "left");
});

test("numbers are clamped to their ranges and rounded", () => {
  const settings = sanitizeSettings({ width: 5000, mediaHeight: 10, refreshHours: 2.6, cacheSize: -4 });
  assert.equal(settings.width, 800);
  assert.equal(settings.mediaHeight, 160);
  assert.equal(settings.refreshHours, 3);
  assert.equal(settings.cacheSize, 0);
});

test("valid choices and switches are kept", () => {
  const settings = sanitizeSettings({ scheme: "dark", density: "compact", language: "zh", showMedia: false, namedLinks: true });
  assert.deepEqual([settings.scheme, settings.density, settings.language, settings.showMedia, settings.namedLinks],
    ["dark", "compact", "zh", false, true]);
});

test("named links become cards only when the setting is on", () => {
  const line = "- [A post](https://x.com/a/status/42)";
  assert.equal(matchLinkLine(line, false), null);
  const match = matchLinkLine(line, true);
  assert.deepEqual({ id: match.id, start: match.start, end: match.end }, { id: "42", start: 2, end: line.length });
  assert.equal(matchLinkLine("see [A post](https://x.com/a/status/42)", true), null, "still only alone on a line");
  assert.equal(matchLinkLine("[A post](https://example.com/status/42)", true), null);
});

test("every interface text of Orbit Cards has its Chinese and its English version", () => {
  assert.deepEqual(Object.keys(STRINGS.zh).sort(), Object.keys(STRINGS.en).sort());
  for (const key of Object.keys(STRINGS.en)) assert.equal(typeof STRINGS.zh[key], typeof STRINGS.en[key], key);
});
