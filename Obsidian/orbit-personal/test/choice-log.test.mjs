import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";
import { BANNED } from "../build.mjs";

const require = requireWithObsidian(import.meta.url);
const { ChoiceService, parseListSelection } = require("../plugins/orbit-personal/src/choice-service.js");
const { collectReminders } = require("../plugins/orbit-personal/src/reminders.js");
const catalog = require("../plugins/orbit-personal/src/catalog.js");

describe("Personal Choice Log (zero banned wording)", () => {
  it("supports full CRUD, conclude, revisit reminders, archive, delete/restore and note rename tracking", async () => {
    const app = memoryApp();
    const plugin = recordPlugin(app);
    const svc = new ChoiceService(plugin);
    await svc.start();

    const parsed = parseListSelection("## Pick storage\n- SQLite\n- JSONL\n");
    assert.equal(parsed.title, "Pick storage");
    assert.equal(parsed.options.length, 2);

    const created = await svc.create({
      title: "Pick local storage",
      context: "Compare local durability",
      options: [{ id: "jsonl", label: "JSONL", pros: "Git-friendly", cons: "Needs compaction" }, { id: "sqlite", label: "SQLite", pros: "Fast queries", cons: "Binary" }],
      revisitAt: "2026-12-05",
      links: { notes: ["Notes/Arch.md"], tasks: [] },
    });
    assert.equal(created.status, "open");
    assert.equal(svc.list().length, 1);

    const settled = await svc.conclude(created.id, "jsonl", "Plain text works with Obsidian Sync and Git.");
    assert.equal(settled.status, "settled");
    assert.equal(settled.chosenId, "jsonl");

    const due = svc.revisitDue(new Date("2026-12-04T00:00:00Z"));
    assert.equal(due.length, 1);
    const reminders = collectReminders({ choices: due, now: new Date("2026-12-04T00:00:00Z") });
    assert.equal(reminders.length, 1);
    assert.equal(reminders[0].kind, "choice");

    await svc.renameNote("Notes/Arch.md", "Notes/Architecture.md");
    assert.deepEqual(svc.get(created.id).links.notes, ["Notes/Architecture.md"]);

    const archived = await svc.archive(created.id, true);
    assert.equal(archived.status, "archived");
    assert.equal(svc.revisitDue(new Date("2026-12-04T00:00:00Z")).length, 0);

    assert.equal(await svc.remove(created.id), true);
    assert.equal(svc.get(created.id), null);
    const restored = await svc.restore(created.id);
    assert.equal(restored.id, created.id);
    svc.dispose();
  });

  it("carries zero banned wording in Personal catalog", () => {
    for (const [key, value] of Object.entries(catalog["zh-CN"])) {
      assert.equal(BANNED.test(key), false, `banned key: ${key}`);
      assert.equal(BANNED.test(value), false, `banned value: ${value}`);
    }
  });
});
