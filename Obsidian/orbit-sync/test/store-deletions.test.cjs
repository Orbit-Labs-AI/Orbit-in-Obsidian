"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { seededRepos, engineFor } = require("./engine-helpers.cjs");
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

test("a store that moves to another folder is no loss, whether its files move in this commit or lie there already", async t => {
  const store = await openStore(t), legacy = Object.fromEntries(Object.entries(EVENTS).map(([p, content]) => [`Agent/collaboration/events/${path.basename(p)}`, content]));
  const moving = Object.keys(EVENTS).slice(0, 20);
  store.s.commitAs(store.s.maint, "the older layout", { ...legacy, ...Object.fromEntries(moving.map(p => [p, null])) });
  await store.sync();
  for (const p of moving) store.s.write(store.s.bob, p, EVENTS[p]);
  store.remove(legacy);
  assert.equal(await store.sync(), null);
  assert.deepEqual([store.left(legacy), store.left(EVENTS)], [0, 40]);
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
