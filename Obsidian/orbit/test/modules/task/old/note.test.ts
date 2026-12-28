import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { copyOf, readNote } from "../../../../src/modules/task/old/index.ts";
import { anyNote, old, pageOf, parseYaml, path, scanMarkdown, uuid } from "./old-build.ts";

const { notes, idOfNote }: { readonly idOfNote: string; readonly notes: readonly { readonly text: string; readonly boxes: readonly { readonly line: number }[] }[] } = JSON.parse(readFileSync(process.env.ORBIT_OLD_STORIES ?? new URL("./personal-0.0.12.json", import.meta.url), "utf8"));
const note = "Docs/Plan.md";

test("checkboxes have the ID, state and line that Personal 0.0.12 gives them, except in indented code", () => {
  for (const { text, boxes } of notes) {
    const mine = readNote(note, text, "personal").boxes.map(one => ({ id: one.id ?? one.former, title: one.title, status: one.status, line: one.line })), lines = new Set(mine.map(one => one.line));
    assert.deepEqual(mine, boxes.filter(one => lines.has(one.line) || !/^(?: {4}|\t)/.test(text.split("\n")[one.line]!)), text);
  }
});

test("checkboxes have the ID, state and line that dev.23 gives them", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const text = anyNote(seed), theirs = scanMarkdown(note, text, parseYaml).map((one: any) => ({ id: one.id, title: one.values.title, status: one.values.status, line: one.source.line })).filter((one: any) => one.title !== "Assignment");
    assert.deepEqual(readNote(note, text, "team").boxes.map(one => ({ id: one.id ?? one.former, title: one.title, status: one.status, line: one.line })), theirs, `seed ${seed}\n${text}`);
  }
});

test("a checkbox knows its headings, its block and the box above it", () => {
  const { boxes, tasks, rest } = readNote(note, "# Plan\n\n## Print\n\n- [ ] Buy paper ^paper\n  - [x] thick\n\n# Later\n\n- [ ] Bind\n", "team");
  assert.deepEqual(boxes.map(one => [one.title, one.headings, one.block, one.parent]), [["Buy paper", ["Plan", "Print"], "paper", null], ["thick", ["Plan", "Print"], null, 0], ["Bind", ["Later"], null, null]]);
  assert.ok(boxes[0]!.at.startsWith("/^paper"));
  assert.deepEqual([tasks, rest.length], [[], 1]);
});

test("the task page of dev.20 with one task is read as dev.23 reads it", () => {
  const text = `---\nOwner: "@Maya"\norbit_kind: task\norbit_id: ${uuid(7)}\norbit_status: in-progress\norbit_priority: medium\norbit_due: 2026-09-28\norbit_assignees:\n  - maya\n  - linwei\norbit_labels: [a, "b c"]\norbit_blocked_by:\n  - ${uuid(8)}\norbit_description: |-\n  First\n    second\norbit_archived: false\norbit_rank: 12.5\n---\n# Print\n\n- [ ] Print the map ^orbit-${uuid(7)}\n\nWords below.\n`;
  const [theirs] = scanMarkdown("Collaboration/records/tasks/" + uuid(7) + ".md", text, parseYaml), { tasks: [task], boxes } = readNote("Collaboration/records/tasks/" + uuid(7) + ".md", text, "team");
  for (const name of ["title", "status", "priority", "due", "description", "owner", "permission", "archived", "rank", "labels", "blockedBy"] as const) assert.deepEqual(task![name], theirs.values[name], name);
  assert.deepEqual([task!.id, task!.assignees, boxes, task!.kind], [theirs.id, theirs.assignees, [], "note"]);
});

test("a note that is a task as a whole keeps its ID in both editions", () => {
  const text = "---\norbit_kind: document-task\norbit_status: in-review\norbit_priority: high\norbit_assignees: maya\n---\n@linwei\n\nBody.\n- [ ] step\n";
  const [theirs] = scanMarkdown(note, text, parseYaml, [{ login: "linwei", name: "Lin Wei" }]), { tasks: [team], boxes } = readNote(note, text, "team");
  assert.deepEqual([team!.id, team!.title, team!.status, team!.priority, [...team!.assignees].sort(), team!.kind], [theirs.id, "Plan", "in-review", "high", [...theirs.assignees].sort(), "document"]);
  assert.equal(boxes.length, 1);
  assert.equal(readNote(note, text, "personal").tasks[0]!.id, idOfNote);
});

test("a property that can't be read is named and the task stays", () => {
  const { tasks: [task], remarks } = readNote(note, "---\norbit_kind: document-task\norbit_id: " + uuid(3) + "\norbit_status: {a: b}\norbit_due: soon\norbit_project: Guide\n---\nBody\n", "personal");
  assert.deepEqual([task!.id, task!.status, task!.due, task!.project], [uuid(3), "todo", "", "Guide"]);
  assert.deepEqual(remarks.map(one => [one.is, one.field, one.words]), [["value", "orbit_status", "orbit_status: {a: b}"], ["value", "due", "soon"]]);
});

test("copies that sync programs leave are recognised, and a numbered name only beside its original", () => {
  const here = (one: string) => one === "Docs/Plan.md";
  for (const name of ["Docs/Plan (Conflict 2026-09-12).md", "Docs/Plan (Conflict 2026-09-12 10-00-00).md", "Docs/Plan (Maya's conflicted copy 2026-09-12).md", "Docs/Plan.sync-conflict-20260912-100000-ABCDEFG.md", "Docs/Plan 2.md"]) assert.equal(copyOf(name, here), "Docs/Plan.md", name);
  for (const name of ["Docs/Plan.md", "Docs/Year 2.md", "Docs/Plan (draft).md"]) assert.equal(copyOf(name, here), null, name);
});

test("a task page gives its tasks once, and only the boxes outside them", () => {
  const { tasks, boxes } = readNote(path, pageOf([{ data: old(1), text: "- [ ] inside" }]) + "\n- [ ] outside\n", "team");
  assert.deepEqual([tasks.length, boxes.map(one => one.title)], [1, ["outside"]]);
});
