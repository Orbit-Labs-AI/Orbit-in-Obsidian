import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
const tasks = require("../core/personal-tasks.js");
const { place } = require("../core/store-layout.js");

const FIRST = "11111111-1111-4111-8111-111111111111", SECOND = "22222222-2222-4222-8222-222222222222";
const SECTION = "<!-- orbit-status-section:todo -->\n\n";
const block = (id, title, description = "") => tasks.taskBlock(tasks.taskData({ id, title, status: "todo", updatedAt: "2026-11-01T00:00:00.000Z" }), "").replace("<!-- orbit-content:begin -->\n\n", `<!-- orbit-content:begin -->\n${description}\n`);
const list = (...blocks) => `Before.\n\n${tasks.taskListText().replace(SECTION, `${SECTION}${blocks.join("\n")}\n`)}\nAfter.\n`;

async function started(app) {
  const service = new WorkspaceService(recordPlugin(app));
  await service.start();
  return service;
}
const titles = service => service.list().map(record => record.values.title).sort();

describe("the old task list", () => {
  it("is read and carried over when a code block of a description was never closed", async () => {
    const app = memoryApp();
    app.put(place("tasks"), list(block(FIRST, "Open fence", "```js\nrun()"), block(SECOND, "Next")));
    const service = await started(app);
    assert.deepEqual(titles(service), ["Next", "Open fence"]);
    await service.migrateAllLegacy();
    assert.equal(service.dbRecords.get(FIRST).values.description, "```js\nrun()");
    assert.ok(app.files.get(place("tasks")).startsWith("Before."));
    assert.ok(app.files.get(place("tasks")).trimEnd().endsWith("After."));
  });

  it("keeps the words and the tick that were typed into the line of a task", async () => {
    const app = memoryApp();
    app.put(place("tasks"), list(block(FIRST, "Call"), block(SECOND, "Pay")).replace("- [ ] Call ^", "- [ ] Call after lunch ^").replace("- [ ] Pay ^", "- [x] Pay ^"));
    const service = await started(app), shown = () => service.list().map(({ values }) => [values.title, values.status]).sort();
    assert.deepEqual(shown(), [["Call after lunch", "todo"], ["Pay", "done"]]);
    await service.migrateAllLegacy();
    assert.deepEqual(shown(), [["Call after lunch", "todo"], ["Pay", "done"]]);
  });

  it("is carried over also when a task in it has a due date that no calendar has", async () => {
    const app = memoryApp();
    app.put(place("tasks"), list(block(FIRST, "Old"), block(SECOND, "Next")).replaceAll("\"due\":\"\"", "\"due\":\"2027-02-31\""));
    const service = await started(app);
    assert.equal((await service.migrateAllLegacy()).stats.imported, 2);
    assert.deepEqual(titles(service), ["Next", "Old"]);
  });

  it("and the copy that a sync tool left beside it give up the newer text of each task, whichever is read first", async () => {
    const newer = text => text.replaceAll("2026-11-01", "2026-11-09");
    for (const [inCopy, inList] of [[block(FIRST, "Older"), newer(block(FIRST, "Newer"))], [newer(block(FIRST, "Newer")), block(FIRST, "Older")]]) {
      const app = memoryApp({ fileCache: file => (file.path.startsWith("Orbit/") ? { frontmatter: { orbit_kind: "tasks" } } : null) });
      app.put(place("tasks").replace(".md", " (conflict).md"), list(inCopy));
      app.put(place("tasks"), list(inList, block(SECOND, "Next")));
      const service = await started(app);
      await service.migrateAllLegacy();
      assert.deepEqual(titles(await started(app)), ["Newer", "Next"]);
      await service.removeTask(FIRST);
      app.put(place("tasks"), list(inList));
      await service.migrateAllLegacy();
      assert.deepEqual(titles(await started(app)), ["Next"], "a deleted task stays deleted");
    }
  });

  it("is not split at markers that stand as an example in a closed code block", () => {
    const example = `\`\`\`\n<!-- orbit-content:end -->\n<!-- orbit-task:end ${FIRST} -->\n\`\`\``, parsed = tasks.parsePersonalTasks(list(block(FIRST, "Example", example), block(SECOND, "Next")));
    assert.deepEqual(parsed.tasks.map(task => task.description), [example, ""]);
  });

  it("gives its tasks up once they are stored, also when the first try was cut off before the note was rewritten", async () => {
    const app = memoryApp(), { write } = app.vault.adapter, { process } = app.vault;
    app.put(place("tasks"), list(block(FIRST, "Only")));
    const service = await started(app);
    app.vault.process = async () => { throw new Error("closed"); };
    app.vault.adapter.write = async (path, text) => { if (path === place("tasks")) throw new Error("closed"); return write(path, text); };
    await assert.rejects(service.migrateAllLegacy());
    app.vault.process = process;
    app.vault.adapter.write = write;
    const again = await started(app);
    assert.equal((await again.migrateAllLegacy()).applied, true);
    assert.equal(await again.removeTask(FIRST), true);
    await again.scan();
    assert.deepEqual(titles(again), [], "a deleted task does not come back from the list");
  });

  it("keeps a line that was typed into the open list and not saved yet", async () => {
    const app = memoryApp(), saved = list(block(FIRST, "Only"));
    app.put(place("tasks"), saved);
    const service = await started(app);
    const view = { file: app.vault.getAbstractFileByPath(place("tasks")), data: `${saved}Typed\n`, lastSavedData: saved, dirty: true, getViewData() { return this.data; }, setViewData(next) { this.data = next; } };
    app.workspace.getLeavesOfType = type => (type === "markdown" ? [{ view }] : []);
    await service.migrateAllLegacy();
    assert.ok(app.files.get(place("tasks")).includes("Typed"));
    assert.equal(app.files.get(place("tasks")).includes("Only"), false);
  });
});
