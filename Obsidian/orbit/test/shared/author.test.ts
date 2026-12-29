import assert from "node:assert/strict";
import { test } from "node:test";
import { authorOf, sameAuthor, samePerson, writtenAt } from "../../src/shared/author.ts";

test("authorOf returns the known author and never credits an importer in old or blank identities", () => {
  assert.deepEqual(authorOf({ by: { person: "gh-alice" }, device: "d1" }), { person: "gh-alice" });
  assert.deepEqual(authorOf({ by: { person: "gh-alice", agent: { id: "alphaino" } }, device: "d1" }), { person: "gh-alice", agent: { id: "alphaino" } });
  assert.equal(authorOf(null), null);
  assert.equal(authorOf(undefined), null);
  assert.equal(authorOf({ device: null, old: { from: "dev23", place: "t.md", broughtBy: { person: "gh-bob" } } }), null);
  assert.equal(authorOf({ by: { person: "   " }, device: "d1" }), null);
  assert.equal(authorOf({ by: { person: "gh-alice", agent: { id: "  " } }, device: "d1" }), null);
});

test("unknown authors never match any person or another unknown, and writtenAt preserves missing times as null", () => {
  const unknown = { device: null, old: { from: "dev23", place: "t.md", broughtBy: { person: "gh-bob" } } };
  assert.equal(samePerson(unknown, "gh-bob"), false);
  assert.equal(samePerson(unknown, ""), false);
  assert.equal(sameAuthor(unknown, { person: "gh-bob" }), false);
  assert.equal(samePerson({ by: { person: "gh-alice" } }, "gh-alice"), true);
  assert.equal(samePerson({ by: { person: "gh-alice" } }, "gh-bob"), false);
  assert.equal(sameAuthor({ by: { person: "gh-alice", agent: { id: "a1" } } }, { person: "gh-alice", agent: { id: "a1" } }), true);
  assert.equal(sameAuthor({ by: { person: "gh-alice", agent: { id: "a1" } } }, { person: "gh-alice", agent: { id: "a2" } }), false);
  assert.equal(writtenAt(unknown), null);
  assert.equal(writtenAt({ at: "2026-01-01T00:00:00Z" }), "2026-01-01T00:00:00Z");
});
