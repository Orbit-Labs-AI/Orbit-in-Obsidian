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

  it("preserves original_names across restarts, disambiguates duplicate basenames, rejects unsafe archive paths, guards restore conflicts, records orphan ops, and keeps Archive/ out of task scan (P1-8)", async () => {
    const app = memoryApp();
    app.put("Notes/A.md", "![[a/img.png]]\n- [ ] Active checkbox\n");
    app.put("Notes/B.md", "![[b/img.png]]\n");
    app.put("a/img.png", "DATA-A");
    app.put("b/img.png", "DATA-B");
    app.put("unused/lonely.png", "ORPHAN");
    app.put(place("attachments"), JSON.stringify({
      schema: 1,
      updatedAt: "2026-12-01T00:00:00.000Z",
      assets: [{ path: "a/img.png", original_names: ["legacy-name.png", "img.png"], related_notes: ["Notes/A.md"], bytes: 6 }],
    }));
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
    const life = new LifecycleService(plugin);
    await life.start();

    const manifest = await life.scanAttachments();
    const assetA = manifest.assets.find(a => a.path === "a/img.png");
    const assetB = manifest.assets.find(a => a.path === "b/img.png");
    assert.ok(assetA.original_names.includes("legacy-name.png"), "restart preserves previous original_names");
    assert.deepEqual(assetA.related_notes, ["Notes/A.md"]);
    assert.deepEqual(assetB.related_notes, ["Notes/B.md"], "duplicate basename b/img.png is not misclassified as orphan");

    for (const bad of ["../escape", ".obsidian/bad", "Orbit/data", "/abs/path"]) {
      await assert.rejects(() => life.apply({ action: "archive", paths: ["Notes/A.md"], to: bad }), /archive folder|归档目标文件夹/i, `rejects unsafe archive dest ${bad}`);
    }

    let fmRenameCalls = 0;
    app.fileManager = { renameFile: async () => { fmRenameCalls++; throw new Error("modal hang"); } };

    const archived = await life.apply({ action: "archive", paths: ["Notes/A.md"] });
    assert.equal(archived.applied, true);
    assert.equal(fmRenameCalls, 0, "lifecycle archive uses vault.rename, never interactive fileManager.renameFile");
    await plugin.workspaceService.scan();
    assert.equal(plugin.workspaceService.list().some(r => r.values.title === "Active checkbox"), false, "archived note checkbox does not resurrect on Board");

    app.put("Notes/A.md", "# Brand new note occupying path\n");
    await assert.rejects(() => life.restore({ operationId: archived.operationId }), /already exists|已存在/i, "restore refuses overwriting existing file");
    app.files.delete("Notes/A.md");

    const orphanMove = await life.collectOrphans({ dryRun: false });
    assert.equal(orphanMove.archived.length, 2);
    assert.ok(orphanMove.operationId, "collectOrphans records restorable operationId");
    const orphanRestored = await life.restore({ operationId: orphanMove.operationId });
    assert.equal(orphanRestored.applied, true);
    assert.equal(app.files.has("unused/lonely.png"), true);
    assert.equal(app.files.has("a/img.png"), true);

    await app.vault.delete(app.vault.getAbstractFileByPath(archived.moves[0].to));
    const missingRestore = await life.restore({ operationId: archived.operationId });
    assert.equal(missingRestore.applied, false, "restore returns applied: false when archived source is gone");

    life.dispose();
    plugin.choiceService.dispose();
    plugin.workspaceService.dispose();
  });
});
