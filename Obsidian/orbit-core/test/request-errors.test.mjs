import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { REQUEST_CODES, DETAIL_CODES, requestRefusal, stableCode, requestError } = require("../runtime/request-errors.js");

describe("stable codes of agent requests", () => {
  it("every refusal leaves the request boundary with one of the documented codes, and a plugin's own code stays as the detail", () => {
    const owner = requestError(Object.assign(new Error("Only the owner can end the vote."), { code: "not-owner" }));
    assert.equal(owner.code, "FORBIDDEN");
    assert.equal(owner.detail, "not-owner");
    assert.equal(owner.message, "Only the owner can end the vote.");
    const plain = requestError(new Error("Something broke."));
    assert.equal(plain.code, "FAILED");
    assert.equal(plain.detail, undefined);
    const kept = requestError(Object.assign(new Error("Write the comment's text."), { code: "INVALID_ARGUMENT" }));
    assert.equal(kept.code, "INVALID_ARGUMENT");
    assert.equal(kept.detail, undefined);
    assert.equal(requestError("text").code, "FAILED");
    const frozen = requestError(Object.freeze(Object.assign(new Error("frozen"), { code: "stale" })));
    assert.equal(frozen.code, "CONFLICT");
    assert.equal(frozen.detail, "stale");
  });

  it("maps every detail code to exactly one stable code, and refuses to invent a code", () => {
    const seen = new Map();
    for (const [stable, details] of Object.entries(DETAIL_CODES)) {
      assert.ok(Object.hasOwn(REQUEST_CODES, stable), stable);
      for (const detail of details) {
        assert.ok(!seen.has(detail), detail + " maps twice");
        seen.set(detail, stable);
        assert.equal(stableCode(detail), stable);
      }
    }
    for (const code of Object.keys(REQUEST_CODES)) assert.equal(stableCode(code), code);
    assert.equal(stableCode("made-up"), "");
    assert.equal(requestRefusal("x", "made-up").code, "FAILED");
    assert.equal(requestRefusal("x", "NOT_FOUND").code, "NOT_FOUND");
  });
});
