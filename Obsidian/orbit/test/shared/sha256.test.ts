import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { sha256, sha256Url } from "../../src/shared/sha256.ts";

test("pure-TS sha256 matches node:crypto across empty, boundary, CJK, surrogate, and long inputs", () => {
  const samples = [
    "",
    "a",
    "abc",
    "a".repeat(55),
    "a".repeat(56),
    "a".repeat(63),
    "a".repeat(64),
    "a".repeat(128),
    "黑腹滨鹬在崇明东滩平均停留 9 天。",
    "Harbour 🛟 fee 40 crowns 🛟 end",
    "x".repeat(9_999) + "🛟",
  ];
  for (const sample of samples) {
    assert.equal(sha256(sample), createHash("sha256").update(sample, "utf8").digest("hex"));
  }
});

test("the digest is SHA-256 for every length around a block, for Chinese, emoji and half a surrogate", () => {
  for (const sign of ["a", "字", "😀", "\ud800"]) for (let length = 0; length < 200; length++) {
    const text = sign.repeat(length);
    assert.equal(sha256Url(text), createHash("sha256").update(text).digest("base64url"));
  }
});
