import assert from "node:assert/strict";
import { test } from "node:test";
import { WORDS } from "../../../src/modules/history/view-words.ts";
import { findNoteTask, versionColumns } from "../../../src/modules/history/view.ts";
import { diffPassages, restorePassage } from "../../../src/modules/history/place.ts";
import { analyzeProperties, type DisplayRow } from "../../../src/modules/history/rows.ts";

test("the comparison tabs name the reference version without repeating the note", () => {
  assert.deepEqual(WORDS.comparePrevious, ["与上一版对比", "vs previous"]);
  assert.deepEqual(WORDS.compareNow, ["与当前笔记对比", "vs current"]);
});

test("history gives only authors a portrait and leaves the time alone at the end even on a folded row", () => {
  const columns = versionColumns(words => words[1]);
  const primary = { id: "recovery:one", source: "recovery", by: null, path: "Guide.md", message: null, at: "2026-12-29T11:30:00.000Z", isNew: false } as const;
  const row: DisplayRow = { id: primary.id, primary, expanded: false, folded: [primary], foldReason: "same-text", hasNew: false, marks: [] };
  const mark = (one: DisplayRow["primary"]) => {
    const sign = columns.sign!({ ...row, primary: one });
    assert.ok(sign && typeof sign === "object" && "props" in sign);
    return [sign.props.name, sign.props.words];
  };
  assert.deepEqual(mark(primary), ["history", undefined]);
  assert.deepEqual(mark({ ...primary, source: "git" }), ["git-commit", undefined]);
  assert.deepEqual(mark({ ...primary, by: { name: "Ann", email: "" } }), ["Ann", "none"]);
  assert.equal(columns.name(row), "File recovery");
  assert.equal(columns.more!(row), "1 more");
  assert.equal(columns.facts[0]!.end, true);
});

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
