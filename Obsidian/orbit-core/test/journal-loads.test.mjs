import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const layout = require("../collab/store-layout.js");
const { Journal } = require("../collab/journal.js");
const { newId } = require("../runtime/ids.js");
const { VERIFY_SAMPLE_FILES, VERIFY_SAMPLE_EVERY } = require("../collab/core-constants.js");

const ROOT = "Collaboration";
const EVENTS = `${ROOT}/log/events`;
const SETTLED_AT_MS = Date.UTC(2026, 10, 20);
const PACK_BODY = /\/log\/packs\/events\/[0-9a-f-]{36}\.json$/;

function useLayoutTwo() {
  layout.setStoreRoot(ROOT);
  layout.setLayout(2);
}

function memoryVault(initial = {}) {
  useLayoutTwo();
  const files = new Map(), stats = new Map(), folders = new Set();
  const calls = { list: 0, read: 0, exists: 0, stat: 0, write: 0, remove: 0 };
  const hooks = { afterWrite: null, beforeRead: null };
  let tick = 1000;
  const put = (file, text) => {
    files.set(file, text);
    stats.set(file, { size: Buffer.byteLength(text, "utf8"), mtime: ++tick });
  };
  for (const [file, text] of Object.entries(initial)) put(file, text);
  const present = (target) => files.has(target) || folders.has(target) || [...files.keys()].some((key) => key.startsWith(`${target}/`));
  const childrenOf = (folder) => {
    const prefix = `${folder}/`, out = [], below = new Set();
    for (const key of files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (rest.includes("/")) below.add(`${prefix}${rest.split("/")[0]}`);
      else out.push(key);
    }
    for (const dir of folders) if (dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/")) below.add(dir);
    return { files: out, folders: [...below] };
  };
  const adapter = {
    exists: async (target) => { calls.exists++; return present(target); },
    stat: async (target) => { calls.stat++; return stats.get(target) || null; },
    read: async (target) => {
      calls.read++;
      hooks.beforeRead?.(target);
      if (!files.has(target)) throw Object.assign(new Error(`ENOENT ${target}`), { code: "ENOENT" });
      return files.get(target);
    },
    write: async (target, text) => { calls.write++; put(target, text); hooks.afterWrite?.(target); },
    mkdir: async (target) => { folders.add(target); },
    remove: async (target) => { calls.remove++; files.delete(target); stats.delete(target); },
    rename: async (from, to) => { const text = files.get(from); files.delete(from); stats.delete(from); put(to, text); },
    list: async (target) => { calls.list++; return childrenOf(target); },
  };
  const reset = () => { for (const key of Object.keys(calls)) calls[key] = 0; };
  const drop = (file) => { files.delete(file); stats.delete(file); };
  const under = (fragment) => [...files.keys()].filter((file) => file.includes(fragment));
  return { files, stats, calls, hooks, adapter, put, reset, drop, under };
}

function manualFrames() {
  const queue = [];
  return {
    request(run) {
      const entry = { run, live: true };
      queue.push(entry);
      return () => { entry.live = false; };
    },
    get pending() { return queue.filter((entry) => entry.live).length; },
    flush() { for (const entry of queue.splice(0)) if (entry.live) entry.run(); },
  };
}

function spanLog() {
  const spans = [], warnings = [];
  return {
    spans,
    warnings,
    logger: { span: (name) => ({ end: (data = {}) => spans.push({ name, ...data }) }), warn: (event, data) => warnings.push({ event, data }) },
    loads: () => spans.filter((span) => span.name === "journal.load"),
  };
}

const task = (extra = {}) => ({ title: "Review", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false, ...extra });
const decision = (extra = {}) => ({ title: "Which?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", ...extra });
const eventText = (event) => `${JSON.stringify(event, null, 2)}\n`;
const eventFile = (event) => `${EVENTS}/${event.at.slice(0, 7)}/${event.id}.json`;

function settledDecisions(owner, count) {
  const ids = [], files = {};
  for (let index = 0; index < count; index++) {
    const id = newId();
    ids.push(id);
    const at = (minute) => new Date(Date.UTC(2026, 8, 1 + (index % 20), 10, minute)).toISOString();
    const created = { schema: 1, id: newId(), entity: "decision", entityId: id, actor: owner, at: at(index % 50), parents: [], patch: { owner, ...decision({ title: `D${index}` }) } };
    const closed = { schema: 1, id: newId(), entity: "decision", entityId: id, actor: owner, at: at((index % 50) + 5), parents: [created.id], patch: { status: "closed", outcome: "a" } };
    for (const event of [created, closed]) files[eventFile(event)] = eventText(event);
  }
  return { ids, files };
}

async function packedVault(count) {
  const { ids, files } = settledDecisions("bob", count);
  const vault = memoryVault(files);
  const packer = new Journal({ adapter: vault.adapter, actor: () => "alice", checkIgnore: async () => false });
  const summary = await packer.compact({ now: SETTLED_AT_MS });
  assert.equal(summary.topics, count);
  vault.reset();
  return { vault, ids, keys: ids.map((id) => `decision/${id}`) };
}

function seededVault() {
  const created = { schema: 1, id: newId(), entity: "task", entityId: newId(), actor: "bob", at: "2026-11-01T10:00:00.000Z", parents: [], patch: { owner: "bob", ...task({ title: "Seed" }) } };
  return memoryVault({ [eventFile(created)]: eventText(created) });
}

function journalOn(vault, options = {}) {
  return new Journal({ adapter: vault.adapter, actor: () => "alice", checkIgnore: async () => false, ...options });
}

describe("journal warms: one batch per frame", () => {
  it("cold records looked up in one frame warm together with one load, one change event and no listing", async () => {
    const { vault, ids, keys } = await packedVault(30);
    const frames = manualFrames(), log = spanLog();
    let changes = 0;
    const journal = journalOn(vault, { logger: log.logger, nextFrame: frames.request, onChange: () => { changes++; } });
    await journal.refresh();
    const loads = log.loads().length, changed = changes;
    vault.reset();
    for (const id of ids) assert.equal(journal.get("decision", id), null);
    assert.equal(frames.pending, 1);
    frames.flush();
    assert.equal(await journal.warming(keys), true);
    assert.equal(log.loads().length - loads, 1);
    assert.equal(log.loads().at(-1).trigger, "warm");
    assert.equal(changes - changed, 1);
    assert.equal(vault.calls.list, 0);
    for (const id of ids) assert.equal(journal.get("decision", id).values.status, "closed");
  });

  it("thaw() of keys that are no longer cold resolves with 0 and loads nothing", async () => {
    const { vault, ids, keys } = await packedVault(4);
    const frames = manualFrames(), log = spanLog();
    const journal = journalOn(vault, { logger: log.logger, nextFrame: frames.request });
    await journal.refresh();
    for (const id of ids) journal.get("decision", id);
    frames.flush();
    await journal.warming(keys);
    const loads = log.loads().length;
    assert.equal(await journal.thaw({ keys }), 0);
    assert.equal(log.loads().length, loads);
  });

  it("thaw() of keys that get() already queued joins that batch instead of loading again", async () => {
    const { vault, ids, keys } = await packedVault(3);
    const frames = manualFrames(), log = spanLog();
    const journal = journalOn(vault, { logger: log.logger, nextFrame: frames.request });
    await journal.refresh();
    const loads = log.loads().length;
    assert.equal(journal.get("decision", ids[0]), null);
    const thawed = journal.thaw({ keys: [keys[0]] });
    frames.flush();
    assert.equal(await thawed, 1);
    assert.equal(log.loads().length - loads, 1);
    assert.equal(journal.isCold("decision", ids[0]), false);
  });

  it("no warm starts while the journal has diagnostics", async () => {
    const { vault, ids } = await packedVault(2);
    const frames = manualFrames();
    const journal = journalOn(vault, { nextFrame: frames.request });
    await journal.refresh();
    const list = vault.adapter.list;
    vault.adapter.list = async () => { throw new Error("EIO: the store cannot be listed"); };
    await assert.rejects(journal.refresh(), /needs attention/);
    vault.adapter.list = list;
    assert.equal(journal.get("decision", ids[0]), null);
    assert.equal(frames.pending, 0);
  });

  it("a warm whose pack body is missing changes nothing and is not tried again until the pack files change", async () => {
    const { vault, ids, keys } = await packedVault(2);
    const frames = manualFrames();
    const journal = journalOn(vault, { nextFrame: frames.request });
    await journal.refresh();
    const body = vault.under("/log/packs/events/").find((file) => PACK_BODY.test(file));
    vault.drop(body);
    journal.get("decision", ids[0]);
    frames.flush();
    assert.equal(await journal.warming([keys[0]]), false);
    assert.equal(journal.isCold("decision", ids[0]), true);
    journal.get("decision", ids[0]);
    assert.equal(frames.pending, 0);
  });

  it("thaw() of a record whose pack body is missing rejects and changes nothing", async () => {
    const { vault, ids, keys } = await packedVault(1);
    const journal = journalOn(vault);
    await journal.refresh();
    vault.drop(vault.under("/log/packs/events/").find((file) => PACK_BODY.test(file)));
    const revision = journal.revision();
    await assert.rejects(journal.thaw({ keys }), /history pack is missing/i);
    assert.equal(journal.isCold("decision", ids[0]), true);
    assert.equal(journal.revision(), revision);
    assert.deepEqual(journal.errors(), []);
  });

  it("a thaw whose load fails is undone, so an optional thaw never blocks writes", async () => {
    const { vault, ids, keys } = await packedVault(1);
    const journal = journalOn(vault);
    await journal.refresh();
    const body = vault.under("/log/packs/events/").find((file) => PACK_BODY.test(file));
    const pack = JSON.parse(vault.files.get(body));
    const stray = { ...pack.events[1], id: newId(), parents: [newId()] };
    pack.events = [...pack.events, stray].sort((a, b) => (a.id < b.id ? -1 : 1));
    const text = `${JSON.stringify(pack)}\n`;
    const index = body.replace(/\.json$/, ".index.json");
    vault.put(body, text);
    vault.put(index, `${JSON.stringify({ ...JSON.parse(vault.files.get(index)), count: pack.events.length, bytes: Buffer.byteLength(text, "utf8") })}\n`);
    await journal.refresh();
    await journal.thaw({ keys });
    assert.match(journal.heldRecord("decision", ids[0]).reason, /Missing causal parent/);
    assert.equal(journal.get("decision", ids[0]), null);
    assert.deepEqual(journal.errors(), []);
    await journal.mutate("task", newId(), task());
  });

  it("dispose() settles a warm that was waiting for its frame", async () => {
    const { vault, ids, keys } = await packedVault(1);
    const frames = manualFrames();
    const journal = journalOn(vault, { nextFrame: frames.request });
    await journal.refresh();
    journal.get("decision", ids[0]);
    const waiting = journal.warming(keys);
    await journal.dispose();
    assert.equal(frames.pending, 0);
    assert.equal(await waiting, false);
  });
});

describe("journal reads: store events and named paths", () => {
  it("with store events, a write after a complete load lists nothing and reads back only its own file", async () => {
    const vault = seededVault();
    const journal = journalOn(vault, { storeEvents: true });
    await journal.refresh();
    vault.reset();
    const record = await journal.mutate("task", newId(), task());
    assert.equal(record.values.title, "Review");
    assert.equal(vault.calls.list, 0);
    assert.equal(vault.calls.read, 1);
  });

  it("a store event names the file that the next write reads first, and nothing is listed", async () => {
    const vault = seededVault();
    const journal = journalOn(vault, { storeEvents: true });
    await journal.refresh();
    const taskId = newId();
    const created = { schema: 1, id: newId(), entity: "task", entityId: taskId, actor: "bob", at: "2026-11-21T10:00:00.000Z", parents: [], patch: { owner: "bob", ...task({ title: "From bob" }) } };
    vault.put(eventFile(created), eventText(created));
    assert.equal(journal.storeChanged([eventFile(created)]), true);
    vault.reset();
    const record = await journal.mutate("task", taskId, { status: "done" });
    assert.equal(record.values.title, "From bob");
    assert.equal(record.values.status, "done");
    assert.deepEqual(record.heads.length, 1);
    assert.equal(vault.calls.list, 0);
    assert.equal(vault.calls.read, 2);
  });

  it("the store event of the journal's own write marks nothing stale, so the next write reads only its own file", async () => {
    const vault = seededVault();
    const journal = journalOn(vault, { storeEvents: true, fileStat: (file) => vault.stats.get(file) });
    await journal.refresh();
    let written = "";
    vault.hooks.afterWrite = (file) => { written = file; };
    await journal.mutate("task", newId(), task());
    assert.equal(journal.storeChanged([written]), false);
    vault.reset();
    await journal.mutate("task", newId(), task());
    assert.equal(vault.calls.read, 1);
    assert.equal(vault.calls.list, 0);
  });

  it("an unnamed store change makes the next write list the store", async () => {
    const vault = seededVault();
    const journal = journalOn(vault, { storeEvents: true });
    await journal.refresh();
    assert.equal(journal.storeChanged(), true);
    vault.reset();
    await journal.mutate("task", newId(), task());
    assert.ok(vault.calls.list > 0);
  });

  it("without store events every write lists the store before it validates, as the installed build does", async () => {
    const vault = seededVault();
    const journal = journalOn(vault);
    await journal.refresh();
    vault.reset();
    await journal.mutate("task", newId(), task());
    assert.ok(vault.calls.list > 0);
  });

  it("storeChanged() ignores paths outside the journal's places and owes a listing for one it cannot name", async () => {
    const vault = seededVault();
    const journal = journalOn(vault, { storeEvents: true });
    await journal.refresh();
    assert.equal(journal.storeChanged(["Notes/a.md", `${ROOT}/log/diagnostics/2026-11/alice--x.jsonl`, `${ROOT}/state/boards/alice.json`]), false);
    assert.equal(journal.storeChanged([`${EVENTS}/README.md`, `${ROOT}/log/packs/events/${newId()}.json.tmp`]), false);
    vault.reset();
    await journal.mutate("task", newId(), task());
    assert.equal(vault.calls.list, 0);
    assert.equal(journal.storeChanged([`${EVENTS}/2026-11/not-an-id.json`]), true);
    vault.reset();
    await journal.mutate("task", newId(), task());
    assert.ok(vault.calls.list > 0);
  });

  it("refresh({ paths }) reads only the named files: an added file joins and a removed one leaves, with no listing", async () => {
    const vault = seededVault();
    const journal = journalOn(vault);
    const receiptId = newId(), flagId = newId(), hiddenDecision = newId(), archivedDecision = newId();
    vault.put(`${ROOT}/log/purged/${receiptId}.json`, eventText({ schema: 1, id: receiptId, actor: "bob", at: "2026-11-02T10:00:00.000Z", entities: [["decision", hiddenDecision]] }));
    vault.put(`${ROOT}/log/flags/${flagId}.json`, eventText({ schema: 1, id: flagId, actor: "bob", at: "2026-11-02T10:00:00.000Z", flag: "archived", entities: [["decision", archivedDecision]] }));
    await journal.refresh();
    const taskId = newId();
    const created = { schema: 1, id: newId(), entity: "task", entityId: taskId, actor: "bob", at: "2026-11-21T10:00:00.000Z", parents: [], patch: { owner: "bob", ...task({ title: "From bob" }) } };
    vault.put(eventFile(created), eventText(created));
    vault.reset();
    await journal.refresh({ paths: [eventFile(created)] });
    assert.equal(journal.get("task", taskId).values.title, "From bob");
    assert.equal(vault.calls.list, 0);
    assert.equal(vault.calls.read, 1);
    assert.equal(vault.calls.stat, 1);
    vault.drop(eventFile(created));
    vault.reset();
    await journal.refresh({ paths: [eventFile(created)] });
    assert.equal(journal.get("task", taskId), null);
    assert.equal(vault.calls.list, 0);
    assert.equal(vault.calls.read, 0);
  });

  it("refresh({ paths }) reads a named file from disk even while Obsidian's index still holds its old stat", async () => {
    const vault = memoryVault(), index = new Map();
    const journal = journalOn(vault, { fileStat: (file) => index.get(file) });
    const taskId = newId();
    const created = { schema: 1, id: newId(), entity: "task", entityId: taskId, actor: "bob", at: "2026-11-21T10:00:00.000Z", parents: [], patch: { owner: "bob", ...task({ title: "First" }) } };
    vault.put(eventFile(created), eventText(created));
    index.set(eventFile(created), vault.stats.get(eventFile(created)));
    await journal.refresh();
    assert.equal(journal.get("task", taskId).values.title, "First");
    vault.put(eventFile(created), eventText({ ...created, patch: { ...created.patch, title: "Second" } }));
    await journal.refresh({ paths: [eventFile(created)] });
    assert.equal(journal.get("task", taskId).values.title, "Second");
  });

  it("a named path that the last complete listing cannot extend falls back to a full listing", async () => {
    const vault = memoryVault();
    const journal = journalOn(vault);
    await journal.refresh();
    vault.put(`${EVENTS}/2026-11/stray.json`, "{}");
    vault.reset();
    await journal.refresh({ paths: [`${EVENTS}/2026-11/stray.json`] });
    assert.ok(vault.calls.list > 0);
    assert.deepEqual(journal.held().ignored.map((entry) => entry.path), [`${EVENTS}/2026-11/stray.json`]);
  });

  it("refresh() refuses options other than a list of paths", async () => {
    const journal = journalOn(memoryVault());
    await assert.rejects(journal.refresh({ path: "x" }), /Invalid journal refresh/);
    await assert.rejects(journal.refresh({ paths: "x" }), /Invalid journal refresh/);
  });
});

describe("journal reloads", () => {
  it("a reload that finds nothing changed reads no file, keeps revision() and fires no change event", async () => {
    const vault = seededVault();
    const index = { stat: (file) => vault.stats.get(file) };
    let changes = 0;
    const journal = journalOn(vault, { fileStat: index.stat, onChange: () => { changes++; } });
    await journal.refresh();
    const revision = journal.revision(), changed = changes;
    vault.reset();
    await journal.refresh();
    assert.equal(vault.calls.read, 0);
    assert.equal(journal.revision(), revision);
    assert.equal(changes, changed);
  });

  it("a change of the team's settings projects the tie-break flags again", async () => {
    const decisionId = newId(), at = (day, hour) => `2026-10-0${day}T${String(hour).padStart(2, "0")}:00:00.000Z`;
    const created = { schema: 1, id: newId(), entity: "decision", entityId: decisionId, actor: "alice", at: at(1, 10), parents: [], patch: { owner: "alice", ...decision({ eligible: ["alice", "bob"], closesAt: at(2, 10) }) } };
    const ballots = [["alice", "a", 12], ["bob", "b", 13]].map(([login, choice, hour]) => ({ schema: 1, id: newId(), entity: "ballot", entityId: `${decisionId}--${login}`, actor: login, at: at(1, hour), parents: [], patch: { owner: login, decisionId, choices: [choice], otherText: "", withdrawn: false } }));
    const flagId = newId();
    const vault = memoryVault(Object.fromEntries([created, ...ballots].map((event) => [eventFile(event), eventText(event)])));
    vault.put(`${ROOT}/log/flags/${flagId}.json`, eventText({ schema: 1, id: flagId, actor: "bob", at: at(2, 12), flag: "tiebreak", entities: [["decision", decisionId]], choice: "a" }));
    let team = { schema: 1, tieBreaker: "", decisionFormat: 2, decisionFormatBy: "alice", decisionFormatAt: "2026-09-01T00:00:00.000Z" };
    const journal = journalOn(vault, { team: () => team });
    await journal.refresh();
    assert.equal(journal.get("decision", decisionId).tiebreak, undefined);
    team = { ...team, tieBreaker: "bob" };
    await journal.refresh();
    assert.deepEqual(journal.get("decision", decisionId).tiebreak, { choice: "a", actor: "bob", at: at(2, 12), flag: flagId });
  });
});

describe("journal writes: pending records, atomic admin edits and settled writes", () => {
  it("a failed event write removes the admin receipt that went before it", async () => {
    const vault = memoryVault();
    let actor = "alice";
    const journal = journalOn(vault, { actor: () => actor, isAdmin: (login) => login === "admin" });
    const id = newId();
    await journal.mutate("task", id, task());
    actor = "admin";
    const write = vault.adapter.write;
    vault.adapter.write = async (file, text) => {
      if (file.includes("/log/events/") || file.includes("/log/staging/event-")) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
      return write(file, text);
    };
    await assert.rejects(journal.mutate("task", id, { editors: ["bob"] }), /ENOSPC/);
    assert.deepEqual(vault.under("/log/admin/"), []);
    assert.deepEqual(vault.under("/log/staging/"), []);
    vault.adapter.write = write;
    await journal.refresh();
    assert.deepEqual(journal.get("task", id).values.editors, []);
  });

  it("mutate hands onPending the projected record before the event file is written", async () => {
    const vault = memoryVault(), order = [];
    vault.hooks.afterWrite = (file) => order.push(file.includes("/log/events/") || file.includes("/log/staging/event-") ? "event written" : "other write");
    const journal = journalOn(vault, { storeEvents: true });
    await journal.refresh();
    let pending = null;
    const record = await journal.mutate("task", newId(), task({ title: "Draft" }), { onPending: (value) => { pending = value; order.push("pending"); } });
    assert.deepEqual(order, ["pending", "event written"]);
    assert.equal(pending.values.title, "Draft");
    assert.ok(Object.isFrozen(pending));
    assert.ok(Object.isFrozen(pending.values));
    assert.deepEqual(pending.heads, record.heads);
  });

  it("a throwing onPending never stops the write", async () => {
    const vault = memoryVault(), log = spanLog();
    const journal = journalOn(vault, { logger: log.logger });
    const record = await journal.mutate("task", newId(), task(), { onPending: () => { throw new Error("view gone"); } });
    assert.equal(record.values.title, "Review");
    assert.deepEqual(log.warnings.map((warning) => warning.event), ["journal.pending-failed"]);
  });

  it("an admin's task edit that mixes other fields with invalid editors writes nothing", async () => {
    const vault = memoryVault();
    let actor = "alice";
    const journal = journalOn(vault, { actor: () => actor, isAdmin: (login) => login === "admin" });
    const id = newId();
    await journal.mutate("task", id, task());
    const files = vault.files.size;
    actor = "admin";
    await assert.rejects(journal.mutate("task", id, { title: "Changed by admin", editors: ["Not A Login"] }), /Invalid editors/);
    assert.equal(vault.files.size, files);
    assert.equal(journal.get("task", id).values.title, "Review");
  });

  it("an admin's mixed task edit that would leave its second event without room writes nothing", async () => {
    const vault = memoryVault();
    let actor = "alice";
    const journal = journalOn(vault, { actor: () => actor, isAdmin: (login) => login === "admin", limits: { activeEvents: 2 } });
    const id = newId();
    await journal.mutate("task", id, task());
    const files = vault.files.size;
    actor = "admin";
    await assert.rejects(journal.mutate("task", id, { title: "Changed by admin", editors: ["bob"] }), /50,000 active entries/);
    assert.equal(vault.files.size, files);
  });

  it("an admin's task edit that changes editors with other fields goes out as two events: the other fields in the admin's name, then editors in the owner's name with an admin receipt", async () => {
    const vault = memoryVault();
    let actor = "alice";
    const journal = journalOn(vault, { actor: () => actor, isAdmin: (login) => login === "admin" });
    const id = newId();
    await journal.mutate("task", id, task());
    actor = "admin";
    const record = await journal.mutate("task", id, { title: "Renamed", editors: ["bob"] });
    const own = record.history.find((event) => event.actor === "admin"), onBehalf = record.history.find((event) => event.by === "admin");
    assert.equal(record.history.length, 3);
    assert.deepEqual([own.actor, Object.keys(own.patch)], ["admin", ["title"]]);
    assert.deepEqual([onBehalf.actor, Object.keys(onBehalf.patch), onBehalf.parents, onBehalf.by], ["alice", ["editors"], [own.id], "admin"]);
    assert.ok(own.at < onBehalf.at);
    assert.equal(vault.under("/log/admin/").length, 1);
    assert.deepEqual([record.values.title, record.values.editors], ["Renamed", ["bob"]]);
  });

  it("an archive whose reload would meet a broken file from a pull still resolves with the archived decision", async () => {
    const vault = memoryVault();
    const journal = journalOn(vault);
    const id = newId();
    const created = await journal.mutate("decision", id, decision());
    vault.hooks.afterWrite = (file) => { if (file.includes("/log/staging/flag-")) vault.put(`${EVENTS}/2026-11/${newId()}.json`, "<<<<<<< HEAD\n{"); };
    const archived = await journal.archive("decision", id, { expectedHeads: created.heads });
    assert.equal(archived.archived.actor, "alice");
    vault.hooks.afterWrite = null;
    await journal.refresh();
    assert.equal(journal.held().files.length, 1);
    assert.equal(journal.get("decision", id).archived.actor, "alice");
    assert.equal(vault.under("/log/flags/").length, 1);
  });

  it("a comment whose own reload fails resolves with its pending record and is written once", async () => {
    const vault = memoryVault();
    const journal = journalOn(vault);
    const taskId = newId();
    await journal.mutate("task", taskId, task());
    let failing = "";
    vault.hooks.afterWrite = (file) => { if (file.includes("/log/events/")) failing = file; };
    vault.hooks.beforeRead = (file) => { if (file === failing) { failing = ""; throw new Error("EIO"); } };
    const commentId = newId();
    const comment = await journal.mutate("comment", commentId, { taskId, text: "Hello", deleted: false });
    assert.equal(comment.values.text, "Hello");
    vault.hooks.afterWrite = vault.hooks.beforeRead = null;
    await journal.refresh();
    assert.equal(journal.get("comment", commentId).values.text, "Hello");
    assert.equal(journal.list("comment").length, 1);
  });
});

describe("journal change events", () => {
  it("onChange names the record keys a load changed and the store places whose files changed", async () => {
    const vault = memoryVault(), details = [];
    const journal = journalOn(vault, { onChange: (detail) => details.push(detail) });
    await journal.refresh();
    const taskId = newId(), decisionId = newId();
    await journal.mutate("task", taskId, task());
    assert.deepEqual(details.at(-1), { keys: [`task/${taskId}`], places: ["events"] });
    const created = await journal.mutate("decision", decisionId, decision());
    await journal.archive("decision", decisionId, { expectedHeads: created.heads });
    assert.deepEqual(details.at(-1), { keys: [`decision/${decisionId}`], places: ["flags"] });
    vault.put(`${EVENTS}/2026-11/${newId()}.json`, "<<<<<<< HEAD\n{");
    await journal.refresh();
    assert.deepEqual(details.at(-1), { keys: [], places: ["events"] });
  });

  it("an archived decision keeps its record object across loads that do not touch it", async () => {
    const vault = memoryVault(), details = [];
    const journal = journalOn(vault, { onChange: (detail) => details.push(detail) });
    const decisionId = newId();
    const created = await journal.mutate("decision", decisionId, decision());
    await journal.archive("decision", decisionId, { expectedHeads: created.heads });
    const archived = journal.records.get(`decision/${decisionId}`);
    await journal.mutate("task", newId(), task());
    assert.equal(journal.records.get(`decision/${decisionId}`), archived);
    assert.ok(!details.at(-1).keys.includes(`decision/${decisionId}`));
  });

  it("a record copy shares the journal's frozen events instead of cloning its history, and only an event an admin wrote in the owner's name is copied to carry by", async () => {
    const vault = memoryVault();
    let actor = "alice";
    const journal = journalOn(vault, { actor: () => actor, isAdmin: (login) => login === "admin" });
    const id = newId();
    await journal.mutate("task", id, task());
    actor = "admin";
    await journal.mutate("task", id, { editors: ["bob"] });
    const copy = journal.get("task", id);
    const [created, onBehalf] = [copy.history.find((event) => !event.parents.length), copy.history.find((event) => event.parents.length)];
    assert.equal(created, journal.loaded.get(created.id));
    assert.notEqual(onBehalf, journal.loaded.get(onBehalf.id));
    assert.equal(onBehalf.by, "admin");
    assert.equal(journal.loaded.get(onBehalf.id).by, undefined);
    assert.ok(Object.isFrozen(copy) && Object.isFrozen(copy.values) && Object.isFrozen(created));
    assert.equal(journal.get("task", id), copy);
  });

  it("the journal refuses an option it does not know, so a misnamed option never passes silently", () => {
    assert.throws(() => new Journal({ adapter: memoryVault().adapter, actor: () => "alice", adminOf: () => true }), /Unknown journal option: adminOf/);
  });
});

describe("journal device cache verification", () => {
  function diskVault(count) {
    useLayoutTwo();
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-journal-sample-"));
    const onDisk = (file) => path.join(base, ...file.split("/"));
    fs.mkdirSync(path.join(base, ".obsidian/plugins/orbit-identity"), { recursive: true });
    const reads = [];
    for (let index = 0; index < count; index++) {
      const event = { schema: 1, id: newId(), entity: "task", entityId: newId(), actor: "alice", at: "2026-11-02T10:00:00.000Z", parents: [], patch: { owner: "alice", ...task({ title: `T${index}` }) } };
      fs.mkdirSync(path.dirname(onDisk(eventFile(event))), { recursive: true });
      fs.writeFileSync(onDisk(eventFile(event)), eventText(event));
    }
    const adapter = {
      getBasePath: () => base,
      exists: async (file) => fs.existsSync(onDisk(file)),
      stat: async (file) => { try { const info = fs.statSync(onDisk(file)); return { size: info.size, mtime: info.mtimeMs }; } catch { return null; } },
      read: async (file) => { reads.push(file); return fs.readFileSync(onDisk(file), "utf8"); },
      write: async (file, text) => { fs.mkdirSync(path.dirname(onDisk(file)), { recursive: true }); fs.writeFileSync(onDisk(file), text); },
      mkdir: async (file) => { fs.mkdirSync(onDisk(file), { recursive: true }); },
      remove: async (file) => { fs.rmSync(onDisk(file), { force: true }); },
      list: async () => ({ files: [], folders: [] }),
    };
    return { base, reads, adapter, onDisk, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
  }

  it(`verify() re-reads every cached file whose stat changed and at most ${VERIFY_SAMPLE_FILES} of those whose stat matches, one in ${VERIFY_SAMPLE_EVERY}`, async () => {
    for (const [count, sampled] of [[100, 8], [40, 5], [7, 0]]) {
      const vault = diskVault(count);
      try {
        const first = new Journal({ adapter: vault.adapter, actor: () => "alice" });
        await first.load();
        await first.dispose();
        vault.reads.length = 0;
        const second = new Journal({ adapter: vault.adapter, actor: () => "alice" });
        await second.load();
        assert.equal(vault.reads.length, 0);
        assert.equal(second.counts.cached, count);
        assert.equal(await second.verify(), 0);
        assert.equal(vault.reads.length, sampled);
        await second.dispose();
      } finally { vault.cleanup(); }
    }
    const vault = diskVault(100);
    try {
      const first = new Journal({ adapter: vault.adapter, actor: () => "alice" });
      await first.load();
      await first.dispose();
      const second = new Journal({ adapter: vault.adapter, actor: () => "alice" });
      await second.load();
      const changed = [...second.looseFiles.keys()].slice(0, 3);
      for (const file of changed) {
        const event = JSON.parse(fs.readFileSync(vault.onDisk(file), "utf8"));
        fs.writeFileSync(vault.onDisk(file), eventText({ ...event, patch: { ...event.patch, title: `${event.patch.title} changed` } }));
      }
      vault.reads.length = 0;
      assert.equal(await second.verify(), 3);
      assert.equal(vault.reads.filter((file) => changed.includes(file)).length, 6);
      assert.equal(vault.reads.length, 6 + VERIFY_SAMPLE_FILES);
      assert.ok(changed.every((file) => second.looseFiles.get(file).event.patch.title.endsWith("changed")));
      await second.dispose();
    } finally { vault.cleanup(); }
  });
});

describe("store layout at load", () => {
  it("followLayout answers from Obsidian's index at once and confirms from the disk without holding up onload", async () => {
    let release = null;
    const listed = new Promise((resolve) => { release = resolve; }), switches = [];
    const app = {
      vault: {
        adapter: { list: () => listed, exists: async () => false },
        getRoot: () => ({ children: [{ name: ROOT, children: [] }] }),
        getAbstractFileByPath: (file) => (file === `${ROOT}/store.json` ? { extension: "json" } : null),
      },
    };
    layout.setLayout(1);
    const answer = await Promise.race([layout.followLayout({ app, registerEvent() {} }, (value) => switches.push(value)), new Promise((resolve) => setImmediate(() => resolve("waiting")))]);
    assert.equal(answer, 2);
    assert.equal(layout.currentLayout(), 2);
    assert.deepEqual(switches, []);
    release({ files: [], folders: [] });
    for (let turn = 0; turn < 10 && !switches.length; turn++) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(switches, [1]);
    assert.equal(layout.currentLayout(), 1);
    useLayoutTwo();
  });

  it("initLayout waits for the disk and answers with what it found, for Orbit Sync's first read of account state", async () => {
    let release = null;
    const listed = new Promise((resolve) => { release = resolve; });
    const app = {
      vault: {
        adapter: { list: () => listed, exists: async () => false },
        getRoot: () => ({ children: [{ name: ROOT, children: [] }] }),
        getAbstractFileByPath: (file) => (file === `${ROOT}/store.json` ? { extension: "json" } : null),
      },
    };
    layout.setLayout(1);
    let settled = false;
    const answer = layout.initLayout(app).then((value) => { settled = true; return value; });
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
    assert.equal(layout.currentLayout(), 2);
    release({ files: [], folders: [] });
    assert.equal(await answer, 1);
    assert.equal(layout.currentLayout(), 1);
    useLayoutTwo();
  });
});
