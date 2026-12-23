import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { PropertyService } = require("../plugins/orbit-personal/src/property-service.js");

const note = (lines, body = "Text.\n") => `---\n${lines.join("\n")}\n---\n${body}`;

function vault(notes, { inText = {} } = {}) {
  const app = memoryApp({ fileCache: file => ({ tags: (inText[file.path] || []).map(tag => ({ tag })) }) });
  app.internalPlugins = { getPluginById: id => (id === "templates" ? { enabled: true, instance: { options: { folder: "System/Templates" } } } : null) };
  for (const [path, text] of Object.entries(notes)) app.put(path, text);
  const plugin = Object.assign(recordPlugin(app), { pluginFolder: () => ".obsidian/plugins/orbit-personal" });
  return { app, plugin, service: new PropertyService(plugin) };
}
const harness = () => vault({
  "Learning/Harness/Codex start.md": note(["tags: [harness, internals, codex]", "agent: Codex CLI", "version: 0.177.4", "captured: 2026-12-13"]),
  "Learning/Harness/Pi start.md": note(["tags: [harness, internals, pi]", "agent: pi", "version: 1.10.0", "captured: 2026-12-13"]),
  "Projects/Viewer.md": note(["tags: [harness]", "captured: 2026-12-14"]),
  "Inbox/Plain.md": "No properties, no change.\n",
});

describe("the properties of all notes", () => {
  it("are looked through without a change, and the report names the tags that only repeat a title or a folder", async () => {
    const { app, service } = harness(), before = new Map(app.files), report = await service.normalizeAll();
    assert.deepEqual([...app.files], [...before]);
    assert.deepEqual([report.dryRun, report.notes, report.changed, report.written], [true, 3, 3, 0]);
    assert.deepEqual(report.names, [{ from: "captured", to: "added", notes: 3 }]);
    assert.deepEqual(report.tags.map(use => [use.tag, use.notes, use.redundant, use.remove]), [["codex", 1, true, true], ["pi", 1, true, true], ["harness", 3, false, false], ["internals", 2, false, false]]);
    assert.deepEqual(report.fields.map(use => [use.field, use.notes, use.examples, use.remove]), [["agent", 2, ["Codex CLI", "pi"], false], ["version", 2, ["0.177.4", "1.10.0"], false]]);
  });

  it("get one form in every note, and lose the tags and properties that were named", async () => {
    const { app, service } = harness();
    const report = await service.normalizeAll({ dryRun: false, removeTags: ["harness", "internals", "codex", "pi"], removeFields: ["agent", "version"] });
    assert.equal(report.written, 3);
    assert.equal(app.files.get("Learning/Harness/Codex start.md"), note(["added: 2026-12-13", "updated: 2026-12-13"]));
    assert.equal(app.files.get("Projects/Viewer.md"), note(["added: 2026-12-14", "updated: 2026-12-14"]));
    assert.equal(app.files.get("Inbox/Plain.md"), "No properties, no change.\n");
    assert.equal((await service.normalizeAll()).changed, 0);
  });

  it("come back as they were, except in a note whose properties changed since", async () => {
    const { app, service } = harness(), before = new Map(app.files), changed = "Projects/Viewer.md";
    await service.normalizeAll({ dryRun: false, removeTags: ["harness"], removeFields: ["version"] });
    app.put(changed, app.files.get(changed).replace("updated: 2026-12-14", "updated: 2026-12-20"));
    app.put("Learning/Harness/Pi start.md", `${app.files.get("Learning/Harness/Pi start.md")}Written since.\n`);
    assert.deepEqual(await service.undo(), { restored: 2, skipped: [changed] });
    assert.equal(app.files.get("Learning/Harness/Codex start.md"), before.get("Learning/Harness/Codex start.md"));
    assert.equal(app.files.get("Learning/Harness/Pi start.md"), `${before.get("Learning/Harness/Pi start.md")}Written since.\n`);
    assert.match(app.files.get(changed), /updated: 2026-12-20/);
    await assert.rejects(service.undo(), /no change of properties/);
  });

  it("stay as they are in the store, in templates, in archived and in hidden notes", async () => {
    const text = note(["captured: 2026-12-13"]);
    const { app, service } = vault(Object.fromEntries(["Orbit/README.md", "System/Templates/Day.md", "Archive/Old.md", ".trash/Gone.md"].map(path => [path, text])));
    assert.equal((await service.normalizeAll({ dryRun: false })).notes, 0);
    assert.ok([...app.files.values()].every(now => now === text));
  });

  it("keep a tag that the person also writes in a text, and a tag that tells one note from others of the same folder", async () => {
    const { service } = vault({ "Codex/A.md": note(["tags: [codex, slow]"]), "Codex/B.md": note(["tags: [codex]"]), "Inbox/C.md": "About #Codex.\n" }, { inText: { "Inbox/C.md": ["#Codex"] } });
    assert.deepEqual((await service.normalizeAll()).tags.filter(use => use.redundant), []);
  });

  it("keep a tag that a query in a note or a base asks for", async () => {
    const { service } = vault({ "Codex/A.md": note(["tags: [codex, start, pi]"]), "Codex/start pi.md": note(["tags: [start, pi]"]), "Inbox/Lists.md": "```dataview\nLIST FROM #codex\n```\n", "Inbox/B.md": note(["tags: [b]"]) });
    assert.deepEqual((await service.normalizeAll()).tags.filter(use => use.redundant).map(use => use.tag), ["b"]);
    const { app, service: other } = vault({ "Codex/A.md": note(["tags: [codex]"]), "Pi/B.md": note(["tags: [pi]"]) });
    app.put("Codex.base", 'filters:\n  and:\n    - file.hasTag("codex")\n');
    assert.deepEqual((await other.normalizeAll()).tags.map(use => [use.tag, use.redundant]), [["pi", true], ["codex", false]]);
  });

  it("of the other notes are put in order when one note cannot be read, and that note is named", async () => {
    const { app, service } = harness(), { cachedRead } = app.vault, held = "Projects/Viewer.md";
    app.vault.cachedRead = async file => { if (file.path === held) throw Object.assign(new Error("busy"), { code: "EBUSY" }); return cachedRead(file); };
    const report = await service.normalizeAll({ dryRun: false });
    assert.deepEqual([report.written, report.rows.find(row => row.path === held)?.refused], [2, "locked"]);
    assert.equal(app.files.get(held), note(["tags: [harness]", "captured: 2026-12-14"]));
  });

  it("come back run by run, the last one first", async () => {
    const { app, service } = harness(), before = new Map(app.files);
    await service.normalizeAll({ dryRun: false });
    const between = new Map(app.files);
    await service.normalize("Projects/Viewer.md", { set: { Types: ["Plan"] } });
    assert.deepEqual(await service.undo(), { restored: 1, skipped: [] });
    for (const [path, text] of between) if (path.endsWith(".md")) assert.equal(app.files.get(path), text, path);
    assert.deepEqual(await service.undo(), { restored: 3, skipped: [] });
    assert.deepEqual([...app.files], [...before], "and no record stays");
  });

  it("come back in a note that was moved to another folder since, and later in one that another program holds", async () => {
    const { app, service } = harness(), before = new Map(app.files), from = "Projects/Viewer.md", to = "Done/Viewer.md", held = "Learning/Harness/Pi start.md", { process } = app.vault;
    await service.normalizeAll({ dryRun: false });
    app.put(to, app.files.get(from));
    await app.vault.adapter.remove(from);
    app.vault.process = async (file, change) => { if (file.path === held) throw Object.assign(new Error("busy"), { code: "EBUSY" }); return process(file, change); };
    assert.deepEqual(await service.undo(), { restored: 2, skipped: [held] });
    assert.equal(app.files.get(to), before.get(from));
    app.vault.process = process;
    assert.deepEqual(await service.undo(), { restored: 1, skipped: [] });
    assert.equal(app.files.get(held), before.get(held));
  });

  it("change in no note when the way back cannot be saved", async () => {
    const { app, service } = harness(), before = new Map(app.files);
    app.vault.adapter.write = async () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); };
    await assert.rejects(service.normalizeAll({ dryRun: false }), /could not save the way back/);
    assert.deepEqual([...app.files], [...before]);
  });

  it("wait in a note that changed between the look and the write, and the others go on", async () => {
    const { app, service } = harness(), { process } = app.vault, busy = "Learning/Harness/Codex start.md";
    app.vault.process = async (file, change) => {
      if (file.path === busy) app.put(busy, app.files.get(busy).replace("version: 0.177.4", "version: 0.178.0"));
      return process(file, change);
    };
    const report = await service.normalizeAll({ dryRun: false });
    assert.deepEqual([report.changed, report.written], [3, 2]);
    assert.ok(report.rows.find(row => row.path === busy).skipped);
    assert.match(app.files.get(busy), /version: 0\.178\.0\ncaptured/);
  });
});

describe("the properties of one note", () => {
  it("get their form and the values that an agent gives, also when there were none", async () => {
    const { app, service } = harness();
    const done = await service.normalize("Inbox/Plain.md", { set: { added: "2026-12-23", Types: ["research"], Agent: ["Pi · Opus 5.6"] } });
    assert.equal(done.written, true);
    assert.equal(app.files.get("Inbox/Plain.md"), "---\nadded: 2026-12-23\nupdated: 2026-12-23\nAgent:\n  - Pi · Opus 5.6\nTypes:\n  - Research\n---\nNo properties, no change.\n");
    await assert.rejects(service.normalize("Inbox/Plain.md", { set: { Types: ["Poem"] } }), /Types from this list/);
    await assert.rejects(service.normalize("Inbox/Plain.md", { set: { rating: "5" } }), /set takes/);
  });

  it("are never removed when Orbit or Obsidian uses them, and a file that is no note is refused", async () => {
    const { app, service } = harness(), task = note(["orbit_kind: document-task", "orbit_status: doing", "orbit_due: 2026-12-30", "rating: 5"]);
    app.put("Tasks/Report.md", task);
    assert.deepEqual((await service.normalizeAll({ folder: "Tasks" })).fields.map(use => use.field).filter(name => name !== "agent" && name !== "version"), ["rating"], "nobody is asked whether a task's properties shall go");
    assert.equal((await service.normalize("Tasks/Report.md")).changed, false);
    for (const name of ["orbit_review", "orbit_status", "orbit_due"]) await assert.rejects(service.normalizeAll({ removeFields: [name] }), new RegExp(`uses the property ${name}`));
    await assert.rejects(service.normalize("Orbit/README.md"), /stay as they are|keeps the properties/);
  });
});
