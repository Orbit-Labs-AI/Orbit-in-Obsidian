import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { obsidianStub, requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";
import { BANNED } from "../build.mjs";

const require = requireWithObsidian(import.meta.url);
const { ChoiceService, parseListSelection } = require("../plugins/orbit-personal/src/choice-service.js");
const { collectReminders } = require("../plugins/orbit-personal/src/reminders.js");
const catalog = require("../plugins/orbit-personal/src/catalog.js");
const { CHOICE_STATES } = require("../core/choice-state.js");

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

const DAMAGED = "{\"schema\": 1, \"id\": \"33333333";

async function service({ options = [{ id: "a", label: "Alpha", pros: "Small" }, { id: "b", label: "Beta" }], ...values } = {}) {
  const app = memoryApp(), plugin = recordPlugin(app), svc = new ChoiceService(plugin);
  await svc.start();
  const choice = await svc.create({ title: "Pick an editor", options, ...values });
  const file = svc.pathOf(choice.id), onDisk = () => JSON.parse(app.files.get(file));
  const elsewhere = patch => app.files.set(file, JSON.stringify({ ...onDisk(), updatedAt: new Date(Date.now() + 60000).toISOString(), rev: onDisk().rev + 1, ...patch }));
  return { app, plugin, svc, choice, file, onDisk, elsewhere };
}

function noteEditor(text, from, to) {
  const lines = () => editor.text.split("\n");
  const offset = at => lines().slice(0, at.line).reduce((sum, line) => sum + line.length + 1, 0) + at.ch;
  const editor = {
    text, from, to,
    getSelection: () => editor.text.slice(offset(editor.from), offset(editor.to)),
    getCursor: side => (side === "from" ? editor.from : editor.to),
    getLine: index => lines()[index] ?? "",
    replaceSelection(value) { editor.replaceRange(value, editor.from, editor.to); },
    replaceRange(value, start, end = start) { editor.text = editor.text.slice(0, offset(start)) + value + editor.text.slice(offset(end)); },
  };
  return editor;
}

const cardNode = (text = "") => ({
  text, children: [], listeners: {},
  empty() { this.children = []; },
  createDiv(opts = {}) { const n = cardNode(opts.text || ""); this.children.push(n); return n; },
  createSpan(opts = {}) { const n = cardNode(opts.text || ""); this.children.push(n); return n; },
  addEventListener(name, run) { this.listeners[name] = run; },
  allText() { return [this.text, ...this.children.map(c => c.allText())].filter(Boolean).join(" "); },
});

describe("Choices that change on two devices", () => {
  it("a change keeps what another device wrote before this device read it", async () => {
    const { svc, choice, elsewhere, onDisk } = await service();
    elsewhere({ context: "Written on the laptop" });
    await svc.update(choice.id, { priority: "high" });
    assert.equal(onDisk().context, "Written on the laptop");
    assert.equal(onDisk().priority, "high");
    assert.equal(svc.get(choice.id).context, "Written on the laptop");
  });

  it("a change made for an older state of the choice is refused, and the newer state is there to look at", async () => {
    const { svc, choice, elsewhere, onDisk } = await service();
    elsewhere({ context: "Written on the laptop" });
    await assert.rejects(svc.update(choice.id, { context: "Mine" }, { expected: choice }), error => error.code === "CONFLICT");
    assert.equal(onDisk().context, "Written on the laptop");
    assert.equal(svc.get(choice.id).context, "Written on the laptop");
    await svc.update(choice.id, { context: "Mine" }, { expected: svc.get(choice.id) });
    assert.equal(onDisk().context, "Mine");
  });

  it("a choice deleted on another device is not written again", async () => {
    const { app, svc, choice, file } = await service();
    app.files.delete(file);
    await assert.rejects(svc.update(choice.id, { priority: "high" }), /no longer exists/);
    assert.equal(app.files.has(file), false);
    assert.equal(svc.get(choice.id), null);
  });

  it("of a file and the copy a sync tool left beside it the newer one counts, whatever order they are read in", async () => {
    const { app, svc, choice, file, onDisk } = await service();
    const copy = file.replace(/\.json$/, ".sync-conflict-20261201.json");
    for (const [main, other] of [["2099-01-02", "2099-01-01"], ["2099-01-01", "2099-01-02"]]) {
      app.files.set(file, JSON.stringify({ ...onDisk(), title: "In the file", updatedAt: `${main}T00:00:00.000Z` }));
      app.files.set(copy, JSON.stringify({ ...onDisk(), title: "In the copy", updatedAt: `${other}T00:00:00.000Z` }));
      await svc.reload();
      assert.equal(svc.get(choice.id).title, main > other ? "In the file" : "In the copy");
    }
  });
});

describe("A choice on a device whose clock is behind", () => {
  it("keeps what is written here although a sync copy carries a later time", async () => {
    const { app, svc, choice, file, onDisk } = await service(), later = new Date(Date.now() + 3600000).toISOString();
    app.files.set(file.replace(/\.json$/, " (conflict).json"), JSON.stringify({ ...onDisk(), title: "In the copy", updatedAt: later }));
    await svc.reload();
    await svc.update(choice.id, { title: "Mine" });
    await svc.reload();
    assert.equal(svc.get(choice.id).title, "Mine");
    await svc.remove(choice.id);
    await svc.reload();
    assert.equal(svc.get(choice.id), null, "a deletion holds as well");
  });
});

describe("A choice that is being saved", () => {
  it("is waited for when Obsidian quits", async () => {
    const app = memoryApp(), quits = [], { write } = app.vault.adapter, svc = new ChoiceService(recordPlugin(app));
    app.workspace.on = (name, run) => { if (name === "quit") quits.push(run); return {}; };
    await svc.start();
    let release, waited = null, isDone = false;
    app.vault.adapter.write = (path, text) => new Promise(resolve => { release = () => resolve(write(path, text)); });
    const saved = svc.create({ title: "Last words" });
    for (const quit of quits) quit({ addPromise: promise => { waited = promise; } });
    void waited?.then(() => { isDone = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(waited && !isDone);
    release();
    await saved;
    await waited;
    svc.dispose();
  });
});

describe("Choices whose file cannot be read", () => {
  it("stay on screen as last known, are named as a problem, and their file is never replaced", async () => {
    const { app, plugin, svc, choice, file } = await service();
    app.files.set(file, DAMAGED);
    await svc.reload();
    assert.equal(svc.get(choice.id).title, "Pick an editor");
    assert.match(plugin.issues.get("choices"), new RegExp(`cannot be read.*${choice.id}`));
    await assert.rejects(svc.update(choice.id, { priority: "high" }), /cannot be read/);
    await assert.rejects(svc.remove(choice.id), /cannot be read/);
    assert.equal(app.files.get(file), DAMAGED);
    const later = new ChoiceService(plugin);
    await later.start();
    await assert.rejects(later.create({ id: choice.id, title: "Overwrite attempt" }), /already exists/);
    await assert.rejects(later.request("choice.get", { id: choice.id }), /cannot be read/);
    assert.equal(app.files.get(file), DAMAGED);
    app.files.set(file, JSON.stringify(choice));
    await svc.reload();
    assert.equal(plugin.issues.has("choices"), false);
  });

  it("a record without options, or of a newer version, is set aside instead of stopping the others", async () => {
    const { app, plugin, svc, choice } = await service();
    const id = "55555555-5555-4555-8555-555555555555", newer = "66666666-6666-4666-8666-666666666666";
    app.files.set(svc.pathOf(id), JSON.stringify({ schema: 1, id, title: "No options" }));
    app.files.set(svc.pathOf(newer), JSON.stringify({ ...choice, schema: 2, id: newer }));
    await svc.reload();
    assert.deepEqual(svc.list().map(record => record.id), [choice.id]);
    assert.match(plugin.issues.get("choices"), /^2 /);
  });

  it("a write that is cut off leaves the file as it was, and the refusal is a plain sentence", async t => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "orbit-choices-")), { app, svc } = await service(), at = p => path.join(folder, p);
    t.after(() => rm(folder, { recursive: true, force: true }));
    Object.assign(app.vault.adapter, {
      getBasePath: () => folder,
      exists: p => access(at(p)).then(() => true, () => false),
      list: async p => ({ files: (await readdir(at(p))).map(name => `${p}/${name}`), folders: [] }),
      read: p => readFile(at(p), "utf8"),
      write: async (p, text) => { await mkdir(path.dirname(at(p)), { recursive: true }); await writeFile(at(p), full ? text.slice(0, 20) : text); if (full) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", syscall: "write" }); },
    });
    let full = false;
    const choice = await svc.create({ title: "Pick a bike" }), file = at(svc.pathOf(choice.id)), before = await readFile(file, "utf8");
    full = true;
    t.mock.method(fs.promises, "rename", async () => { throw Object.assign(new Error("ENOSPC: no space left on device, rename"), { code: "ENOSPC", syscall: "rename" }); });
    await assert.rejects(svc.update(choice.id, { priority: "high" }), /^Error: The choice was not saved, because its file could not be written\. Try again\.$/);
    assert.equal(await readFile(file, "utf8"), before);
    assert.deepEqual(await readdir(path.dirname(file)), [path.basename(file)]);
    assert.equal(svc.get(choice.id).priority, "none");
  });

  it("the list is never empty while the files are read again", async () => {
    const { app, svc } = await service(), read = app.vault.adapter.read, seen = [];
    app.vault.adapter.read = async path => { seen.push(svc.list().length); return read(path); };
    await svc.reload();
    assert.deepEqual(seen, [1]);
  });
});

describe("The options of a choice", () => {
  it("keep their identity when an agent sends them by their words, so the picked option stays the picked one", async () => {
    const { svc, choice } = await service();
    await svc.conclude(choice.id, "a", "Small");
    const more = await svc.update(choice.id, { options: ["Beta", "Gamma", "  Alpha "] });
    assert.equal(more.chosenId, "a");
    assert.equal(more.status, "settled");
    assert.deepEqual(more.options.map(option => [option.id, option.label, option.pros]), [["b", "Beta", ""], ["option-2", "Gamma", ""], ["a", "Alpha", "Small"]]);
  });

  it("a new option never takes the place of the picked one that was left out", async () => {
    const { svc, choice } = await service({ options: ["Alpha", "Beta"] });
    await svc.conclude(choice.id, choice.options[0].id);
    const next = await svc.update(choice.id, { options: ["Gamma", "Beta"] });
    assert.equal(next.chosenId, "");
    assert.equal(next.status, "open");
  });

  it("and long texts are refused, never cut", async () => {
    const { svc, choice, onDisk } = await service(), before = JSON.stringify(onDisk());
    const options = Array.from({ length: 21 }, (_, index) => `Option ${index}`);
    await assert.rejects(svc.update(choice.id, { options }), /at most 20 options/);
    await assert.rejects(svc.update(choice.id, { options: ["x".repeat(201), "Beta"] }), /more than 200 characters/);
    await assert.rejects(svc.update(choice.id, { context: "x".repeat(10001) }), /more than 10000 characters/);
    await assert.rejects(svc.create({ title: "Long", rationale: "x".repeat(10001) }), /more than 10000 characters/);
    assert.equal(JSON.stringify(onDisk()), before);
  });

  it("a revisit date that no calendar has is refused", async () => {
    const { svc, choice } = await service();
    await assert.rejects(svc.update(choice.id, { revisitAt: "2027-02-31" }), /Invalid revisit date/);
    await svc.update(choice.id, { revisitAt: "2028-02-29" });
    assert.equal(svc.get(choice.id).revisitAt, "2028-02-29");
  });

  it("a choice that an earlier version stored with such a date can still be settled, archived and edited", async () => {
    const { svc, choice, elsewhere, onDisk } = await service();
    elsewhere({ revisitAt: "2027-02-31" });
    await svc.conclude(choice.id, "a");
    await svc.archive(choice.id, false);
    await svc.update(choice.id, { title: "Pick one", revisitAt: "2027-02-31" });
    assert.deepEqual([onDisk().title, onDisk().status, onDisk().revisitAt], ["Pick one", "settled", "2027-02-31"]);
    await svc.update(choice.id, { revisitAt: "" });
    assert.equal(onDisk().revisitAt, "");
  });
});

describe("A choice made from a list in a note", () => {
  const list = "Which one?\n- Alpha\n- Beta\nThe end";
  it("replaces the selected list", async () => {
    const { svc } = await service(), editor = noteEditor(list, { line: 0, ch: 0 }, { line: 2, ch: 6 });
    const created = await svc.insertFromEditor(editor, { path: "Notes/A.md", basename: "A" });
    assert.equal(created.title, "Which one?");
    assert.equal(editor.text, `\`\`\`orbit-choice\n{"id":"${created.id}"}\n\`\`\`\n\nThe end`);
  });

  it("leaves the text alone when something else is selected by the time the choice is saved", async () => {
    const { app, svc } = await service(), editor = noteEditor(list, { line: 0, ch: 0 }, { line: 2, ch: 6 });
    const write = app.vault.adapter.write;
    app.vault.adapter.write = async (...args) => { editor.from = { line: 3, ch: 0 }; editor.to = { line: 3, ch: 7 }; return write(...args); };
    const created = await svc.insertFromEditor(editor, { path: "Notes/A.md", basename: "A" });
    assert.equal(editor.text, `${list}\n\`\`\`orbit-choice\n{"id":"${created.id}"}\n\`\`\`\n`);
  });

  it("keeps a list that is too long for a choice", async () => {
    const { svc } = await service(), long = Array.from({ length: 25 }, (_, index) => `- Option ${index}`).join("\n");
    const editor = noteEditor(long, { line: 0, ch: 0 }, { line: 24, ch: 11 });
    await assert.rejects(svc.insertFromEditor(editor, { path: "Notes/A.md", basename: "A" }), /at most 20 options/);
    assert.equal(editor.text, long);
  });
});

describe("Notes and cards of a choice", () => {
  it("a note renamed before the choices are read is followed, and one choice that cannot be written does not stop the others", async () => {
    const { app, plugin, svc, choice, file } = await service({ links: { notes: ["Notes/A.md"] } });
    const other = await svc.create({ title: "Pick a bike", links: { notes: ["Notes/A.md"] } });
    const starting = new ChoiceService(plugin), rename = starting.renameNote("Notes/A.md", "Notes/B.md");
    await starting.start();
    await rename;
    assert.deepEqual(starting.get(choice.id).links.notes, ["Notes/B.md"]);
    app.files.set(file, DAMAGED);
    await starting.renameNote("Notes/B.md", "Notes/C.md");
    assert.deepEqual(starting.get(other.id).links.notes, ["Notes/C.md"]);
  });

  it("a card says that the choices are loading, that a file cannot be read or that the choice was deleted, each in its own words", async () => {
    const { app, plugin, svc, choice, file } = await service(), starting = new ChoiceService(plugin), host = cardNode();
    starting.renderCodeBlock(JSON.stringify({ id: choice.id }), host, null);
    const later = cardNode(), children = [];
    starting.renderCodeBlock(JSON.stringify({ id: choice.id }), later, { addChild: child => children.push(child) });
    assert.match(host.allText(), /Loading/);
    await starting.start();
    assert.match(later.allText(), /Pick an editor/);
    await starting.remove(choice.id);
    assert.match(later.allText(), /was deleted/);
    app.files.set(file, DAMAGED);
    const fresh = new ChoiceService(plugin);
    await fresh.start();
    fresh.renderCodeBlock(JSON.stringify({ id: choice.id }), host, null);
    assert.match(host.allText(), /cannot be read/);
    children[0].unload();
    svc.dispose();
  });

  it("a card brings the styles of its chips along, also in a window that shows nothing else of Orbit", async () => {
    const { svc, choice } = await service(), env = renderEnv(), host = env.element("div", { parent: env.doc.body });
    const make = tag => function (opts = {}) { const n = env.element(tag, { parent: this, className: opts.cls || "" }); n.textContent = opts.text || ""; return Object.assign(n, methods); };
    const methods = { empty() { this.replaceChildren(); }, createDiv: make("div"), createSpan: make("span") };
    svc.renderCodeBlock(JSON.stringify({ id: choice.id }), Object.assign(host, methods), null);
    assert.ok(env.doc.querySelector("[data-orbit-kit]"));
    assert.match(host.textContent, /Pick an editor/);
  });

  it("a click on a card says what is missing when Board is turned off", async () => {
    const { svc, choice } = await service(), host = cardNode();
    svc.renderCodeBlock(JSON.stringify({ id: choice.id }), host, null);
    obsidianStub.notices.length = 0;
    host.children[0].listeners.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(obsidianStub.notices.join(), /Orbit Board/);
  });
});

describe("The words of the Choice Log in Chinese", () => {
  const i18n = require("../../orbit-core/runtime/i18n.js");
  const onlyFrom = id => {
    const entry = require.resolve(`../plugins/${id}/src/plugin.js`);
    delete require.cache[entry];
    i18n.resetCatalogs();
    require(entry);
    i18n.configureI18n({ language: "zh-CN" });
  };
  const inChinese = check => { try { check(); } finally { i18n.resetCatalogs(); } };

  it("call the state of an open choice 待定 in Board and on a card, and keep 打开 for the action", async () => {
    const { svc, choice } = await service(), host = cardNode();
    inChinese(() => {
      for (const id of ["orbit-personal", "orbit-board"]) {
        onlyFrom(id);
        assert.deepEqual([...Object.values(CHOICE_STATES), "Open"].map(word => i18n.t(word)), ["待定", "已选定", "已归档", "打开"], id);
      }
      onlyFrom("orbit-personal");
      svc.renderCodeBlock(JSON.stringify({ id: choice.id }), host, null);
      assert.match(host.allText(), /^待定 /);
    });
  });

  it("are the ones that a plugin's own catalog gives, never hidden by a catalog registered before it", () => {
    inChinese(() => {
      for (const id of ["orbit-personal", "orbit-board"]) {
        onlyFrom(id);
        for (const [key, text] of Object.entries(require(`../plugins/${id}/src/catalog.js`))) assert.equal(i18n.t(key), text, `${id}: ${key}`);
      }
    });
  });
});
