import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileKey, FileRegister, FileState } from "../../src/contracts/document.ts";
import { classifyTarget } from "../../src/shared/privacy.ts";
import { Device, World } from "../kit/world/world.ts";

function fakeRegister(states: Record<string, FileState>, privacy: FileRegister["privacy"]): Pick<FileRegister, "about" | "privacy"> {
  return {
    privacy,
    about: key => states[key] ?? { is: "unknown", key },
  };
}

test("only the register in the caller's view can classify a present page, even when a team has changed its private folder", async t => {
  const device = new Device(new World(56), [], "ada"), { me } = await device.open();
  t.after(() => device.close());
  const hereKey = "file:harbour001" as FileKey;
  const deletedKey = "file:deleted001" as FileKey;
  const pendingKey = "file:pending001" as FileKey;
  const unknownKey = "file:unknown001" as FileKey;
  const taskKey = "task:work000001";
  const missingTaskKey = "task:missing001";
  const decisionKey = "decision:dec000001";
  const messageKey = "message:msg000001";
  const existing = new Set<string>([taskKey, decisionKey, messageKey]);
  const record = (target: string) => existing.has(target) ? { $: { private: false } } : undefined;
  const mine = () => ({ $: { private: true } });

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
  }, (path, eye) => {
    assert.ok(eye === me);
    assert.equal(path, "Notes/Harbour.md");
    return verdict;
  });

  const solo = { kind: "solo" as const };
  const team = { kind: "team" as const };

  assert.equal(classifyTarget(solo, reg, hereKey), "unknown");
  assert.equal(classifyTarget(solo, reg, hereKey, undefined, me), "shared");
  assert.equal(classifyTarget(team, reg, hereKey, undefined, me), "shared");
  verdict = "private";
  assert.equal(classifyTarget(team, reg, hereKey, undefined, me), "private");
  assert.equal(classifyTarget(solo, reg, hereKey, undefined, me), "private");
  verdict = "unknown";
  assert.equal(classifyTarget(team, reg, hereKey, undefined, me), "unknown");
  assert.equal(classifyTarget(solo, reg, hereKey, undefined, me), "unknown");
  verdict = "shared";
  assert.equal(classifyTarget(undefined, reg, hereKey, undefined, me), "unknown");
  assert.equal(classifyTarget(solo, undefined, hereKey, undefined, me), "unknown");
  assert.equal(classifyTarget(solo, reg, taskKey, undefined, me), "unknown");
  assert.equal(classifyTarget(solo, reg, unknownKey, undefined, me), "unknown");
  assert.equal(classifyTarget(solo, reg, deletedKey, undefined, me), "unknown");
  assert.equal(classifyTarget(solo, reg, pendingKey, undefined, me), "unknown");

  for (const workspace of [solo, team]) {
    assert.equal(classifyTarget(workspace, undefined, taskKey, record), "shared");
    assert.equal(classifyTarget(workspace, reg, taskKey, mine), "private");
    assert.equal(classifyTarget(workspace, reg, decisionKey, record), "shared");
    assert.equal(classifyTarget(workspace, reg, messageKey, record), "shared");
    assert.equal(classifyTarget(workspace, reg, missingTaskKey, record), "unknown");
    assert.equal(classifyTarget(workspace, reg, deletedKey, mine), "unknown");
    assert.equal(classifyTarget(workspace, reg, "not-a-key", mine), "unknown");
  }
  assert.equal(classifyTarget(undefined, reg, taskKey, record), "unknown");
});
