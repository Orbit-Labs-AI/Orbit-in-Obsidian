import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { connect, createDevice } from "./helpers/lifecycle-devices.mjs";

const require = createRequire(import.meta.url), { digest } = require("../markdown"), { relatedTo } = require("../relevance");
const { computeReminders } = require("./load.cjs").createSandbox({ Modal: class {} }).source("orbit-collab-core/reminders.js");

const PLAN = "Notes/Plan.md", RENAMED = "Notes/Plan 2027.md", FOLDER = "Collaboration/records/tasks-db";
const page = (body, properties = "Author: [alice]\nOwner: alice") => `---\n${properties}\n---\n${body}`;
const BODY = "# Plan\n\n@bob please read this.\n\n- [ ] Check the numbers @bob\n";
const turns = async (count = 20) => { for (let turn = 0; turn < count; turn++) await new Promise(resolve => setImmediate(resolve)); };

async function team(t, files, logins = ["alice", "bob"], options = {}) {
  const devices = logins.map(login => createDevice({ login, files, members: ["alice", "bob", "carol"].map(id => ({ id, label: id })), ...options }));
  t.after(() => devices.forEach(device => device.dispose()));
  for (const device of devices) await started(device);
  const exchange = connect(...devices);
  return { devices, exchange: async () => { exchange(); for (const device of devices) { await device.documents.taskStoreOf(device.app).reload(); await settled(device); } } };
}
async function started(device, options) {
  device.stop();
  device.gate.restart();
  await device.boot().workspace.restore();
  await device.start(options);
  await device.workspace.start();
}
async function settled(device) {
  await turns();
  await device.workspace.scan();
}
const change = async (device, path, patch, options) => {
  const saved = await device.workspace.updateDocument(path, patch, digest(device.textOf(path)), options);
  await settled(device);
  return saved;
};
const items = (device, path = PLAN) => device.workspace.list().filter(record => record.source.path === path);
const factsOf = ({ values }) => [values.permission, values.priority];
const converted = async (device, mention) => (await device.workspace.promote(mention.id, {}, { notes: [] })).id;

describe("a page's permission, priority and pinned ID on Board and for agents", () => {
  it("hold after a restart, on every other device, and for each mention and todo on the page", async t => {
    const { devices: [alice, bob], exchange } = await team(t, { [PLAN]: page(BODY) });
    await change(alice, PLAN, { permission: "owner", priority: "high" });
    assert.deepEqual(items(alice).map(factsOf), [["owner", "high"], ["owner", "high"]]);
    await started(alice);
    await exchange();
    for (const device of [alice, bob]) assert.deepEqual(items(device).map(factsOf), [["owner", "high"], ["owner", "high"]], device.login);
    const todo = items(bob).find(record => record.nativeKind === "todo");
    await assert.rejects(bob.workspace.toggleTask(todo.id, todo.heads), /permission/);
  });

  it("are all kept when several pages are changed at the same moment", async t => {
    const paths = ["Notes/A.md", "Notes/B.md", "Notes/C.md"], { devices: [alice] } = await team(t, Object.fromEntries(paths.map(path => [path, page(BODY)])), ["alice"]);
    await Promise.all(paths.map(path => alice.workspace.updateDocument(path, { permission: "owner" }, digest(alice.textOf(path)))));
    await started(alice);
    assert.deepEqual(paths.map(path => items(alice, path)[0].values.permission), ["owner", "owner", "owner"]);
  });

  it("never write into the page, also not into one that still carries properties of its own, and what is recorded counts before those", async t => {
    const old = page(BODY, "Author: [alice]\nOwner: alice\norbit_permission: team\norbit_priority: low"), { devices: [alice] } = await team(t, { [PLAN]: page(BODY), "Notes/Old.md": old }, ["alice"]);
    for (const path of [PLAN, "Notes/Old.md"]) {
      const before = alice.textOf(path);
      await change(alice, path, { priority: "high" });
      await change(alice, path, { permission: "owner" });
      assert.equal(alice.textOf(path), before);
      assert.deepEqual(factsOf(items(alice, path)[0]), ["owner", "high"], path);
    }
  });

  it("change only from the state that was shown, and the answer names the new state", async t => {
    const { devices: [alice] } = await team(t, { [PLAN]: page(BODY) }, ["alice"]), shown = alice.documents.readDocument(alice.app, PLAN).revision;
    const first = await change(alice, PLAN, { permission: "owner" }, { policyRevision: shown });
    await assert.rejects(change(alice, PLAN, { permission: "participants" }, { policyRevision: shown }), error => error.code === "CONFLICT");
    assert.equal(first.policyRevision, alice.documents.readDocument(alice.app, PLAN).revision);
    await change(alice, PLAN, { permission: "participants" }, { policyRevision: first.policyRevision });
    assert.equal(items(alice)[0].values.permission, "participants");
  });

  it("an agent can guard a document update against a policy change that left the text unchanged", async t => {
    const { devices: [alice, bob], exchange } = await team(t, { [PLAN]: page(BODY) }, ["alice", "bob"], { admins: ["bob"] });
    const { dispatchRequest } = alice.load("orbit-identity/src/request-router.js");
    alice.plugin.assertActive = () => assert.ok(!alice.plugin.disposed);
    const query = async () => (await dispatchRequest(alice.plugin, { operation: "workspace.query" }, {})).find(row => row.source.path === PLAN).source;
    const shown = await query(), request = { operation: "document.update", path: PLAN, patch: { permission: "team" }, expectedHash: shown.documentHash };
    await change(bob, PLAN, { permission: "owner" });
    await exchange();
    await assert.rejects(dispatchRequest(alice.plugin, { ...request, policyRevision: "" }, {}), { code: "CONFLICT" });
    assert.equal(shown.policyRevision, "");
    const current = await query();
    assert.equal(current.documentHash, shown.documentHash);
    assert.equal(current.policyRevision, alice.documents.readDocument(alice.app, PLAN).revision);
    assert.equal(alice.documents.readDocument(alice.app, PLAN).permission, "owner");
    const saved = await dispatchRequest(alice.plugin, { ...request, policyRevision: current.policyRevision }, {});
    assert.notEqual(saved.policyRevision, current.policyRevision);
    assert.equal((await query()).policyRevision, saved.policyRevision);
  });

  it("belong to the owner: nobody else opens or restricts the page, here or with a line of their own", async t => {
    const { devices: [alice, bob], exchange } = await team(t, { [PLAN]: page(BODY) });
    await change(alice, PLAN, { permission: "owner" });
    await exchange();
    await assert.rejects(change(bob, PLAN, { permission: "team" }), /permission/);
    await assert.rejects(change(bob, PLAN, { priority: "low" }), /permission/);
    assert.deepEqual(bob.paths(FOLDER).filter(path => path.includes("/bob--")), []);
  });
});

describe("a page that its owner has given to a member and then hands over", () => {
  const PLANNED = "# Plan\n\n@carol please read this.\n\n- [ ] Check the numbers\n";
  const mine = (device, login = device.login) => items(device).filter(record => relatedTo(record, login)).map(({ id, nativeKind }) => [id, nativeKind]);
  const todos = device => computeReminders({ actor: device.login, tasks: device.workspace.list() }).rows.map(({ targetId, reason }) => [targetId, reason]).sort();
  const handOver = async (device, to) => {
    await device.documents.taskStoreOf(device.app).ownerChanged(PLAN, device.login, to);
    await device.vault.process(device.file(PLAN), text => text.replace("Owner: " + device.login, "Owner: " + to));
    await settled(device);
  };

  it("stays on that member's lists, waiting for the new owner, and is theirs to edit again once the new owner names them", async t => {
    const { devices: [maint, alice, dave, bob], exchange } = await team(t, { [PLAN]: page(PLANNED) }, ["maint", "alice", "dave", "bob"], { admins: ["maint"], members: ["maint", "alice", "dave", "bob", "carol"].map(id => ({ id, label: id })) });
    await change(maint, PLAN, { permission: "participants" });
    await exchange();
    await change(alice, PLAN, { assignees: ["bob"] });
    await exchange();
    const list = mine(bob), told = todos(bob), ids = items(bob).map(({ id }) => id);
    assert.deepEqual(list.map(([, kind]) => kind), ["mention", "todo"]);
    await handOver(alice, "dave");
    await exchange();
    for (const device of [alice, dave, bob]) {
      assert.deepEqual([mine(device, "bob"), items(device).map(({ id }) => id)], [list, ids], device.login);
      assert.deepEqual(items(device).map(({ assignees, waiting }) => [assignees.includes("bob"), waiting]), [[false, ["bob"]], [false, ["bob"]]]);
    }
    assert.deepEqual(todos(bob), told);
    const todo = items(bob).find(record => record.nativeKind === "todo");
    await assert.rejects(bob.workspace.toggleTask(todo.id, todo.heads), /permission/);
    await change(dave, PLAN, { assignees: ["bob"] });
    await exchange();
    assert.deepEqual([mine(bob), items(bob).filter(record => record.waiting)], [list, []]);
    await bob.workspace.toggleTask(todo.id, items(bob).find(({ id }) => id === todo.id).heads);
  });
});

describe("updating a document task and its shared settings together", () => {
  const initial = page(BODY, "Author: [alice]\nOwner: alice\norbit_kind: document-task"), patch = { permission: "team", status: "in-review" };
  async function restricted(t) {
    const { devices: [alice] } = await team(t, { [PLAN]: initial }, ["alice"]);
    const result = await change(alice, PLAN, { permission: "owner" });
    const update = (fields = patch, revision = result.policyRevision) => alice.workspace.updateDocument(PLAN, fields, result.documentHash, { policyRevision: revision });
    const policy = () => alice.documents.readDocument(alice.app, PLAN).permission;
    return { alice, update, policy };
  }

  it("a refused note write leaves the permission and the text untouched", async t => {
    const { alice, update, policy } = await restricted(t);
    alice.gate.faults.fail("process", { path: PLAN, code: "EBUSY" });
    await assert.rejects(update(), { code: "EBUSY" });
    assert.deepEqual([alice.textOf(PLAN), policy()], [initial, "owner"]);
  });

  it("text added just before the note write survives and no permission is changed", async t => {
    const { alice, update, policy } = await restricted(t);
    const edited = initial + "Keep this sentence.\n";
    alice.gate.faults.before("process", { path: PLAN }, () => alice.put(PLAN, edited));
    await assert.rejects(update(), /Document changed/);
    assert.deepEqual([alice.textOf(PLAN), policy()], [edited, "owner"]);
  });

  it("a stale policy revision refuses even a status change before the page is written", async t => {
    const { alice, update, policy } = await restricted(t);
    for (const fields of [patch, { status: "in-review" }]) await assert.rejects(update(fields, ""), { code: "CONFLICT" });
    assert.deepEqual([alice.textOf(PLAN), policy()], [initial, "owner"]);
  });

  it("when the record cannot be written, the caller learns that the note was saved", async t => {
    const { alice, update, policy } = await restricted(t);
    alice.gate.faults.fail("append", { path: /tasks-db\//, code: "ENOSPC" });
    await assert.rejects(update(), /note was saved.*shared settings/i);
    assert.match(alice.textOf(PLAN), /orbit_status: in-review/);
    assert.equal(policy(), "owner");
  });

  it("a new record between the writes survives and the partial result keeps its conflict code", async t => {
    const { alice, update, policy } = await restricted(t);
    alice.gate.faults.after("process", { path: PLAN }, () => alice.documents.taskStoreOf(alice.app).saveDocument(PLAN, { priority: "urgent" }));
    await assert.rejects(update(), { code: "CONFLICT", message: /note was saved.*shared settings/i });
    assert.match(alice.textOf(PLAN), /orbit_status: in-review/);
    assert.deepEqual([policy(), alice.documents.readDocument(alice.app, PLAN).priority], ["owner", "urgent"]);
  });

  it("a second edit between the two writes is kept, and the page stays restricted", async t => {
    const { alice, update, policy } = await restricted(t);
    alice.gate.faults.after("process", { path: PLAN }, () => alice.put(PLAN, alice.textOf(PLAN) + "Newer text.\n"));
    await assert.rejects(update(), /note was saved.*shared settings/i);
    assert.match(alice.textOf(PLAN), /Newer text\.\n$/);
    assert.equal(policy(), "owner");
  });
});

describe("while a page's permission cannot be told yet", () => {
  const withoutRecords = async (device, run) => {
    const { adapter } = device.vault, list = adapter.list;
    adapter.list = path => (path.startsWith(FOLDER) ? Promise.reject(Object.assign(new Error("EIO"), { code: "EIO" })) : list.call(adapter, path));
    try { await run(); } finally { adapter.list = list; }
  };

  it("other members cannot change the page, the owner is told the same way, and everything is as before once it is known", async t => {
    const { devices: [alice, bob], exchange } = await team(t, { [PLAN]: page(BODY) });
    await change(alice, PLAN, { permission: "owner", priority: "high" });
    await exchange();
    await bob.workspace.writeSourceCache();
    await withoutRecords(bob, async () => {
      await started(bob, { documents: false });
      await settled(bob);
      assert.deepEqual(items(bob).map(factsOf), [["owner", "high"], ["owner", "high"]], "the last known values stay in view");
      await assert.rejects(change(bob, PLAN, { priority: "low" }), /still loading/);
    });
    await bob.documents.taskStoreOf(bob.app).reload();
    await settled(bob);
    assert.deepEqual(items(bob).map(factsOf), [["owner", "high"], ["owner", "high"]]);
  });

  it("no change is recorded in the task history when the records arrive late", async t => {
    const { devices: [alice] } = await team(t, { [PLAN]: page(BODY.replaceAll("@bob", "@alice")) }, ["alice"]);
    await change(alice, PLAN, { priority: "high" });
    const priorities = () => items(alice).map(record => record.values.priority);
    assert.deepEqual(priorities(), ["high", "high"]);
    await alice.workspace.quiet();
    await alice.workspace.observation.flushHistory();
    await alice.workspace.writeSourceCache();
    const history = () => alice.paths("Collaboration/log/history").map(path => alice.textOf(path)), before = history();
    assert.ok(before.length, "the page already has a history");
    await withoutRecords(alice, async () => {
      await started(alice, { documents: false });
      await settled(alice);
      await alice.workspace.observation.flushHistory();
      assert.deepEqual(priorities(), ["high", "high"]);
      assert.deepEqual(history(), before);
    });
    await alice.documents.taskStoreOf(alice.app).reload();
    await settled(alice);
    assert.deepEqual(priorities(), ["high", "high"]);
    await alice.workspace.quiet();
    await alice.workspace.observation.flushHistory();
    assert.deepEqual(history(), before);
  });
});

describe("a page that is addressed as a whole", () => {
  const WHOLE = page("@alice\n\nPlease read the plan.\n", "Author: [bob]\nOwner: bob");

  it("stays the same task after its page is renamed, moved or read by another device, and a new page at the old name is a new one", async t => {
    const { devices: [alice, bob], exchange } = await team(t, { [PLAN]: WHOLE }), [mention] = items(alice);
    const task = await converted(alice, mention);
    assert.equal(alice.textOf(PLAN), WHOLE);
    await alice.vault.rename(alice.file(PLAN), RENAMED);
    await settled(alice);
    assert.equal(await converted(alice, items(alice, RENAMED)[0]), task);
    await started(alice);
    await exchange();
    for (const device of [alice, bob]) {
      const [moved] = items(device, RENAMED);
      assert.deepEqual([moved.source.stable, await converted(device, moved)], [true, task], device.login);
    }
    await alice.vault.create(PLAN, WHOLE);
    await settled(alice);
    const [other] = items(alice, PLAN);
    assert.notEqual(other.id, items(alice, RENAMED)[0].id);
    assert.notEqual(await converted(alice, other), task);
  });
});
