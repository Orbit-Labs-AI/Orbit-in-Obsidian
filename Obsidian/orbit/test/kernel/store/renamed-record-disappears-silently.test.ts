import { test } from "node:test";
import assert from "node:assert/strict";
import { open, renameRecord } from "./adapter.ts";

test("an otherwise intact renamed or conflicted log must be recovered or named for repair", async () => {
  const a = await open(1);
  const { act } = await a.create("only copy");
  const [name, text] = a.file(act!);
  const names = [
    renameRecord(name, " (Conflicted copy phone)"),
    renameRecord(name, "", true),
    renameRecord(name, "-caf\u00e9"),
    renameRecord(name, "-cafe\u0301"),
  ];
  const silent: string[] = [];
  for (const [i, changed] of names.entries()) {
    const reader = await open(10 + i);
    await reader.receive([[changed, text]]);
    const state = await reader.status();
    if (!reader.tasks().length && !state.unread.length && !state.missing.length) silent.push(changed);
  }
  assert.deepEqual(silent, []);
});
