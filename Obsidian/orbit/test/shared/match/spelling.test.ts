import assert from "node:assert/strict";
import { test } from "node:test";
import { createMatchIndex } from "../../../src/shared/match/index.ts";

test("apostrophes and lyu spellings work while pure initials keep the no-bridging contract", () => {
  const index = createMatchIndex([
    { id: "width", name: "正文默认宽度" },
    { id: "xian", name: "西安办公室" },
    { id: "lv", name: "吕律" },
  ]);
  assert.equal(index.search("xi'an")[0]?.entry.id, "xian");
  assert.equal(index.search("lyu")[0]?.entry.id, "lv");
  assert.equal(index.search("lv")[0]?.entry.id, "lv");
  assert.ok(!index.search("zwkd").some(hit => hit.entry.id === "width"), "pure initials bridge no syllables (contract in behavior.test.ts)");
});
