import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ACCIDENT_STORES,
  FIXTURE_CLOCK,
  listAvailableStores,
  readExpected,
  readStore,
} from "../old-stores/index.mjs";
import { readTeamStore } from "../old-stores/lib/read-team.mjs";

const TRUNK_OBSIDIAN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function assertExactDefectDelta(name, actual, expected) {
  if (name === "accident-cloud-conflict-copies") {
    const extraTasks = actual.collections.tasks.filter(t => t.oldFile.includes("(Conflict "));
    assert.ok(extraTasks.length >= 1, "dev.23 must duplicate tasks from conflict-copy Markdown");
    const withoutConflictCopy = actual.collections.tasks.filter(t => !t.oldFile.includes("(Conflict "));
    assert.deepEqual(withoutConflictCopy, expected.collections.tasks, "every unaffected task sibling must match expected");
    const conflictWarn = expected.expectedWarnings.find(w => w.path === "Docs/季度方案 (Conflict 2026-09-12).md" && w.kind === "conflict-copy");
    assert.ok(conflictWarn && conflictWarn.uniqueEdit.includes("冲突副本独有补充"), "expectedWarnings must record unique edit recovery");
    assert.deepEqual(
      actual.expectedWarnings,
      expected.expectedWarnings.filter(w => w.kind !== "conflict-copy"),
      "all other warnings must match per file",
    );
    return;
  }

  if (name === "accident-case-unicode-names") {
    const nfdPath = "Docs/cafe\u0301.md";
    const missingNfd = expected.collections.tasks.filter(t => t.oldFile === nfdPath);
    assert.equal(missingNfd.length, 1);
    assert.equal(missingNfd[0].oldId, "6916f661-8fb6-4021-acf8-0ca632f46129");
    assert.equal(actual.collections.tasks.some(t => t.oldFile === nfdPath), false, "dev.23 drops NFD sibling note");
    const unaffectedExpected = expected.collections.tasks.filter(t => t.oldFile !== nfdPath);
    assert.deepEqual(actual.collections.tasks, unaffectedExpected, "every unaffected task sibling including NFC note must match expected");
    assert.deepEqual(actual.expectedWarnings, expected.expectedWarnings);
    return;
  }

  if (name === "accident-pack-deletions-first") {
    const targetId = "90000000-0000-4000-8000-000000000003";
    const actTarget = actual.collections.decisions.find(d => d.oldId === targetId);
    const expTarget = expected.collections.decisions.find(d => d.oldId === targetId);
    assert.ok(actTarget && expTarget);
    assert.equal(actTarget.outcome, null);
    assert.equal(actTarget.phase, "ended");
    assert.equal(actTarget.waiting, "owner");
    assert.equal(actTarget.resolution, "resolved");
    assert.equal(expTarget.resolution, "open");
    assert.ok(Array.isArray(expTarget.missing) && expTarget.missing.length === 1);
    const { resolution: _ar, ...actTargetRest } = actTarget;
    const { resolution: _er, missing: _em, ...expTargetRest } = expTarget;
    assert.deepEqual(actTargetRest, expTargetRest, "decThird must differ only on resolution and missing");
    assert.deepEqual(
      actual.collections.decisions.filter(d => d.oldId !== targetId),
      expected.collections.decisions.filter(d => d.oldId !== targetId),
      "every unaffected decision sibling must match expected",
    );
    assert.deepEqual(
      actual.expectedWarnings,
      expected.expectedWarnings.filter(w => w.kind !== "missing-pack"),
      "journal held-record warning must match per file",
    );
    return;
  }

  if (name === "accident-notice-missing-address") {
    const targetId = "92000000-0000-4000-8000-000000000002";
    const actTarget = actual.collections.messages.find(m => m.oldId === targetId);
    const expTarget = expected.collections.messages.find(m => m.oldId === targetId);
    assert.ok(actTarget && expTarget);
    assert.deepEqual(actTarget.to, ["chenmo"]);
    assert.equal(actTarget.recipientsStatus, "resolved");
    assert.deepEqual(actTarget.unreadBy, ["chenmo"]);
    assert.deepEqual(expTarget.to, []);
    assert.equal(expTarget.recipientsStatus, "open");
    assert.deepEqual(expTarget.unreadBy, []);
    assert.equal(expTarget.notify, false);
    assert.equal(expTarget.wake, false);
    assert.deepEqual(expTarget.missing, ["Collaboration/records/notice-addresses/2026-09/92000000-0000-4000-8000-000000000002.json"]);
    assert.equal(actTarget.text, expTarget.text);
    assert.equal(actTarget.title, expTarget.title);
    assert.deepEqual(
      actual.collections.messages.filter(m => m.oldId !== targetId),
      expected.collections.messages.filter(m => m.oldId !== targetId),
      "unaffected human-addressed baseline notice must match expected identically",
    );
    assert.deepEqual(
      actual.expectedWarnings,
      expected.expectedWarnings.filter(w => w.kind !== "missing-address"),
    );
    return;
  }

  if (name === "accident-mangled-task-page") {
    const intactId = "93000000-0000-4000-8000-000000000001";
    const expIntact = expected.collections.tasks.find(t => t.oldId === intactId);
    assert.ok(expIntact, "expected must preserve the undamaged sibling task on the managed task page");
    assert.equal(actual.collections.tasks.some(t => t.oldId === intactId), false, "dev.23 drops intact sibling when another block is mangled");
    assert.deepEqual(
      actual.collections.tasks,
      expected.collections.tasks.filter(t => t.oldId !== intactId),
      "every unaffected task in other notes must match expected",
    );
    assert.deepEqual(actual.expectedWarnings, expected.expectedWarnings);
    return;
  }

  throw new Error(`Unhandled knownReaderDefects accident case: ${name}`);
}

describe("trunk (dev.23) readers on accident and damage stores", () => {
  const available = new Set(listAvailableStores());

  it("includes every declared accident store with a peopleMustStillSee statement", () => {
    for (const name of ACCIDENT_STORES) {
      assert.ok(available.has(name), `missing accident store: ${name}`);
      const expected = readExpected(name);
      assert.equal(typeof expected.peopleMustStillSee, "string");
      assert.ok(expected.peopleMustStillSee.trim().length > 20, `short peopleMustStillSee on ${name}`);
    }
  });

  for (const name of ACCIDENT_STORES) {
    it(`checks exact trunk (dev.23) reader behavior and per-file warnings on ${name}`, async () => {
      const bundle = readStore(name);
      const expected = readExpected(name);
      const actual = await readTeamStore({
        obsidianRoot: TRUNK_OBSIDIAN_ROOT,
        bundle,
        now: FIXTURE_CLOCK,
        description: expected.description,
        peopleMustStillSee: expected.peopleMustStillSee,
        knownReaderDefects: expected.knownReaderDefects,
      });

      if (!expected.knownReaderDefects.length) {
        assert.deepEqual(actual, expected);
        return;
      }

      const defectCollections = new Set(expected.knownReaderDefects.map(d => d.collection));
      for (const key of Object.keys(expected.collections)) {
        if (!defectCollections.has(key)) {
          assert.deepEqual(actual.collections[key], expected.collections[key], `unaffected collection ${name}.${key} must match expected`);
        }
      }
      assertExactDefectDelta(name, actual, expected);
      assert.deepEqual(actual.readerHealth, expected.readerHealth);
    });
  }
});
