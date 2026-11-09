import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

const { sanitizeSettings, DEFAULTS, STRINGS } = loadPlugin(["sanitizeSettings", "DEFAULTS", "STRINGS"]);

const defaults = {
  property: "workspace",
  language: "zh",
  rules: [...DEFAULTS.rules],
  labels: true,
  position: "below",
  moves: "vault",
  showHidden: true,
  hiddenSection: "agent",
  hidden: [],
  history: true,
  author: "",
  archive: "Archive",
  layout: "panes",
  switcher: "",
  memberRoot: "团队",
  newestFirst: true,
  hiddenExtensions: [],
};

test("missing or invalid settings fall back to the defaults", () => {
  const settings = sanitizeSettings(undefined);
  assert.deepEqual(settings, defaults);
  assert.deepEqual(sanitizeSettings({
    property: "  ", rules: "AGENTS.md", labels: "no", position: "left", unknown: 1,
    moves: "cloud", showHidden: "yes", hiddenSection: "left", hidden: ".claude", history: "yes", author: 7,
    layout: "tabs", switcher: ["团队"], memberRoot: "团队/成员", newestFirst: "yes", hiddenExtensions: "json",
  }), settings);
  assert.equal(sanitizeSettings({ layout: "switch" }).layout, "panes", "the single list of the first 0.1.0 builds");
});

test("valid settings are kept, with rule lines trimmed and blank lines dropped", () => {
  const settings = sanitizeSettings({
    property: " audience ", rules: ["  /Specs ", "", 3, "# note"], labels: false, position: "above",
    moves: "device", showHidden: false, hiddenSection: "human",
    hidden: [" .claude ", "", "/.github", null], history: false, author: "  yhyfhgs ",
    layout: "lists", switcher: "团队 = users\r\n\r\n项目 = folder  \n\n", memberRoot: " /Team/ ", newestFirst: false, hiddenExtensions: [" .JSON", "json", "canvas yaml", 3, "../x"],
  });
  assert.deepEqual(settings, {
    property: "audience",
    language: "zh",
    rules: ["/Specs", "# note"],
    labels: false,
    position: "above",
    moves: "device",
    showHidden: false,
    hiddenSection: "human",
    hidden: [".claude", "/.github"],
    history: false,
    author: "yhyfhgs",
    archive: "Archive",
    layout: "lists",
    switcher: "团队 = users\n\n项目 = folder",
    memberRoot: "Team",
    newestFirst: false,
    hiddenExtensions: ["json", "canvas", "yaml"],
  });
});

test("prototype-related property names fall back to the default", () => {
  for (const name of ["__proto__", "constructor", "prototype"]) {
    for (const property of [name, name.toUpperCase(), ` ${name} `, `\t${name.toUpperCase()}\n`]) {
      assert.deepEqual(sanitizeSettings({ property }), defaults, JSON.stringify(property));
    }
  }
});

test("the name in the history is kept short", () => {
  assert.equal(sanitizeSettings({ author: "x".repeat(300) }).author.length, 100);
});

test("the defaults are not shared with the settings they produce", () => {
  const settings = sanitizeSettings(undefined);
  settings.rules.push("/Mine");
  settings.hidden.push(".claude");
  settings.hiddenExtensions.push("json");
  assert.equal(DEFAULTS.hiddenExtensions.includes("json"), false);
  assert.equal(DEFAULTS.rules.includes("/Mine"), false);
  assert.equal(DEFAULTS.hidden.includes(".claude"), false);
});

test("English and Chinese strings have the same keys", () => {
  const keys = (strings) => Object.entries(strings)
    .flatMap(([key, value]) => (typeof value === "object" ? Object.keys(value).map((inner) => `${key}.${inner}`) : [key]))
    .sort();
  assert.deepEqual(keys(STRINGS.zh), keys(STRINGS.en));
});

test("strings that take values are functions in both languages", () => {
  const shape = (strings) => Object.entries(strings).flatMap(([key, value]) => (value && typeof value === "object"
    ? Object.entries(value).map(([inner, item]) => `${key}.${inner}:${typeof item}`)
    : [`${key}:${typeof value}`])).sort();
  assert.deepEqual(shape(STRINGS.zh), shape(STRINGS.en));
});

test("rule drafts retain an absent-file baseline through redraws and further typing", () => {
  const { SplitExplorerSettingTab } = loadPlugin(["SplitExplorerSettingTab"]);
  const tab = new SplitExplorerSettingTab({}, {});
  let onChange;
  const control = () => ({
    setButtonText() { return this; }, setCta() { return this; },
    setDisabled() { return this; }, onClick() { return this; },
  });
  const setting = {
    descEl: { createDiv() {} },
    addTextArea(build) {
      build({ setValue() { return this; }, onChange(callback) { onChange = callback; return this; }, inputEl: {} });
    },
    addButton(build) { build(control()); },
  };
  tab.draftArea(setting, "vault", null, 8);
  onChange("/Draft");
  tab.draftArea(setting, "vault", "/Pulled\n", 8);
  onChange("/Draft\n/More");
  assert.deepEqual(tab.drafts.vault, { before: null, value: "/Draft\n/More" });
});

test("Chinese is the default and explicit English/host-language settings remain available", () => {
  assert.equal(sanitizeSettings({}).language, "zh");
  assert.equal(sanitizeSettings({ language: "en" }).language, "en");
  assert.equal(sanitizeSettings({ language: "auto" }).language, "auto");
  assert.equal(sanitizeSettings({ language: "invalid" }).language, "zh");
  const chinese = loadPlugin(["T", "STRINGS"], { locale: "zh-cn" });
  assert.equal(chinese.T, chinese.STRINGS.zh);
  const english = loadPlugin(["T", "STRINGS"], { locale: "fr" });
  assert.equal(english.T, english.STRINGS.en);
});
