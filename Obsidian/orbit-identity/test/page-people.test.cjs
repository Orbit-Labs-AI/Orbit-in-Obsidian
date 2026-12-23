"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createPageHost, page } = require("./helpers/page-host.cjs");

const PLAN = "Notes/Plan.md", GUIDE = "Guides/Rules.md";
const MEMBERS = ["alice", "bob", "carol", "dave"];
const plan = (fields = {}) => page({ Author: ["alice"], Owner: "alice", Agent: [], Reviewer: ["bob"], Types: [], ...fields });
const shown = host => host.extension.drawing.personFields(PLAN, host.properties(PLAN), { actor: host.state.actor, editable: true, authors: host.properties(PLAN).Author, members: host.plugin.getMembers() });

async function open(t, options = {}) {
  const host = await createPageHost(t, { members: MEMBERS, files: { [PLAN]: plan() }, ...options });
  await host.plugin.access.ready();
  const picks = [];
  Object.assign(host.load("orbit-core/collab/people.js"), {
    pickMembers: (app, initial, choose) => picks.push({ initial, choose }), pickMember: (app, choose) => picks.push({ choose }),
  });
  return { ...host, picks };
}

async function pane(host, { typed, mode = "source" } = {}) {
  const leaf = host.workspace.getLeaf("tab");
  await leaf.openFile(host.fileAt(PLAN), { state: { mode, source: true } });
  const { view } = leaf;
  const save = view.save.bind(view);
  view.saves = 0;
  view.save = (...args) => { view.saves++; return save(...args); };
  if (typed !== undefined) view.editor.setValue(typed);
  return view;
}
function justBeforeTheWrite(host, happen) {
  const { vault } = host.app, process = vault.process.bind(vault);
  vault.process = async (file, change) => { vault.process = process; await happen(); return process(file, change); };
}
const PEOPLE = Object.freeze([["document.owner", { to: "bob" }], ["document.reviewers", { set: ["bob", "dave"] }], ["document.author", { member: "bob" }], ["document.normalize", {}]]);
const UNSORTED = page({ Owner: "alice", Author: ["alice"], Agent: [], Reviewer: ["bob"], Types: [] }).replace("---\n", "---\ntags: [note]\n");

test("choosing reviewers or authors keeps whoever joined the page while the picker was open", async t => {
  const host = await open(t), [author, reviewer] = shown(host);
  author.choose();
  reviewer.choose();
  host.disk.outside.write(PLAN, plan({ Author: ["alice", "dave"], Reviewer: ["bob", "dave"] }));
  const [authors, reviewers] = host.picks;
  await reviewers.choose([...reviewers.initial, "carol"]);
  assert.deepEqual(host.properties(PLAN).Reviewer, ["bob", "dave", "carol"]);
  await authors.choose([...authors.initial, "carol"]);
  assert.deepEqual(host.properties(PLAN).Author, ["alice", "dave", "carol"]);
});

test("the remove button of a person takes only that person away, also from a list that changed since", async t => {
  const host = await open(t), [author, reviewer] = shown(host);
  host.disk.outside.write(PLAN, plan({ Author: ["alice", "dave"], Reviewer: ["bob", "dave"] }));
  await reviewer.remove("bob");
  await author.remove("alice");
  assert.deepEqual(host.properties(PLAN).Reviewer, ["dave"]);
  assert.deepEqual(host.properties(PLAN).Author, ["dave"]);
});

test("a reviewer who has left the team stays until somebody removes them, and does not stand in the way of a change", async t => {
  const host = await open(t, { files: { [PLAN]: plan({ Reviewer: ["gone", "bob"] }) } }), [, reviewer] = shown(host);
  await reviewer.remove("bob");
  assert.deepEqual(host.properties(PLAN).Reviewer, ["gone"]);
  await reviewer.remove("gone");
  assert.deepEqual(host.properties(PLAN).Reviewer, []);
});

test("document.reviewers without its list changes nothing, and an empty list removes every reviewer", async t => {
  const host = await open(t);
  for (const args of [{}, { set: "carol" }, { set: null }]) {
    await assert.rejects(host.request("document.reviewers", { path: PLAN, ...args }), { code: "INVALID_ARGUMENT" });
  }
  await assert.rejects(host.request("document.reviewers", { path: PLAN, set: ["nobody"] }), { code: "INVALID_ARGUMENT" });
  assert.deepEqual(host.properties(PLAN).Reviewer, ["bob"]);
  assert.deepEqual(await host.request("document.reviewers", { path: PLAN, set: ["carol", "bob"] }), { path: PLAN, reviewers: ["carol", "bob"] });
  assert.deepEqual(await host.request("document.reviewers", { path: PLAN, set: [] }), { path: PLAN, reviewers: [] });
  assert.deepEqual(host.properties(PLAN).Reviewer, []);
});

test("a page that the member may not edit keeps its owner, reviewers and authors, whoever asks", async t => {
  const files = { [GUIDE]: page({ Author: ["alice"], Owner: "alice", Agent: [], Reviewer: [], Types: [] }), [PLAN]: plan() };
  const rules = { schema: 1, enforce: true, rules: { "Notes/": { owners: ["carol"], editors: ["dave"] } } };
  const host = await open(t, { files, access: rules, protection: { paths: ["Guides/"], allow: [] } });
  const other = await open(t, { files, access: rules, actor: "bob" });
  for (const [who, filePath] of [[host, GUIDE], [other, PLAN]]) {
    for (const [operation, args] of [["document.owner", { to: "carol" }], ["document.reviewers", { set: ["carol"] }], ["document.author", { member: "carol" }]]) {
      await assert.rejects(who.request(operation, { path: filePath, ...args }), { code: "FORBIDDEN" }, `${operation} on ${filePath}`);
    }
    assert.deepEqual(who.writes(), []);
    assert.deepEqual(who.audits, []);
  }
});

test("a choice of people that is refused tells the member who is in charge, or what has to be repaired", async t => {
  const rules = { schema: 1, enforce: true, rules: { "Notes/": { owners: ["carol"], editors: ["dave"] } } };
  for (const [options, reason] of [[{ access: rules, actor: "bob" }, /@carol/], [{ files: { [PLAN]: "---\nAuthor: [alice\n---\nText\n" } }, /Notes\/Plan\.md/]]) {
    const host = await open(t, options), { readableError } = host.load("orbit-core/runtime/error-text.js");
    host.extension.drawing.personFields(PLAN, {}, { actor: host.state.actor, editable: true, authors: ["alice"], members: host.plugin.getMembers() })[0].choose();
    const error = await host.picks[0].choose(["alice", "bob"]).then(() => null, refused => refused);
    assert.match(readableError(error), reason);
  }
});

test("the owner of a page hands it over where the rules let the owner edit, and a maintainer always may", async t => {
  const rules = { schema: 1, enforce: true, rules: { "Notes/": { owners: ["carol"], editors: ["dave"] } } };
  const owner = await open(t, { access: rules });
  assert.deepEqual(await owner.request("document.owner", { path: PLAN, to: "bob" }), { path: PLAN, owner: "bob" });
  const protection = { paths: ["Notes/"], allow: [] }, maintainer = await open(t, { access: rules, actor: "carol", protection });
  assert.deepEqual(await maintainer.request("document.owner", { path: PLAN, to: "dave" }), { path: PLAN, owner: "dave" });
  const successor = await open(t, { access: rules, actor: "dave", protection, files: { [PLAN]: maintainer.disk.text(PLAN) } });
  await assert.rejects(successor.request("document.owner", { path: PLAN, to: "bob" }), { code: "FORBIDDEN" });
  assert.equal(successor.properties(PLAN).Owner, "dave");
});

test("an author can be added in Reading view after a pull updates only the visible text", async t => {
  const host = await open(t), view = await pane(host, { mode: "preview" }), old = view.getViewData();
  host.disk.outside.write(PLAN, old + "New paragraph.\n");
  await view.loadFileInternal(view.file, false);
  assert.equal(view.editor.getValue(), old);
  await host.request("document.author", { path: PLAN, member: "bob" });
  assert.deepEqual(host.properties(PLAN).Author, ["alice", "bob"]);
  assert.match(host.disk.text(PLAN), /New paragraph/);
  assert.equal(view.saves, 0);
});

test("choosing people never brings an old text back: a pane that still shows the text from before a pull is not saved, and the choice is refused", async t => {
  for (const field of [0, 1]) {
    const host = await open(t), view = await pane(host), pulled = `${plan({ Author: ["alice", "dave"], Reviewer: ["bob", "dave"] })}New paragraph.\n`;
    shown(host)[field].choose();
    host.disk.outside.write(PLAN, pulled);
    const { initial, choose } = host.picks[0];
    await assert.rejects(choose([...initial, "carol"]), error => error.code === "CONFLICT" && /changed a moment ago/.test(error.message));
    await assert.rejects(host.request("document.normalize", { path: PLAN }), { code: "CONFLICT" });
    assert.equal(host.disk.text(PLAN), pulled);
    assert.deepEqual([view.saves, host.writes(), host.audits], [0, [], []]);
    await view.loadFileInternal(view.file, false);
    await choose([...initial, "carol"]);
    assert.match(host.disk.text(PLAN), /New paragraph/);
    assert.deepEqual(host.properties(PLAN)[field ? "Reviewer" : "Author"], field ? ["bob", "dave", "carol"] : ["alice", "dave", "carol"]);
  }
});

test("words that the member has just typed are saved before the people of the page change, unless the page changed below them", async t => {
  const host = await open(t), text = host.disk.text(PLAN), view = await pane(host, { typed: `${text}Typed.\n` });
  const saved = [];
  host.plugin.registerEvent(host.vault.on("modify", file => { if (file.path === PLAN) saved.push(host.disk.text(PLAN)); }));
  await host.request("document.reviewers", { path: PLAN, set: ["carol"] });
  assert.deepEqual(saved, [`${text}Typed.\n`, host.disk.text(PLAN)]);
  assert.deepEqual([view.saves, view.dirty, view.lastSavedData, view.getViewData()], [0, false, saved[1], saved[1]]);
  assert.match(host.disk.text(PLAN), /Typed\./);
  assert.deepEqual(host.properties(PLAN).Reviewer, ["carol"]);
  const other = await open(t), late = await pane(other, { typed: `${text}Typed.\n` }), pulled = `${text}Pulled.\n`;
  other.disk.outside.write(PLAN, pulled);
  await assert.rejects(other.request("document.reviewers", { path: PLAN, set: ["carol"] }), { code: "CONFLICT" });
  assert.deepEqual([late.saves, late.getViewData(), other.disk.text(PLAN)], [0, `${text}Typed.\n`, pulled]);
  assert.deepEqual([late.dirty, late.lastSavedData, other.writes()], [true, text, []]);
});

test("a page that is moved, replaced or protected right before its people change is left alone, and the other page too", async t => {
  const happenings = {
    moved: [host => host.app.vault.rename(host.fileAt(PLAN), GUIDE), "CONFLICT", GUIDE],
    replaced: [async host => { await host.app.vault.delete(host.fileAt(PLAN)); await host.app.vault.create(PLAN, UNSORTED); }, "CONFLICT", PLAN],
    protected: [async host => { host.disk.outside.write("Tools/obsidian/protection.json", JSON.stringify({ schema: 1, paths: ["Notes/"], allow: [] })); await host.plugin.access.load(); }, "FORBIDDEN", PLAN],
    "another account": [async host => { host.state.actor = "carol"; }, "CONFLICT", PLAN],
  };
  for (const [name, [happen, code, where]] of Object.entries(happenings)) {
    for (const [operation, args] of PEOPLE) {
      const host = await open(t, { files: { [PLAN]: UNSORTED, "Guides/": "" }, protection: { paths: ["Guides/"], allow: [] } });
      justBeforeTheWrite(host, () => happen(host));
      await assert.rejects(host.request(operation, { path: PLAN, ...args }), { code }, `${operation}, ${name}`);
      assert.equal(host.disk.text(where), UNSORTED, `${operation}, ${name}`);
      assert.equal(host.audits.some(entry => /completed/.test(entry.action)), false, `${operation}, ${name}`);
    }
  }
});

test("a page is handed over only by who may do so at the moment of the write", async t => {
  const admins = ["carol"], byCarol = await open(t, { actor: "carol", admins });
  justBeforeTheWrite(byCarol, async () => { admins.length = 0; });
  await assert.rejects(byCarol.request("document.owner", { path: PLAN, to: "bob" }), { code: "FORBIDDEN" });
  assert.equal(byCarol.properties(PLAN).Owner, "alice");

  const nobodys = authors => page({ Author: authors, Agent: [], Reviewer: [], Types: [] });
  const byAuthor = await open(t, { files: { [PLAN]: nobodys(["alice"]) } });
  justBeforeTheWrite(byAuthor, async () => { byAuthor.disk.outside.write(PLAN, nobodys(["dave"])); });
  await assert.rejects(byAuthor.request("document.owner", { path: PLAN, to: "alice" }), { code: "FORBIDDEN" });
  assert.equal(byAuthor.disk.text(PLAN), nobodys(["dave"]));

  const byOwner = await open(t);
  justBeforeTheWrite(byOwner, async () => { byOwner.disk.outside.write(PLAN, plan({ Owner: "dave" })); });
  await assert.rejects(byOwner.request("document.owner", { path: PLAN, to: "bob" }), { code: "CONFLICT" });
  assert.equal(byOwner.properties(PLAN).Owner, "dave");
});

test("author edits follow the document policy (team by default) and recheck permission at write", async t => {
  const note = permission => "---\norbit_author: bob\norbit_permission: " + permission + "\n---\n";
  const host = await open(t, { files: { [PLAN]: note("owner") } }), { disk, vault } = host;
  const add = () => host.extension.setAuthor(PLAN, "alice");
  await assert.rejects(add(), /permission/);
  assert.equal(disk.text(PLAN), note("owner"));
  await vault.modify(host.fileAt(PLAN), note("team"));
  justBeforeTheWrite(host, async () => { disk.outside.write(PLAN, note("owner")); });
  await assert.rejects(add(), /permission/);
  assert.equal(disk.text(PLAN), note("owner"));
  await vault.modify(host.fileAt(PLAN), note("team"));
  await add();
  assert.match(disk.text(PLAN), /\nAuthor:\n  - bob\n  - alice\nOwner: bob\norbit_permission: team\n---\n$/);
  assert.doesNotMatch(disk.text(PLAN), /orbit_author/);
});

test("removing every reviewer also takes them off a page whose reviewers an earlier build named", async t => {
  const legacy = reviewers => page({ Author: ["alice"], origin: "agent", status: "review", orbit_reviewers: reviewers, orbit_review: "pending", orbit_review_round: 1 });
  const effective = host => { const { reviewersOf, reviewState } = host.load("orbit-core/collab/review-state.js"), fm = host.properties(PLAN); return [reviewersOf(fm), reviewState(fm)?.state || ""]; };
  const agent = await open(t, { files: { [PLAN]: legacy(["bob"]) } });
  assert.deepEqual(effective(agent), [["bob"], "pending"]);
  assert.deepEqual(await agent.request("document.reviewers", { path: PLAN, set: [] }), { path: PLAN, reviewers: [] });
  assert.deepEqual(effective(agent), [[], ""]);
  const member = await open(t, { files: { [PLAN]: legacy(["bob", "carol"]) } });
  await shown(member)[1].remove("carol");
  assert.deepEqual(effective(member), [["bob"], "pending"], "the review of the page goes on with the others");
  await shown(member)[1].remove("bob");
  assert.deepEqual(effective(member), [[], ""]);
});
