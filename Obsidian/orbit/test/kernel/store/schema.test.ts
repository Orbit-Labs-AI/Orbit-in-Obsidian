import { test } from "node:test";
import assert from "node:assert/strict";
import * as types from "../../../src/kernel/store/schema.ts";

test("schema reports input mistakes without throwing and returns well formed text", { tags: ["ops.validate-parameters"] }, () => {
  const title = types.text(6, { en: "Title", zh: "标题" });
  assert.deepEqual(title.check("\ud800"), { ok: true, value: "\ufffd" });
  assert.equal(title.json.description, "Title");
  assert.equal(title.empty, "");
  const input = types.shape({ title, when: types.maybe(types.day()) });
  assert.equal(input.check({ title: "123" }).ok, true);
  for (const x of [{ title: "123", when: "2026-02-29" }, { title: 1 }, { title: "abc", unknown: true }]) {
    const result = input.check(x);
    assert.ok(!result.ok && result.mistakes[0]?.path);
  }
});

test("only finite JSON within the UTF-8 budget passes, even for a deeply nested input", () => {
  const tiny = types.json(5);
  assert.equal(tiny.check("卷").ok, true);
  assert.equal(tiny.check("卷a").ok, false);
  let deep: unknown = null;
  for (let i = 0; i < 10_000; i++) deep = [deep];
  for (const bad of [deep, NaN, undefined, 2n, { extra: undefined }]) assert.equal(tiny.check(bad).ok, false);
});

test("a record member has one key and the declared bounds apply to every kind", () => {
  const member = types.shape({ key: types.key("task"), title: types.text(10) });
  const list = types.each(member, 2, row => row.key);
  assert.ok(list.check([{ key: "task:2", title: "b" }, { key: "task:1", title: "a" }]).ok);
  assert.ok(!list.check([{ key: "task:1", title: "a" }, { key: "task:1", title: "b" }]).ok);
  assert.ok(!types.named(types.flag(), 1, types.text(3)).check({ ann: true, ben: true }).ok);
  assert.ok(!types.named(types.flag(), 1, types.text(3)).check({ alex: true }).ok);
  assert.ok(types.either(types.whole(0, 5), types.orNull(types.one(["a", "b"]))).check(null).ok);
  assert.ok(!types.number(0, 5).check(Infinity).ok);
  assert.ok(types.moment().check("2026-01-01T00:00:00.000Z").ok);
});
