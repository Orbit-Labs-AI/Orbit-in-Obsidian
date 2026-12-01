import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";
import { countScannedCharacters, countScannedCharactersAsync } from "./helpers/work.mjs";

const require = requireWithObsidian(import.meta.url);
const tasks = require("../core/personal-tasks.js");
const { place } = require("../core/store-layout.js");
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");

const PARSE_SCANS_PER_CHARACTER_MAX = 40;
const PER_CHARACTER_GROWTH_MAX = 1.5;
const WRITE_SCANS_PER_CHARACTER_MAX = 400;
const TODO_SECTION = "<!-- orbit-status-section:todo -->";

const uuid = index => `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;

function taskList(count, eol = "\n") {
  const blocks = [];
  for (let index = 1; index <= count; index++) {
    const data = tasks.taskData({ id: uuid(index), title: `Task ${index}`, status: "todo", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" });
    blocks.push(tasks.taskBlock(data, `Line one of ${index}\n\`\`\`\n<!-- orbit-task:end ${uuid(index)} -->\n\`\`\``, "\n"));
  }
  const empty = tasks.taskListText("\n"), at = empty.indexOf(TODO_SECTION) + TODO_SECTION.length + 2;
  const raw = `${empty.slice(0, at)}${blocks.map(block => `${block}\n`).join("")}${empty.slice(at)}`;
  return eol === "\n" ? raw : raw.replace(/\n/g, eol);
}

describe("the task list parser", () => {
  it("reads each character of a task list a bounded number of times, however many tasks it holds", () => {
    const small = taskList(200), large = taskList(400);
    const smallScan = countScannedCharacters(() => tasks.parsePersonalTasks(small));
    const largeScan = countScannedCharacters(() => tasks.parsePersonalTasks(large));
    assert.equal(smallScan.result.tasks.length, 200);
    assert.equal(largeScan.result.tasks.length, 400);
    assert.ok(largeScan.characters <= PARSE_SCANS_PER_CHARACTER_MAX * large.length, `${largeScan.characters} characters scanned for ${large.length}`);
    const growth = (largeScan.characters / large.length) / (smallScan.characters / small.length);
    assert.ok(growth <= PER_CHARACTER_GROWTH_MAX, `scans per character grew ${growth.toFixed(2)} times from 200 to 400 tasks`);
  });

  it("reads a task list with CRLF line endings as it reads the same list with LF", () => {
    const shape = parsed => parsed.tasks.map(task => [task.data.id, task.section, task.checkbox, task.description.replace(/\r\n/g, "\n")]);
    assert.deepEqual(shape(tasks.parsePersonalTasks(taskList(12, "\r\n"))), shape(tasks.parsePersonalTasks(taskList(12))));
  });

  it("puts moved blocks at the top of their sections in their order, in one pass, and refuses a block that is already there", () => {
    const raw = taskList(3), quarter = tasks.quarterPageText("2026-Q4");
    const taken = tasks.removeBlocks(raw, [uuid(1), uuid(3)]);
    const done = taken.blocks.map(block => ({ ...block, data: { ...block.data, status: "done" }, text: block.text.replace('"status":"todo"', '"status":"done"') }));
    const next = tasks.insertBlocks(quarter, done);
    assert.deepEqual(tasks.parsePersonalTasks(next).tasks.map(task => [task.data.id, task.section]), [[uuid(1), "done"], [uuid(3), "done"]]);
    assert.deepEqual(tasks.parsePersonalTasks(taken.raw).tasks.map(task => task.data.id), [uuid(2)]);
    assert.throws(() => tasks.insertBlocks(next, done), /already exists/);
  });

  it("a write that changes nothing leaves the task list byte for byte", () => {
    const raw = taskList(5);
    assert.equal(tasks.updatePersonalTask(raw, uuid(3), {}), raw);
  });
});

describe("a status change through the record service", () => {
  it("scans the task list a bounded number of times per character, so a long list never freezes the interface", async () => {
    const app = memoryApp(), raw = taskList(400);
    app.put(place("tasks"), raw);
    const service = new WorkspaceService(recordPlugin(app));
    await service.start();
    const record = service.get(uuid(200));
    assert.ok(record, "the task list was indexed");
    const scan = await countScannedCharactersAsync(() => service.updateTask(record.id, { status: "done" }, { expectedHeads: record.heads }));
    assert.equal(scan.result.values.status, "done");
    assert.ok(scan.characters <= WRITE_SCANS_PER_CHARACTER_MAX * raw.length, `${scan.characters} characters scanned for a list of ${raw.length}`);
    service.dispose();
  });
});
