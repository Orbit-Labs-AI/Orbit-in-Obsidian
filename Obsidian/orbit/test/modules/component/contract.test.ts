import assert from "node:assert/strict";
import { test } from "node:test";
import { addRow, addRowAct, blockDrafts, blockLimits, checkBlocks, dropDraft, getBlock, keepDraft, noteAct } from "../../../src/contracts/component.ts";
import { createTask } from "../../../src/contracts/task.ts";

const rest = { into: "row", names: "column" } as const, words = { zh: "标题", en: "Title" };
const open = { ...createTask, inNotes: true as const };
const assignee = (name: string) => { const [person = "", agent] = name.split("/"); return agent ? { to: "agent" as const, person, agent } : { to: "person" as const, person }; };
const table = { file: "Birds.md", since: "v1", at: "/a", head: { at: "/h", text: "| Species | Count |" } };

test("an operation is opened to notes only with everything it needs, and a name becomes what it takes", { tags: ["component.kinds"] }, () => {
  const { inputs } = noteAct({ operation: open, inputs: { title: { words }, due: { words }, project: { words, names: "project" }, assignees: { words, names: "person", as: assignee } } });
  const made = ["ada", "ada/proofreader"].map(name => inputs["assignees"]!.as!(name));
  assert.equal(createTask.input.check({ title: "Review", assignees: made }).ok, true);
  assert.equal(createTask.input.check({ title: "Review", assignees: ["ada"] }).ok, false);
  assert.deepEqual([addRowAct.data.table, addRowAct.data.rest?.into], ["table", "row"]);
  // @ts-expect-error nobody would say which table the row goes into
  noteAct({ operation: addRow, inputs: {}, rest });
  // @ts-expect-error a row is no table
  noteAct({ operation: addRow, inputs: {}, table: "row", rest });
  // @ts-expect-error nobody would say what goes into the row
  noteAct({ operation: addRow, inputs: {}, table: "table" });
  // @ts-expect-error the operation isn't open to notes
  noteAct({ operation: createTask, inputs: { title: { words } } });
  // @ts-expect-error a task needs a title
  noteAct({ operation: open, inputs: { due: { words } } });
  // @ts-expect-error a name is no assignee
  noteAct({ operation: open, inputs: { title: { words }, assignees: { words, names: "person" } } });
  noteAct({ operation: open, inputs: { title: { words }, tags: { words, names: "label" }, files: { words, names: "note" } } });
  // @ts-expect-error a list is written by its names
  noteAct({ operation: open, inputs: { title: { words }, tags: { words } } });
  // @ts-expect-error a list of keys as well
  noteAct({ operation: open, inputs: { title: { words }, prerequisites: { words } } });
  // @ts-expect-error nobody writes the key of a task by hand
  noteAct({ operation: open, inputs: { title: { words }, parent: { words } } });
  // @ts-expect-error a task has no such input
  noteAct({ operation: open, inputs: { title: { words }, colour: { words } } });
});

test("what can be typed into a form can be kept and sent, and a wider table is refused by all of them", { tags: ["component.drafts"] }, () => {
  const taken = (columns: number, typed: number) => {
    const row = Object.fromEntries(Array.from({ length: columns }, (_, i) => [`${"列".repeat(490)}${i}`, "字".repeat(typed)]));
    const draft = { note: table.file, asks: "a", block: "/f", table: table.at, values: row, sent: { key: "k", does: addRow.id, with: { table, row } } };
    assert.ok(new TextEncoder().encode(JSON.stringify(draft)).length < 5_000_000, "one act of the store");
    return [addRow.input.check({ table, row }).ok, keepDraft.input.check(draft).ok, blockDrafts.fields.values.check(row).ok];
  };
  const { fields, typed } = blockLimits;
  assert.deepEqual([taken(61, 1), taken(fields, typed), taken(fields + 1, 1), taken(1, typed + 1)], [[true, true, true], [true, true, true], [false, false, false], [false, false, false]]);
});

test("a row says which table it goes into wherever somebody knows the table, and never makes one up", { tags: ["component.add-row"] }, () => {
  const says = (language: "en" | "zh", called?: string) => addRow.says({ table, row: { Species: "Dunlin", Count: " " } }, language, key => key === table.at && called ? called : key);
  assert.equal(says("en", "the table under “Red”"), "Add a row to the table under “Red” (Species: Dunlin)");
  assert.equal(says("zh", "“红”下面的表"), "在“红”下面的表末尾加一行（Species：Dunlin）");
  assert.equal(says("en"), "Add a row to a table in \"Birds.md\" (Species: Dunlin)");
});

test("a repair comes whole or not at all", { tags: ["component.check"] }, () => {
  const taken = (repair: unknown) => [
    checkBlocks.output.check({ blocks: [{ kind: null, title: "", findings: [{ line: 1, code: "kind", level: "wrong", says: "x", repair }] }] }).ok,
    getBlock.output.check({ kind: "tasks", title: "", says: "", markdown: "", since: "v1", findings: [{ line: 1, code: "kind", level: "skipped", says: "x", repair }] }).ok,
  ];
  assert.deepEqual(taken({ lines: [{ line: 1, to: "tasks: x" }, { line: 2, to: null }] }), [true, true]);
  assert.deepEqual(taken("tasks: x"), [false, false]);
});

test("a half-filled form belongs to a person: only the module itself keeps or drops one", { tags: ["component.drafts"] }, () => {
  assert.deepEqual([keepDraft, dropDraft].map(({ agent, silent }) => [agent, silent]), [["never", true], ["never", true]]);
});
