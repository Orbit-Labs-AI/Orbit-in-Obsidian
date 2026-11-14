import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const i18n = require("../runtime/i18n.js");
const personalCommon = require("../locales/personal/common.js");
const collabCommon = require("../locales/collab/common.js");

describe("orbit-core runtime/i18n", () => {
  it("loads zero static catalogs and respects registerCatalogs / configureI18n", () => {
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
});
