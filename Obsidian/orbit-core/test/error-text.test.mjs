import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { readableError } = require("../runtime/error-text.js");
const { requestRefusal } = require("../runtime/request-errors.js");
const { configureI18n, resetCatalogs } = require("../runtime/i18n.js");

const system = (code, message) => Object.assign(new Error(message), { errno: -13, syscall: "open", code });
const use = language => configureI18n({ language, catalogs: [{ "Choose a label.": "请选择标签。" }] });

afterEach(() => { configureI18n({ language: "zh-CN" }); resetCatalogs([]); });

describe("orbit-core runtime/error-text: what of an error a member can read", () => {
  it("a message of the catalogs is shown translated, and text that was already translated is shown as it is, also with a code", () => {
    use("zh-CN");
    assert.equal(readableError(new Error("Choose a label.")), "请选择标签。");
    assert.equal(readableError(new Error("发布在“提交”这一步停下。")), "发布在“提交”这一步停下。");
    assert.equal(readableError(requestRefusal("只有维护者可以绑定项目文件夹。", "FORBIDDEN")), "只有维护者可以绑定项目文件夹。");
    assert.equal(readableError("请先连接 GitHub。"), "请先连接 GitHub。");
  });

  it("a system error is never shown, not even when a Chinese path makes it look translated or another error carries its text", () => {
    for (const language of ["zh-CN", "en"]) {
      use(language);
      const message = "EACCES: permission denied, open '/Users/a/市场与增长/projects.json'";
      assert.equal(readableError(system("EACCES", message)), "");
      assert.equal(readableError(new Error(message)), "");
      for (const Kind of [TypeError, ReferenceError, RangeError, SyntaxError]) assert.equal(readableError(new Kind("页面 is not a function")), "");
    }
  });

  it("text without a translation is not shown in a Chinese interface, and is shown in an English one", () => {
    use("zh-CN");
    assert.equal(readableError(new Error("Destination file already exists!")), "");
    use("en");
    assert.equal(readableError(new Error("Destination file already exists!")), "Destination file already exists!");
    assert.equal(readableError(new Error("Choose a label.")), "Choose a label.");
  });

  it("nothing readable gives an empty text", () => {
    for (const nothing of [null, undefined, "", "   ", {}, new Error(""), 42]) assert.equal(readableError(nothing), "");
  });
});
