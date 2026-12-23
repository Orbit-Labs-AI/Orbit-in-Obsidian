import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { configureI18n, resetCatalogs } = require("../runtime/i18n.js");
const { memberError } = require("../runtime/error-text.js");
const { actionWords, actionError, inActionWords } = require("../ui/action-error.js");

const BUSY = "EBUSY: resource busy or locked, open 'C:\\Users\\bob\\Plan.md'";
const busy = () => Object.assign(new Error(BUSY), { code: "EBUSY", syscall: "open", errno: -4082 });
const host = () => { const records = []; return { app: { orbitDiagnostics: { push: record => records.push(record) } }, records }; };

afterEach(() => { configureI18n({ language: "zh-CN" }); resetCatalogs([]); });

describe("what a view or a notice says about an action that failed", () => {
  it("a refusal keeps its words and leaves no record; a failure of the system gets a plain sentence, and the diagnostics get the cause", () => {
    configureI18n({ language: "en" });
    const { app, records } = host(), said = error => actionError(error, { app }, "notify.action-failed", "open");
    assert.equal(said(memberError("@bob owns this page.")), "@bob owns this page.");
    assert.deepEqual(records, []);
    assert.equal(said(busy()), "This did not work (EBUSY). Orbit's diagnostics hold the details.");
    assert.equal(said(new TypeError("x is undefined")), "This did not work. Orbit's diagnostics hold the details.");
    assert.deepEqual(records.map(({ event, level, data }) => [event, level, data.action, data.error.message]), [
      ["notify.action-failed", "error", "open", BUSY], ["notify.action-failed", "error", "open", "x is undefined"],
    ]);
  });

  it("the plain sentence is there in Chinese for a plugin that registers no other catalog", () => {
    delete require.cache[require.resolve("../ui/action-error.js")];
    require("../ui/action-error.js");
    assert.equal(actionWords(busy()), "没有完成（EBUSY）。详细信息已记入 Orbit 诊断。");
  });

  it("an answer to another plugin says the same, and the plugin that shows it records the cause", async () => {
    configureI18n({ language: "en" });
    const { app, records } = host(), failure = await inActionWords(async () => { throw busy(); }).then(() => null, error => error);
    assert.equal(actionError(failure, { app }, "notify.action-failed", "reply"), "This did not work (EBUSY). Orbit's diagnostics hold the details.");
    assert.deepEqual(records.map(record => record.data.error.message), [BUSY]);
  });
});
