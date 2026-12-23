import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDevice } from "./helpers/files-device.mjs";

const REGISTRY = "Orbit/data/attachments.json";
const scan = d => d.request({ operation: "document.attachments" });
const impact = (d, ...paths) => d.request({ operation: "lifecycle.impact", paths });
const usersOf = (manifest, path) => manifest.assets.find(asset => asset.path === path)?.related_notes;

describe("Personal single-user Document Lifecycle & Attachment Auto-Registry (no Git required)", () => {
  it("computes impact, archives and restores notes with task/choice cascade and maintains Orbit/data/attachments.json", async t => {
    const d = await createDevice(t, { files: {
      "Notes/Spec.md": "# Spec\n\nSee ![[diagram.png]]\n", "Notes/Index.md": "Link to [[Spec]] and [doc](Notes/Spec.md)\n",
      "Media/diagram.png": "PNGDATA", "Media/orphan.png": "ORPHANDATA",
    } });
    const { workspaceService, choiceService, lifecycleService: life } = d.records;
    const task = await d.request({ operation: "task.create", values: { title: "Review Spec", note: "Notes/Spec.md" } });
    const choice = await d.request({ operation: "choice.create", title: "Spec layout", options: [{ label: "A" }, { label: "B" }], links: { notes: ["Notes/Spec.md"] } });

    const manifest = await scan(d);
    assert.equal(manifest.assets.length, 2);
    assert.deepEqual(usersOf(manifest, "Media/diagram.png"), ["Notes/Spec.md"]);
    assert.deepEqual(usersOf(manifest, "Media/orphan.png"), []);
    assert.deepEqual(d.json(REGISTRY), JSON.parse(JSON.stringify(manifest)));

    const plan = await impact(d, "Notes/Spec.md");
    assert.equal(plan.backlinks.length, 1);
    assert.equal(plan.tasks.length, 1);
    assert.equal(plan.choices.length, 1);
    assert.deepEqual(plan.exclusiveAttachments, ["Media/diagram.png"]);

    const archived = await d.on(life.apply({ action: "archive", paths: ["Notes/Spec.md"] }));
    assert.equal(archived.applied, true);
    assert.equal(d.item("Notes/Spec.md"), null);
    assert.ok(archived.moves[0].to.startsWith("Archive/"));
    assert.equal(workspaceService.get(task.id).values.archived, true);
    assert.equal(choiceService.get(choice.id).status, "archived");

    const restored = await d.on(life.restore({ operationId: archived.operationId }));
    assert.equal(restored.applied, true);
    assert.ok(d.item("Notes/Spec.md"));
    assert.equal(workspaceService.get(task.id).values.archived, false);
    assert.equal(choiceService.get(choice.id).status, "open");

    const dryOrphans = await d.on(life.collectOrphans({ dryRun: true }));
    assert.deepEqual(dryOrphans.orphans, ["Media/orphan.png"]);
    assert.equal(dryOrphans.archived.length, 0);

    const movedOrphans = await d.on(life.collectOrphans({ dryRun: false }));
    assert.equal(movedOrphans.archived.length, 1);
    assert.equal(d.item("Media/orphan.png"), null);
  });

  it("preserves original_names across restarts, disambiguates duplicate basenames, rejects unsafe archive paths, guards restore conflicts, records orphan ops, and keeps Archive/ out of task scan (P1-8)", async t => {
    const d = await createDevice(t, { files: {
      "Notes/A.md": "![[a/img.png]]\n- [ ] Active checkbox\n", "Notes/B.md": "![[b/img.png]]\n",
      "a/img.png": "DATA-A", "b/img.png": "DATA-B", "unused/lonely.png": "ORPHAN",
      [REGISTRY]: JSON.stringify({
        schema: 1, updatedAt: "2026-12-01T00:00:00.000Z",
        assets: [{ path: "a/img.png", original_names: ["legacy-name.png", "img.png"], related_notes: ["Notes/A.md"], bytes: 6 }],
      }),
    } });
    const { workspaceService, lifecycleService: life } = d.records;

    const manifest = await scan(d);
    assert.ok(manifest.assets.find(a => a.path === "a/img.png").original_names.includes("legacy-name.png"), "restart preserves previous original_names");
    assert.deepEqual(usersOf(manifest, "a/img.png"), ["Notes/A.md"]);
    assert.deepEqual(usersOf(manifest, "b/img.png"), ["Notes/B.md"], "duplicate basename b/img.png is not misclassified as orphan");

    for (const bad of ["../escape", ".obsidian/bad", "Orbit/data", "/abs/path"]) {
      await assert.rejects(d.on(life.apply({ action: "archive", paths: ["Notes/A.md"], to: bad })), /archive folder|归档目标文件夹/i, `rejects unsafe archive dest ${bad}`);
    }

    let fmRenameCalls = 0;
    d.app.fileManager.renameFile = async () => { fmRenameCalls++; throw new Error("modal hang"); };
    const archived = await d.on(life.apply({ action: "archive", paths: ["Notes/A.md"] }));
    assert.equal(archived.applied, true);
    assert.equal(fmRenameCalls, 0, "lifecycle archive uses vault.rename, never interactive fileManager.renameFile");
    await d.on(workspaceService.scan());
    assert.equal(workspaceService.list().some(r => r.values.title === "Active checkbox"), false, "archived note checkbox does not resurrect on Board");

    await d.on(d.app.vault.create("Notes/A.md", "# Brand new note occupying path\n"));
    await assert.rejects(d.on(life.restore({ operationId: archived.operationId })), /already exists|已存在/i, "restore refuses overwriting existing file");
    await d.on(d.app.vault.delete(d.item("Notes/A.md")));

    const orphanMove = await d.on(life.collectOrphans({ dryRun: false }));
    assert.equal(orphanMove.archived.length, 2);
    assert.ok(orphanMove.operationId, "collectOrphans records restorable operationId");
    const orphanRestored = await d.on(life.restore({ operationId: orphanMove.operationId }));
    assert.equal(orphanRestored.applied, true);
    assert.ok(d.item("unused/lonely.png"));
    assert.ok(d.item("a/img.png"));

    await d.on(d.app.vault.delete(d.item(archived.moves[0].to)));
    const missingRestore = await d.on(life.restore({ operationId: archived.operationId }));
    assert.equal(missingRestore.applied, false, "restore returns applied: false when archived source is gone");
  });

  it("a picture that a note shows which Obsidian has not read yet counts as used by it", async t => {
    const d = await createDevice(t, { files: { "Notes/A.md": "![[sea.png]]", "Media/sea.png": "sea" }, indexDelay: 1000 });
    await d.on(d.app.vault.create("Notes/B.md", "![](../Media/sea.png \"title\")"));
    assert.deepEqual((await impact(d, "Notes/A.md")).exclusiveAttachments, []);
  });

  it("while Obsidian reads the vault for longer, an answer comes from the notes themselves and the registry waits", async t => {
    const d = await createDevice(t, { files: { "Notes/A.md": "![[sea.png]] [[C]]", "Media/sea.png": "sea" }, indexDelay: 60_000 });
    await d.on(d.app.metadataCache.flush());
    await d.on(d.app.vault.create("Notes/B.md", "![](<../Media/sea.png>) [a](A.md)"));
    await d.settle(20_000);
    assert.equal(d.text(REGISTRY), null);
    const plan = await impact(d, "Notes/A.md");
    assert.deepEqual([plan.exclusiveAttachments, plan.backlinks], [[], [{ from: "Notes/B.md", to: "Notes/A.md" }]]);
    await d.settle(60_000);
    assert.deepEqual(usersOf(d.json(REGISTRY), "Media/sea.png"), ["Notes/A.md", "Notes/B.md"]);
  });

  it("a picture on a canvas is used, and a canvas or a base is no attachment", async t => {
    const canvas = JSON.stringify({ nodes: [{ id: "1", type: "file", file: "Media/sea.png" }, { id: "2", type: "text", text: "![[sky.png]]" }, { id: "3", type: "group", background: "Media/wall.png" }] });
    const d = await createDevice(t, { files: { "Plan.canvas": canvas, "Empty.canvas": "", "Books.base": "views: []", "Media/sea.png": "sea", "Media/sky.png": "sky", "Media/wall.png": "wall", "Media/alone.png": "x" } });
    assert.deepEqual((await scan(d)).assets.map(asset => [asset.path, asset.related_notes]),
      [["Media/alone.png", []], ["Media/sea.png", ["Plan.canvas"]], ["Media/sky.png", ["Plan.canvas"]], ["Media/wall.png", ["Plan.canvas"]]]);
    assert.deepEqual((await d.request({ operation: "lifecycle.collect", dryRun: false })).archived.map(move => move.from), ["Media/alone.png"]);
  });

  it("unused attachments stay where they are while a canvas cannot be read", async t => {
    const d = await createDevice(t, { files: { "Plan.canvas": "{\"nodes\": [", "Media/sea.png": "sea" } });
    await assert.rejects(d.request({ operation: "lifecycle.collect", dryRun: false }), /Plan\.canvas could not be read/);
    assert.ok(d.item("Media/sea.png"));
  });

  it("typing in a note leaves the registry alone as long as no attachment changes", async t => {
    const d = await createDevice(t, { files: { "Notes/A.md": "![[sea.png]]", "Media/sea.png": "sea" } });
    const before = d.text(REGISTRY);
    d.disk.outside.write("Notes/A.md", "![[sea.png]] and more");
    await d.settle(10_000);
    assert.equal(d.text(REGISTRY), before);
    d.disk.outside.write("Notes/A.md", "no picture");
    await d.settle(10_000);
    assert.deepEqual(usersOf(d.json(REGISTRY), "Media/sea.png"), []);
  });

  it("a renamed attachment keeps the names it had", async t => {
    const d = await createDevice(t, { files: { "Notes/A.md": "![[sea.png]]", "Media/sea.png": "sea" } });
    await d.on(d.app.vault.rename(d.item("Media/sea.png"), "Media/lake.png"));
    await d.on(d.app.vault.rename(d.item("Media"), "Pictures"));
    await d.settle(10_000);
    assert.deepEqual(d.json(REGISTRY).assets.map(asset => [asset.path, asset.original_names]), [["Pictures/lake.png", ["sea.png", "lake.png"]]]);
  });
});
