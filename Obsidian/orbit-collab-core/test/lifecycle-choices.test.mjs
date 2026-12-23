import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { connect, createHistory, decisionAbout, startDevice, taskAbout, uuid } from "./helpers/lifecycle-devices.mjs";

const PAGE = "Notes/a.md", VOTE = uuid(1), KEY = "decision:" + VOTE, VOTE_PAGE = "Which one?\n\n```orbit-decision\n" + JSON.stringify({ id: VOTE }) + "\n```\n";

function historyOfPage() {
  const history = createHistory();
  history.commit([["A", PAGE, VOTE_PAGE]]);
  return history;
}
async function deviceWithVotes(t, login, history) {
  const device = await startDevice(t, { [PAGE]: VOTE_PAGE }, { login, git: history.git, members: ["alice", "bob"].map(id => ({ id, label: id })) }), { app } = device;
  const { DecisionHomes } = device.load("orbit-decisions/src/homes.js"), { boundDecision } = device.load("orbit-core/collab/notification-links.js");
  app.metadataCache.getFileCache = file => ({ sections: device.textOf(file.path)?.includes("orbit-decision") ? [{ type: "code" }] : [] });
  const homes = new DecisionHomes({ app, logger: null });
  t.after(() => homes.dispose());
  app.vault.on("delete", file => homes.remove(file));
  Object.assign(device.plugin.api, {
    documentLifecycle: { version: 1, status: path => device.lifecycle.status(path), history: path => device.lifecycle.history(path), deletedPaths: () => device.lifecycle.deletedPaths() },
    references: { version: 1, ready: () => device.service?.loaded === true, recordState: (kind, id) => device.service?.recordState(kind, id) || null },
  });
  app.plugins.plugins["orbit-decisions"] = { api: { version: 1, documentBound: id => homes.bound(id) || null, placements: () => Object.fromEntries([...homes.byPath].map(([path, ids]) => [path, [...ids]])) } };
  await homes.scan();
  return Object.assign(device, {
    homes, commit: history.commit,
    isOpen: () => { const record = device.journal.get("decision", VOTE); assert.ok(record, "the vote is there"); return !boundDecision(app, record); },
    remove: choice => device.service.apply({ action: "delete", paths: [PAGE], choices: { [KEY]: choice } }),
    async deleted() { history.commit([["D", PAGE, VOTE_PAGE]]); await device.settle(); },
  });
}
const openVote = device => device.journal.mutate("decision", VOTE, decisionAbout("", { eligible: ["alice", "bob"] }));
async function voteOnPage(t) {
  const device = await deviceWithVotes(t, "alice", historyOfPage());
  await openVote(device);
  return device;
}

test("a vote that a member keeps while its page is deleted stays open on every device once Git has the deletion, also while a start has not read yet what was kept", async t => {
  const history = historyOfPage(), alice = await deviceWithVotes(t, "alice", history), bob = await deviceWithVotes(t, "bob", history), exchange = connect(alice, bob);
  await openVote(alice);
  exchange();
  await alice.remove("keep");
  exchange();
  await alice.deleted();
  await bob.settle();
  assert.deepEqual([alice, bob].map(device => [device.lifecycle.status(PAGE).state, device.isOpen()]), [["deleted", true], ["deleted", true]]);
  const { homes, service } = alice;
  alice.service = null;
  assert.deepEqual([Boolean(homes.bound(VOTE)), alice.isOpen()], [true, true]);
  alice.service = service;
});

test("a vote that nobody chose to keep is closed with its page, and so is a kept one whose page came back and went again", async t => {
  const left = await voteOnPage(t);
  left.drop(PAGE);
  await left.deleted();
  assert.equal(left.isOpen(), false);
  const kept = await voteOnPage(t);
  await kept.remove("keep");
  await kept.deleted();
  kept.put(PAGE, VOTE_PAGE);
  kept.commit([["A", PAGE, VOTE_PAGE]]);
  await kept.settle();
  await kept.homes.scan();
  assert.equal(kept.isOpen(), true);
  kept.drop(PAGE);
  await kept.deleted();
  assert.deepEqual([kept.service.recordState("decision", VOTE), kept.isOpen()], [null, false], "it was kept for the first deletion only");
});

test("a vote kept among the items whose documents are gone is open again", async t => {
  const device = await voteOnPage(t);
  device.drop(PAGE);
  await device.deleted();
  assert.equal(device.isOpen(), false);
  const { items } = await device.service.settleImpact();
  assert.deepEqual(items.map(({ key }) => key), [KEY]);
  await device.service.settle({ dryRun: false, choices: { [KEY]: "keep" } });
  assert.equal(device.isOpen(), true);
});

test("the decision of a review is not offered to be kept without its page, and Keep archives it", async t => {
  const review = { title: "审阅：a", options: [{ id: "approve", label: "Approve" }, { id: "revise", label: "Revise" }], rationale: "审阅 [[Notes/a|a]] · @alice", quorum: 1, links: [] };
  for (const isGone of [false, true]) {
    const device = await deviceWithVotes(t, "alice", historyOfPage());
    await device.journal.mutate("decision", VOTE, decisionAbout("", review));
    if (isGone) { device.drop(PAGE); await device.deleted(); }
    const impact = await (isGone ? device.service.settleImpact({ [KEY]: "keep" }) : device.service.impact({ action: "delete", paths: [PAGE], choices: { [KEY]: "keep" } })), item = impact.items.find(({ key }) => key === KEY);
    assert.deepEqual([item.may.keep, item.choice], [false, "archive"]);
  }
});

test("keeping a decision keeps its task unless the member explicitly archives the task", async t => {
  const page = "Notes/a.md", paths = [page], action = "archive", decision = uuid(1), task = uuid(2);
  const device = await startDevice(t, { [page]: "page" }), host = createObsidian();
  t.after(() => host.dispose());
  const { openImpactDialog } = host.sandbox().require(fileURLToPath(new URL("../lifecycle-dialog.js", import.meta.url)));
  await device.journal.mutate("decision", decision, decisionAbout(page));
  await device.journal.mutate("task", task, { ...taskAbout(""), decisionId: decision });
  const service = device.service, impact = await service.impact({ action, paths });
  for (const explicit of [false, true]) {
    const result = openImpactDialog(service, { action, paths, impact });
    const [modal] = host.modals;
    const choose = (key, choice) => modal.contentEl.querySelector(`[data-field="choice"][data-key="${key}"] [data-id="${choice}"]`).click();
    choose("decision:" + decision, "keep");
    await host.clock.advance(150);
    if (explicit) choose("task:" + task, "archive");
    modal.contentEl.querySelector('[data-action="apply"]').click();
    const choices = await result;
    const { operation } = await service.apply({ action, paths, choices, dryRun: true });
    assert.equal(operation.items.find(i => i.id === task).choice, explicit ? "archive" : "keep");
  }
});
