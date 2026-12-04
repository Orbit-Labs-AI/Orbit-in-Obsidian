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
    for (const [key, value] of Object.entries(catalog)) {
      assert.equal(BANNED.test(key), false, `banned key: ${key}`);
      assert.equal(BANNED.test(value), false, `banned value: ${value}`);
    }
  });

  it("refuses duplicate IDs and invalid conclude option, clears dangling chosenId on option removal, and live-updates orbit-choice code blocks (P1-7)", async () => {
    const app = memoryApp();
    const plugin = recordPlugin(app);
    const svc = new ChoiceService(plugin);
    await svc.start();

    const created = await svc.create({
      id: "33333333-3333-4333-8333-333333333333",
      title: "Pick editor",
      options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }],
    });
    await assert.rejects(() => svc.create({ id: created.id, title: "Overwrite attempt" }), /already exists|已存在/i);
    await assert.rejects(() => svc.conclude(created.id, "unsaved-id", "reason"), /does not exist|不存在/i);
    assert.equal(svc.get(created.id).status, "open");

    await svc.conclude(created.id, "a", "Fast");
    const updated = await svc.update(created.id, { options: [{ id: "b", label: "Beta" }, { id: "c", label: "Gamma" }] });
    assert.equal(updated.chosenId, "");
    assert.equal(updated.status, "open");

    const mkNode = (text = "") => ({
      text,
      children: [],
      empty() { this.children = []; },
      createDiv(opts = {}) { const n = mkNode(opts.text || ""); this.children.push(n); return n; },
      createSpan(opts = {}) { const n = mkNode(opts.text || ""); this.children.push(n); return n; },
      addEventListener() {},
      allText() { return [this.text, ...this.children.map(c => c.allText())].filter(Boolean).join(" "); },
    });
    const host = mkNode();
    const children = [];
    const ctx = { addChild: ch => children.push(ch) };
    const laterId = "44444444-4444-4444-8444-444444444444";
    svc.renderCodeBlock(JSON.stringify({ id: laterId }), host, ctx);
    assert.ok(host.allText().includes("unavailable") || host.allText().includes("不可用"));
    assert.equal(children.length, 1);

    await svc.create({ id: laterId, title: "Live choice", options: [{ id: "x", label: "Option X" }, { id: "y", label: "Option Y" }] });
    assert.ok(host.allText().includes("Live choice"), "code block refreshes when choice loads/creates");

    await svc.conclude(laterId, "x", "Best fit");
    assert.ok(host.allText().includes("Option X"), "code block refreshes when choice is concluded");

    children[0].unload();
    const beforeCount = svc.listeners.size;
    assert.equal(beforeCount, 0, "unloading MarkdownRenderChild unsubscribes listener");
    svc.dispose();
  });
});
