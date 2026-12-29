import assert from "node:assert/strict";
import { test } from "node:test";
import { taskModule, tasks } from "../../../src/contracts/task.ts";
import { createHistoryView, drawHistory, findNoteTask } from "../../../src/modules/history/view.ts";
import type { Draw, Key } from "../../../src/kernel/index.ts";

test("links a task note in history to its task timeline key and exposes drawHistory", { tags: ["history.task-changes", "history.note-timeline"] }, () => {
  const stay = {
    isOn: (mod: unknown) => mod === taskModule,
    all: (col: unknown) => col === tasks ? [{ key: "task:abc123" as Key, path: "Projects/Delta.md" }] : [],
  } as unknown as Parameters<Draw>[1];

  assert.equal(findNoteTask(stay, "Projects/Delta.md"), "task:abc123");
  assert.equal(findNoteTask(stay, "Projects/Other.md"), null);
  assert.equal(typeof drawHistory, "function");
  assert.equal(typeof createHistoryView(), "function");
});
