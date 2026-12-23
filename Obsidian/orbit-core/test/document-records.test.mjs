import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createRandom } from "../../orbit-testkit/random.mjs";
import { createVault, fileOf, FOLDER, lineOf, openDevice, renamePage, turns } from "./helpers/document-host.mjs";

const require = createRequire(import.meta.url);
const { readDocument, taskStoreOf } = require("../collab/document-store.js");
const { createDocumentRecords, documentIdFor, foldDocuments, signsIn } = require("../collab/document-records.js");
const { canEdit } = require("../collab/permissions.js");

const PLAN = "Notes/Plan.md", MOVED = "Notes/Plan 2027.md", DRAFT = "Notes/Draft.md", BOBS = "Notes/Bob.md";
const RECORD = documentIdFor(PLAN), IDS = ["44444444-4444-4444-8444-444444444444", "55555555-5555-4555-8555-555555555555"];
const at = minute => new Date(Date.UTC(2026, 0, 2, 12, minute)).toISOString();
const line = (login, minute, patch, extra = {}) => lineOf(login, PLAN, patch, { at: at(minute), doc: RECORD, ...extra });
const files = byLogin => new Map(Object.entries(byLogin).map(([login, text]) => [fileOf(login, at(0)), text]));
const restricted = line("alice", 0, { permission: "owner", priority: "high" });
const readAs = (texts, options = {}) => foldDocuments(texts, { exists: path => [PLAN, BOBS].includes(path), isAdmin: login => login === "carol", ...options });
const rightsOf = ({ permission, editors, assignees, waiting }) => ({ permission, editors, assignees, waiting });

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
      people: () => {
        const page = devices.bob.page(), { permission, assignees, waiting } = page;
        assert.deepEqual([...assignees, ...waiting].filter(login => canEdit(page, login, { admin: false })), permission === "owner" ? [] : [...assignees], "nobody who waits may edit");
        return { assignees: [...assignees], waiting: [...waiting] };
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

  it("the editors whom the page showed when a maintainer limited it to them stay when its owner hands it over", async t => {
    const { save, handOver, rights } = await team(t);
    await save("alice", { permission: "participants", editors: ["bob", "dave"] });
    await save("carol", { permission: "owner" });
    await save("carol", { permission: "participants" });
    await handOver("alice", "bob");
    assert.deepEqual(rights(), ["participants", "bob", "dave"]);
  });

  const DAVE_WAITS = { assignees: [], waiting: ["dave"] };
  const givenAway = async t => {
    const all = await team(t);
    await all.save("carol", { permission: "participants", editors: ["bob"] });
    await all.save("alice", { assignees: ["dave"] });
    assert.deepEqual(all.people(), { assignees: ["dave"], waiting: [] });
    await all.handOver("alice", "bob");
    assert.deepEqual(all.people(), DAVE_WAITS);
    return all;
  };

  it("a member to whom only the earlier owner had given the page may not edit it any more, but waits for the new owner, whatever else is saved", async t => {
    const saves = {
      "the new owner names an editor": ["bob", { editors: ["bob", "erin"] }], "the new owner limits it once more": ["bob", { permission: "participants" }],
      "the new owner keeps it to themselves": ["bob", { permission: "owner" }], "a maintainer names an editor": ["carol", { editors: ["erin"] }], "somebody changes the priority": ["bob", { priority: "high" }],
    };
    for (const [name, [login, patch]] of Object.entries(saves)) {
      const { save, handOver, people } = await givenAway(t);
      await save(login, patch);
      assert.deepEqual(people(), DAVE_WAITS, name);
      await save("bob", { permission: "participants" });
      assert.deepEqual(people(), DAVE_WAITS, `${name}, and the new owner limits it afterwards`);
      await handOver("bob", "frank");
      assert.deepEqual(people(), DAVE_WAITS, `${name}, and the page changes hands again`);
    }
  });

  it("another assignment leaves those who wait alone, and naming one of them, as an assignee or as an editor, ends the waiting", async t => {
    const { save, people, rights } = await givenAway(t);
    await save("bob", { assignees: ["erin"] });
    assert.deepEqual(people(), { assignees: ["erin"], waiting: ["dave"] });
    await save("bob", { assignees: ["erin", "dave"] });
    assert.deepEqual(people(), { assignees: ["erin", "dave"], waiting: [] });
    await save("bob", { assignees: ["erin"] });
    assert.deepEqual(people(), { assignees: ["erin"], waiting: [] }, "who is taken off afterwards does not wait again");
    const other = await givenAway(t);
    await other.save("bob", { editors: ["bob", "dave"] });
    assert.deepEqual([other.people(), other.rights()], [{ assignees: ["dave"], waiting: [] }, ["participants", "bob", "dave"]]);
    assert.deepEqual(rights(), ["participants", "bob"]);
  });

  it("the new owner can take somebody who waits off the page, and a page that is opened to the team keeps everybody on it", async t => {
    const { save, people } = await givenAway(t);
    await save("bob", { waiting: [] });
    assert.deepEqual(people(), { assignees: [], waiting: [] });
    const other = await givenAway(t);
    await other.save("bob", { editors: ["bob"] });
    assert.deepEqual(other.people(), DAVE_WAITS);
    await other.save("bob", { permission: "team" });
    assert.deepEqual(other.people(), { assignees: ["dave"], waiting: [] });
    await other.save("bob", { assignees: ["erin"] });
    assert.deepEqual(other.people(), { assignees: ["erin"], waiting: [] }, "and there they are taken off like anybody else");
  });

  it("a hand-over leaves everybody on the page whom its owner had left there, confirmed or waiting, and brings nobody back whom the owner had taken off", async t => {
    const pages = {
      "a maintainer had given it to one of them": [{ permission: "participants", editors: ["bob"], assignees: ["dave", "erin"] }, { assignees: ["erin", "frank"] }, { assignees: ["erin"], waiting: ["frank"] }],
      "one of them gets the page": [{ permission: "participants", editors: ["erin"] }, { assignees: ["bob", "dave"] }, { assignees: ["bob"], waiting: ["dave"] }],
      "one of them is an editor of a page that is its owner's alone": [{ permission: "owner", editors: ["dave"] }, { editors: ["dave", "frank"], assignees: ["frank", "erin"] }, { assignees: ["frank"], waiting: ["erin"] }],
      "a maintainer's choice comes back into force": [{ permission: "owner", assignees: ["erin"] }, { permission: "participants", assignees: ["frank"] }, { assignees: [], waiting: ["frank"] }],
    };
    for (const [name, [byCarol, byAlice, expected]] of Object.entries(pages)) {
      const { save, handOver, people } = await team(t);
      await save("carol", byCarol);
      await save("alice", byAlice);
      await handOver("alice", "bob");
      assert.deepEqual(people(), expected, name);
    }
  });

  it("an owner who only limits their page to its editors says nothing about who they are, so a maintainer's choice that they had not seen stays", async t => {
    const vault = createVault({ pages: { [PLAN]: { Owner: "alice" } } }), alice = await open(t, vault, "alice", { admins: ["carol"] });
    await alice.store.saveDocument(PLAN, { permission: "team", editors: ["dave"] });
    const [{ doc, at: seenAt }] = vault.lines();
    await alice.store.saveDocument(PLAN, { permission: "participants" });
    vault.put(fileOf("carol", seenAt), lineOf("carol", PLAN, { editors: ["erin"] }, { at: seenAt, doc, seq: 9 }));
    await alice.store.reload();
    assert.deepEqual([...alice.page().editors], ["erin"]);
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

  const gives = (from, minute, to) => line(from, minute, {}, { op: "owner", from, to }), opens = (login, minute) => line(login, minute, { permission: "team" });
  const closedByAlice = restricted + gives("alice", 1, "bob");

  it("whoever only claims to have had the page opens nothing that an earlier owner had closed, whatever they write and wherever in its past they put themselves", () => {
    const claims = {
      "nothing": { alice: closedByAlice },
      "that it was open": { alice: closedByAlice, dave: opens("dave", 2) + gives("dave", 3, "bob") },
      "that they deleted it": { alice: closedByAlice, dave: line("dave", 2, {}, { op: "delete" }) + gives("dave", 3, "bob") },
      "that they renamed it": { alice: closedByAlice, dave: line("dave", 2, {}, { op: "move", path: BOBS, from: PLAN }) + gives("dave", 3, "bob") },
      "that somebody else handed it to them": { alice: closedByAlice, erin: gives("erin", 2, "dave"), dave: opens("dave", 3) + gives("dave", 4, "bob") },
      "that it was theirs before it was hers": { alice: restricted + gives("alice", 3, "bob"), dave: opens("dave", 1) + gives("dave", 2, "alice") },
      "that it was hers once more": { alice: closedByAlice + opens("alice", 2) + gives("alice", 3, "bob") },
      "that they had it after a hand-over which never reached the page": { alice: closedByAlice, bob: gives("bob", 2, "erin"), dave: opens("dave", 3) + gives("dave", 4, "bob") },
      "so in a record of their own": { alice: closedByAlice, dave: line("dave", 2, { permission: "team" }, { doc: IDS[0] }) + line("dave", 3, {}, { doc: IDS[0], op: "owner", from: "dave", to: "bob" }) },
    };
    for (const [name, byLogin] of Object.entries(claims)) {
      const { permission, priority } = readAs(files(byLogin)).read(PLAN, "bob");
      assert.deepEqual([permission, priority], ["owner", "high"], name);
      assert.equal(readAs(files({ ...byLogin, bob: (byLogin.bob || "") + gives("bob", 9, "frank") })).read(PLAN, "frank").permission, "owner", `${name}, and bob hands the page on`);
    }
  });

  it("another page that once had the name has no say on this one: neither who owned it, nor what its record leaves open", () => {
    const first = { path: MOVED }, second = { doc: documentIdFor(PLAN, 1) }, toBob = { ...second, op: "owner", from: "alice", to: "bob" };
    const left = line("bob", 0, { priority: "low" }) + line("bob", 1, {}, { ...first, op: "move", from: PLAN }), readBoth = byLogin => readAs(files(byLogin), { exists: () => true }).read(PLAN, "bob").permission;
    assert.equal(readBoth({
      alice: line("alice", 2, { permission: "owner" }, second) + line("alice", 3, {}, toBob), bob: left + line("bob", 4, {}, { ...first, op: "owner", from: "bob", to: "dave" }),
      dave: line("dave", 5, { permission: "team" }, second) + line("dave", 6, {}, { ...first, op: "owner", from: "dave", to: "bob" }),
    }), "owner", "dave had the other page for a while");
    assert.equal(readBoth({ alice: line("alice", 3, { permission: "team" }, second), bob: left, carol: line("carol", 2, { permission: "owner" }, second) + line("carol", 4, {}, toBob) }), "team", "a maintainer handed this one over as it was");
  });

  it("a page of which two records tell keeps what its owner last chose, and whom they had given it, when it changes hands", () => {
    const again = { doc: documentIdFor(PLAN, 1) }, handedOver = { op: "owner", from: "alice", to: "bob" };
    const texts = files({ alice: restricted + line("alice", 1, { permission: "team" }, again) + line("alice", 2, {}, handedOver) + line("alice", 2, {}, { ...again, ...handedOver }) });
    assert.deepEqual([readAs(texts).read(PLAN, "alice").permission, readAs(texts).read(PLAN, "bob").permission], ["team", "team"]);
    const given = files({ carol: line("carol", 0, { permission: "participants" }), alice: line("alice", 1, { assignees: ["dave"] }, again) + line("alice", 2, {}, { ...again, ...handedOver }) });
    const { assignees, waiting } = readAs(given).read(PLAN, "bob");
    assert.deepEqual([assignees, waiting], [[], ["dave"]], "only one of them tells of the hand-over");
  });

  it("claims without end close a page until somebody in charge chooses again, and then it stays as they chose", () => {
    const flood = Array.from({ length: 500 }, (_, minute) => (minute % 2 ? gives("dave", minute, "bob") : opens("dave", minute))).join("");
    const records = createDocumentRecords({ exists: path => path === PLAN }), page = { owner: "bob" }, rights = () => { const { permission, editors } = records.read(PLAN, page); return [permission, ...editors]; };
    records.setText(fileOf("dave", at(0)), flood);
    assert.deepEqual(rights(), ["owner"]);
    records.addLines(fileOf("bob", at(0)), records.linesFor("update", PLAN, { patch: { permission: "team" }, page }, { actor: "bob", now: Date.parse(at(600)) }));
    assert.deepEqual(rights(), ["team"]);
  });

  it("a page that goes to and fro keeps what its owner last chose, and one who gets it back finds their own restriction again", () => {
    const secondTurn = { alice: closedByAlice + opens("alice", 3) + gives("alice", 4, "bob"), bob: gives("bob", 2, "alice") };
    assert.equal(readAs(files(secondTurn)).read(PLAN, "bob").permission, "team", "alice opened it in her second turn");
    const back = { alice: gives("alice", 1, "bob") + line("alice", 0, { permission: "owner" }), bob: opens("bob", 2) + gives("bob", 3, "alice") };
    assert.equal(readAs(files(back)).read(PLAN, "alice").permission, "owner", "alice has it again");
    assert.equal(readAs(files({ ...back, alice: back.alice + gives("alice", 4, "dave") })).read(PLAN, "dave").permission, "owner", "and hands it on as it was");
  });

  const people = ["alice", "bob", "carol", "dave", "erin"], may = (answer, owner) => [...people, "frank"].filter(login => canEdit({ ...answer, owner }, login, { admin: false }));
  const randomPage = (random, franksRole = false) => {
    const owners = ["alice"], named = new Set(), records = createDocumentRecords({ exists: path => path === PLAN, wroteAsAdmin: ({ actor }) => (actor === "frank" ? franksRole : actor === "carol") });
    let now = Date.parse(at(0));
    const page = {
      records, owners, named, owner: () => owners.at(-1), answer: () => records.read(PLAN, owners.at(-1)), later: () => new Date(now += 60000).toISOString(),
      add: (actor, op, details) => records.addLines(fileOf(actor, at(0)), records.linesFor(op, PLAN, { page: { owner: owners.at(-1) }, ...details }, { actor, now: now += 60000 })),
      choice: () => random.pick([{ permission: random.pick(["team", "participants", "owner"]) }, { editors: people.filter(() => random.bool()) }, { permission: "participants", editors: people.filter(() => random.bool()) }]),
      handOver: (by, next, saved = true) => { page.add(by, "owner", { from: page.owner(), to: next }); if (saved) owners.push(next); else named.add(next); },
    };
    return page;
  };

  it("a hand-over to somebody new gives nobody a right that they did not have, one by a maintainer changes no right at all, and a save afterwards leaves exactly what its author chose, also when the page has been to and fro", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const random = createRandom(seed), page = randomPage(random), { owners, answer } = page;
      for (let step = 0; step < 12; step++) {
        const owner = page.owner(), by = random.pick([owner, "carol"]), next = random.pick(people), before = answer(), could = may(before, owner);
        if (next === owner || random.bool()) {
          const patch = page.choice();
          page.add(by, "update", { patch });
          assert.deepEqual([answer().permission, may(answer(), owner)], [patch.permission || before.permission, may({ ...before, ...patch }, owner)], `seed ${seed}, ${by} saves ${JSON.stringify(patch)} on ${owner}'s page`);
          continue;
        }
        const isNew = !owners.includes(next);
        page.handOver(by, next);
        if (isNew) assert.deepEqual(may(answer(), next).filter(login => login !== next && !could.includes(login)), [], `seed ${seed}, ${by} hands ${owner}'s page to ${next}`);
        if (isNew && by === "carol") assert.deepEqual(rightsOf(answer()), rightsOf(before), `seed ${seed}, a maintainer hands ${owner}'s page to ${next}`);
      }
    }
  });

  for (const [who, role] of [["a stranger", false], ["somebody who may have been a maintainer", null]]) it(`no one gains a right on a page by what ${who} writes about it, or by what anybody says of its permission and its owners who never had it or has handed it on`, () => {
    for (let seed = 1; seed <= 600; seed++) {
      const random = createRandom(seed), page = randomPage(random, role), { records, owners, named, answer } = page;
      for (let step = random.int(2, 9); step > 0; step--) {
        const owner = page.owner(), by = random.pick([owner, owner, "carol"]), next = random.pick(people);
        if (next === owner || random.bool()) page.add(by, "update", { patch: page.choice() });
        else page.handOver(by, next, random.bool(0.75));
      }
      const owner = page.owner(), could = may(answer(), owner), liars = people.filter(login => login !== owner && login !== "carol" && (!named.has(login) || owners.includes(login)));
      const lies = Array.from({ length: random.int(1, 7) }, () => {
        const isStranger = random.bool(), liar = isStranger ? "frank" : random.pick([...liars, "frank"]), op = random.pick(["update", "owner", ...(isStranger ? ["delete", "move", "restore"] : [])]);
        const patch = op === "update" ? { ...page.choice(), ...(isStranger ? { assignees: people.filter(() => random.bool()) } : {}) } : {};
        const said = lineOf(liar, op === "move" ? BOBS : PLAN, patch, { op, at: page.later(), doc: random.pick([RECORD, RECORD, IDS[0]]), from: op === "move" ? PLAN : liar, to: random.pick(people) });
        records.addLines(fileOf(liar, at(0)), [JSON.parse(said)]);
        return said;
      });
      assert.deepEqual(may(answer(), owner).filter(login => !could.includes(login)), [], `seed ${seed}, ${owner}'s page after ${owners.join(" -> ")}\n${lies.join("")}`);
    }
  });
});

describe("a line counts by the role that its author had when they wrote it", () => {
  const BY_CAROL = { op: "owner", from: "alice", to: "bob" }, owners = (login, minute, permission) => line(login, minute, { permission });
  const readLater = (byLogin, { wrote, admins = ["dave"], ...options }) => {
    const roles = new Map(Object.entries(wrote).flatMap(([role, text]) => signsIn(text).map(sign => [sign, JSON.parse(role)])));
    return (path, page) => readAs(files(byLogin), { isAdmin: null, wroteAsAdmin: ({ actor, sign }) => (roles.has(sign) ? roles.get(sign) : admins.includes(actor)), ...options }).read(path, page);
  };

  it("what a maintainer restricted, opened, or handed over for its owner stays as it was when they hand the role on", () => {
    const cases = {
      "restricted": [{ carol: owners("carol", 1, "owner") }, "alice", ["owner"]],
      "opened": [{ alice: restricted, carol: owners("carol", 1, "team") }, "alice", ["team"]],
      "let somebody in": [{ alice: line("alice", 0, { permission: "participants", editors: ["erin"] }), carol: line("carol", 1, { editors: ["erin", "bob"] }) }, "alice", ["participants", "erin", "bob"]],
      "handed over": [{ alice: restricted, carol: line("carol", 1, {}, BY_CAROL) }, "bob", ["owner"]],
      "handed over after opening it": [{ alice: restricted, carol: owners("carol", 1, "team") + line("carol", 2, {}, BY_CAROL) }, "bob", ["team"]],
    };
    for (const [name, [byLogin, owner, rights]] of Object.entries(cases)) {
      const { permission, editors } = readLater(byLogin, { wrote: { true: byLogin.carol } })(PLAN, owner);
      assert.deepEqual([permission, ...editors], rights, name);
    }
  });

  it("what they write after that, or what nobody can date, narrows a page and never opens it, however old it claims to be", () => {
    const answer = (alices, carols, wrote) => readLater({ alice: alices, carol: carols }, { wrote: { [wrote]: carols } })(PLAN, "alice").permission;
    const open = owners("alice", 0, "team"), closing = owners("carol", 1, "owner"), opening = owners("carol", 1, "team");
    assert.deepEqual([answer(open, closing, "null"), answer(open, closing, "false")], ["owner", "team"], "a restriction");
    assert.deepEqual([answer(restricted, opening, "null"), answer(restricted, opening, "false")], ["owner", "owner"], "an opening");
    assert.equal(answer(open + owners("alice", 2, "team"), closing, "null"), "team", "the owner chose again");
    const handedOver = line("carol", 1, {}, BY_CAROL), byBob = wrote => readLater({ alice: restricted, carol: handedOver }, { wrote: { [wrote]: handedOver } })(PLAN, "bob").permission;
    assert.deepEqual([byBob("null"), byBob("false")], ["owner", "team"], "a hand-over");
    const page = { owner: "alice", permission: "owner" }, moved = line("carol", 2, {}, { op: "move", from: "Notes/Old.md", doc: IDS[0] });
    const carried = owners("carol", 1, "team").replace(PLAN, "Notes/Old.md").replace(RECORD, IDS[0]);
    assert.equal(readLater({ carol: carried + moved }, { wrote: { null: carried + moved }, exists: () => true })(PLAN, page).permission, "owner", "the page's own properties restrict it, and an open record may have been renamed to it");
    assert.equal(readLater({ carol: carried + moved }, { wrote: { true: carried + moved }, exists: () => true })(PLAN, page).permission, "team", "it was, by a maintainer");
  });

  it("becoming a maintainer brings nothing into force that somebody had written as a member", () => {
    const early = { "a restriction": [owners("alice", 0, "team"), owners("dave", 1, "owner"), "team"], "an opening": [restricted, owners("dave", 1, "team"), "owner"] };
    for (const [name, [alices, daves, permission]] of Object.entries(early)) {
      assert.equal(readLater({ alice: alices, dave: daves }, { wrote: { false: daves } })(PLAN, "alice").permission, permission, name);
      assert.equal(readLater({ alice: alices, dave: daves + owners("dave", 2, "participants") }, { wrote: { false: daves } })(PLAN, "alice").permission, "participants", `${name}, and one as a maintainer`);
    }
  });

  it("the deletion of a page by a former maintainer needs no second line, one by somebody whose role is unknown does", () => {
    for (const [role, count] of [[true, 0], [null, 1], [false, 1]]) {
      const records = createDocumentRecords({ wroteAsAdmin: ({ actor }) => (actor === "carol" ? role : false) });
      records.setText(fileOf("alice", at(0)), restricted);
      records.setText(fileOf("carol", at(0)), line("carol", 1, {}, { op: "delete" }));
      assert.equal(records.linesFor("delete", PLAN, { page: { owner: "alice" }, doc: RECORD }, { actor: "bob" }).length, count, String(role));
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

  it("every page is announced again when Orbit Sync learns what role somebody had when they wrote, and nothing is when it learns nothing new", async t => {
    let role = null;
    const vault = createVault({ pages: { [PLAN]: { Owner: "alice" } }, files: Object.fromEntries(files({ carol: line("carol", 1, { permission: "owner" }) })) });
    const { device, page } = await open(t, vault, "bob", { wroteAsAdmin: login => (login === "carol" ? role : false) });
    const answers = () => { device.told.length = 0; device.emit("orbit-sync:team-settings"); return [page().permission, device.told]; };
    assert.deepEqual(answers(), ["owner", []], "nobody can tell yet");
    role = true;
    assert.deepEqual(answers(), ["owner", [null]], "a maintainer then");
    assert.deepEqual(answers(), ["owner", []]);
    role = false;
    assert.deepEqual(answers(), ["team", [null]], "a member then");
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
