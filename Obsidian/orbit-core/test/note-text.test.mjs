import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { bare, plain, withoutMark } = createRequire(import.meta.url)("../storage/note-text.js");

test("a note transform sees the text that vault.read returns and only the leading byte order mark is restored", () => {
  for (const mark of ["", "\uFEFF"]) {
    const text = "one\r\ntwo\uFEFF\n";
    assert.equal(bare(mark + text), text);
    assert.equal(withoutMark((current, saved) => {
      assert.deepEqual([current, saved], [text, "saved"]);
      return current.replace("one", "first");
    })(mark + text, "saved"), mark + "first\r\ntwo\uFEFF\n");
  }
  assert.equal(bare("\uFEFF\uFEFFtext"), "\uFEFFtext");
});

test("two texts of a note compare without the byte order mark and without the kind of line ends", () => {
  for (const same of ["one\ntwo\n", "one\r\ntwo\r\n", "\uFEFFone\r\ntwo\n", "one\rtwo\r"]) assert.equal(plain(same), "one\ntwo\n");
  assert.deepEqual([plain(null), plain(undefined)], ["", ""]);
});
