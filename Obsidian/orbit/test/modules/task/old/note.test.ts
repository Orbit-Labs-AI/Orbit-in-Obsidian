import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { copyOf, readNote, rosterOf, settle } from "../../../../src/modules/task/old/index.ts";
import { anyNote, busyNote, members, old, pageOf, parseYaml, path, personalNote, scanMarkdown, uuid } from "./old-build.ts";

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

const naming = (...ids: string[]) => readNote(path, pageOf([{ data: old(1, { blockedBy: ids }) }]), "team");
const front = (...rows: string[]) => `---\n${rows.join("\n")}\n---\n`;
const orUnder = (value: unknown) => Array.isArray(value) ? [...value].sort() : value ?? "";

test("a checkbox that becomes a task has the ID, people, rights and signs that dev.23 gives it", () => {
  let count = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const text = busyNote(seed), page = readNote(note, text, "team", undefined, rosterOf(members));
    for (const one of scanMarkdown(note, text, parseYaml, members)) {
      if (one.source.checkbox === null || one.values.title === "Assignment") continue;
      const task = settle([page, naming(one.id)]).tasks.find(({ id }) => id === one.id), theirs = { ...one.values, assignees: one.assignees };
      assert.ok(task, `seed ${seed}: ${one.values.title}\n${text}`);
      for (const field of ["title", "status", "due", "priority", "owner", "permission", "project", "archived", "rank", "labels", "editors", "assignees"] as const) assert.deepEqual(orUnder(task[field]), orUnder(theirs[field]), `seed ${seed}: ${field}\n${text}`);
      count++;
    }
  }
  assert.ok(count > 1_000);
});

test("a whole note has the ID its own edition gave: each reads one property, and an empty one counts as none", () => {
  const document = `orbit_document_id: ${uuid(3)}`, plain = `orbit_id: ${uuid(2)}`;
  for (const rows of [[plain], [document], [plain, document], ['orbit_id: ""'], ['orbit_document_id: ""', plain], ["orbit_document_id: broken"]]) {
    const text = front("orbit_kind: document-task", ...rows) + "Body\n";
    assert.equal(readNote(note, text, "team").tasks[0]!.id, scanMarkdown(note, text, parseYaml)[0].id, rows.join());
    assert.equal(readNote(note, text, "personal").tasks[0]!.id, personalNote(note, text).id, rows.join());
  }
  assert.deepEqual(readNote(note, front("orbit_kind: document-task", "orbit_document_id: broken") + "Body\n", "team").remarks.map(one => [one.is, one.words]), [["value", "broken"]]);
});

test("a note that is a task counts before the checkboxes that carry its name", () => {
  const text = front("orbit_kind: document-task") + "- [ ] Plan\n- [x] Plan\n", [, open, done] = scanMarkdown(note, text, parseYaml), { tasks } = settle([readNote(note, text, "team"), naming(open.id, done.id)]);
  assert.deepEqual([open.id, done.id].map(id => tasks.find(one => one.id === id)!.status), ["todo", "done"]);
});

test("the owner is the one dev.23 reads, and a right that can't be read becomes the narrowest", () => {
  for (const rows of [["Author: yu", "orbit_author: maya"], ["Owner: null", "orbit_author: maya"], ["Owner: agent"], ["orbit_author: maya"], ["Owner: \"@Bea\"", "orbit_owner: maya"]]) {
    const text = front("orbit_kind: document-task", "orbit_permission: owner", ...rows) + "Body\n";
    assert.equal(readNote(note, text, "team").tasks[0]!.owner, scanMarkdown(note, text, parseYaml)[0].values.owner ?? "", rows.join());
  }
  for (const value of ["everybody", "{a: b}"]) { const { tasks: [task], remarks } = readNote(note, front("orbit_kind: document-task", `orbit_permission: ${value}`) + "Body\n", "team"); assert.deepEqual([task!.permission, remarks.length], ["owner", 1]); }
});

test("a name of two words is one person, and without a roster it is nobody and named", () => {
  const text = front("orbit_kind: document-task", "orbit_assignees: Lin Wei", "orbit_permission: participants") + "Body\n", bare = readNote(note, text, "team");
  assert.deepEqual(readNote(note, text, "team", undefined, rosterOf(members)).tasks[0]!.assignees, ["linwei"]);
  assert.deepEqual([bare.tasks[0]!.assignees, bare.remarks.map(one => [one.is, one.field, one.words])], [[], [["link", "assignees", "Lin Wei"]]]);
});

test("a Git conflict around or in the properties gives both sides, and the narrower right of the two", () => {
  const task = (title: string, status: string, right: string) => ["orbit_kind: document-task", `orbit_document_id: ${uuid(5)}`, `orbit_title: ${title}`, `orbit_status: ${status}`, "Owner: maya", `orbit_permission: ${right}`];
  const around = `<<<<<<< HEAD\n${front(...task("Ours", "in-progress", "owner"))}=======\n${front(...task("Theirs", "done", "team"))}>>>>>>> branch\n- [ ] step\n`;
  const within = `---\n<<<<<<< HEAD\n${task("Ours", "in-progress", "owner").join("\n")}\n=======\n${task("Theirs", "done", "team").join("\n")}\n>>>>>>> branch\n---\n- [ ] step\n`;
  for (const text of [around, within]) {
    const page = readNote(note, text, "team"), { tasks, remarks } = settle([page, naming(page.boxes[0]!.former)]);
    assert.deepEqual(page.tasks.map(one => one.title), ["Ours", "Theirs"]);
    assert.deepEqual([tasks.find(one => one.id === uuid(5))!.status, remarks.find(one => one.id === uuid(5) && one.is === "version")!.words!.includes("Theirs")], ["in-progress", true]);
    assert.equal(tasks.find(one => one.kind === "line")!.permission, "owner");
  }
});

test("signs in quotes, comments behind a value and numbers are read as dev.23 reads them", () => {
  const text = front("orbit_kind: document-task", 'orbit_labels: ["bug #1", "v2"] # two', 'orbit_title: "Fix #12: done" # comment', "orbit_project: 2026") + "Body\n", [theirs] = scanMarkdown(note, text, parseYaml), { tasks: [task], project } = readNote(note, text, "team");
  assert.deepEqual([task!.title, task!.labels, task!.project, project], ["Fix #12: done", theirs.values.labels, theirs.values.project, "2026"]);
  assert.equal(readNote(note, front("orbit_kind: document-task", "orbit_title: 2026") + "Body\n", "team").tasks[0]!.title, "2026");
  assert.deepEqual(readNote(note, front("orbit_kind: document-task", 'orbit_links: ["Docs/A.md"]') + "Body\n", "team").remarks.map(one => [one.field, one.words]), [["orbit_links", '["Docs/A.md"]']]);
});
