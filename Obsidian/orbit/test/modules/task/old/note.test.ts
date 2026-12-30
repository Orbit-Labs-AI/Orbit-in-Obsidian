import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { copyOf, readNote, rosterOf, settle } from "../../../../src/modules/task/old/index.ts";
import { anyNote, busyNote, foreignProperties, members, old, pageOf, parseYaml, path, personalNote, scanMarkdown, uuid } from "./old-build.ts";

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

test("orbit_cycle, orbit_parent_id, orbit_related_note and orbit_decision are read as dev.23 reads them", () => {
  const path = "Collaboration/records/tasks/" + uuid(20) + ".md";
  const text = `---\nOwner: "@Maya"\norbit_kind: task\norbit_id: ${uuid(20)}\norbit_cycle: weekly\norbit_parent_id: ${uuid(21)}\norbit_related_note: Docs/Plan.md\norbit_decision: ${uuid(22)}\n---\n# Print\n\n- [ ] Print the map ^orbit-${uuid(20)}\n`;
  const [theirs] = scanMarkdown(path, text, parseYaml), { tasks: [task], boxes, remarks } = readNote(path, text, "team");
  for (const name of ["cycle", "parentId", "note", "decisionId"] as const) assert.deepEqual(task![name], theirs.values[name], name);
  assert.deepEqual([boxes, remarks], [[], []]);
});

test("a note that is a task as a whole keeps its ID in both editions", () => {
  const text = "---\norbit_kind: document-task\norbit_status: in-review\norbit_priority: high\norbit_assignees: maya\n---\n@linwei\n\nBody.\n- [ ] step\n";
  const [theirs] = scanMarkdown(note, text, parseYaml, [{ login: "linwei", name: "Lin Wei" }]), { tasks: [team], boxes } = readNote(note, text, "team");
  assert.deepEqual([team!.id, team!.title, team!.status, team!.priority, [...team!.assignees].sort(), team!.kind], [theirs.id, "Plan", "in-review", "high", [...theirs.assignees].sort(), "document"]);
  assert.equal(boxes.length, 1);
  assert.equal(readNote(note, text, "personal").tasks[0]!.id, idOfNote);
});

test("a bad value in a plain property is named and the task stays", () => {
  const { tasks: [task], remarks } = readNote(note, front("orbit_kind: document-task", "orbit_id: " + uuid(3), "orbit_due: soon", "orbit_project: Guide") + "Body\n", "personal");
  assert.deepEqual([task!.id, task!.due, task!.project], [uuid(3), "", "Guide"]);
  assert.deepEqual(remarks.map(one => [one.is, one.field, one.words]), [["value", "due", "soon"]]);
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

test("the owner is the one dev.23 reads", () => {
  for (const rows of [["Author: yu", "orbit_author: maya"], ["Owner: null", "orbit_author: maya"], ["Owner: agent"], ["orbit_author: maya"], ["Owner: \"@Bea\"", "orbit_owner: maya"]]) {
    const text = front("orbit_kind: document-task", "orbit_permission: owner", ...rows) + "Body\n";
    assert.equal(readNote(note, text, "team").tasks[0]!.owner, scanMarkdown(note, text, parseYaml)[0].values.owner ?? "", rows.join());
  }
});

test("a name of two words is one person, and without a roster it is nobody and named", () => {
  const text = front("orbit_kind: document-task", "orbit_assignees: Lin Wei", "orbit_permission: participants") + "Body\n", bare = readNote(note, text, "team");
  assert.deepEqual(readNote(note, text, "team", undefined, rosterOf(members)).tasks[0]!.assignees, ["linwei"]);
  assert.deepEqual([bare.tasks[0]!.assignees, bare.remarks.map(one => [one.is, one.field, one.words])], [[], [["link", "assignees", "Lin Wei"]]]);
});

function withheld(text: string, edition: "team" | "personal" = "team") {
  const page = readNote(note, text, edition, undefined, rosterOf(members));
  assert.deepEqual([page.tasks.length, page.boxes.length, page.project], [0, 0, ""], text);
  assert.deepEqual(page.remarks.map(r => [r.is, r.path, r.line, r.endLine, r.words]), [["damaged", note, 0, text.trimEnd().split("\n").length - 1, text]], text);
  assert.deepEqual(settle([page, naming(uuid(8))]).tasks.map(one => one.id), [uuid(1)]);
}

test("an unsupported Orbit property or an ambiguous top-level name withholds the task and every linked checkbox with the original words", () => {
  const task = ["orbit_kind: document-task", `orbit_document_id: ${uuid(5)}`, "orbit_project: Guide"];
  for (const prop of [
    "<<: *defaults", '" << ": {Owner: maya}', "unreadable line", "'no end: value", "not a name # comment: text", "extra: x\n- not a name",
    "Owner: maya\n' owner ': bea", "orbit_permission: owner\nORBIT_PERMISSION: team", "Owner:\n  maya", "Owner: maya\n  # keep", "Owner: !!str maya", "Owner: &o maya", "Owner: *o",
    "{Owner: maya, orbit_permission: owner}", "? orbit_permission\n: owner", "orbit_status: {a: b}", "orbit_extra: a: b", "orbit_extra:\n  nested: value",
    "orbit_labels: [one, *o]", "orbit_labels: [a, {b: c}]", "orbit_labels: [unclosed",
    "orbit_labels:\n  - !name maya", "orbit_labels:\n\t- maya", "orbit_labels:\n-\n-bad", "orbit_labels:\n  - \t!!str maya", "Owner:\t!!str maya", "Owner: \t&o maya", "\torbit_permission: owner", "orbit_labels: [a, 'b]", "Owner: 'maya' extra", "Owner: \"maya",
    "orbit_status: todo\norbit_status: done", "orbit_description: Secret\norbit_description: Overwritten", "orbit_kind: task",
    "orbit_title: One\n'orbit_title' : Two", "Owner: maya\n\"Owner\" : bea", "extra: a\nextra: a", "orbit_editors: [bea]\norbit_editors: [yu]",
    "orbit_permission: owner\norbit_permission : team", 'orbit_assignees: [bea]\n"orbit_assignees": [yu]', "orbit_title: >\n  Words\n bad indentation",
  ]) {
    const text = front(...task, prop) + `- [ ] Draft ^orbit-${uuid(8)}\n`;
    withheld(text);
    withheld(text, "personal");
  }
  withheld(`---\nOwner: maya\norbit_permission: owner\n- [ ] Draft ^orbit-${uuid(8)}\n`);
});

test("properties of other plugins leave the same checkbox as dev.23", () => {
  for (const prop of foreignProperties) {
    const text = front(prop) + `# Plan\n- [ ] Draft ^orbit-${uuid(8)}\n`;
    const [theirs] = scanMarkdown(note, text, parseYaml);
    for (const edition of ["team", "personal"] as const) {
      const page = readNote(note, text, edition);
      assert.deepEqual(page.boxes.map(box => [box.id, box.line, box.title]), [[theirs.id, theirs.source.line, theirs.values.title]], prop);
      assert.deepEqual(page.remarks, [], prop);
    }
  }
});

test("duplicate foreign names and tab indentation still fail while comments on scalar properties are safe", () => {
  for (const [prop, error] of [["tags: a\ntags: b", /Map keys must be unique/], ["tags: a\n' tags ': b\n'tags': c", /Map keys must be unique/], ["tags:\n\t- a", /Tabs are not allowed/], ["status: open # check", null]] as const) {
    const text = front(prop) + `# Plan\n- [ ] Draft ^orbit-${uuid(8)}\n`;
    if (error) assert.throws(() => scanMarkdown(note, text, parseYaml), error);
    else {
      assert.equal(readNote(note, text, "team").boxes[0]?.id, uuid(8));
      continue;
    }
    withheld(text);
    withheld(text, "personal");
  }
});

test("only first-column names set rights, before or after opaque values", () => {
  for (const prop of ["banner:\n  Owner: bea\n  orbit_permission: team", "summary: |\n  Owner: bea\n  orbit_permission: team", "'a:b': {Owner: bea, orbit_permission: team}", 'info: "Owner: bea\n  orbit_permission: team"']) {
    for (const fields of [[prop, "Owner: maya", "orbit_permission: owner"], ["Owner: maya", "orbit_permission: owner", prop], ["Owner: maya", prop, "orbit_permission: owner"]]) {
      const text = front(...fields) + `- [ ] Draft ^orbit-${uuid(8)}\n`;
      const [theirs] = scanMarkdown(note, text, parseYaml), page = readNote(note, text, "team");
      assert.deepEqual(page.boxes.map(box => [box.task.given.owner, box.task.given.permission]), [[theirs.values.owner, theirs.values.permission]], text);
    }
    const commented = front(prop, "orbit_permission: owner # keep", 'orbit_title: "fix" # comment') + `- [ ] Draft ^orbit-${uuid(8)}\n`;
    assert.equal(readNote(note, commented, "team").boxes[0]?.task.given.permission, "owner");
  }
  for (const name of ["Owner", "Author", "Participants", "type", "status", "excalidraw-plugin", "orbit_future"]) {
    withheld(front("banner: x", '"' + name.toUpperCase() + '" : {a: b}') + "- [ ] Draft\n");
  }
});

test("rights must agree across a Git conflict inside or around a note and its checkboxes", () => {
  const task = ["orbit_kind: document-task", `orbit_document_id: ${uuid(5)}`], body = `- [ ] Draft ^orbit-${uuid(8)}\n`;
  for (const [a, b] of [["Owner: maya", "Owner: bea"], ["orbit_permission: owner", "orbit_permission: team"], ["orbit_editors: [bea]", "orbit_editors: [yu]"], ["orbit_assignees: [bea]", "orbit_assignees: [yu]"], ["Owner: maya", "Owner: !!str maya"]] as const) {
    withheld(front(...task, "<<<<<<< ours", a, "=======", b, ">>>>>>> theirs") + body);
    withheld(`<<<<<<< ours\n${front(...task, a)}=======\n${front(...task, b)}>>>>>>> theirs\n${body}`);
  }
  for (const owner of [[], ["Owner: maya"]]) {
    const head = front(...owner, "orbit_permission: participants");
    withheld(head + `<<<<<<< ours\n# @bea\n=======\n# @yu\n>>>>>>> theirs\n${body}`);
    withheld(head + `<<<<<<< ours\n# @bea\n${body}=======\n# @yu\n${body.replace("Draft", "Send")}>>>>>>> theirs\n`);
  }
});

test("a task in a marked region is not imported from conflicting permission records", () => {
  const ours = pageOf([{ data: old(8, { permission: "owner" }) }]);
  const theirs = pageOf([{ data: old(8, { permission: "team" }) }]);
  withheld(`<<<<<<< ours\n${ours}=======\n${theirs}>>>>>>> theirs\n`);
  withheld(ours.replace("Owner: linwei", "Owner: *someone"));
});

test("a Git conflict with the same rights still offers both versions", () => {
  const text = front("orbit_kind: document-task", `orbit_document_id: ${uuid(5)}`, "Owner: maya", "orbit_permission: owner", "<<<<<<< ours", "orbit_title: Ours", "orbit_status: in-progress", "=======", "orbit_title: Theirs", "orbit_status: done", ">>>>>>> theirs") + "- [ ] step\n";
  const page = readNote(note, text, "team"), { tasks, remarks } = settle([page, naming(page.boxes[0]!.former)]);
  assert.deepEqual(page.tasks.map(one => one.title), ["Ours", "Theirs"]);
  assert.deepEqual([tasks.find(one => one.id === uuid(5))!.status, remarks.find(one => one.id === uuid(5) && one.is === "version")!.words!.includes("Theirs")], ["in-progress", true]);
  assert.deepEqual([...page.tasks, tasks.find(one => one.kind === "line")!].map(one => one.permission), ["owner", "owner", "owner"]);
});

test("quoted and padded names preserve permission on a linked line", () => {
  for (const prop of ['"orbit_permission": owner', '"orbit_permission":owner', "'orbit_permission': owner", "orbit_permission : owner"]) {
    const text = front("Owner: maya", prop) + `- [ ] Draft ^orbit-${uuid(8)}\n`;
    assert.equal(settle([readNote(note, text, "team"), naming(uuid(8))]).tasks.find(one => one.id === uuid(8))?.permission, "owner", prop);
  }
  for (const value of ["null", "[team]", "everybody"]) withheld(front("Owner: maya", `orbit_permission: ${value}`) + `- [ ] Draft ^orbit-${uuid(8)}\n`);
});

test("a conflicting duplicate identity leaves the good copy and the open reference alone", () => {
  for (const edition of ["team", "personal"] as const) {
    const key = edition === "team" ? "orbit_document_id" : "orbit_id", copy = "Docs/Plan (Conflict 2026-09-02).md";
    const rows = ["orbit_kind: document-task", `${key}: ${uuid(5)}`], text = front(...rows, `"${key}" : ${uuid(6)}`, "orbit_status: done") + "Words\n";
    const good = readNote(note, front(...rows, "orbit_status: todo"), edition), bad = readNote(copy, text, edition);
    const { tasks } = settle([good, bad, naming(uuid(6))]);
    assert.deepEqual(tasks.map(one => [one.id, one.status, one.blockedBy]), [[uuid(1), "todo", [uuid(6)]], [uuid(5), "todo", []]]);
    assert.ok(bad.remarks.some(one => one.is === "damaged" && one.path === copy && one.words === text));
  }
});

test("a duplicate ID withholds even a sibling checkbox on the same page", () => {
  withheld(front("orbit_kind: task", `orbit_id: ${uuid(5)}`, `orbit_id: ${uuid(6)}`) + `- [x] Draft ^orbit-${uuid(6)}\n- [ ] Check ^orbit-${uuid(7)}\n`);
});

test("quoted words, lists, folded titles and numbers are read as dev.23 reads them", () => {
  for (const title of [`"修复 #12: 🚀"`, "'小林''s 🚀'", ">-\n  地图\n  和指南 🚀"]) {
    const text = front("orbit_kind: document-task", 'orbit_labels: ["bug #1", "v2, v3", 中文]', `orbit_title: ${title}`, "orbit_project: 2026", "orbit_editors:\n  - maya\n  - 'bea'") + "Body\n";
    const [theirs] = scanMarkdown(note, text, parseYaml), { tasks: [task], project, remarks } = readNote(note, text, "team");
    assert.deepEqual([task!.title, task!.labels, task!.project, task!.editors, project, remarks], [theirs.values.title, theirs.values.labels, theirs.values.project, theirs.values.editors, "2026", []]);
  }
  assert.equal(readNote(note, front("orbit_kind: document-task", "orbit_title: 2026") + "Body\n", "team").tasks[0]!.title, "2026");
  assert.deepEqual(readNote(note, front("orbit_kind: document-task", 'orbit_links: ["Docs/A.md"]') + "Body\n", "team").remarks.map(one => [one.field, one.words]), [["orbit_links", '["Docs/A.md"]']]);
});
