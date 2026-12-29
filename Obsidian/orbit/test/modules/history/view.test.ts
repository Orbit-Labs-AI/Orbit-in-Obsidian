import assert from "node:assert/strict";
import { test } from "node:test";
import { findNoteTask } from "../../../src/modules/history/view.ts";
import { diffPassages, restorePassage } from "../../../src/modules/history/place.ts";
import { analyzeProperties } from "../../../src/modules/history/rows.ts";

test("history links a task note by registered file identity, not a task line or another file", { tags: ["history.task-changes"] }, () => {
  const rows = [
    { key: "task:line", home: { file: "file:doc", as: "line", at: "1", words: "Line" } },
    { key: "task:note", home: { file: "file:doc", as: "note", at: "", words: "Title" } },
  ] as const;
  assert.equal(findNoteTask(rows, ["file:alias", "file:doc"]), "task:note");
  assert.equal(findNoteTask(rows, ["file:other"]), null);
});

test("restoring a body passage leaves different hidden properties intact", { tags: ["history.restore"] }, () => {
  const before = "---\nkey: old\n---\nIntro\nEarlier\n";
  const after = "---\nkey: new and longer\n---\nIntro\nCurrent\n";
  const { beforeBody, afterBody } = analyzeProperties(before, after);
  const [passage] = diffPassages(beforeBody, afterBody);
  const { now, then } = restorePassage(passage!, before.length - beforeBody.length, after.length - afterBody.length);
  assert.equal(after.slice(0, now.from) + before.slice(then.from, then.to) + after.slice(now.to), after.replace("Current", "Earlier"));
});
