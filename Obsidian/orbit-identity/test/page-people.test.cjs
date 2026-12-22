"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createPageHost, page } = require("./helpers/page-host.cjs");

const PLAN = "Notes/Plan.md", GUIDE = "Guides/Rules.md";
const MEMBERS = ["alice", "bob", "carol", "dave"];
const plan = (fields = {}) => page({ Author: ["alice"], Owner: "alice", Agent: [], Reviewer: ["bob"], Types: [], ...fields });
const shown = host => host.extension.personFields(PLAN, host.properties(PLAN), { actor: host.state.actor, editable: true, authors: host.properties(PLAN).Author, members: host.plugin.getMembers() });

async function open(options = {}) {
  const host = createPageHost({ members: MEMBERS, files: { [PLAN]: plan() }, ...options });
  await host.plugin.access.ready();
  const picks = [];
  Object.assign(host.load("orbit-core/collab/people.js"), {
    pickMembers: (app, initial, choose) => picks.push({ initial, choose }), pickMember: (app, choose) => picks.push({ choose }),
  });
  return { ...host, picks };
}

test("choosing reviewers or authors keeps whoever joined the page while the picker was open", async () => {
  const host = await open(), [author, reviewer] = shown(host);
  author.choose();
  reviewer.choose();
  host.disk.set(PLAN, plan({ Author: ["alice", "dave"], Reviewer: ["bob", "dave"] }));
  const [authors, reviewers] = host.picks;
  await reviewers.choose([...reviewers.initial, "carol"]);
  assert.deepEqual(host.properties(PLAN).Reviewer, ["bob", "dave", "carol"]);
  await authors.choose([...authors.initial, "carol"]);
  assert.deepEqual(host.properties(PLAN).Author, ["alice", "dave", "carol"]);
});

test("the remove button of a person takes only that person away, also from a list that changed since", async () => {
  const host = await open(), [author, reviewer] = shown(host);
  host.disk.set(PLAN, plan({ Author: ["alice", "dave"], Reviewer: ["bob", "dave"] }));
  await reviewer.remove("bob");
  await author.remove("alice");
  assert.deepEqual(host.properties(PLAN).Reviewer, ["dave"]);
  assert.deepEqual(host.properties(PLAN).Author, ["dave"]);
});

test("a reviewer who has left the team stays until somebody removes them, and does not stand in the way of a change", async () => {
  const host = await open({ files: { [PLAN]: plan({ Reviewer: ["gone", "bob"] }) } }), [, reviewer] = shown(host);
  await reviewer.remove("bob");
  assert.deepEqual(host.properties(PLAN).Reviewer, ["gone"]);
  await reviewer.remove("gone");
  assert.deepEqual(host.properties(PLAN).Reviewer, []);
});

test("document.reviewers without its list changes nothing, and an empty list removes every reviewer", async () => {
  const host = await open();
  for (const args of [{}, { set: "carol" }, { set: null }]) {
    await assert.rejects(host.request("document.reviewers", { path: PLAN, ...args }), { code: "INVALID_ARGUMENT" });
  }
  await assert.rejects(host.request("document.reviewers", { path: PLAN, set: ["nobody"] }), { code: "INVALID_ARGUMENT" });
  assert.deepEqual(host.properties(PLAN).Reviewer, ["bob"]);
  assert.deepEqual(await host.request("document.reviewers", { path: PLAN, set: ["carol", "bob"] }), { path: PLAN, reviewers: ["carol", "bob"] });
  assert.deepEqual(await host.request("document.reviewers", { path: PLAN, set: [] }), { path: PLAN, reviewers: [] });
  assert.deepEqual(host.properties(PLAN).Reviewer, []);
});

test("a page that the member may not edit keeps its owner, reviewers and authors, whoever asks", async () => {
  const files = { [GUIDE]: page({ Author: ["alice"], Owner: "alice", Agent: [], Reviewer: [], Types: [] }), [PLAN]: plan() };
  const rules = { schema: 1, enforce: true, rules: { "Notes/": { owners: ["carol"], editors: ["dave"] } } };
  const host = await open({ files, access: rules, protection: { paths: ["Guides/"], allow: [] } });
  const other = await open({ files, access: rules, actor: "bob" });
  for (const [who, filePath] of [[host, GUIDE], [other, PLAN]]) {
    for (const [operation, args] of [["document.owner", { to: "carol" }], ["document.reviewers", { set: ["carol"] }], ["document.author", { member: "carol" }]]) {
      await assert.rejects(who.request(operation, { path: filePath, ...args }), { code: "FORBIDDEN" }, `${operation} on ${filePath}`);
    }
    assert.deepEqual(who.writes, []);
    assert.deepEqual(who.audits, []);
  }
});

test("the owner of a page hands it over where the rules let the owner edit, and a maintainer always may", async () => {
  const rules = { schema: 1, enforce: true, rules: { "Notes/": { owners: ["carol"], editors: ["dave"] } } };
  const owner = await open({ access: rules });
  assert.deepEqual(await owner.request("document.owner", { path: PLAN, to: "bob" }), { path: PLAN, owner: "bob" });
  const maintainer = await open({ access: rules, actor: "carol", protection: { paths: ["Notes/"], allow: [] } });
  assert.deepEqual(await maintainer.request("document.owner", { path: PLAN, to: "dave" }), { path: PLAN, owner: "dave" });
});
