import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const layout = require("../collab/store-layout.js");
const { Journal } = require("../collab/journal.js");
const { newId } = require("../runtime/ids.js");
const { LEGACY_ROOT } = require("../collab/core-constants.js");
const everyPlugin = require("../locales/collab/common.js");
const { decision: vote, openStore } = await import("./helpers/journal-store.mjs");

const ROOT = "Collaboration";
const EVENTS = ROOT + "/log/events";
const FLAGS = ROOT + "/log/flags";
const PACKS = ROOT + "/log/packs/events";
const SETTLED_AT_MS = Date.UTC(2026, 10, 20);

function memoryVault(initial = {}) {
  layout.setStoreRoot(ROOT);
  layout.setLayout(2);
  const files = new Map(), stats = new Map(), folders = new Set();
  let tick = 1000;
  const put = (file, text) => { files.set(file, text); stats.set(file, { size: Buffer.byteLength(text, "utf8"), mtime: ++tick }); };
  for (const [file, text] of Object.entries(initial)) put(file, text);
  const present = (target) => files.has(target) || folders.has(target) || [...files.keys()].some((key) => key.startsWith(target + "/"));
  const childrenOf = (folder) => {
    const prefix = folder + "/", out = [], below = new Set();
    for (const key of files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (rest.includes("/")) below.add(prefix + rest.split("/")[0]); else out.push(key);
    }
    for (const dir of folders) if (dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/")) below.add(dir);
    return { files: out, folders: [...below] };
  };
  const adapter = {
    exists: async (target) => present(target),
    stat: async (target) => stats.get(target) || null,
    read: async (target) => { if (!files.has(target)) throw Object.assign(new Error("ENOENT " + target), { code: "ENOENT" }); return files.get(target); },
    write: async (target, text) => put(target, text),
    mkdir: async (target) => { folders.add(target); },
    remove: async (target) => { files.delete(target); stats.delete(target); },
    rename: async (from, to) => { const text = files.get(from); files.delete(from); stats.delete(from); put(to, text); },
    list: async (target) => childrenOf(target),
  };
  return { files, stats, folders, adapter, put };
}

const warnings = [];
const journalOn = (vault, actor = "alice") => new Journal({ adapter: vault.adapter, actor: () => actor, checkIgnore: async () => false, logger: { warn: (event, data) => warnings.push({ event, data }), span: () => ({ end() {} }) } });
const task = (extra = {}) => ({ title: "Review", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false, ...extra });
const decision = (extra = {}) => ({ title: "Which?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", ...extra });
const eventText = (event) => JSON.stringify(event, null, 2) + "\n";
const eventFile = (event) => EVENTS + "/" + event.at.slice(0, 7) + "/" + event.id + ".json";
const firstEvent = (vault, predicate) => [...vault.files].filter(([path]) => path.startsWith(EVENTS + "/")).map(([path, text]) => [path, JSON.parse(text)]).find(([, event]) => predicate(event));

async function twoTasks() {
  const vault = memoryVault(), journal = journalOn(vault);
  await journal.refresh();
  const kept = newId(), other = newId();
  await journal.mutate("task", kept, task({ title: "Kept" }));
  await journal.mutate("task", other, task({ title: "Other" }));
  return { vault, journal, kept, other };
}

async function stillWritable(journal, id) {
  await journal.mutate("task", id, { status: "done" });
  assert.equal(journal.get("task", id).values.status, "done");
  const created = newId();
  await journal.mutate("task", created, task({ title: "New" }));
  assert.ok(journal.get("task", created));
  assert.deepEqual(journal.errors(), []);
}

describe("journal: one bad file or record is held, never the whole store (AUD-07)", () => {
  it("an event a newer build wrote (an unknown envelope key) holds only its record as needing a newer build, and every other record stays readable and writable", async () => {
    const { vault, journal, kept, other } = await twoTasks();
    const [path, event] = firstEvent(vault, (value) => value.entityId === kept);
    const newer = { ...event, id: newId(), parents: [event.id], at: new Date(Date.parse(event.at) + 1000).toISOString(), patch: { status: "done" }, agent: { harness: "x", model: "y" } };
    vault.put(eventFile(newer), eventText(newer));
    await journal.refresh();
    assert.deepEqual(journal.errors(), []);
    assert.equal(journal.get("task", kept), null);
    const held = journal.heldRecord("task", kept);
    assert.deepEqual([held.hold, held.paths], ["newer", [eventFile(newer)]]);
    assert.match(held.reason, /newer Orbit build/);
    await assert.rejects(journal.mutate("task", kept, { status: "done" }), /cannot be changed on this device/);
    await stillWritable(journal, other);
    assert.ok(vault.files.has(path));
  });

  it("an event with a field this build does not know is held the same way", async () => {
    const { vault, journal, kept, other } = await twoTasks();
    const [, event] = firstEvent(vault, (value) => value.entityId === kept);
    const newer = { ...event, id: newId(), parents: [event.id], at: new Date(Date.parse(event.at) + 1000).toISOString(), patch: { reviewState: "x" } };
    vault.put(eventFile(newer), eventText(newer));
    await journal.refresh();
    assert.equal(journal.heldRecord("task", kept).hold, "newer");
    await stillWritable(journal, other);
  });

  it("a truncated event file is held and listed with its reason; the other records stay writable", async () => {
    const { vault, journal, kept } = await twoTasks();
    const [path] = firstEvent(vault, (value) => value.entityId === kept);
    const broken = path.replace(/[^/]+\.json$/, newId() + ".json");
    vault.put(broken, vault.files.get(path).slice(0, 40));
    await journal.refresh();
    const [entry] = journal.held().files;
    assert.deepEqual([entry.path, entry.kind], [broken, "invalid"]);
    assert.ok(entry.reason.length > 0);
    assert.ok(journal.get("task", kept));
    await stillWritable(journal, kept);
  });

  it("stray files and folders in the store are ignored with a note: notes.txt, desktop.ini, a conflict copy, a folder that is not a month, a folder inside a month", async () => {
    const { vault, journal, kept } = await twoTasks();
    const month = firstEvent(vault, () => true)[0].split("/").slice(0, -1).join("/");
    for (const name of ["notes.txt", "desktop.ini", "x (conflicted copy).json"]) vault.put(month + "/" + name, "hello");
    vault.put(EVENTS + "/old/" + newId() + ".json", "{}");
    vault.put(month + "/nested/" + newId() + ".json", "{}");
    vault.put(PACKS + "/unexpected.txt", "x");
    vault.put(FLAGS + "/flag.txt", "x");
    await journal.refresh();
    assert.deepEqual(journal.errors(), []);
    assert.deepEqual(journal.held().files, []);
    assert.deepEqual(journal.held().ignored.map((entry) => entry.path).sort(), [EVENTS + "/old", FLAGS + "/flag.txt", month + "/desktop.ini", month + "/nested", month + "/notes.txt", month + "/x (conflicted copy).json", PACKS + "/unexpected.txt"].sort());
    await stillWritable(journal, kept);
  });

  for (const [cause, damage, whatHelps] of [
    ["a newer build changed it", event => ({ ...event, patch: { ...event.patch, mood: "from a newer build" } }), /更新这台设备上的 Orbit/],
    ["one of its files is damaged", event => ({ ...event, patch: { ...event.patch, status: "nowhere" } }), /损坏.*维护者修复.*重建缓存并清理/],
  ]) it("the refusal to change a held record has a text in every plugin and says what helps: " + cause, async () => {
    const { vault, journal, kept } = await twoTasks();
    const [path, event] = firstEvent(vault, value => value.entityId === kept);
    vault.put(path, eventText(damage(event)));
    await journal.refresh();
    assert.ok(journal.heldRecord("task", kept));
    const refusal = await journal.mutate("task", kept, { status: "done" }).then(() => null, error => error.message);
    assert.match(everyPlugin[refusal] || "no Chinese text for: " + refusal, whatHelps);
  });

  it("a folder that is not a month between the admin receipts is ignored with a note, and every change keeps the name of the admin who made it", async () => {
    const store = openStore({ admins: ["maint"] }), journal = await store.open(), id = store.newId();
    await journal.mutate("decision", id, vote());
    store.clock.shiftWallClock(1000);
    store.login = "maint";
    await journal.mutate("decision", id, { status: "closed", outcome: "a" });
    const closedBy = opened => opened.get("decision", id).history.at(-1).by, copy = ROOT + "/log/admin/2026-12 2";
    assert.equal(closedBy(journal), "maint");
    store.disk.outside.write(copy + "/" + store.newId() + ".json", "{}");
    await journal.refresh();
    assert.equal(closedBy(journal), "maint");
    assert.equal(closedBy(await store.open()), "maint", "after a restart too");
    assert.deepEqual(journal.held().ignored.map(entry => entry.path), [copy]);
    assert.deepEqual(journal.notices(), []);
    store.dispose();
  });

  it("a record whose projection fails (a missing causal parent) is held out with the reason, writes to it are refused, every other record stays writable", async () => {
    const { vault, journal, kept, other } = await twoTasks();
    const [path, event] = firstEvent(vault, (value) => value.entityId === kept);
    vault.put(path, eventText({ ...event, parents: [newId()] }));
    await journal.refresh();
    assert.deepEqual(journal.errors(), []);
    const held = journal.heldRecord("task", kept);
    assert.deepEqual([held.hold, held.kind, held.id], ["projection", "task", kept]);
    assert.match(held.reason, /creation|parent/i);
    await assert.rejects(journal.mutate("task", kept, { title: "Again" }), /cannot be changed on this device/);
    await stillWritable(journal, other);
  });

  it("two different files with one event ID hold only the record of that ID", async () => {
    const vault = memoryVault(), journal = journalOn(vault);
    await journal.refresh();
    const id = newId(), other = newId();
    await journal.mutate("member", "alice", { label: "Alice" });
    await journal.mutate("task", other, task());
    const [path] = firstEvent(vault, (value) => value.entity === "member");
    const legacy = LEGACY_ROOT + "/" + path.split("/").at(-1);
    vault.put(legacy, vault.files.get(path).replace('"Alice"', '"Different"'));
    await journal.refresh();
    assert.deepEqual(journal.errors(), []);
    assert.equal(journal.heldRecord("member", "alice").hold, "duplicate");
    assert.equal(journal.get("member", "alice"), null);
    assert.equal(id.length, 36);
    await stillWritable(journal, other);
  });

  it("a flag of a newer build holds its record; a broken flag is listed and skipped", async () => {
    const vault = memoryVault(), journal = journalOn(vault);
    await journal.refresh();
    const held = newId(), plain = newId();
    await journal.mutate("decision", held, decision());
    await journal.mutate("decision", plain, decision());
    const newerFlag = { schema: 1, id: newId(), actor: "alice", at: "2026-11-02T10:00:00.000Z", flag: "pinned", entities: [["decision", held]] };
    vault.put(FLAGS + "/" + newerFlag.id + ".json", JSON.stringify(newerFlag, null, 2) + "\n");
    const brokenId = newId();
    vault.put(FLAGS + "/" + brokenId + ".json", "{");
    await journal.refresh();
    assert.deepEqual(journal.errors(), []);
    assert.equal(journal.heldRecord("decision", held).hold, "newer");
    assert.ok(journal.get("decision", plain));
    assert.deepEqual(journal.held().files.map((entry) => [entry.path.split("/").at(-1), entry.kind]).sort(), [[brokenId + ".json", "invalid"], [newerFlag.id + ".json", "newer"]].sort());
  });

  it("a held record becomes normal again once its bad file is fixed or removed", async () => {
    const { vault, journal, kept } = await twoTasks();
    const [path, event] = firstEvent(vault, (value) => value.entityId === kept);
    const original = vault.files.get(path);
    vault.put(path, eventText({ ...event, parents: [newId()] }));
    await journal.refresh();
    assert.ok(journal.heldRecord("task", kept));
    vault.put(path, original);
    await journal.refresh();
    assert.equal(journal.heldRecord("task", kept), null);
    assert.equal(journal.get("task", kept).values.title, "Kept");
    const [, again] = firstEvent(vault, (value) => value.entityId === kept);
    const newer = { ...again, id: newId(), parents: [again.id], at: new Date(Date.parse(again.at) + 1000).toISOString(), patch: { status: "done" }, extra: 1 };
    vault.put(eventFile(newer), eventText(newer));
    await journal.refresh();
    assert.ok(journal.heldRecord("task", kept));
    vault.files.delete(eventFile(newer)); vault.stats.delete(eventFile(newer));
    await journal.refresh();
    assert.equal(journal.heldRecord("task", kept), null);
    assert.deepEqual(journal.held(), { files: [], records: [], ignored: [] });
  });

  it("two devices that hold the same files agree on what is held, whatever order they list them in", async () => {
    const { vault, kept } = await twoTasks();
    const [path, event] = firstEvent(vault, (value) => value.entityId === kept);
    vault.put(path.replace(/[^/]+\.json$/, newId() + ".json"), "{");
    const newer = { ...event, id: newId(), parents: [event.id], at: new Date(Date.parse(event.at) + 1000).toISOString(), patch: { status: "done" }, extra: 1 };
    vault.put(eventFile(newer), eventText(newer));
    const reversed = memoryVault(Object.fromEntries([...vault.files].reverse()));
    const one = journalOn(vault, "alice"), two = journalOn(reversed, "bob");
    await one.refresh(); await two.refresh();
    assert.deepEqual(one.held(), two.held());
    assert.equal(one.held().records.length, 1);
  });

  it("packing and compaction never drop or rewrite a held event or record: its bytes stay as they were", async () => {
    const vault = memoryVault();
    const settled = [];
    for (let index = 0; index < 3; index++) {
      const id = newId();
      settled.push(id);
      const at = (minute) => new Date(Date.UTC(2026, 8, 1 + index, 10, minute)).toISOString();
      const created = { schema: 1, id: newId(), entity: "decision", entityId: id, actor: "bob", at: at(1), parents: [], patch: { owner: "bob", ...decision({ title: "D" + index }) } };
      const closed = { schema: 1, id: newId(), entity: "decision", entityId: id, actor: "bob", at: at(5), parents: [created.id], patch: { status: "closed", outcome: "a" } };
      for (const event of [created, closed]) vault.put(eventFile(event), eventText(event));
      if (index === 0) {
        const newer = { schema: 1, id: newId(), entity: "decision", entityId: id, actor: "bob", at: at(9), parents: [closed.id], patch: { status: "closed" }, agent: { harness: "x", model: "y" } };
        vault.put(eventFile(newer), eventText(newer));
      }
    }
    const before = new Map([...vault.files].filter(([path]) => path.startsWith(EVENTS + "/")));
    const journal = journalOn(vault);
    const summary = await journal.compact({ now: SETTLED_AT_MS });
    assert.equal(summary.topics, 2);
    for (const [path, text] of before) {
      const event = JSON.parse(text);
      if (event.entityId === settled[0]) assert.equal(vault.files.get(path), text, "a held record's event stays where it was, byte for byte");
    }
    assert.equal(journal.heldRecord("decision", settled[0]).hold, "newer");
    const packed = [...vault.files.keys()].filter((path) => path.startsWith(PACKS + "/") && !path.endsWith(".index.json"));
    assert.equal(packed.length, 1);
    assert.ok(!vault.files.get(packed[0]).includes(settled[0]));
  });

  it("this build still writes only valid events", async () => {
    const vault = memoryVault(), journal = journalOn(vault);
    await journal.refresh();
    await assert.rejects(journal.mutate("task", newId(), task({ agent: "x" })), /Unsupported|Unknown record field/);
    assert.equal([...vault.files.keys()].filter((path) => path.startsWith(EVENTS + "/")).length, 0);
  });

  it("each held or ignored file is reported to diagnostics once, with its path and reason only", async () => {
    warnings.length = 0;
    const { vault, journal } = await twoTasks();
    const month = firstEvent(vault, () => true)[0].split("/").slice(0, -1).join("/");
    vault.put(month + "/" + newId() + ".json", "{");
    vault.put(month + "/notes.txt", "secret words");
    await journal.refresh(); await journal.refresh();
    const held = warnings.filter((entry) => entry.event === "journal.held" || entry.event === "journal.ignored");
    assert.equal(held.length, 2);
    assert.ok(held.every((entry) => !JSON.stringify(entry).includes("secret words")));
  });
});
