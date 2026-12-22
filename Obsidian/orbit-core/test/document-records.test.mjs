import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createRandom } from "../../orbit-testkit/random.mjs";
import { createVault, fileOf, FOLDER, lineOf, openDevice, renamePage, turns } from "./helpers/document-host.mjs";

const require = createRequire(import.meta.url);
const { readDocument, taskStoreOf } = require("../collab/document-store.js");
const { createDocumentRecords, documentIdFor, foldDocuments } = require("../collab/document-records.js");
const { canEdit } = require("../collab/permissions.js");

const PLAN = "Notes/Plan.md", MOVED = "Notes/Plan 2027.md", DRAFT = "Notes/Draft.md", BOBS = "Notes/Bob.md";
const RECORD = documentIdFor(PLAN), IDS = ["44444444-4444-4444-8444-444444444444", "55555555-5555-4555-8555-555555555555"];
const at = minute => new Date(Date.UTC(2026, 0, 2, 12, minute)).toISOString();
const line = (login, minute, patch, extra = {}) => lineOf(login, PLAN, patch, { at: at(minute), doc: RECORD, ...extra });
const files = byLogin => new Map(Object.entries(byLogin).map(([login, text]) => [fileOf(login, at(0)), text]));
const restricted = line("alice", 0, { permission: "owner", priority: "high" });
const readAs = (texts, options = {}) => foldDocuments(texts, { exists: path => [PLAN, BOBS].includes(path), isAdmin: login => login === "carol", ...options });
const rightsOf = ({ permission, editors, assignees }) => ({ permission, editors, assignees });

async function open(t, vault, login, options = {}) {
  const device = openDevice(vault, login, options), store = taskStoreOf(device.app);
  t.after(() => device.close());
  await store.whenReady();
  await turns();
  return { device, store, page: (path = PLAN) => readDocument(device.app, path) };
}

describe("a line counts as far as the rights of its author went", () => {
  it("a deletion, a rename or a change under another path by a member who may not edit the page takes no restriction off it", async t => {
    const claims = {
      deletion: line("bob", 1, {}, { op: "delete" }), rename: line("bob", 1, {}, { op: "move", path: BOBS, from: PLAN }),
      "another path": line("bob", 1, { priority: "low" }, { path: BOBS }), return: line("bob", 1, {}, { op: "restore", path: BOBS, from: PLAN }),
    };
    for (const [name, claim] of Object.entries(claims)) {
      const texts = files({ alice: restricted, bob: claim });
      assert.deepEqual([readAs(texts).read(PLAN, "alice").permission, readAs(texts).read(PLAN, "alice").priority], ["owner", "high"], name);
      const vault = createVault({ pages: { [PLAN]: { Owner: "alice" }, [BOBS]: { Owner: "bob" } }, files: Object.fromEntries(texts) });
      const { page, store } = await open(t, vault, "alice");
      assert.equal(page().permission, "owner", name);
      await store.ownerChanged(PLAN, "alice", "dave");
      vault.notes.set(PLAN, { Owner: "dave" });
      assert.equal(page().permission, "owner", `${name}, after a hand-over`);
    }
  });

  it("the device of such a member records nothing that others believe, and the page stays restricted where it now is", async t => {
    const vault = createVault({ pages: { [PLAN]: { Owner: "alice" } }, files: Object.fromEntries(files({ alice: restricted })) });
    const bob = await open(t, vault, "bob");
    await bob.store.documentRemoved(PLAN);
    renamePage(vault, bob.device, PLAN, MOVED);
    await turns();
    const alice = await open(t, vault, "alice");
    assert.deepEqual([bob.page(MOVED).permission, alice.page(MOVED).permission], ["owner", "owner"], "the renamed page");
    vault.notes.set(PLAN, vault.notes.get(MOVED));
    vault.notes.delete(MOVED);
    assert.equal((await open(t, vault, "alice")).page().permission, "owner", "the rename did not reach the team");
  });

  it("whatever a member who may not edit a page writes into their own file, nobody gains a right on it", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const random = createRandom(seed), lines = [], people = [["dave"], ["dave", "erin"], []];
      let minute = 0, place = PLAN;
      const add = (login, patch, extra = {}) => lines.push([login, line(login, ++minute, patch, { path: place, ...extra })]);
      add("alice", { permission: random.pick(["owner", "participants"]), editors: random.pick(people) });
      for (let left = random.int(0, 4); left > 0; left--) {
        const login = random.pick(["alice", "carol"]), step = random.pick(["rights", "assign", "move", "return"]);
        if (step === "rights") add(login, { permission: random.pick(["owner", "participants"]), editors: random.pick(people) });
        if (step === "assign") add(login, { assignees: random.pick(people) });
        if (step === "move") { const from = place; place = random.pick([PLAN, MOVED, DRAFT].filter(path => path !== from)); add(login, {}, { op: "move", from }); }
        if (step === "return") { add(login, {}, { op: "delete" }); add(login, {}, { op: "restore", from: place }); }
      }
      const claims = Array.from({ length: random.int(1, 6) }, () => ["bob", line("bob", random.int(2, minute + 3), {
        ...(random.bool() ? { permission: random.pick(["team", "participants", "owner"]) } : {}), ...(random.bool() ? { editors: ["bob"] } : {}), ...(random.bool() ? { assignees: ["bob"] } : {}),
      }, {
        op: random.pick(["update", "move", "delete", "restore", "owner"]), path: random.pick([PLAN, MOVED, DRAFT, BOBS]), from: random.pick([PLAN, MOVED, "bob", "alice"]), to: random.pick(["alice", "carol"]), ...(random.bool(0.3) ? { doc: undefined } : {}),
      })]);
      const texts = entries => files(Object.fromEntries(["alice", "carol", "bob"].map(login => [login, entries.filter(([author]) => author === login).map(([, text]) => text).join("")])));
      const exists = path => path === place || path === BOBS, answer = entries => readAs(texts(entries), { exists }).read(place, "alice");
      const before = answer(lines), after = answer([...lines, ...claims]);
      const gained = ["bob", "dave", "erin"].filter(login => canEdit({ ...after, owner: "alice" }, login, { admin: false }) && !canEdit({ ...before, owner: "alice" }, login, { admin: false }));
      assert.deepEqual(gained, [], `seed ${seed}: ${JSON.stringify([rightsOf(before), rightsOf(after)])}`);
    }
  });

  it("lines from before 1970, with the ID of another line, in a file without an author or with unknown values change nothing", () => {
    const before1970 = line("bob", 0, { permission: "team", editors: ["bob"] }, { at: "1969-01-01T00:00:00.000Z" });
    const texts = files({ alice: restricted + line("alice", 1, { permission: "", priority: "soon", documentId: "x", editors: "bob" }), bob: before1970 });
    texts.set(`${FOLDER}/2026-01/nobody.jsonl`, line("bob", 2, { priority: "low" }, { actor: "" }));
    const { permission, priority, documentId, editors } = readAs(texts).read(PLAN, "alice");
    assert.deepEqual([permission, priority, documentId, editors], ["owner", "high", "", []]);
    assert.equal(readAs(files({ alice: line("alice", 0, { permission: "reviewers" }) })).read(PLAN, "alice").permission, "owner", "a restriction that only a newer build knows");
  });

  it("a change stays behind the line that its author saw, also when somebody else uses the ID of that line", async t => {
    const seen = IDS[0], ahead = new Date(Date.now() + 5 * 60000).toISOString();
    const vault = createVault({ pages: { [PLAN]: { Owner: "alice" } }, files: { [fileOf("carol")]: lineOf("carol", PLAN, { permission: "team" }, { at: ahead, eventId: seen }) } });
    const alice = await open(t, vault, "alice", { admins: ["carol"] });
    await alice.store.saveDocument(PLAN, { permission: "owner" });
    vault.put(fileOf("bob"), lineOf("bob", DRAFT, { priority: "low" }, { at: at(0), eventId: seen }));
    const { page } = await open(t, vault, "alice", { admins: ["carol"] });
    assert.equal(page().permission, "owner");
  });
});

describe("a page that changes hands", () => {
  const team = async t => {
    const vault = createVault({ pages: { [PLAN]: { Owner: "alice" } } }), devices = {};
    for (const login of ["alice", "bob", "carol"]) devices[login] = await open(t, vault, login, { admins: ["carol"] });
    const everywhere = async () => { for (const { store } of Object.values(devices)) await store.reload(); };
    return {
      save: async (login, patch) => { await devices[login].store.saveDocument(PLAN, patch); await everywhere(); },
      handOver: async (login, to) => {
        await devices[login].store.ownerChanged(PLAN, vault.notes.get(PLAN).Owner, to);
        vault.notes.set(PLAN, { Owner: to });
        await everywhere();
      },
      rights: () => {
        const [answer, ...others] = [...Object.values(devices).map(({ page }) => page()), readAs(vault.texts).read(PLAN, vault.notes.get(PLAN).Owner)].map(rightsOf);
        for (const other of others) assert.deepEqual(other, answer, "every device and the check at commit time agree");
        return [answer.permission, ...answer.editors];
      },
    };
  };

  it("an editor whom its owner had removed stays out, and one whom only the earlier owner had let in waits for the new owner", async t => {
    const { save, handOver, rights } = await team(t);
    await save("carol", { permission: "participants", editors: ["dave", "erin"] });
    await save("alice", { editors: ["dave", "frank"] });
    await handOver("alice", "bob");
    assert.deepEqual(rights(), ["participants", "dave"]);
    await save("bob", { editors: ["dave", "frank"] });
    assert.deepEqual(rights(), ["participants", "dave", "frank"]);
  });

  it("what its owner had opened stays open when a maintainer hands it over, also to the owner's renamed account, and closes when only the owner says so", async t => {
    for (const [by, to, permission] of [["carol", "bob", "team"], ["carol", "alice-w", "team"], ["alice", "bob", "owner"]]) {
      const { save, handOver, rights } = await team(t);
      await save("carol", { permission: "owner" });
      await save("alice", { permission: "team" });
      await handOver(by, to);
      assert.deepEqual(rights(), [permission], `${by} to ${to}`);
    }
  });

  it("a hand-over to somebody new gives nobody a right that they did not have, one by a maintainer changes no right at all, and a save afterwards leaves exactly what its author chose", () => {
    const people = ["alice", "bob", "carol", "dave", "erin"], may = (answer, owner) => people.filter(login => canEdit({ ...answer, owner }, login, { admin: false }));
    for (let seed = 1; seed <= 150; seed++) {
      const random = createRandom(seed), owners = ["alice"], records = createDocumentRecords({ exists: path => path === PLAN, isAdmin: login => login === "carol" });
      let now = Date.parse(at(0));
      const answer = () => records.read(PLAN, owners.at(-1));
      const add = (actor, op, details) => records.addLines(fileOf(actor, at(0)), records.linesFor(op, PLAN, { page: { owner: owners.at(-1) }, ...details }, { actor, now: now += 60000 }));
      for (let step = 0; step < 12; step++) {
        const owner = owners.at(-1), by = random.pick([owner, "carol"]), next = random.pick(people.filter(login => !owners.includes(login)).concat(owner)), before = answer(), could = may(before, owner);
        if (next === owner || random.bool()) {
          const patch = random.pick([{ permission: random.pick(["team", "participants", "owner"]) }, { editors: people.filter(() => random.bool()) }, { permission: "participants", editors: people.filter(() => random.bool()) }]);
          add(by, "update", { patch });
          assert.deepEqual([answer().permission, may(answer(), owner)], [patch.permission || before.permission, may({ ...before, ...patch }, owner)], `seed ${seed}, ${by} saves ${JSON.stringify(patch)} on ${owner}'s page`);
          continue;
        }
        add(by, "owner", { from: owner, to: next });
        owners.push(next);
        assert.deepEqual(may(answer(), next).filter(login => login !== next && !could.includes(login)), [], `seed ${seed}, ${by} hands ${owner}'s page to ${next}`);
        if (by === "carol") assert.deepEqual(rightsOf(answer()), rightsOf(before), `seed ${seed}, a maintainer hands ${owner}'s page to ${next}`);
      }
    }
  });
});

describe("what the records say about a page", () => {
  it("an assignment that nobody in charge had seen when they restricted the page gives no right to edit it", async t => {
    const vault = createVault({ pages: { [PLAN]: { Owner: "alice" } } });
    const alice = await open(t, vault, "alice");
    await alice.store.saveDocument(PLAN, { permission: "participants", editors: ["dave"] });
    vault.put(fileOf("bob"), lineOf("bob", PLAN, { assignees: ["bob"] }, { at: at(0) }));
    await alice.store.reload();
    assert.equal(canEdit(alice.page(), "bob"), false);
  });

  it("until Obsidian has read a page's properties, the page waits only when somebody it may belong to restricts it now", async t => {
    for (const [permissions, state] of [[["owner"], "loading"], [["owner", "team"], "ready"], [["team", "participants"], "loading"]]) {
      const vault = createVault({ files: { [fileOf("alice", at(0))]: permissions.map((permission, minute) => line("alice", minute, { permission })).join("") } });
      const { page } = await open(t, vault, "bob");
      assert.deepEqual([page().state, page().permission], state === "ready" ? ["ready", "team"] : ["loading", "owner"], permissions.join(" then "));
    }
  });

  it("an empty decision or document ID in the records replaces the one in the page's old properties", () => {
    const page = { owner: "alice", decisionId: IDS[0], documentId: IDS[1] }, { decisionId, documentId } = readAs(files({ alice: line("alice", 0, { decisionId: "", documentId: "" }) })).read(PLAN, page);
    assert.deepEqual([decisionId, documentId], ["", ""]);
  });

  it("the owner counts however the page spells the login", () => {
    for (const owner of ["Alice", "@alice", " alice "]) assert.equal(readAs(files({ alice: restricted })).read(PLAN, owner).permission, "owner", owner);
  });

  it("the page removed at a path is the one that stood there last, not one that had moved away before", async t => {
    const vault = createVault({ pages: { [PLAN]: { Owner: "alice" } } }), { device, store } = await open(t, vault, "alice", { indexed: false });
    await store.saveDocument(PLAN, { documentId: IDS[0] });
    renamePage(vault, device, PLAN, MOVED);
    vault.notes.set(PLAN, { Owner: "alice" });
    await store.saveDocument(PLAN, { documentId: IDS[1] });
    await store.documentRemoved(PLAN);
    await new Promise(resolve => setTimeout(resolve, 5));
    await store.documentRemoved(MOVED);
    assert.equal(store.removedDocument(PLAN).documentId, IDS[1]);
  });

  it("a line that is cut short counts as damaged, also the last one", () => {
    assert.equal(readAs(files({ alice: `${restricted}{"schema":1,"kind":"doc-meta","op":"up` })).damaged, 1);
  });
});

describe("telling the readers", () => {
  it("every page is announced again when the admins become known, and when somebody whose lines matter becomes an admin", async t => {
    const admins = [], vault = createVault({ pages: { [PLAN]: { Owner: "bob" } }, files: Object.fromEntries(files({ alice: restricted, carol: line("carol", 1, {}, { op: "owner", from: "alice", to: "bob" }) })) });
    let known = true;
    const { device, page } = await open(t, vault, "bob", { admins, adminsKnown: () => known });
    assert.equal(page().permission, "team", "carol was no admin");
    device.told.length = 0;
    for (const next of [false, true]) { known = next; device.emit("orbit-identity:changed"); }
    assert.deepEqual(device.told, [null]);
    admins.push("carol");
    device.emit("orbit-identity:changed");
    assert.deepEqual([device.told, page().permission], [[null, null], "owner"]);
    device.emit("orbit-identity:changed");
    assert.equal(device.told.length, 2);
  });

  it("a store that is closed before it could be read keeps nobody waiting, and a closed one writes and tells nothing", async t => {
    const vault = createVault({ pages: { [PLAN]: { Owner: "alice" } }, files: Object.fromEntries(files({ alice: restricted })) });
    vault.hooks.before = op => { if (op === "read") throw Object.assign(new Error("EIO"), { code: "EIO" }); };
    const early = openDevice(vault, "bob"), store = taskStoreOf(early.app);
    await turns();
    await early.close();
    await store.whenReady();
    vault.hooks.before = null;
    const late = await open(t, vault, "alice");
    await late.device.close();
    late.device.told.length = 0;
    await late.store.documentRemoved(PLAN);
    assert.deepEqual([late.device.told, vault.lines().length], [[], 1]);
  });
});
