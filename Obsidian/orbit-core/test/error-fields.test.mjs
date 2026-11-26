import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  ERROR_NAME_MAX_CHARS,
  ERROR_CODE_MAX_CHARS,
  ERROR_MESSAGE_MAX_CHARS,
  ERROR_STACK_MAX_CHARS,
  errorFields,
} = require("../runtime/error-fields.js");

describe("orbit-core runtime/error-fields", () => {
  it("an error is reported by its name, message, code and stack, each cut to its limit, and anything else by its text", () => {
    const error = Object.assign(new TypeError("m".repeat(ERROR_MESSAGE_MAX_CHARS + 5)), { code: "c".repeat(ERROR_CODE_MAX_CHARS + 5), stack: "s".repeat(ERROR_STACK_MAX_CHARS + 5) });
    const fields = errorFields(error);
    assert.equal(fields.name, "TypeError");
    assert.equal(fields.message.length, ERROR_MESSAGE_MAX_CHARS);
    assert.equal(fields.code.length, ERROR_CODE_MAX_CHARS);
    assert.equal(fields.stack.length, ERROR_STACK_MAX_CHARS);
    assert.ok(fields.message.endsWith("…"));
    assert.equal(errorFields({ name: "n".repeat(ERROR_NAME_MAX_CHARS + 1) }).name.length, ERROR_NAME_MAX_CHARS);
    assert.deepEqual(errorFields("plain failure"), { message: "plain failure" });
    assert.deepEqual(errorFields(null), { message: "null" });
  });

  it("diagnostics and frame timing report errors with this one function, so a bundle that times frames needs no diagnostics module", () => {
    const failure = Object.assign(new Error("disk gone"), { code: "ENOENT" });
    assert.deepEqual(require("../runtime/diagnostics.js").errorFields(failure), errorFields(failure));
    const { reportUncaught } = require("../runtime/frame.js");
    const pushed = [];
    reportUncaught({ app: { orbitDiagnostics: { push: record => pushed.push(record) } } }, new RangeError("frame failed"), "frame.failed", { phase: "write" });
    assert.deepEqual(pushed.map(record => [record.event, record.data.phase, record.data.error.name, record.data.error.message]), [["frame.failed", "write", "RangeError", "frame failed"]]);
  });
});
