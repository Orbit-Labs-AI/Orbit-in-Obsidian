import { describe, it } from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const languageEngine = globals => loader.createSandbox({}, { globals }).source("orbit-core/runtime/i18n.js");

function countingCatalog(entries) {
  const reads = { count: 0 };
  const catalog = new Proxy(entries, {
    get(target, key, receiver) { reads.count += 1; return Reflect.get(target, key, receiver); },
    has(target, key) { reads.count += 1; return Reflect.has(target, key); },
    ownKeys(target) { reads.count += 1; return Reflect.ownKeys(target); },
    getOwnPropertyDescriptor(target, key) { reads.count += 1; return Reflect.getOwnPropertyDescriptor(target, key); },
  });
  return { catalog, reads };
}

describe("orbit-core runtime/i18n", () => {
  it("loads zero static catalogs and respects registerCatalogs / configureI18n", () => {
    const { source } = loader.createSandbox({});
    const i18n = source("orbit-core/runtime/i18n.js");
    const personalCommon = source("orbit-core/locales/personal/common.js");
    const collabCommon = source("orbit-core/locales/collab/common.js");
    i18n.resetCatalogs([]);
    i18n.configureI18n({ language: "zh-CN" });
    assert.equal(i18n.hasTranslation("Done"), false);
    assert.equal(i18n.t("Hello {name}", { name: "World" }), "Hello World");

    i18n.registerCatalogs([personalCommon]);
    assert.equal(i18n.hasTranslation("Done"), true);
    assert.equal(i18n.t("Done"), personalCommon.Done);

    i18n.configureI18n({ language: "en", catalogs: [collabCommon] });
    assert.equal(i18n.language(), "en");
    assert.equal(i18n.t("Done"), "Done");

    i18n.configureI18n({ language: "zh-CN" });
  });

  it("a catalog registered as a function is evaluated only when a Chinese lookup needs it, and never for English", () => {
    const engine = languageEngine();
    let evaluations = 0;
    engine.registerCatalogs([{ Open: "打开" }, () => { evaluations += 1; return { Close: "关闭", Open: "后来的打开" }; }]);
    engine.configureI18n({ language: "en" });
    assert.equal(engine.t("Close"), "Close");
    assert.equal(evaluations, 0);
    engine.configureI18n({ language: "zh-CN" });
    assert.equal(engine.t("Open"), "打开");
    assert.equal(evaluations, 0);
    assert.equal(engine.t("Close"), "关闭");
    assert.equal(evaluations, 1);
    assert.equal(engine.t("Not catalogued"), "Not catalogued");
    assert.equal(engine.t("Close"), "关闭");
    assert.equal(engine.hasTranslation("Close"), true);
    assert.equal(evaluations, 1);
  });

  it("the first registration of a key wins, whether its catalog is an object or a function", () => {
    const engine = languageEngine();
    engine.configureI18n({ language: "zh-CN" });
    const shared = { Save: "保存" };
    engine.registerCatalogs([() => shared, { Save: "储存", Cancel: "取消" }, () => shared]);
    assert.equal(engine.t("Save"), "保存");
    assert.equal(engine.t("Cancel"), "取消");
    engine.registerCatalogs([{ Cancel: "放弃", Later: "稍后" }]);
    assert.equal(engine.t("Cancel"), "取消");
    assert.equal(engine.t("Later"), "稍后");
  });

  it("a catalog function that throws counts as an empty catalog and the others still translate", () => {
    const engine = languageEngine();
    engine.configureI18n({ language: "zh-CN" });
    engine.registerCatalogs([() => { throw new Error("not ready"); }, { Retry: "重试" }]);
    assert.equal(engine.t("Retry"), "重试");
    assert.equal(engine.t("Missing"), "Missing");
  });

  it("after the first Chinese lookup, later lookups never scan the registered catalogs again", () => {
    const engine = languageEngine();
    engine.configureI18n({ language: "zh-CN" });
    const { catalog, reads } = countingCatalog({ Open: "打开", Close: "关闭" });
    engine.registerCatalogs([catalog]);
    assert.equal(engine.t("Open"), "打开");
    const afterFirst = reads.count;
    for (let index = 0; index < 100; index++) {
      engine.t("Open");
      engine.t("Close");
      engine.t("Plain text that no catalog holds");
    }
    assert.equal(reads.count, afterFirst);
  });

  it("a placeholder is filled only from the values' own properties, and a missing or undefined value leaves it in place", () => {
    const engine = languageEngine();
    engine.configureI18n({ language: "en" });
    assert.equal(engine.t("Hello {constructor}", {}), "Hello {constructor}");
    assert.equal(engine.t("Due {date}", { date: undefined }), "Due {date}");
    assert.equal(engine.t("{count} of {total}", { count: 0, total: null }), "0 of null");
    assert.equal(engine.t("{a}{a} {b}", { a: "x", b: 2 }), "xx 2");
  });

  it("a template's placeholders are parsed once, however often it is filled", () => {
    let splits = 0;
    const template = "{count} replies on {note}";
    const measured = Object.assign(new String(template), {
      split(...args) { splits++; return template.split(...args); },
    });
    const engine = languageEngine({ String: value => value === template || value === measured ? measured : String(value) });
    engine.configureI18n({ language: "en" });
    for (let index = 0; index < 50; index++) assert.equal(engine.t(template, { count: index, note: "a" }), index + " replies on a");
    assert.equal(splits, 1);
  });

  it("any Chinese tag means Chinese, an empty one means the suite default, and every other tag means English", () => {
    const i18n = languageEngine();
    for (const [tag, expected] of [["zh", "zh-CN"], ["zh-TW", "zh-CN"], ["ZH-cn", "zh-CN"], ["", "zh-CN"], [undefined, "zh-CN"], ["en", "en"], ["en-GB", "en"], ["de", "en"], ["ja", "en"]]) {
      assert.equal(i18n.normalizeLanguage(tag), expected, String(tag));
    }
  });

  it("the shared language resolver takes the member's preference first, then Obsidian's language, and reads Obsidian's only once", t => {
    const host = createObsidian();
    t.after(() => host.dispose());
    const { app } = host;
    const i18n = languageEngine();
    const settings = { language: "en" };
    let configReads = 0;
    app.plugins.plugins["orbit-identity"] = { settings };
    app.vault.getConfig = key => { configReads++; return key === "language" ? "de" : undefined; };
    const resolve = i18n.languageResolver(app, { preferredBy: "orbit-identity" });
    assert.equal(resolve(), "en");
    settings.language = "zh-CN";
    assert.equal(resolve(), "zh-CN");
    const owner = app.plugins.plugins["orbit-identity"];
    owner.api = { preferences: () => ({ language: "en" }) };
    assert.equal(resolve(), "en", "the API takes priority over the earlier settings field");
    delete app.plugins.plugins["orbit-identity"];
    assert.equal(resolve(), "en");
    for (let index = 0; index < 10; index++) resolve();
    assert.equal(configReads, 1);
    app.vault.getConfig = () => "";
    const withoutPreference = i18n.languageResolver(app);
    assert.equal(withoutPreference(), "zh-CN");
  });
});
