"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { seededRepos, engineFor, gitWith } = require("./engine-helpers.cjs");
const { createSandbox } = require("../../orbit-collab-core/test/load.cjs");
const { createOperation, operationText, withState } = createSandbox().source("orbit-collab-core/lifecycle-records.js");
const layout = require("../../orbit-collab-core/store-layout");
const { Journal } = require("../../orbit-core/collab/journal");
const { HistoryStore } = require("../../orbit-collab-core/history-store");
const { compactHistory } = require("../../orbit-collab-core/history-compact");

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
    seed.commitAs(seed.maint, "the store", { [`${STORE}/store.json`]: text({ layout: 2 }), ...EVENTS, ...HISTORY, ...REST, ...REMOVABLE, ...PAGES });
    seed.git(seed.bob, "pull", "-q", "--ff-only");
  });
  const notices = [], engine = engineFor(s, s.bob, { hooks: { onDeletionsHeld: held => notices.push(held) } }), adapter = diskAdapter(s.bob);
  const shared = () => s.git(s.remote, "ls-tree", "-r", "-z", "--name-only", "collab").split("\0").filter(Boolean);
  const names = list => (Array.isArray(list) ? list : Object.keys(list));
  return {
    s, engine, notices, shared,
    lose: folder => fs.rmSync(path.join(s.bob, STORE, folder), { recursive: true }),
    remove: list => { for (const p of names(list)) fs.unlinkSync(path.join(s.bob, p)); },
    here: list => names(list).filter(p => fs.existsSync(path.join(s.bob, p))).length,
    left: list => { const kept = new Set(shared()); return names(list).filter(p => kept.has(p)).length; },
    under: folder => fs.readdirSync(path.join(s.bob, STORE, folder)).map(name => `${STORE}/${folder}/${name}`),
    sync: async () => { engine.dirty = true; await engine.cycle("manual"); assert.equal(engine.status().state, "synced"); return engine.status().heldDeletes; },
    act: async run => { engine.stopped = false; try { return await run(); } finally { engine.stop(); } },
    compact: () => new Journal({ adapter, actor: () => "bob", checkIgnore: async () => false }).compact({ now: LATER, force: true }),
    compactHistory: () => compactHistory(new HistoryStore(adapter), { prepare: () => adapter.mkdir(`${STORE}/log/packs/history`), ignored: async () => false }),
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
  const replace = store.engine.replaceText.bind(store.engine);
  store.engine.replaceText = (p, ...args) => {
    if (p === edited) s.write(s.bob, p, "newer\n");
    return replace(p, ...args);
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
    onRemoved: (p, raw) => store.engine.recordRemoved(p, raw) });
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

test("what Orbit itself takes out of the store goes out as before", async t => {
  const store = await openStore(t);
  store.remove(REMOVABLE);
  assert.equal(await store.sync(), null);
  assert.equal(store.left(REMOVABLE), 0);
});

test("pages and records are counted apart, and what somebody confirms goes out", async t => {
  const store = await openStore(t);
  store.remove({ ...EVENTS, ...PAGES });
  const { count, records } = await store.sync();
  assert.deepEqual([count, records], [40, 40]);
  assert.deepEqual([store.left(PAGES), store.left(EVENTS)], [0, 40], "thirty pages are no mass deletion");
  await store.act(() => store.engine.confirmDeletions());
  assert.equal(store.left(EVENTS), 0);
});
