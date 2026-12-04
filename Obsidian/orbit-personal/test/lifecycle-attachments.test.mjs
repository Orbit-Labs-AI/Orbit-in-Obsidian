import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
const { ChoiceService } = require("../plugins/orbit-personal/src/choice-service.js");
const { LifecycleService } = require("../plugins/orbit-personal/src/lifecycle-service.js");
const { place } = require("../core/store-layout.js");

describe("Personal single-user Document Lifecycle & Attachment Auto-Registry (no Git required)", () => {
  it("computes impact, archives and restores notes with task/choice cascade and maintains Orbit/data/attachments.json", async () => {
    const app = memoryApp();
    app.put("Notes/Spec.md", "# Spec\n\nSee ![[diagram.png]]\n");
    app.put("Notes/Index.md", "Link to [[Spec]] and [doc](Notes/Spec.md)\n");
    app.put("Media/diagram.png", "PNGDATA");
    app.put("Media/orphan.png", "ORPHANDATA");
    app.vault.getFiles = () => [...app.files.keys()].map(p => app.vault.getAbstractFileByPath(p)).filter(Boolean);
    app.vault.rename = async (file, dest) => {
      const content = app.files.get(file.path);
      app.files.delete(file.path);
      app.put(dest, content);
    };

    const plugin = recordPlugin(app);
    plugin.workspaceService = new WorkspaceService(plugin);
    plugin.choiceService = new ChoiceService(plugin);
    await plugin.workspaceService.start();
    await plugin.choiceService.start();

    const task = await plugin.workspaceService.createTask({ title: "Review Spec", note: "Notes/Spec.md" });
    const choice = await plugin.choiceService.create({ title: "Spec layout", options: [{ label: "A" }, { label: "B" }], links: { notes: ["Notes/Spec.md"] } });

    const life = new LifecycleService(plugin);
    await life.start();
    const manifest = await life.scanAttachments();
    assert.equal(manifest.assets.length, 2);
    assert.deepEqual(manifest.assets.find(a => a.path === "Media/diagram.png").related_notes, ["Notes/Spec.md"]);
    assert.deepEqual(manifest.assets.find(a => a.path === "Media/orphan.png").related_notes, []);
    assert.ok(app.files.has(place("attachments")));

    const plan = await life.impact({ action: "archive", paths: ["Notes/Spec.md"] });
    assert.equal(plan.backlinks.length, 1);
    assert.equal(plan.tasks.length, 1);
    assert.equal(plan.choices.length, 1);
    assert.deepEqual(plan.exclusiveAttachments, ["Media/diagram.png"]);

    const archived = await life.apply({ action: "archive", paths: ["Notes/Spec.md"] });
    assert.equal(archived.applied, true);
    assert.equal(app.files.has("Notes/Spec.md"), false);
    assert.ok(archived.moves[0].to.startsWith("Archive/"));
    assert.equal(plugin.workspaceService.get(task.id).values.archived, true);
    assert.equal(plugin.choiceService.get(choice.id).status, "archived");

    const restored = await life.restore({ operationId: archived.operationId });
    assert.equal(restored.applied, true);
    assert.equal(app.files.has("Notes/Spec.md"), true);
    assert.equal(plugin.workspaceService.get(task.id).values.archived, false);
    assert.equal(plugin.choiceService.get(choice.id).status, "open");

    const dryOrphans = await life.collectOrphans({ dryRun: true });
    assert.deepEqual(dryOrphans.orphans, ["Media/orphan.png"]);
    assert.equal(dryOrphans.archived.length, 0);

    const movedOrphans = await life.collectOrphans({ dryRun: false });
    assert.equal(movedOrphans.archived.length, 1);
    assert.equal(app.files.has("Media/orphan.png"), false);

    life.dispose();
    plugin.choiceService.dispose();
    plugin.workspaceService.dispose();
  });
});
