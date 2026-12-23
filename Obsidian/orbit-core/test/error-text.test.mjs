import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { memberError, inWords, readableError } = require("../runtime/error-text.js");
const { requestRefusal } = require("../runtime/request-errors.js");
const { configureI18n, resetCatalogs } = require("../runtime/i18n.js");

const system = (code, message) => Object.assign(new Error(message), { errno: -13, syscall: "open", code });
const use = language => configureI18n({ language, catalogs: [{ "Choose a label.": "请选择标签。", "Only maintainers can bind a project folder.": "只有维护者可以绑定项目文件夹。", "Connect GitHub first.": "请先连接 GitHub。" }] });

afterEach(() => { configureI18n({ language: "zh-CN" }); resetCatalogs([]); });

describe("orbit-core runtime/error-text: what of an error a member can read", () => {
  it("a message of the catalogs is shown translated, and text that was already translated is shown as it is, also with a code", () => {
    use("zh-CN");
    assert.equal(readableError(new Error("Choose a label.")), "请选择标签。");
    assert.equal(readableError(memberError("发布在“提交”这一步停下。")), "发布在“提交”这一步停下。");
    assert.equal(readableError(requestRefusal("只有维护者可以绑定项目文件夹。", "FORBIDDEN")), "只有维护者可以绑定项目文件夹。");
    assert.equal(readableError("请先连接 GitHub。"), "请先连接 GitHub。");
  });

  it("a refusal is written for the member: it is shown translated when the catalogs hold it, and as it is when it names a person or a page", () => {
    for (const [language, known] of [["zh-CN", "请选择标签。"], ["en", "Choose a label."]]) {
      use(language);
      assert.equal(readableError(requestRefusal("Choose a label.", "INVALID_ARGUMENT")), known);
      assert.equal(readableError(requestRefusal("负责人：@bob。", "FORBIDDEN")), "负责人：@bob。");
      assert.equal(readableError(Object.assign(requestRefusal("负责人：@bob。", "FORBIDDEN"), { message: "EIO: /private/a" })), "");
    }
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

  it("an uncatalogued exception is hidden in both languages unless the caller supplies a member message", () => {
    use("zh-CN");
    assert.equal(readableError(new Error("Destination file already exists!")), "");
    use("en");
    assert.equal(readableError(new Error("Destination file already exists!")), "");
    assert.equal(readableError(memberError("Destination file already exists!")), "Destination file already exists!");
    assert.equal(readableError(new Error("Choose a label.")), "Choose a label.");
  });

  it("neither the interface language nor a Chinese folder makes arbitrary error text safe to display", () => {
    for (const locale of ["zh-CN", "en"]) {
      use(locale);
      for (const message of ["Could not parse /private/客户/plan.json", "无法处理 C:\\Users\\reader\\draft.md", "Unexpected server response: internal failure"]) {
        assert.equal(readableError(new Error(message)), "");
      }
    }
  });

  it("what one plugin asks of another fails in words for the member, with its code; only a failure that was not written for one goes along as the cause", async () => {
    use("zh-CN");
    const words = error => readableError(error) || "没有完成。", asked = error => inWords(() => { throw error; }, words).then(() => null, failure => failure);
    const disk = system("EBUSY", "EBUSY: resource busy or locked, open 'C:\\\\bob\\\\Plan.md'"), hidden = memberError("负责人：@bob。", disk);
    const cases = [[new Error("Choose a label."), "请选择标签。", undefined], [requestRefusal("负责人：@bob。", "FORBIDDEN"), "负责人：@bob。", undefined], [disk, "没有完成。", disk], [hidden, "负责人：@bob。", disk]];
    for (const [error, text, cause] of cases) {
      const failure = await asked(error);
      assert.deepEqual([readableError(failure), failure.code, failure.cause === cause], [text, error.code, true]);
    }
    assert.equal(await inWords(async () => 7, words), 7);
  });

  it("nothing readable gives an empty text", () => {
    for (const nothing of [null, undefined, "", "   ", {}, new Error(""), 42]) assert.equal(readableError(nothing), "");
  });
});
