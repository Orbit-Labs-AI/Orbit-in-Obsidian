import { test } from "node:test";
import assert from "node:assert/strict";

import { createBranchedHistory } from "./helpers/branched-history.mjs";
import { connect, decisionAbout, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const PAGE = "Notes/a.md", OTHER = "Notes/b.md", NEW = "Notes/a new name.md", AWAY = "Notes/later.md";
const VOTE = uuid(1), OLD_VOTE = uuid(2), text = "alpha\n", longer = "alpha\nA line by bob.\n", files = { [PAGE]: text, [OTHER]: "beta\n" };
const members = ["alice", "bob", "carol", "maint"].map(id => ({ id, label: id }));
const restores = device => device.service.operations().filter(({ action }) => action === "restore").map(({ actor, state }) => actor + ":" + state);
const isOpen = (device, id = VOTE) => device.shows("decision", id);

async function team(t, { admins = ["maint"] } = {}) {
  const history = createBranchedHistory(), options = { admins, members, git: history.git };
  const alice = await startDevice(t, files, { ...options, login: "alice" }), bob = await startDevice(t, files, { ...options, login: "bob" }), sync = connect(alice, bob);
  history.add(Object.entries(files).map(([path, words]) => ["A", path, words]), { minute: -60 });
  const exchange = async () => { for (let turn = 0; turn < 2; turn += 1) { sync(); for (const device of [alice, bob]) await device.settle(); } };
  const vote = async (device, id = VOTE, path = PAGE) => { await device.journal.mutate("decision", id, decisionAbout(path)); await exchange(); };
  const remove = async (device, path = PAGE) => (await device.service.apply({ action: "delete", paths: [path] })).operation;
  const merge = async (deletions, minute = 1) => {
    const base = history.head, sides = deletions.map(([login, change]) => history.commit([change], { login, parents: [base], minute }));
    history.add([], { parents: [...sides, history.commit([], { login: "bob", parents: [base], minute })], minute: minute + 1 });
    await exchange();
  };
  return { alice, bob, history, exchange, vote, remove, merge };
}

async function keptPage(t, voter, { admins, beforeMerge = () => {} } = {}) {
  const all = await team(t, { admins });
  await all.vote(all[voter]);
  await all.remove(all.alice);
  all.bob.put(PAGE, longer);
  beforeMerge(all);
  await all.merge([["alice", ["D", PAGE, text]]]);
  assert.deepEqual([all.alice, all.bob].map(device => [device.textOf(PAGE), isOpen(device)]), [[longer, false], [longer, false]], "the page stays, and what went with it is still away");
  for (const device of [all.alice, all.bob]) device.notices.length = 0;
  return all;
}

for (const who of ["alice", "bob"]) test("what went with a deleted page comes back on both devices when a member says that the page stays: " + who, async t => {
  const { alice, bob, exchange } = await keptPage(t, who, { admins: ["alice"] }), device = { alice, bob }[who];
  await device.service.keepPage({ path: PAGE });
  assert.deepEqual([isOpen(device), restores(device), device.notices], [true, [who + ":applied"], ["Restored a.md with what went with it."]]);
  await exchange();
  assert.deepEqual([alice, bob].map(at => [isOpen(at), at.textOf(PAGE)]), [[true, longer], [true, longer]]);
  device.notices.length = 0;
  await device.service.keepPage({ path: PAGE });
  assert.deepEqual([restores(device), device.notices], [[who + ":applied"], []], "a second answer finds nothing to do");
});

test("a member who may not bring back a vote is told, and the device of the member who deleted the page brings it back", async t => {
  const { alice, bob, exchange } = await keptPage(t, "alice");
  await bob.service.keepPage({ path: PAGE });
  assert.deepEqual([isOpen(bob), restores(bob), bob.notices.length], [false, ["bob:partial"], 1]);
  assert.match(bob.notices[0], /^Restored a\.md, but Orbit could not bring everything back: .*\n.*@alice/);
  await exchange();
  assert.deepEqual([alice, bob].map(device => isOpen(device)), [true, true]);
});

test("the answer that a page stays brings back nothing of an older page that had its name", async t => {
  const { alice, bob, history, vote, remove, merge, exchange } = await team(t), now = Date.now;
  let minutes = 0;
  t.mock.method(Date, "now", () => now() + minutes * 60000);
  await vote(alice, OLD_VOTE);
  await remove(alice);
  history.add([["D", PAGE, text]]);
  await exchange();
  minutes = 10;
  bob.put(PAGE, "another page\n");
  history.add([["A", PAGE, "another page\n"]], { login: "bob" });
  minutes = 20;
  await vote(alice);
  await remove(alice);
  bob.put(PAGE, "another page\nA line by bob.\n");
  await merge([["alice", ["D", PAGE, "another page\n"]]]);
  await alice.service.keepPage({ path: PAGE });
  assert.deepEqual([isOpen(alice), isOpen(alice, OLD_VOTE)], [true, false]);
});

test("the answer that a renamed page stays brings back nothing of another page that had its earlier name since", async t => {
  const { alice, bob, history, vote, remove, merge, exchange } = await team(t), now = Date.now, other = "another page\n";
  let minutes = 0;
  t.mock.method(Date, "now", () => now() + minutes * 60000);
  await alice.vault.rename(alice.file(PAGE), NEW);
  history.add([["R", NEW, text, PAGE]]);
  await exchange();
  minutes = 10;
  alice.put(PAGE, other);
  history.add([["A", PAGE, other]]);
  await vote(alice, OLD_VOTE);
  await remove(alice);
  history.add([["D", PAGE, other]]);
  await exchange();
  minutes = 20;
  await vote(alice, VOTE, NEW);
  await remove(alice, NEW);
  bob.put(NEW, longer);
  await merge([["alice", ["D", NEW, text]]]);
  await alice.service.keepPage({ path: NEW });
  assert.deepEqual([isOpen(alice), isOpen(alice, OLD_VOTE)], [true, false]);
});

test("nothing comes back and nobody is told when the page that stays was deleted without Orbit", async t => {
  const { alice, bob, merge, vote } = await team(t);
  await vote(alice);
  alice.drop(PAGE);
  bob.put(PAGE, longer);
  await merge([["alice", ["D", PAGE, text]]]);
  await alice.service.keepPage({ path: PAGE });
  assert.deepEqual([isOpen(alice), restores(alice), alice.notices], [true, [], []]);
});

test("both deletions are taken back when two members had deleted the page that stays", async t => {
  const { alice, bob, remove, merge, vote } = await team(t);
  await vote(alice);
  const words = alice.textOf(PAGE);
  await remove(alice);
  await remove(bob);
  await merge([["alice", ["D", PAGE, text]], ["bob", ["D", PAGE, text]]]);
  alice.put(PAGE, words + "A line by carol.\n");
  await alice.settle();
  await alice.service.keepPage({ path: PAGE });
  assert.deepEqual([isOpen(alice), alice.service.operations().filter(({ action }) => action === "restore").flatMap(operation => operation.restores).length], [true, 2]);
});

test("a page that stays when its folder was deleted brings back what belongs to it, and nothing of the other pages", async t => {
  const { alice, bob, vote, merge } = await team(t);
  await vote(alice);
  await vote(alice, OLD_VOTE, OTHER);
  await alice.service.apply({ action: "delete", paths: ["Notes"] });
  bob.put(PAGE, longer);
  await merge([["alice", ["D", PAGE, text]]]);
  await alice.service.keepPage({ path: PAGE });
  assert.deepEqual([isOpen(alice), isOpen(alice, OLD_VOTE), alice.textOf(PAGE), alice.has(OTHER)], [true, false, longer, false]);
});

for (const [when, rename] of Object.entries({
  "while the other one deleted it": async ({ alice, bob, history, exchange }) => {
    const base = history.head;
    await bob.vault.rename(bob.file(PAGE), NEW);
    bob.put(NEW, longer);
    history.add([], { parents: [history.commit([["D", PAGE, text]], { parents: [base], minute: 1 }), history.commit([["R", NEW, longer, PAGE]], { login: "bob", parents: [base], minute: 1 })], minute: 2 });
    await exchange();
    return { path: NEW };
  },
  "before the answer": async ({ alice, bob, history, merge, exchange }) => {
    bob.put(PAGE, longer);
    await merge([["alice", ["D", PAGE, text]]]);
    await bob.vault.rename(bob.file(PAGE), AWAY);
    history.add([["R", AWAY, longer, PAGE]], { login: "bob", minute: 3 });
    await exchange();
    return { path: AWAY, was: PAGE };
  },
})) test("what went with a page comes back also when somebody renamed it " + when, async t => {
  const all = await team(t), { alice, vote, remove } = all;
  await vote(alice);
  await remove(alice);
  const page = await rename(all);
  assert.equal(isOpen(alice), false);
  await alice.service.keepPage(page);
  assert.deepEqual([isOpen(alice), restores(alice), alice.textOf(page.path)], [true, ["alice:applied"], longer]);
});

test("what went with an archived page comes back when it lives on under the name that another member gave it at the same time, and the archive keeps its copy", async t => {
  const { alice, bob, history, vote, exchange } = await team(t), base = history.head;
  await vote(alice);
  const { documents: [{ to }] } = (await alice.service.apply({ action: "archive", paths: [PAGE] })).operation;
  await bob.vault.rename(bob.file(PAGE), NEW);
  bob.put(NEW, longer);
  history.add([], { parents: [history.commit([["R", to, text, PAGE]], { parents: [base], minute: 1 }), history.commit([["R", NEW, longer, PAGE]], { login: "bob", parents: [base], minute: 1 })], minute: 2 });
  await exchange();
  await alice.service.keepPage({ path: to, was: PAGE });
  assert.deepEqual([isOpen(alice), restores(alice), alice.notices], [false, [], []], "the copy in the archive is not the page that lives on");
  await alice.service.keepPage({ path: NEW, was: PAGE });
  await exchange();
  assert.deepEqual([alice, bob].map(device => [isOpen(device), device.textOf(NEW), device.has(to), device.has(PAGE)]), [[true, longer, true, false], [true, longer, true, false]]);
  assert.deepEqual([restores(alice), alice.notices], [["alice:applied"], ["Restored a new name.md with what went with it."]]);
});

test("a page that a colleague renamed while its folder was archived brings back only what belongs to it, and the archive keeps the folder", async t => {
  const { alice, bob, history, vote, exchange } = await team(t), base = history.head;
  await vote(alice);
  await vote(alice, OLD_VOTE, OTHER);
  const { documents } = (await alice.service.apply({ action: "archive", paths: ["Notes"] })).operation, placeOf = page => documents.find(({ path }) => path === page).to, kept = [PAGE, OTHER].map(placeOf);
  await bob.vault.rename(bob.file(PAGE), NEW);
  bob.put(NEW, longer);
  const archived = [PAGE, OTHER].map((page, at) => ["R", kept[at], files[page], page]);
  history.add([], { parents: [history.commit(archived, { parents: [base], minute: 1 }), history.commit([["R", NEW, longer, PAGE]], { login: "bob", parents: [base], minute: 1 })], minute: 2 });
  await exchange();
  assert.deepEqual([isOpen(alice), isOpen(alice, OLD_VOTE)], [false, false]);
  await alice.service.keepPage({ path: NEW, was: PAGE });
  await exchange();
  assert.deepEqual([alice, bob].map(device => [isOpen(device), isOpen(device, OLD_VOTE), device.textOf(NEW), kept.map(device.has)]), Array(2).fill([true, false, longer, [true, true]]));
});

test("a page that two members keep before they hear of each other goes again with its vote, and comes back with it", async t => {
  const { alice, bob, exchange, remove } = await keptPage(t, "alice", { admins: ["alice", "bob"] });
  await Promise.all([alice, bob].map(device => device.service.keepPage({ path: PAGE })));
  await exchange();
  assert.deepEqual([alice, bob].map(device => [isOpen(device), restores(device).sort()]), Array(2).fill([true, ["alice:applied", "bob:applied"]]));
  await remove(alice);
  await exchange();
  assert.deepEqual([alice, bob].map(device => isOpen(device)), [false, false]);
  alice.put(PAGE, longer);
  await alice.settle();
  await exchange();
  assert.deepEqual([alice, bob].map(device => isOpen(device)), [true, true]);
});

test("what went with a page comes back, and nothing leaves the archive, when Git saw its archiving as a deletion", async t => {
  const { alice, bob, vote, merge } = await team(t);
  await vote(alice);
  const { documents: [{ to }] } = (await alice.service.apply({ action: "archive", paths: [PAGE] })).operation;
  bob.put(PAGE, longer);
  await merge([["alice", ["D", PAGE, text]]]);
  await alice.service.keepPage({ path: PAGE });
  assert.deepEqual([isOpen(alice), alice.has(to), alice.textOf(PAGE), restores(alice), alice.has("Notes/a 2.md")], [true, true, longer, ["alice:applied"], false]);
});

async function keptBesideTheNextPage(t) {
  const all = await team(t), { alice, bob, history, vote, remove, exchange } = all, base = history.head, COPY = "Notes/a (conflict bob).md", next = "the next page\n";
  await vote(alice);
  await remove(alice);
  alice.put(PAGE, next);
  bob.put(PAGE, next);
  for (const device of [alice, bob]) device.put(COPY, longer);
  const hers = history.commit([["A", PAGE, next]], { parents: [history.commit([["D", PAGE, text]], { parents: [base], minute: 1 })], minute: 2 });
  const merge = history.add([], { parents: [hers, history.commit([], { login: "bob", parents: [base], minute: 1 })], minute: 3 });
  await exchange();
  return { ...all, next, page: { path: COPY, was: PAGE, commit: merge } };
}

test("what went with a deleted page comes back when the member keeps it beside the next page of its name", async t => {
  const { alice, exchange, next, page } = await keptBesideTheNextPage(t);
  assert.equal(isOpen(alice), false);
  await alice.service.keepPage(page);
  await exchange();
  assert.deepEqual([isOpen(alice), restores(alice), alice.textOf(PAGE), alice.textOf(page.path)], [true, ["alice:applied"], next, longer]);
});

test("the answer that a page stays beside the next page of its name brings back nothing of that next page, which somebody deleted since", async t => {
  const { alice, history, vote, remove, exchange, next, page } = await keptBesideTheNextPage(t), now = Date.now;
  t.mock.method(Date, "now", () => now() + 20 * 60000);
  await vote(alice, OLD_VOTE);
  await remove(alice);
  history.add([["D", PAGE, next]]);
  await exchange();
  await alice.service.keepPage(page);
  assert.deepEqual([isOpen(alice), isOpen(alice, OLD_VOTE)], [true, false]);
});

test("the member is told to look for it in the menu when nothing could be brought back", async t => {
  const { alice } = await keptPage(t, "alice");
  alice.gate.faults.fail("write", { code: "EACCES", times: Infinity });
  await alice.service.keepPage({ path: PAGE });
  alice.gate.faults.clear();
  assert.deepEqual([isOpen(alice), alice.textOf(PAGE), alice.notices.length], [false, longer, 1]);
  assert.match(alice.notices[0], /^a\.md stays, but .*Restore with what went with it… in its menu/);
});

test("the member is told when Orbit has not read the commits and cannot tell which page stays", async t => {
  const { alice } = await keptPage(t, "alice", { beforeMerge: ({ history }) => { history.git.head = async () => { throw new Error("Git does not answer"); }; } });
  await alice.service.keepPage({ path: PAGE });
  assert.deepEqual([isOpen(alice), restores(alice), alice.notices.length], [false, [], 1]);
  assert.match(alice.notices[0], /restore it from its menu/);
});
