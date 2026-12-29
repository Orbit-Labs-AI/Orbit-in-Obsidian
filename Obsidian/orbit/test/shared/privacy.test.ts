import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileKey, FileRegister, FileState } from "../../src/contracts/document.ts";
import { classifyTarget } from "../../src/shared/privacy.ts";

function fakeRegister(states: Record<string, FileState>, privacy: FileRegister["privacy"]): Pick<FileRegister, "about" | "privacy"> {
  return {
    privacy,
    about: key => states[key] ?? { is: "unknown", key },
  };
}

test("only the register can classify a present page, even when a team has changed its private folder", () => {
  const hereKey = "file:harbour001" as FileKey;
  const deletedKey = "file:deleted001" as FileKey;
  const pendingKey = "file:pending001" as FileKey;
  const unknownKey = "file:unknown001" as FileKey;
  const taskKey = "task:work000001";
  const missingTaskKey = "task:missing001";
  const decisionKey = "decision:dec000001";
  const messageKey = "message:msg000001";
  const existing = new Set<string>([taskKey, decisionKey, messageKey]);
  const hasRecord = (target: string) => existing.has(target);

  let verdict: ReturnType<FileRegister["privacy"]> = "shared";
  const reg = fakeRegister({
    [hereKey]: {
      is: "here",
      key: hereKey,
      path: "Notes/Harbour.md",
      file: { path: "Notes/Harbour.md", bytes: 32, changed: 1000, folder: false },
      keys: [hereKey],
    },
    [deletedKey]: {
      is: "deleted",
      key: deletedKey,
      path: "Notes/Gone.md",
      keys: [deletedKey],
    },
    [pendingKey]: {
      is: "on-its-way",
      key: pendingKey,
      path: "Notes/Pending.md",
      keys: [pendingKey],
    },
  }, path => {
    assert.equal(path, "Notes/Harbour.md");
    return verdict;
  });

  const solo = { kind: "solo" as const };
  const team = { kind: "team" as const };

  assert.equal(classifyTarget(solo, reg, hereKey), "shared");
  assert.equal(classifyTarget(team, reg, hereKey), "shared");
  verdict = "private";
  assert.equal(classifyTarget(team, reg, hereKey), "private");
  assert.equal(classifyTarget(solo, reg, hereKey), "private");
  verdict = "unknown";
  assert.equal(classifyTarget(team, reg, hereKey), "unknown");
  assert.equal(classifyTarget(solo, reg, hereKey), "unknown");
  verdict = "shared";
  assert.equal(classifyTarget(undefined, reg, hereKey), "unknown");
  assert.equal(classifyTarget(solo, undefined, hereKey), "unknown");
  assert.equal(classifyTarget(solo, reg, taskKey), "unknown");
  assert.equal(classifyTarget(solo, reg, unknownKey), "unknown");
  assert.equal(classifyTarget(solo, reg, deletedKey), "unknown");
  assert.equal(classifyTarget(solo, reg, pendingKey), "unknown");

  assert.equal(classifyTarget(solo, reg, taskKey, hasRecord), "shared");
  assert.equal(classifyTarget(solo, undefined, taskKey, hasRecord), "shared");
  assert.equal(classifyTarget(solo, reg, decisionKey, hasRecord), "shared");
  assert.equal(classifyTarget(solo, reg, messageKey, hasRecord), "shared");
  assert.equal(classifyTarget(solo, reg, missingTaskKey, hasRecord), "unknown");
  assert.equal(classifyTarget(team, reg, taskKey, hasRecord), "shared");
  assert.equal(classifyTarget(undefined, reg, taskKey, hasRecord), "unknown");
  assert.equal(classifyTarget(solo, reg, deletedKey, () => true), "unknown");
  assert.equal(classifyTarget(solo, reg, "not-a-key", () => true), "unknown");
});
