"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { seededRepos, engineFor, gitWith } = require("./engine-helpers.cjs");
const { createSandbox } = require("../../orbit-collab-core/test/load.cjs");
const { createOperation, operationText, withState } = createSandbox().source("orbit-collab-core/lifecycle-records.js");
const layout = require("../../orbit-collab-core/store-layout");
const { parseAccess } = require("../../orbit-collab-core/access");
const { Journal } = require("../../orbit-core/collab/journal");
const { HistoryStore } = require("../../orbit-collab-core/history-store");
const { compactHistory } = require("../../orbit-collab-core/history-compact");
const { noteRemovals, removeRecord, storeRemovals } = require("../../orbit-core/collab/store-removals");

const STORE = "Collaboration", MONTH = "2026-09", LATER = Date.UTC(2026, 11, 1), MINUTE = 60000;
const [rootName, active] = [layout.storeRootName(), layout.currentLayout()];
layout.setStoreRoot(STORE);
layout.setLayout(2);
after(() => { layout.setStoreRoot(rootName); layout.setLayout(active); });

const uuid = (kind, n) => `${kind}${String(n).padStart(7, "0")}-0000-4000-8000-000000000000`;
const at = n => new Date(Date.UTC(2026, 8, 1) + n * MINUTE).toISOString();
const text = value => `${JSON.stringify(value, null, 2)}\n`;
const files = (count, folder, make) => Object.fromEntries(Array.from({ length: count }, (_, n) => make(n)).flat().map(value => [`${STORE}/${folder}/${value.id}.json`, text(value)]));

const EVENTS = files(20, `log/events/${MONTH}`, n => {
  const definition = { owner: "bob", title: `D${n}`, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "" };
  const event = (kind, time, parents, patch) => ({ schema: 1, id: uuid(kind, n), entity: "decision", entityId: uuid("d", n), actor: "bob", at: at(time), parents, patch });
  return [event("a", n, [], definition), event("b", n + 1, [uuid("a", n)], { status: "closed", outcome: "a" })];
});
const observed = (by, kind, later) => files(25, `log/history/${MONTH}`, n => ({
  schema: 1, id: uuid(kind, n), observedBy: by, at: at(n + later), action: "source-observation", actor: null,
  before: [{ id: "t", values: { status: `s${n}` } }], after: [{ id: "t", values: { status: `s${n + 1}` } }], changes: "fields", note: "",
}));
const HISTORY = observed("bob", "c", 0), SEEN_TWICE = observed("carol", "f", 0.5);
const others = (count, folder) => files(count, folder, n => ({ id: uuid("e", n), folder }));
const REST = { ...others(12, `log/admin/${MONTH}`), ...others(18, "state/accounts/anna"), ...others(6, "state/devices"), ...others(12, "team/folders"), ...others(12, "records/publications") };
const REMOVABLE = { ...others(40, "state/anchors"), ...others(30, "log/diagnostics"), ...others(3, "state/conflicts"), ...others(2, "log/flags") };
const NOTES = { [`${STORE}/records/tasks/anna.md`]: "- [ ] Anna's task\n", [`${STORE}/records/tasks/team.md`]: "- [ ] A task for all\n", [`${STORE}/records/decisions/${uuid("d", 1)}.md`]: "D1\n" };
const PAGES = Object.fromEntries(Array.from({ length: 30 }, (_, n) => [`pages/p${n}.md`, `page ${n}\n`]));

function diskAdapter(folder) {
  const full = p => path.join(folder, ...p.split("/"));
  return {
    exists: async p => fs.existsSync(full(p)),
    list: async p => { const found = { files: [], folders: [] }; for (const entry of fs.readdirSync(full(p), { withFileTypes: true })) found[entry.isDirectory() ? "folders" : "files"].push(`${p}/${entry.name}`); return found; },
    read: async p => fs.readFileSync(full(p), "utf8"),
    stat: async p => { try { const s = fs.statSync(full(p)); return { mtime: s.mtimeMs, size: s.size }; } catch { return null; } },
    write: async (p, data) => fs.writeFileSync(full(p), data),
    mkdir: async p => { fs.mkdirSync(full(p), { recursive: true }); },
    remove: async p => fs.unlinkSync(full(p)),
    rename: async (from, to) => fs.renameSync(full(from), full(to)),
  };
}

async function openStore(t) {
  const s = await seededRepos(t, "store", seed => {
    seed.commitAs(seed.maint, "the store", { [`${STORE}/store.json`]: text({ layout: 2 }), ...EVENTS, ...HISTORY, ...REST, ...REMOVABLE, ...NOTES, ...PAGES });
    seed.git(seed.bob, "pull", "-q", "--ff-only");
  });
  const notices = [], storage = new Map(), adapter = diskAdapter(s.bob);
  const app = {
    vault: { adapter },
    loadLocalStorage: key => (storage.has(key) ? JSON.parse(storage.get(key)) : null),
    saveLocalStorage: (key, value) => { if (value === null) storage.delete(key); else storage.set(key, JSON.stringify(value)); },
  };
  const start = () => engineFor(s, s.bob, { hooks: { onDeletionsHeld: held => notices.push(held), removals: storeRemovals(app) } });
  let engine = start();
  const shared = () => s.git(s.remote, "ls-tree", "-r", "-z", "--name-only", "collab").split("\0").filter(Boolean);
  const names = list => (Array.isArray(list) ? list : Object.keys(list));
  return {
    s, notices, shared, app, storage,
    get engine() { return engine; },
    restart: () => { engine.stop(); engine = start(); },
    removeByOrbit: async list => { for (const p of names(list)) await removeRecord(app, p); },
    lose: folder => fs.rmSync(path.join(s.bob, STORE, folder), { recursive: true }),
    remove: list => { for (const p of names(list)) fs.unlinkSync(path.join(s.bob, p)); },
    here: list => names(list).filter(p => fs.existsSync(path.join(s.bob, p))).length,
    left: list => { const kept = new Set(shared()); return names(list).filter(p => kept.has(p)).length; },
    under: folder => fs.readdirSync(path.join(s.bob, STORE, folder)).map(name => `${STORE}/${folder}/${name}`),
    sync: async () => { engine.dirty = true; await engine.cycle("manual"); assert.equal(engine.status().state, "synced"); return engine.status().heldDeletes; },
    act: async run => { engine.stopped = false; try { return await run(); } finally { engine.stop(); } },
    compact: () => new Journal({ adapter, actor: () => "bob", checkIgnore: async () => false }).compact({ now: LATER, force: true }),
    compactHistory: () => compactHistory(new HistoryStore(adapter, { noteRemovals: files => noteRemovals(app, files) }), { prepare: () => adapter.mkdir(`${STORE}/log/packs/history`), ignored: async () => false }),
    packHistory: () => new HistoryStore(adapter).pack("bob", { now: LATER, prepare: () => adapter.mkdir(`${STORE}/log/packs/history`), limits: { minAge: 0, minFiles: 1, maxRecords: 5000, maxBytes: 8 * 1048576 }, ignored: async () => false }),
  };
}

for (const [name, folder] of [["the whole log", "log"], ["forty events", "log/events"], ["what every member and device keeps", "state"], ["the whole store", ""]]) {
  test(`a store folder that vanishes from one device stays for the team until somebody decides: ${name}`, async t => {
    const store = await openStore(t), before = store.shared(), lost = before.filter(p => p.startsWith(path.posix.join(STORE, folder, "/")));
    store.lose(folder);
    const held = await store.sync();
    assert.equal(store.shared().length, before.length, "nothing is deleted for the team");
    assert.deepEqual([held.count, held.records], [lost.length, lost.length]);
    assert.deepEqual(store.notices, [{ count: lost.length, records: lost.length }]);
    await store.sync();
    assert.equal(store.notices.length, 1, "told once");
    assert.equal(await store.act(() => store.engine.restoreDeletions()), lost.length);
    assert.equal(store.here(lost), lost.length, "Restore brings the files back");
    assert.equal(store.engine.status().heldDeletes, null);
  });
}

test("the team settings, layout marker and a whole small device folder wait for confirmation", async t => {
  const store = await openStore(t), { s } = store;
  const settings = ["team/team.json", "team/members.json", "team/scope.json", "team/README.md"].map(p => `${STORE}/${p}`);
  s.commitAs(s.maint, "settings", Object.fromEntries(settings.map(p => [p, "{}\n"])));
  await store.sync();
  for (const folder of ["team", "state/devices", "store.json"]) {
    const names = store.shared().filter(p => p === `${STORE}/${folder}` || p.startsWith(`${STORE}/${folder}/`));
    if (folder === "team") fs.renameSync(path.join(s.bob, STORE, folder), path.join(s.bob, "notes", folder));
    else store.lose(folder);
    assert.equal((await store.sync())?.records, names.length, folder);
    assert.equal(store.left(names), names.length);
    assert.equal(await store.act(() => store.engine.restoreDeletions()), names.length);
  }
});

test("Restore brings back the remaining files even when the team already removed a held path", async t => {
  const store = await openStore(t), { s } = store, [obsolete, edited, ...live] = Object.keys(EVENTS);
  store.remove(EVENTS);
  assert.equal((await store.sync()).records, 40);
  s.commitAs(s.maint, "remove one", { [obsolete]: null });
  s.git(s.bob, "pull", "-q", "--ff-only");
  const land = store.engine.landVersions.bind(store.engine);
  store.engine.landVersions = (...args) => {
    s.write(s.bob, edited, "newer\n");
    return land(...args);
  };
  assert.equal(await store.act(() => store.engine.restoreDeletions()), live.length);
  assert.equal(store.here(live), live.length);
  assert.equal(store.here([obsolete]), 0);
  assert.equal(s.read(s.bob, edited), "newer\n");
});

test("events that were packed leave the store at once, whether the pack is in the same commit or an earlier one", async t => {
  const store = await openStore(t);
  assert.equal((await store.compact()).removed, 40);
  assert.equal(await store.sync(), null);
  assert.equal(store.left(EVENTS), 0);
  const again = Object.fromEntries(Object.entries(EVENTS).slice(0, 4));
  store.s.commitAs(store.s.maint, "an old device brings four of them back", again);
  await store.sync();
  assert.equal(store.here(again), 4);
  store.remove(again);
  assert.equal(await store.sync(), null);
  assert.equal(store.left(again), 0);
  assert.deepEqual(store.notices, []);
});

test("history that was packed leaves the store at once", async t => {
  const store = await openStore(t);
  assert.equal((await store.packHistory()).packed, 25);
  assert.equal(await store.sync(), null);
  assert.equal(store.left(HISTORY), 0);
});

test("a history compaction that also drops what two members recorded twice goes out as one commit", async t => {
  const store = await openStore(t);
  store.s.commitAs(store.s.maint, "carol recorded the same changes", SEEN_TWICE);
  await store.sync();
  const { removed, records } = await store.compactHistory(), commits = () => Number(store.s.git(store.s.remote, "rev-list", "--count", "collab"));
  assert.deepEqual([removed, records.kept], [50, 25]);
  const before = commits();
  assert.equal(await store.sync(), null);
  assert.equal(commits(), before + 1);
  assert.deepEqual([store.left(HISTORY), store.left(SEEN_TWICE)], [0, 0]);
});

test("a pack that is cut or lost explains nothing: it stays for the team, and so do the events that only it holds", async t => {
  const store = await openStore(t);
  await store.compact();
  const packs = store.under("log/packs/events"), body = packs.find(p => !p.endsWith(".index.json")), whole = store.s.read(store.s.bob, body);
  store.s.write(store.s.bob, body, whole.slice(0, whole.length / 2));
  assert.equal((await store.sync()).count, 40);
  assert.equal(store.left(EVENTS), 40);
  store.s.write(store.s.bob, body, whole);
  assert.equal(await store.sync(), null, "the whole pack holds them");
  assert.equal(store.left(EVENTS), 0);
  store.lose("log/packs");
  assert.equal((await store.sync()).count, 2);
  assert.equal(store.left(packs), 2);
});

for (const [command, left] of [["update-index", 40], ["write-tree", 0]]) {
  test(`a pack that is cut before git ${command} of the same commit never takes the events with it that only it holds`, async t => {
    const store = await openStore(t), { s, engine } = store;
    await store.compact();
    const body = store.under("log/packs/events").find(p => !p.endsWith(".index.json")), whole = s.read(s.bob, body), half = whole.slice(0, whole.length / 2);
    let cut = false;
    engine.git = gitWith(s.env, s.bob, args => {
      if (!cut && args[0] === command) { cut = true; s.write(s.bob, body, half); }
      return null;
    });
    engine.dirty = true;
    await engine.cycle("timer");
    assert.ok(cut);
    assert.deepEqual([store.left(EVENTS), s.remoteText(body)], [left, left ? half : whole]);
  });
}

for (const [from, to] of [[STORE, "notes/Collaboration"], [`${STORE}/log`, "notes/log"], [`${STORE}/log`, `${STORE}/old-log`]]) {
  test(`moving ${from} to ${to} leaves the records in the team's store until somebody decides`, async t => {
    const store = await openStore(t), { s } = store, moved = store.shared().filter(p => p.startsWith(from + "/"));
    fs.renameSync(path.join(s.bob, from), path.join(s.bob, to));
    s.write(s.bob, "notes/a.md", "unrelated work\n");
    const held = await store.sync();
    assert.equal(store.left(moved), moved.length);
    assert.equal(held?.records, moved.length);
    assert.equal(s.remoteText("notes/a.md"), "unrelated work\n");
    assert.equal((await store.sync())?.records, moved.length);
    assert.equal(store.notices.length, 1);
    assert.equal(await store.act(() => store.engine.restoreDeletions()), moved.length);
    assert.equal(store.here(moved), moved.length);
  });
}

test("a store that moves to its new layout is no loss, whether its files move in this commit or lie there already", async t => {
  const store = await openStore(t), legacy = Object.fromEntries(Object.entries(EVENTS).map(([p, content]) => [`Agent/collaboration/events/${path.basename(p)}`, content]));
  const moving = Object.keys(EVENTS).slice(0, 20);
  store.s.commitAs(store.s.maint, "the older layout", { ...legacy, ...Object.fromEntries(moving.map(p => [p, null])) });
  await store.sync();
  for (const p of moving) store.s.write(store.s.bob, p, EVENTS[p]);
  store.remove(legacy);
  assert.equal(await store.sync(), null);
  assert.deepEqual([store.left(legacy), store.left(EVENTS)], [0, 40]);
});

function restored(step) {
  const flag = step === "flag", kind = flag ? "decision" : "comment";
  const items = Array.from({ length: 25 }, (_, n) => ({ kind, id: uuid("a", n), step, choice: "restore", done: true, ref: uuid("b", n) }));
  const records = files(items.length, flag ? "log/flags" : "log/purged", n => ({
    schema: 1, id: items[n].ref, actor: "bob", at: at(n), entities: [[kind, items[n].id]], ...(flag ? { flag: "archived" } : {}),
  }));
  const op = createOperation({
    id: uuid("c", 1), actor: "bob", device: "bob-pc", at: at(30), action: "restore", restores: [uuid("c", 0)],
    documents: [{ path: "notes/a.md" }], items,
  });
  return { records, op, file: layout.recordAt("lifecycle", op.id, op.at) };
}

for (const [step, name] of [["purge", "deletion receipts"], ["flag", "archive flags"]]) {
  test(`restoring a page removes all its ${name} for everyone, even when the restore reached the team first`, async t => {
    const store = await openStore(t), { s } = store, { records, file, op } = restored(step);
    s.commitAs(s.maint, "the page is gone", records);
    await store.sync();
    s.write(s.bob, file, operationText(withState(op, "applied")));
    store.remove(records);
    assert.equal((await store.sync())?.count ?? 0, 0);
    assert.equal(store.left(records), 0);
    s.commitAs(s.maint, "an older device brought them back", records);
    await store.sync();
    store.remove(records);
    assert.equal((await store.sync())?.count ?? 0, 0);
    assert.equal(store.left(records), 0);
    assert.deepEqual(store.notices, []);
  });
}

test("a partial restore explains only completed steps of the right kind; every other missing receipt stays for the team", async t => {
  const store = await openStore(t), { s } = store, { records, file, op } = restored("purge");
  s.commitAs(s.maint, "the page is gone", records);
  await store.sync();
  const one = Object.keys(records)[0], full = withState(op, "applied");
  const items = op.items.map(item => ({ ...item, done: false }));
  items[0] = op.items[0];
  items[1] = { ...op.items[1], choice: "left" };
  items[2] = { ...op.items[2], step: "flag", kind: "decision" };
  s.write(s.bob, file, operationText(withState({ ...op, items }, "partial")));
  for (const [n, extra] of [{ state: "planned" }, { state: "rolled-back" }, { action: "delete", restores: [] }, { schema: 2 }].entries()) {
    const id = uuid("f", n);
    s.write(s.bob, layout.recordAt("lifecycle", id, op.at), text({ ...full, id, ...extra }));
  }
  s.write(s.bob, layout.recordAt("lifecycle", full.id, at(60 * 24 * 31)), operationText(full));
  store.remove(records);
  assert.equal((await store.sync())?.records, 24);
  assert.deepEqual([store.left([one]), store.left(records)], [0, 24]);
});

test("restoring many individual deletions publishes just the receipts the journal removed", async t => {
  const store = await openStore(t), { s } = store;
  const receipts = files(25, "log/purged", n => ({ schema: 1, id: uuid("9", n), actor: "bob", at: at(n + 100), entities: [["decision", uuid("d", n % 20)]] }));
  s.commitAs(s.maint, "deletions", receipts);
  await store.sync();
  const journal = new Journal({ adapter: diskAdapter(s.bob), actor: () => "bob", checkIgnore: async () => false,
    noteRemovals: removed => noteRemovals(store.app, removed) });
  await journal.load();
  for (const p of Object.keys(receipts)) await journal.restore(path.basename(p, ".json"));
  assert.equal(await store.sync(), null);
  assert.equal(store.left(receipts), 0);
  s.commitAs(s.maint, "new deletions", receipts);
  await store.sync();
  store.remove(receipts);
  assert.equal((await store.sync())?.records, 25);
});

test("losing a whole small conflict or flag folder is not normal cleanup", async t => {
  const store = await openStore(t);
  store.lose("state/conflicts");
  store.lose("log/flags");
  assert.equal((await store.sync())?.records, 5);
  assert.equal(store.left(REMOVABLE), Object.keys(REMOVABLE).length);
});

const oneOf = (list, part) => Object.keys(list).find(p => p.includes(part));
const ONE_OF_EACH = [
  ...["log/history", "log/events"].map(part => oneOf({ ...HISTORY, ...EVENTS }, part)),
  ...["log/admin", "state/accounts", "state/devices", "records/publications"].map(part => oneOf(REST, part)),
  ...["state/anchors", "log/diagnostics", "state/conflicts", "log/flags"].map(part => oneOf(REMOVABLE, part)), Object.keys(NOTES)[0],
];
test("one lost file of any place of the store waits, although it is a single one and its folder still holds others", async t => {
  const store = await openStore(t), count = ONE_OF_EACH.length;
  store.remove([ONE_OF_EACH[0]]);
  assert.deepEqual((await store.sync())?.paths, [ONE_OF_EACH[0]]);
  assert.deepEqual(store.notices, [{ count: 1, records: 1 }]);
  store.remove(ONE_OF_EACH.slice(1));
  assert.deepEqual((await store.sync())?.paths.sort(), [...ONE_OF_EACH].sort());
  assert.deepEqual([store.left(ONE_OF_EACH), new Set(ONE_OF_EACH.map(p => p.split("/").slice(1, 3).join("/"))).size], [count, count], "one of each place, and the team keeps them all");
});

test("whatever Orbit removed and wrote down goes out unasked, however many, and also the only record of its folder", async t => {
  const store = await openStore(t), { s } = store, only = files(1, "records/notices/2026-09", n => ({ id: uuid("8", n), text: "Lunch" }));
  s.commitAs(s.maint, "the only notice", only);
  await store.sync();
  const removed = { ...REMOVABLE, ...REST, ...NOTES, ...only };
  await store.removeByOrbit(removed);
  assert.equal(await store.sync(), null);
  assert.deepEqual([store.left(removed), store.notices, store.storage.size], [0, [], 0], "and nothing of the note is left");
});

test("a removal that Orbit wrote down goes out after a restart too, with what the restart itself lost held back", async t => {
  const store = await openStore(t), [written, lost] = Object.keys(REST).filter(p => p.includes("/publications/"));
  await store.removeByOrbit([written]);
  store.restart();
  store.remove([lost]);
  assert.deepEqual((await store.sync())?.paths, [lost]);
  assert.deepEqual([store.left([written]), store.left([lost])], [0, 1]);
});

test("a note explains only the version that Orbit removed", async t => {
  const store = await openStore(t), [publication] = Object.keys(REST).filter(p => p.includes("/publications/"));
  noteRemovals(store.app, [[publication, "an earlier version"]]);
  store.remove([publication]);
  assert.deepEqual((await store.sync())?.paths, [publication]);
});

test("a comment's position that Orbit rewrote and then removed before the next commit goes out unasked, and a lost one still waits", async t => {
  const store = await openStore(t), { s } = store, [anchor, lost] = Object.keys(REMOVABLE).filter(p => p.includes("/anchors/"));
  s.write(s.bob, anchor, text({ id: "e", folder: "a later position" }));
  await store.removeByOrbit([anchor]);
  assert.equal(await store.sync(), null);
  assert.deepEqual([store.left([anchor]), store.notices], [0, []]);
  store.remove([lost]);
  assert.deepEqual((await store.sync())?.paths, [lost]);
});

test("a comment's position that Orbit removed here stays for the team when a newer version of it has arrived there", async t => {
  const store = await openStore(t), { s } = store, anchor = Object.keys(REMOVABLE).find(p => p.includes("/anchors/")), newer = text({ id: "e", folder: "a newer position" });
  s.commitAs(s.maint, "a newer position", { [anchor]: newer });
  await store.removeByOrbit([anchor]);
  for (const round of [1, 2]) {
    assert.equal(await store.sync(), null);
    assert.deepEqual([s.remoteText(anchor), s.read(s.bob, anchor), store.notices], [newer, newer, []], `round ${round}`);
  }
});

test("a removal that failed explains no later loss of the same file", async t => {
  const store = await openStore(t), { s } = store, [publication] = Object.keys(REST).filter(p => p.includes("/publications/"));
  noteRemovals(store.app, [[publication, REST[publication]]], Date.now() - 120000);
  s.write(s.bob, "notes/a.md", "unrelated work\n");
  await store.sync();
  store.remove([publication]);
  assert.deepEqual((await store.sync())?.paths, [publication]);
});

test("a page of the store that only got another name in its place is no loss; a record under another name is one", async t => {
  const store = await openStore(t), { s } = store, [page] = Object.keys(NOTES), [record] = Object.keys(REST).filter(p => p.includes("/publications/"));
  const rename = (from, to) => fs.renameSync(path.join(s.bob, from), path.join(s.bob, to));
  rename(page, page.replace("anna.md", "Anna Ng.md"));
  assert.equal(await store.sync(), null);
  assert.deepEqual([store.left([page]), store.left([page.replace("anna.md", "Anna Ng.md")])], [0, 1]);
  rename(record, record.replace(".json", " 2.json"));
  assert.deepEqual((await store.sync())?.paths, [record]);
});

const REPORT = `${STORE}/reports/runs/${MONTH}/build.md`, DRAWING = `${STORE}/records/canvases/Plan.excalidraw.md`, [TASK_PAGE] = Object.keys(NOTES), MORE = "One more line.\n";
const WRITTEN = { [REPORT]: Array.from({ length: 12 }, (_, n) => `Step ${n} of the build.\n`).join(""), [DRAWING]: "A drawing\nof the plan.\n", [REPORT.replace("build", "other")]: "Another report.\n" };

async function openPages(t) {
  const store = await openStore(t), { s } = store, writing = new Set(), notes = { paths: () => [], composing: () => [], expect() {}, settle: async () => [], isHalfWritten: p => writing.has(p) };
  s.commitAs(s.maint, "pages of members", WRITTEN);
  await store.sync();
  store.engine.hooks.notes = notes;
  return {
    ...store, writing,
    move(from, to, { seen = true, more = "" } = {}) {
      fs.mkdirSync(path.join(s.bob, path.dirname(to)), { recursive: true });
      fs.renameSync(path.join(s.bob, from), path.join(s.bob, to));
      if (seen) store.engine.noteRenames([[from, to]]);
      if (more) fs.appendFileSync(path.join(s.bob, to), more);
    },
  };
}

for (const [what, page, to, how] of [
  ["moved out of the store in the file manager", REPORT, "notes/build.md", { seen: false }],
  ["moved out of the store and written in", REPORT, "notes/Build report.md", { more: MORE }],
  ["renamed and written in", REPORT, REPORT.replace("build", "Build report"), { more: MORE }],
  ["moved to another place of the store and written in", REPORT, `${STORE}/records/build.md`, { more: MORE }],
  ["renamed and drawn in", DRAWING, DRAWING.replace("Plan", "Plan 2027"), { more: MORE }],
  ["renamed among the task pages and written in", TASK_PAGE, TASK_PAGE.replace("anna", "Anna Ng"), { more: MORE }],
]) {
  test(`a page of the store that was ${what} is no loss, and the team has it once`, async t => {
    const store = await openPages(t);
    store.move(page, to, how);
    assert.equal(await store.sync(), null);
    assert.deepEqual([store.left([page]), store.s.remoteText(to), store.notices], [0, { ...WRITTEN, ...NOTES }[page] + (how.more || ""), []]);
  });
}

test("a page of the store that is renamed while somebody types in it keeps its old name for the team until the new one goes out, without a question", async t => {
  const store = await openPages(t), to = REPORT.replace("build", "Build report");
  store.move(REPORT, to, { more: MORE });
  store.writing.add(to);
  assert.equal(await store.sync(), null);
  assert.deepEqual([store.left([REPORT]), store.left([to])], [1, 0]);
  store.writing.clear();
  assert.equal(await store.sync(), null);
  assert.deepEqual([store.left([REPORT]), store.s.remoteText(to), store.notices], [0, WRITTEN[REPORT] + MORE, []]);
});

test("a page of the store that gets a name which cannot be synced stays with the team under its old one, without a question", async t => {
  const store = await openPages(t);
  store.move(REPORT, "notes/What next?.md", { more: MORE });
  assert.equal(await store.sync(), null);
  assert.deepEqual([store.left([REPORT]), store.engine.status().skipped.map(i => i.path).sort(), store.notices], [1, [REPORT, "notes/What next?.md"], []]);
});

for (const [how, options] of [["in Obsidian and then written in", { more: MORE }], ["in the file manager", { seen: false }]]) {
  test(`a page of the store stays with the team at its old place, without a question, when its new folder is one where the member may not write (moved ${how})`, async t => {
    const store = await openPages(t), to = "pages/build.md", { rules } = parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: { "pages/": { owners: ["maint"], editors: [] } } }));
    Object.assign(store.engine.hooks, { access: () => ({ rules, admins: ["maint"], actor: "bob", key: "pages" }), accessContext: () => ({ memberRoot: "", members: [{ id: "maint", label: "Maint" }, { id: "bob", label: "Bob" }], decisionOf: () => null, requesterOf: () => "", key: "team" }) });
    store.move(REPORT, to, options);
    for (const round of [1, 2]) {
      assert.equal(await store.sync(), null);
      assert.deepEqual([store.left([REPORT]), store.left([to]), store.engine.status().heldAccess.some(i => i.path === to || i.from === to)], [1, 0, true], `round ${round}`);
    }
    assert.deepEqual(store.notices, []);
  });
}

test("a page of the store that waits at a place where the member may not write goes out as a move once he may, without a question", async t => {
  const store = await openPages(t), to = "pages/build.md", rulesWith = editors => parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: { "pages/": { owners: ["maint"], editors } } })).rules;
  let editors = [];
  Object.assign(store.engine.hooks, { access: () => ({ rules: rulesWith(editors), admins: ["maint"], actor: "bob", key: editors.join() }), accessContext: () => ({ memberRoot: "", members: [{ id: "maint", label: "Maint" }, { id: "bob", label: "Bob" }], decisionOf: () => null, requesterOf: () => "", key: "team" }) });
  store.move(REPORT, to, { more: MORE });
  assert.equal(await store.sync(), null);
  assert.deepEqual([store.left([REPORT]), store.left([to])], [1, 0]);
  editors = ["bob"];
  assert.equal(await store.sync(), null);
  assert.deepEqual([store.left([REPORT]), store.s.remoteText(to), store.notices], [0, WRITTEN[REPORT] + MORE, []]);
});

test("a page of the store that is really gone is asked about, although others only moved and the team has a page of the same text elsewhere", async t => {
  const store = await openPages(t), other = REPORT.replace("build", "other"), twin = "notes/twin.md";
  store.s.commitAs(store.s.maint, "a copy", { [twin]: WRITTEN[other] });
  await store.sync();
  store.move(REPORT, "notes/build.md", { more: MORE });
  store.move(DRAWING, ".trash/Plan.excalidraw.md");
  store.remove([other]);
  assert.deepEqual((await store.sync())?.paths.sort(), [DRAWING, other]);
  assert.deepEqual([store.left([REPORT, DRAWING, other]), store.left(["notes/build.md"])], [2, 1]);
});

for (const seen of [true, false]) {
  test(`a task page that leaves its folder waits for somebody, because Orbit reads task pages only there (${seen ? "in Obsidian" : "in the file manager"})`, async t => {
    const store = await openPages(t);
    store.move(TASK_PAGE, "notes/anna.md", { seen });
    assert.deepEqual((await store.sync())?.paths, [TASK_PAGE]);
    assert.equal(store.left([TASK_PAGE]), 1);
  });
}

for (const [to, isHeld] of [["notes/Collaboration", false], ["notes./Collaboration", true]]) {
  test(`the pages of the store wait with its records when the whole folder moves in Obsidian to ${isHeld ? "a name that cannot be synced" : "another folder"}, and Restore brings back both`, async t => {
    const store = await openPages(t), { s } = store, all = store.shared().filter(p => p.startsWith(`${STORE}/`));
    fs.mkdirSync(path.join(s.bob, path.dirname(to)), { recursive: true });
    fs.renameSync(path.join(s.bob, STORE), path.join(s.bob, to));
    store.engine.noteRenames(all.map(p => [p, to + p.slice(STORE.length)]));
    assert.equal((await store.sync())?.records, all.length);
    assert.equal((await store.sync())?.records, all.length);
    assert.equal(await store.act(() => store.engine.restoreDeletions()), all.length);
    assert.deepEqual([store.left(all), store.here(all)], [all.length, all.length]);
  });
}

test("history that is lost while a compaction goes out waits, whatever the compaction itself left out", async t => {
  const store = await openStore(t);
  store.s.commitAs(store.s.maint, "carol recorded the same changes", SEEN_TWICE);
  await store.sync();
  const lost = files(1, `log/history/${MONTH}`, n => ({ ...JSON.parse(Object.values(HISTORY)[0]), id: uuid("7", n), observedBy: "dave", action: "task-update-completed", actor: "dave", taskId: "t9", before: [], after: [], changes: undefined }));
  store.s.commitAs(store.s.maint, "one more record", lost);
  await store.sync();
  store.remove(lost);
  await store.compactHistory();
  assert.deepEqual((await store.sync())?.paths, Object.keys(lost));
  assert.deepEqual([store.left(HISTORY), store.left(SEEN_TWICE)], [0, 0]);
});

for (const [when, isHere] of [["arrived before", true], ["arrives after", false]]) {
  test(`a teammate's new version of a missing page that ${when} its deletion was confirmed stays for everybody`, async t => {
    const store = await openStore(t), { s } = store, [page] = Object.keys(NOTES), newer = "- [x] Anna's task\n";
    store.remove([page]);
    assert.deepEqual((await store.sync())?.paths, [page]);
    s.commitAs(s.maint, "anna goes on", { [page]: newer });
    if (isHere) await store.sync();
    await store.act(() => store.engine.confirmDeletions());
    assert.equal(await store.sync(), null);
    assert.deepEqual([s.read(s.bob, page), s.remoteText(page)], [newer, newer]);
  });
}

test("pages and records are counted apart, and what somebody confirms goes out", async t => {
  const store = await openStore(t);
  store.remove({ ...EVENTS, ...PAGES });
  const { count, records } = await store.sync();
  assert.deepEqual([count, records], [40, 40]);
  assert.deepEqual([store.left(PAGES), store.left(EVENTS)], [0, 40], "thirty pages are no mass deletion");
  await store.act(() => store.engine.confirmDeletions());
  assert.equal(store.left(EVENTS), 0);
});
