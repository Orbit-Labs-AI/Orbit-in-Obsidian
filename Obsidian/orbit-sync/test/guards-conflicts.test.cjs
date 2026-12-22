"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const HOST = new Proxy({ Platform: {}, setIcon() {}, Modal: class Modal { constructor(app) { this.app = app; } } }, { get: (target, key) => (key in target ? target[key] : class {}) });
const load = Module._load;
Module._load = function hosted(request, parent, isMain) { return request === "obsidian" ? HOST : load.call(this, request, parent, isMain); };
const { ConflictStore } = require("../src/conflicts");
const { t } = require("../../orbit-core/runtime/i18n");

const FOLDER = "Collaboration/conflicts", LEGACY = "Agent/collaboration/conflicts";
const ID1 = "11111111-1111-4111-8111-111111111111", ID2 = "22222222-2222-4222-8222-222222222222";
const record = (id, fields = {}) => ({ schema: 1, id, path: "notes/plan.md", kind: "text", at: Date.parse("2026-11-20T10:00:00Z"), line: 2, from: 0, to: 0,
  quote: "", prefix: "", suffix: "", base: "", ours: "", theirs: "", oursLogin: "bob", theirsLogin: "maint", copyPath: "", ...fields });

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function vaultOf(files, { folders = [FOLDER], list } = {}) {
  const deleted = [], processed = [];
  const fileOf = name => (files.has(name) ? { path: name, extension: name.split(".").pop() } : null);
  const adapter = {
    exists: async name => files.has(name) || [...files.keys()].some(key => key.startsWith(`${name}/`)),
    list: list || (async dir => ({ files: [...files.keys()].filter(key => key.startsWith(`${dir}/`) && !key.slice(dir.length + 1).includes("/")), folders: [] })),
    read: async name => { if (!files.has(name)) throw Object.assign(new Error("missing"), { code: "ENOENT" }); return files.get(name); },
    remove: async name => { files.delete(name); deleted.push(name); },
    stat: async name => (files.has(name) ? { mtime: 1, size: files.get(name).length } : null),
  };
  const vault = {
    adapter,
    getAbstractFileByPath: fileOf,
    delete: async file => { files.delete(file.path); deleted.push(file.path); },
    process: async (file, change) => { const before = files.get(file.path), next = change(before); if (next !== before) { files.set(file.path, next); processed.push(file.path); } return next; },
    readBinary: async file => Buffer.from(files.get(file.path)),
    modifyBinary: async (file, data) => { files.set(file.path, Buffer.from(data).toString("latin1")); },
    createBinary: async (name, data) => { files.set(name, Buffer.from(data).toString("latin1")); },
  };
  const app = { vault, fileManager: { trashFile: vault.delete }, workspace: { getLeavesOfType: () => [] } };
  const plugin = { app, engine: { changedSince: async () => false }, conflictFolder: () => FOLDER, conflictFolders: () => folders };
  return { store: new ConflictStore(plugin), app, deleted, processed };
}
const recordFile = (id, folder = FOLDER) => `${folder}/${id}.json`;
const json = value => JSON.stringify(value);

test("A load that started before a newer load never replaces the newer load's list", async () => {
  const files = new Map([[recordFile(ID1), json(record(ID1))]]);
  const gate = deferred();
  let calls = 0;
  const listing = async dir => {
    calls += 1;
    const names = [...files.keys()].filter(key => key.startsWith(`${dir}/`));
    if (calls === 1) await gate.promise;
    return { files: names, folders: [] };
  };
  const { store } = vaultOf(files, { list: listing });
  const first = store.load();
  await new Promise(done => setImmediate(done));
  files.set(recordFile(ID2), json(record(ID2)));
  const second = store.load();
  await new Promise(done => setImmediate(done));
  gate.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(store.list().map(item => item.id).sort(), [ID1, ID2]);
});

test("Loads that pile up while one runs share one more read of the folder", async () => {
  const files = new Map([[recordFile(ID1), json(record(ID1))]]);
  const gate = deferred();
  let lists = 0;
  const listing = async dir => { lists += 1; if (lists === 1) await gate.promise; return { files: [...files.keys()].filter(key => key.startsWith(`${dir}/`)), folders: [] }; };
  const { store } = vaultOf(files, { list: listing });
  const running = store.load();
  await new Promise(done => setImmediate(done));
  const waiting = [store.load(), store.load(), store.load()];
  gate.resolve();
  await Promise.all([running, ...waiting]);
  assert.equal(lists, 2);
  assert.deepEqual(store.list().map(item => item.id), [ID1]);
});

test("A record resolved while a load reads the folder does not come back", async () => {
  const files = new Map([[recordFile(ID1), json(record(ID1, { quote: "kept", ours: "kept", theirs: "other" }))], ["notes/plan.md", "a\n\nkept\n"]]);
  const { store } = vaultOf(files);
  await store.load();
  const gate = deferred();
  const read = store.app.vault.adapter.read;
  store.app.vault.adapter.read = async name => { const text = await read(name); await gate.promise; return text; };
  const loading = store.load();
  await new Promise(done => setImmediate(done));
  store.app.vault.adapter.read = read;
  await store.resolve(ID1, "keep");
  gate.resolve();
  await loading;
  assert.equal(store.get(ID1), null);
  assert.deepEqual(store.list(), []);
});

test("A load reads the active layout's folder first and the other layout's while legacy records remain; a record not yet readable is skipped", async () => {
  const files = new Map([
    [recordFile(ID1), json(record(ID1, { quote: "new" }))],
    [recordFile(ID1, LEGACY), json(record(ID1, { quote: "old" }))],
    [recordFile(ID2, LEGACY), json(record(ID2))],
    [`${FOLDER}/33333333-3333-4333-8333-333333333333.json`, "{\"schema\": 1, \"id\""],
  ]);
  const { store } = vaultOf(files, { folders: [LEGACY, FOLDER] });
  await store.load();
  assert.deepEqual(store.list().map(item => [item.id, item.quote]).sort(), [[ID1, "new"], [ID2, ""]]);
});

test("Theirs replaces the kept passage, found by its exact context, and the note keeps its byte-order mark and line endings", async () => {
  const note = "\uFEFF# Plan\r\n\r\nThe meeting is on Tuesday.\r\n\r\nEnd.\r\n";
  const files = new Map([["notes/plan.md", note], [recordFile(ID1), json(record(ID1, { from: 8, to: 35, quote: "The meeting is on Tuesday.\n", prefix: "# Plan\n\n", suffix: "\nEnd.\n", ours: "The meeting is on Tuesday.\n", theirs: "The meeting is on Friday.\n" }))]]);
  const { store, deleted } = vaultOf(files);
  await store.load();
  await store.resolve(ID1, "theirs");
  assert.equal(files.get("notes/plan.md"), "\uFEFF# Plan\r\n\r\nThe meeting is on Friday.\r\n\r\nEnd.\r\n");
  assert.deepEqual(deleted, [recordFile(ID1)]);
  assert.equal(store.get(ID1), null);
});

test("Both keeps the kept passage and adds theirs below it as its own paragraph", async () => {
  const files = new Map([["notes/plan.md", "# Plan\n\nMine.\n\nEnd.\n"], [recordFile(ID1), json(record(ID1, { from: 8, to: 14, quote: "Mine.\n", prefix: "# Plan\n\n", suffix: "\nEnd.\n", ours: "Mine.\n", theirs: "Theirs.\n" }))]]);
  const { store } = vaultOf(files);
  await store.load();
  await store.resolve(ID1, "both");
  assert.equal(files.get("notes/plan.md"), "# Plan\n\nMine.\n\nTheirs.\n\nEnd.\n");
});

test("A passage that changed since the conflict is not guessed: the resolution stops and the record stays", async () => {
  const files = new Map([["notes/plan.md", "# Plan\n\nRewritten.\n"], [recordFile(ID1), json(record(ID1, { from: 8, to: 14, quote: "Mine.\n", prefix: "# Plan\n\n", suffix: "", ours: "Mine.\n", theirs: "Theirs.\n" }))]]);
  const { store } = vaultOf(files);
  await store.load();
  await assert.rejects(store.resolve(ID1, "theirs"), { message: t("The passage changed since the conflict. Open the note and edit it by hand.") });
  assert.equal(files.get("notes/plan.md"), "# Plan\n\nRewritten.\n");
  assert.ok(store.get(ID1));
  assert.ok(files.has(recordFile(ID1)));
});

test("A passage that was rewritten is not looked for elsewhere: the same words in another place stay, and a passage whose neighbours changed is still found", async () => {
  const passage = { from: 8, to: 22, quote: "Meet on Monday.", prefix: "# Plan\n\n", suffix: "\n\n## Minutes\n", ours: "Meet on Monday.", theirs: "Meet on Friday." };
  for (const [name, note, expected] of [
    ["rewritten here, repeated there", "# Plan\n\nMeet on Tuesday.\n\n## Minutes\n\nMeet on Monday.\n", null],
    ["the heading above changed", "# Plan for May\n\nMeet on Monday.\n\n## Minutes\n\nNone.\n", "# Plan for May\n\nMeet on Friday.\n\n## Minutes\n\nNone.\n"],
    ["the heading below changed", "# Plan\n\nMeet on Monday.\n\n## Notes\n", "# Plan\n\nMeet on Friday.\n\n## Notes\n"],
  ]) {
    const files = new Map([["notes/plan.md", note], [recordFile(ID1), json(record(ID1, passage))]]);
    const { store } = vaultOf(files);
    await store.load();
    if (expected) await store.resolve(ID1, "theirs");
    else await assert.rejects(store.resolve(ID1, "theirs"), { message: t("The passage changed since the conflict. Open the note and edit it by hand.") }, name);
    assert.equal(files.get("notes/plan.md"), expected ?? note, name);
  }
});

function passages(...parts) {
  const path = "notes/plan.md", text = parts.map(p => typeof p === "string" ? p : p[0]).join(""), files = new Map([[path, text]]);
  const ids = [ID1, ID2, "33333333-3333-4333-8333-333333333333"];
  let from = 0, n = 0;
  for (const part of parts) {
    if (typeof part === "string") { from += part.length; continue; }
    const [quote, theirs] = part, to = from + quote.length, id = ids[n++];
    const prefix = text.slice(Math.max(0, from - 64), from), suffix = text.slice(to, to + 64);
    files.set(recordFile(id), json(record(id, { from, to, quote, prefix, suffix, ours: quote, theirs })));
    from = to;
  }
  return { ...vaultOf(files), ids: ids.slice(0, n), text: () => files.get(path), put: value => files.set(path, value) };
}

test("a deleted line can be taken back before or after settling a nearby passage", async () => {
  const time = ["- 时间：周五上午九点\n", "- 时间：周三下午三点半\n"], travel = ["", "- 交通：坐高铁去，票由安娜订\n"];
  for (const order of [[ID1, ID2], [ID2, ID1]]) {
    const c = passages("# 周会\n\n", time, "- 地点：线上会议\n", travel, "\n## 备注\n");
    for (const id of order) { await c.store.load(); await c.store.resolve(id, "theirs"); }
    assert.equal(c.text(), "# 周会\n\n" + time[1] + "- 地点：线上会议\n" + travel[1] + "\n## 备注\n");
    assert.equal(c.store.list().length, 0);
  }
});

test("a repeated line is settled in the section whose position and full context still match", async () => {
  const owner = ["- 负责人：小黄\n", "- 负责人：小杨\n"];
  const c = passages("## 官网\n", owner[0], "\n## 海报\n", owner, "- 状态：未开始\n");
  await c.store.load();
  await c.store.resolve(ID1, "theirs");
  assert.equal(c.text(), "## 官网\n- 负责人：小黄\n\n## 海报\n- 负责人：小杨\n- 状态：未开始\n");
});

test("neither a repeated line nor a deletion is matched by its offset alone", async () => {
  for (const quote of ["Monday.\n", ""]) {
    const c = passages("# First\nMonday.\n\n## Plans\n", [quote, "Friday.\n"], "\nEnd.\n");
    const edited = c.text().replace("Plans", "Notes");
    c.put(edited);
    await c.store.load();
    await assert.rejects(c.store.resolve(ID1, "theirs"), { message: t("The passage changed since the conflict. Open the note and edit it by hand.") });
    assert.equal(c.text(), edited);
    assert.ok(c.store.get(ID1));
  }
});

test("a line with no recorded neighbours cannot pick one of two identical lines", async () => {
  const c = passages(["Monday.\n", "Friday.\n"]);
  c.put("Monday.\nMonday.\n");
  await c.store.load();
  await assert.rejects(c.store.resolve(ID1, "theirs"), { message: t("The passage changed since the conflict. Open the note and edit it by hand.") });
  assert.equal(c.text(), "Monday.\nMonday.\n");
});

test("two choices about the same gap are not neighbouring passages", async () => {
  const c = passages("# Plan\n\n", ["", "Tuesday.\n"], ["", "Friday.\n"], "\nEnd.\n");
  await c.store.load();
  await c.store.resolve(ID1, "theirs");
  await assert.rejects(c.store.resolve(ID2, "theirs"), { message: t("The passage changed since the conflict. Open the note and edit it by hand.") });
  assert.equal(c.text(), "# Plan\n\nTuesday.\n\nEnd.\n");
});

test("the first and last passages keep their place when someone edits the neighbouring line", async () => {
  const total = ["Total: 850\n", "Total: 900\n"], travel = "Travel: 300\n";
  for (const c of [passages(total, "\n", travel), passages(travel, "\n", total)]) {
    c.put(c.text().replace("300", "350"));
    const expected = c.text().replace("850", "900");
    await c.store.load();
    await c.store.resolve(ID1, "theirs");
    assert.equal(c.text(), expected);
  }
});

for (const choice of ["theirs", "both"]) {
  const chosen = pair => choice === "theirs" ? pair[1] : pair.join("\n");
  test(`the last two passages can be settled from top to bottom: ${choice}`, async () => {
    const heading = "# 周会\n\n大家先看上周的进展。\n\n";
    const time = ["- 时间：周四上午十点\n", "- 时间：周五下午三点\n"], room = ["- 地点：线上会议\n", "- 地点：三楼会议室\n"];
    const c = passages(heading, time, "\n", room);
    for (const id of c.ids) { await c.store.load(); await c.store.resolve(id, choice); }
    assert.equal(c.text(), heading + chosen(time) + "\n" + chosen(room));
  });

  test(`a passage between two settled conflicts can still be settled after the cards reload: ${choice}`, async () => {
    const heading = "# 会议\n\n", end = "\n## 备注\n\n无。\n";
    const a = ["- 设计例会：周五\n", "- 设计例会：周二下午三点\n"], b = ["- 产品例会：周六\n", "- 产品例会：周三下午四点\n"], d = ["- 增长例会：周日\n", "- 增长例会：周四下午五点\n"];
    const c = passages(heading, a, "\n", b, "\n", d, end);
    for (const index of [0, 2, 1]) { await c.store.load(); await c.store.resolve(c.ids[index], choice); }
    assert.equal(c.text(), heading + [a, b, d].map(chosen).join("\n") + end);
  });
}

test("settling one passage never makes another choice replace what somebody wrote there since the conflict", async () => {
  const c = passages("# Plan\n\n", ["We meet on Monday.\n", "We meet on Friday.\n"], "\n", ["Anna brings the budget.\n", "Bob brings the budget.\n"], "\nEnd.\n");
  c.put(c.text().replace("Anna brings the budget.", "Nobody brings a budget."));
  await c.store.load();
  await c.store.resolve(ID1, "theirs");
  await assert.rejects(c.store.resolve(ID2, "theirs"), { message: t("The passage changed since the conflict. Open the note and edit it by hand.") });
  assert.equal(c.text(), "# Plan\n\nWe meet on Friday.\n\nNobody brings a budget.\n\nEnd.\n");
});

test("of two conflicts about one passage, the second does not replace what was chosen for the first", async () => {
  const at = { from: 8, to: 16, quote: "Monday.\n", prefix: "# Plan\n\n", suffix: "\nEnd.\n", ours: "Monday.\n" };
  const files = new Map([["notes/plan.md", "# Plan\n\nMonday.\n\nEnd.\n"], [recordFile(ID1), json(record(ID1, { ...at, theirs: "Tuesday.\n" }))], [recordFile(ID2), json(record(ID2, { ...at, theirs: "Friday.\n" }))]]);
  const { store } = vaultOf(files);
  await store.load();
  await store.resolve(ID1, "theirs");
  await assert.rejects(store.resolve(ID2, "theirs"), { message: t("The passage changed since the conflict. Open the note and edit it by hand.") });
  assert.equal(files.get("notes/plan.md"), "# Plan\n\nTuesday.\n\nEnd.\n");
});

test("a rewritten last line is not replaced in a new section or at the end of a longer line", async () => {
  for (const changed of ["# Plan\n\nTuesday.\n\n## Minutes\n\nMonday.\n", "# Minutes\n\nNot on Monday.\n"]) {
    const c = passages("# Plan\n\n", ["Monday.\n", "Friday.\n"]);
    c.put(changed);
    await c.store.load();
    await assert.rejects(c.store.resolve(ID1, "theirs"), { message: t("The passage changed since the conflict. Open the note and edit it by hand.") });
    assert.equal(c.text(), changed);
    assert.ok(c.store.get(ID1));
  }
});

test("A property keeps its place in the note's properties: the same line in the text below is not taken for it", async () => {
  const property = { kind: "frontmatter", from: 24, to: 38, quote: "status: review", prefix: "---\nupdated: 2026-01-09\n", suffix: "\n---\n\n# Page\n", ours: "status: review", theirs: "status: done" };
  for (const [name, note, expected] of [
    ["changed since, repeated in the text", "---\nupdated: 2026-01-12\nstatus: draft\n---\n\nstatus: review\n", null],
    ["every neighbour changed", "---\nupdated: 2026-01-12\nstatus: review\nOwner: bob\n---\n\n# Plan\n", "---\nupdated: 2026-01-12\nstatus: done\nOwner: bob\n---\n\n# Plan\n"],
  ]) {
    const files = new Map([["notes/plan.md", note], [recordFile(ID1), json(record(ID1, property))]]);
    const { store } = vaultOf(files);
    await store.load();
    if (expected) await store.resolve(ID1, "theirs");
    else await assert.rejects(store.resolve(ID1, "theirs"), { message: t("The passage changed since the conflict. Open the note and edit it by hand.") }, name);
    assert.equal(files.get("notes/plan.md"), expected ?? note, name);
  }
});

test("A resolution changes the file of an open note, at the passage's place in it, and leaves the editor to Obsidian", async () => {
  const files = new Map([["notes/plan.md", "\uFEFF# Plan\n\nMine.\n"], [recordFile(ID1), json(record(ID1, { from: 8, to: 14, quote: "Mine.\n", prefix: "# Plan\n\n", suffix: "", ours: "Mine.\n", theirs: "Theirs.\n" }))]]);
  const { store, app, processed } = vaultOf(files);
  const touched = [], shown = "# Plan\n\nMine.\n", file = app.vault.getAbstractFileByPath("notes/plan.md");
  app.vault.getAbstractFileByPath = (find => name => (name === file.path ? file : find(name)))(app.vault.getAbstractFileByPath);
  const editor = { getValue: () => shown, replaceRange: () => touched.push("edit") };
  app.workspace.getLeavesOfType = () => [{ view: { file, editor, lastSavedData: shown, dirty: false, getViewData: () => shown, save: async () => touched.push("save") } }];
  await store.load();
  await store.resolve(ID1, "theirs");
  assert.equal(files.get("notes/plan.md"), "\uFEFF# Plan\n\nTheirs.\n");
  assert.deepEqual(processed, ["notes/plan.md"]);
  assert.deepEqual(touched, []);
});

test("a choice at the JSON root writes the selected list or primitive, but never replaces a newer root", async () => {
  for (const [ours, theirs] of [['["a","mine"]', '["a","other"]'], ["2", "0"], ['"mine"', "false"], ["true", "null"]]) {
    const path = "s/root.json", files = new Map([[path, "42\n"], [recordFile(ID1), json(record(ID1, { path, kind: "json", pointer: [], ours, theirs }))]]);
    const { store } = vaultOf(files);
    await store.load();
    await assert.rejects(store.resolve(ID1, "theirs"));
    assert.equal(files.get(path), "42\n");
    assert.ok(store.get(ID1));
    files.set(path, `${ours}\n`);
    await store.resolve(ID1, "theirs");
    assert.equal(files.get(path), `${theirs}\n`);
    assert.ok(!store.get(ID1));
  }
});

test("A JSON record takes theirs at its pointer and keeps the file's layout; only theirs is offered", async () => {
  const settings = '{\n\t"theme": "dark",\n\t"size": 14\n}\n';
  const files = new Map([["s/app.json", settings], [recordFile(ID1), json(record(ID1, { path: "s/app.json", kind: "json", pointer: ["size"], ours: "14", theirs: "16" }))]]);
  const { store } = vaultOf(files);
  await store.load();
  await assert.rejects(store.resolve(ID1, "both"), { message: t("Only one version of a setting can stay.") });
  await store.resolve(ID1, "theirs");
  assert.equal(files.get("s/app.json"), '{\n\t"theme": "dark",\n\t"size": 16\n}\n');
});

test("A deleted record deletes the file only for theirs; a binary record's copy replaces the file for theirs and goes for keep", async () => {
  const files = new Map([["notes/gone.md", "text\n"], [recordFile(ID1), json(record(ID1, { path: "notes/gone.md", kind: "deleted" }))],
    ["img.png", "ours"], ["img (conflict maint 2026-11-20 1000).png", "theirs"], [recordFile(ID2), json(record(ID2, { path: "img.png", kind: "binary", copyPath: "img (conflict maint 2026-11-20 1000).png" }))]]);
  const { store } = vaultOf(files);
  await store.load();
  await assert.rejects(store.resolve(ID1, "both"), { message: t("Only one version of this file can stay.") });
  await store.resolve(ID1, "theirs");
  assert.equal(files.has("notes/gone.md"), false);
  await store.resolve(ID2, "theirs");
  assert.equal(files.get("img.png"), "theirs");
  assert.equal(files.has("img (conflict maint 2026-11-20 1000).png"), false);
  assert.deepEqual(store.list(), []);
});

test("A moved or special record offers keep only", async () => {
  const files = new Map([[recordFile(ID1), json(record(ID1, { kind: "moved", copyPath: "notes/plan (conflict maint 2026-11-20 1000).md" }))], [recordFile(ID2), json(record(ID2, { kind: "special" }))]]);
  const { store } = vaultOf(files);
  await store.load();
  for (const id of [ID1, ID2]) await assert.rejects(store.resolve(id, "theirs"), { message: t("Only one version of this file can stay.") });
  await store.resolve(ID1, "keep");
  assert.equal(store.get(ID1), null);
});

test("Got it on a note that two members renamed differently closes the card and leaves both notes as they are", async () => {
  const notes = [["notes/Summer.md", "Bob's text\n"], ["notes/Winter.md", "Anna's text\n"]];
  const files = new Map([...notes, [recordFile(ID1), json(record(ID1, { kind: "special", path: "notes/Summer.md", base: "notes/Plan.md", ours: "notes/Summer.md", theirs: "notes/Winter.md" }))]]);
  const { store } = vaultOf(files);
  await store.load();
  for (const choice of ["theirs", "both"]) await assert.rejects(store.resolve(ID1, choice), { message: t("Only one version of this file can stay.") });
  await store.resolve(ID1, "keep");
  assert.deepEqual([...files], notes);
});

test("Keep removes a passage's long copy, and a second resolve of the same record is told it was resolved", async () => {
  const files = new Map([["notes/plan.md", "Mine.\n"], ["notes/plan (conflict maint 2026-11-20 1000).md", "long\n"], [recordFile(ID1), json(record(ID1, { quote: "Mine.\n", copyPath: "notes/plan (conflict maint 2026-11-20 1000).md" }))]]);
  const { store } = vaultOf(files);
  await store.load();
  const [first, second] = await Promise.allSettled([store.resolve(ID1, "keep"), store.resolve(ID1, "keep")]);
  assert.equal(first.status, "fulfilled");
  assert.equal(second.reason?.message, t("This conflict was already resolved."));
  assert.equal(files.has("notes/plan (conflict maint 2026-11-20 1000).md"), false);
  assert.equal(files.get("notes/plan.md"), "Mine.\n");
});

test("A disputed field of a task: theirs changes the data, the box, the section and the readable line together, wherever the task stands by then", async () => {
  const personal = require("../../orbit-core/collab/personal-tasks"), { mergeFile } = require("../src/merge");
  const path = "团队/成员与分工/Bob B (@bob)/任务与待办.md", id = index => `0000000${index}-0000-4000-8000-000000000000`;
  const change = (raw, index, patch) => personal.updatePersonalTask(raw, id(index), { updatedBy: "bob", ...patch }, { path });
  const base = [1, 2].reduce((raw, index) => personal.appendTask(raw, {
    version: 1, id: id(index), owner: "bob", title: `Task ${index}`, status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none", createdAt: "2026-12-01T08:00:00.000Z",
  }, "", { path }), "---\nOwner: bob\n---\n");
  const stateOf = (raw, index) => { const task = personal.parsePersonalTasks(raw).tasks.find(entry => entry.data.id === id(index)); return [task.data.status, task.checkbox, task.section, task.shown]; };
  const clash = async (ours, theirs, { later = raw => raw, windows = false } = {}) => {
    const merged = mergeFile({ path, base: Buffer.from(base), ours: Buffer.from(change(base, 1, ours)), theirs: Buffer.from(change(base, 1, { updatedBy: "alice", ...theirs })), theirsLogin: "alice" });
    assert.equal(merged.conflicts.length, 1);
    const written = later(String(merged.content)), raw = windows ? `\uFEFF${written.replace(/\n/g, "\r\n")}` : written;
    const files = new Map([[recordFile(ID1), json(record(ID1, { path, ...merged.conflicts[0] }))], [path, raw]]), { store } = vaultOf(files);
    store.plugin.selfLogin = () => "bob";
    await store.load();
    return { files, store, raw };
  };

  const status = await clash({ status: "in-progress" }, { status: "done" }, { later: raw => change(raw, 2, { status: "canceled", title: "Renamed since" }) });
  await status.store.resolve(ID1, "theirs");
  assert.deepEqual([stateOf(status.files.get(path), 1), stateOf(status.files.get(path), 2)], [["done", "x", "done", "Task 1"], ["canceled", " ", "canceled", "Renamed since"]]);
  assert.deepEqual(status.store.list(), []);

  const title = await clash({ title: "Ship it" }, { title: "Ship the release" }, { windows: true, later: raw => raw.replace("Ship it ^", "Ship it 下午请联系林老师 ^") });
  await title.store.resolve(ID1, "theirs");
  assert.equal(stateOf(title.files.get(path), 1)[3], "Ship the release 下午请联系林老师");
  assert.ok(title.files.get(path).startsWith("\uFEFF---\r\n") && !/[^\r]\n/.test(title.files.get(path)));

  const due = await clash({ due: "2026-12-30" }, { due: "2026-12-31" });
  await due.store.resolve(ID1, "theirs");
  assert.match(due.files.get(path), /截止：2026-12-31 <!-- orbit-meta -->/);

  const moved = await clash({ due: "2026-12-30" }, { due: "2026-12-31" }, { later: raw => change(raw, 1, { due: "2027-01-05" }) });
  await assert.rejects(moved.store.resolve(ID1, "theirs"), error => error.message === t("The passage changed since the conflict. Open the note and edit it by hand."));
  assert.equal(moved.files.get(path), moved.raw);
  assert.equal(moved.store.list().length, 1);
  await moved.store.resolve(ID1, "keep");
  assert.deepEqual([moved.files.get(path), moved.store.list()], [moved.raw, []]);
});
