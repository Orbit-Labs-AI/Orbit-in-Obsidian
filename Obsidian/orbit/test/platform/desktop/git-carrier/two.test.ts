import assert from "node:assert/strict";
import { test } from "node:test";
import { shared } from "./two.ts";

test("a synthetic repository built by the kit fixes signing, hooks and line endings locally", { tags: ["sync"] }, async t => {
  const { folder, at } = await shared(t);
  const { root } = await folder("Ann");
  const local = async (key: string) => (await at(root, "config", "--local", "--get", key)).trim();
  assert.equal(await local("commit.gpgSign"), "false");
  assert.equal(await local("core.autocrlf"), "false");
  assert.equal(await local("core.hooksPath"), ".git/hooks");
});
