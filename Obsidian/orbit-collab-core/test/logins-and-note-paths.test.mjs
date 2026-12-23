import { test } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";

const { source } = loader.createSandbox({});
const { loginFromEmail } = source("orbit-core/collab/journal.js"), { validLogin, safeNotePath } = source("orbit-core/collab/core-constants.js");
const { parseDecisionBlock } = source("orbit-core/collab/decisions-tally.js");

test("only a GitHub noreply address names a member, never a display name or another mail address", () => {
  assert.equal(loginFromEmail("123+Alice@users.noreply.github.com\n"), "alice");
  assert.equal(loginFromEmail("alice@users.noreply.github.com"), "alice");
  for (const value of ["alice@example.com", "Alice <alice@users.noreply.github.com>", "-a@users.noreply.github.com", "a--b@users.noreply.github.com", "", null]) assert.equal(loginFromEmail(value), null);
  assert.equal(validLogin("alice-bob"), true);
  assert.equal(validLogin("Alice"), false);
});

test("path and block validation rejects traversal, hidden/private/archive and extra fields", () => {
  assert.equal(safeNotePath("项目/Idea.md"), true);
  for (const path of ["../Idea.md", "/Idea.md", "C:/Idea.md", "private/foo.md", "Archive/foo.md", "私有/foo.md", ".secret/foo.md", "A/../B.md", "a\\b.md", "note.md#x", "a//b.md", " a.md"]) assert.equal(safeNotePath(path), false, path);
  const id = "4e8f2130-d8fc-47ae-838a-1e17db5987aa";
  assert.deepEqual(parseDecisionBlock(JSON.stringify({ id })), { id });
  for (const block of [JSON.stringify({ id, title: "untrusted" }), "{}", '{"id":"../../a"}', "<script>", "x".repeat(1025)]) assert.throws(() => parseDecisionBlock(block));
});
