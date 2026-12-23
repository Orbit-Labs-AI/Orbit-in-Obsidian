import { test } from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";
import { PAGE, pageText, reviewTeam } from "../../orbit-collab-core/test/helpers/review-team.mjs";
import { recordedHistory } from "../../orbit-collab-core/test/helpers/review-history.mjs";

const host = new Proxy({ Platform: { isDesktopApp: true }, setIcon() {}, parseYaml: () => ({}) }, { get: (o, key) => key in o ? o[key] : class {} });
const { source } = loader.createSandbox(host);
const Sync = source("orbit-sync/src/plugin.js");
const { judgeChange } = source("orbit-sync/src/access-guard.js");
const rules = { schema: 1, enforce: true, rules: { "Docs/": { owners: ["carol"], editors: ["carol"] } } };
const teamOf = (t, options, enforce = true) => reviewTeam(t, {
  files: { [PAGE]: pageText(["bob"], { owner: "carol", ...options }) }, admins: ["maint"], members: ["maint", "alice", "bob", "carol"], access: { ...rules, enforce },
});

async function judge(device, before, path = PAGE) {
  const team = await Sync.prototype.accessContext.call({ identity: () => device.plugin.api, membersList: device.plugin.getMembers });
  const after = device.text(path), members = new Set(team.members.map(m => m.id));
  const testChange = (actor, text) => judgeChange({ before, after: text, actor, members, path, decisionOf: team.decisionOf, requester: team.requesterOf }).exempt;
  assert.equal(testChange(device.login, after), true, "the review step goes out");
  assert.equal(testChange(device.login, after + "Other text"), false, "not a change to the body");
  return testChange;
}

for (const [step, action] of [["request", "a review request"], ["approved", "an approval"], ["changes-requested", "a request for changes"], ["legacy", "a legacy approval"]]) {
  test("a reviewer without edit rights can sync " + action + " in the Agent section without removing page properties", async t => {
    const team = teamOf(t, { authors: ["alice"] }), bob = await team.device("bob");
    assert.equal(bob.plugin.access.can("edit", PAGE).ok, false);
    if (step === "legacy") bob.edit(text => text.replace("Reviewer:", "origin: agent\nstatus: review\norbit_reviewers:"));
    if (step !== "request") await bob.run(reviews => reviews.request(PAGE));
    bob.edit(text => text.replace("Types: []", "Types: []\nworkspace: agent").replace("Author:\n  - alice", "Author: [alice]"));
    bob.plugin.extension.sectionOf = bob.plugin.extension.locationOf = () => "agent";
    const before = bob.text();
    if (step === "request") await bob.run(reviews => reviews.request(PAGE));
    else await bob.step(step === "legacy" ? "approved" : step);
    const allowed = await judge(bob, before), after = bob.text();
    assert.equal(allowed("bob", after.replace("Owner: carol", "Owner: alice")), false);
    assert.equal(allowed("bob", after.replace("Types: []\n", "")), false);
    assert.equal(allowed("bob", after.replace("workspace: agent\n", "")), false);
    if (step === "legacy") assert.match(after, /^orbit_review: approved$/m);
    else assert.equal(after.split("\n---\n")[0], before.split("\n---\n")[0]);
  });
}

for (const step of ["request", "approved", "changes-requested"]) {
  test("a review step (" + step + ") on a Windows page with a byte-order mark changes only the status line, and a reviewer without edit rights can sync it", async t => {
    const team = teamOf(t, { authors: ["alice"] }), bob = await team.device("bob");
    if (step !== "request") await bob.run(reviews => reviews.request(PAGE));
    bob.edit(text => "\uFEFF" + text.replace("Types: []", "Types: []\n标签: 会议").replace(/\n/g, "\r\n"));
    const before = bob.text(), others = text => text.split("\r\n").filter(line => line.trim() && !line.startsWith("> [!"));
    if (step === "request") await bob.run(reviews => reviews.request(PAGE));
    else await bob.step(step);
    await judge(bob, before);
    assert.notEqual(bob.text(), before);
    assert.deepEqual(others(bob.text()), others(before));
    assert.doesNotMatch(bob.text(), /[^\r]\n/);
  });
}

for (const enforce of [false, true]) test(`a verdict given before the history is read does not cut a renamed page off from its review when the next report has its old name; folder rules ${enforce ? "on" : "off"}`, async t => {
  const team = teamOf(t, {}, enforce), carol = await team.device("carol"), git = recordedHistory(team), OLD = "Docs/report W50.md";
  await git.commit(["A", PAGE]);
  await carol.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  carol.rename(PAGE, OLD);
  await git.commit(["R", PAGE, OLD]);
  carol.write(PAGE, pageText(["bob"], { owner: "carol", body: "Next week" }));
  await git.commit(["A", PAGE]);
  const bob = await team.device("bob", { indexed: false }), before = bob.text(OLD);
  assert.deepEqual([bob.review(OLD), bob.review()], ["pending, round 1", "pending, round 1"]);
  for (const file of [OLD, PAGE]) assert.match(await bob.refused(reviews => reviews.transition(file, "changes-requested")), /could not be verified/);
  await git.follow(bob);
  await bob.step("changes-requested", { file: OLD });
  await judge(bob, before, OLD);
  await git.commit(["M", OLD]);
  assert.deepEqual([carol.review(OLD), carol.row(OLD).requester, carol.row(OLD).waiting, carol.review()], ["changes-requested, round 1", "carol", true, "pending, round 1"]);
});

test("a reviewer without edit rights can sync a verdict on a waiting page that was deleted and goes on under another name", async t => {
  const team = teamOf(t), carol = await team.device("carol"), bob = await team.device("bob"), git = recordedHistory(team), NEXT = "Docs/report v2.md";
  await git.commit(["A", PAGE]);
  await carol.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  const text = carol.text();
  carol.remove(PAGE);
  await git.commit(["D", PAGE]);
  carol.write(NEXT, text.replace("Body", "Revised"));
  await git.commit(["A", NEXT]);
  const before = bob.text(NEXT);
  await bob.step("changes-requested", { file: NEXT, expected: "pending" });
  await judge(bob, before, NEXT);
  await git.commit(["M", NEXT]);
  assert.deepEqual([carol.review(NEXT), carol.row(NEXT).requester, carol.row(NEXT).waiting], ["changes-requested, round 1", "carol", true]);
});

test("the requester may report a revision of an agent's page after losing folder rights", async t => {
  const team = teamOf(t, { authors: ["agent"] }, false);
  const alice = await team.device("alice"), bob = await team.device("bob");
  await alice.run(reviews => reviews.request(PAGE));
  await team.sync();
  await bob.step("changes-requested");
  await team.sync();
  alice.write("Tools/obsidian/access.json", JSON.stringify(rules));
  await alice.plugin.access.load();
  assert.equal(alice.plugin.access.can("edit", PAGE).ok, false);
  const before = alice.text();
  await alice.step("revised");
  const testChange = await judge(alice, before);
  assert.equal(testChange("bob", alice.text()), false);
});

for (const actor of ["alice", "bob"]) test(`an initial request by ${actor} may add the missing review line under folder rules`, async t => {
  const team = teamOf(t, { authors: ["alice"], line: "" }), one = await team.device(actor);
  assert.equal(one.plugin.access.can("edit", PAGE).ok, false);
  const before = one.text();
  await one.run(reviews => reviews.request(PAGE));
  const testChange = await judge(one, before);
  assert.equal(testChange("carol", one.text()), false, "another member is not the author or the reviewer");
  assert.equal(testChange(actor, one.text().replace("待 bob 审阅", "任意文字")), false);
});

test("a reviewer may replace a copy's hook with the copy's own decision, not with an unrelated decision", async t => {
  const team = teamOf(t, { authors: ["alice"] }), bob = await team.device("bob");
  const copy = "Docs/another.md";
  await bob.run(reviews => reviews.request(PAGE));
  await bob.step("approved");
  const before = bob.text(), original = bob.row().decisionId;
  bob.write(copy, before);
  await bob.run(reviews => reviews.request(copy));
  const next = bob.row(copy).decisionId;
  assert.notEqual(next, original);
  const testChange = await judge(bob, before, copy);
  assert.equal(testChange("bob", bob.text(copy).replace(next, original)), false);
  assert.equal(testChange("alice", bob.text(copy).replace(next, "22222222-3333-4444-8555-666666666666")), false);
  await bob.step("approved", { file: copy });
  await judge(bob, before, copy);
});

for (const reused of [false, true]) test(`a reviewer may attach a copy's own review after the original loses its line, at ${reused ? "the old" : "a new"} path`, async t => {
  const team = teamOf(t, { authors: ["alice"] }), bob = await team.device("bob");
  const other = "Docs/another.md", copy = reused ? PAGE : other;
  await bob.run(reviews => reviews.request(PAGE));
  await bob.step("approved");
  const before = bob.text(), original = bob.row().decisionId;
  if (reused) {
    await team.pass(60000);
    bob.moves.ready = true;
    bob.rename(PAGE, other);
  }
  bob.write(copy, before);
  bob.edit(text => text.replace(/^> \[!success.*\n\n/m, ""), reused ? other : PAGE);
  assert.notEqual((await bob.run(reviews => reviews.request(copy))).decisionId, original);
  await judge(bob, before, copy);
});

for (const state of ["still waiting for its review", "already approved"]) test(`a reviewer's verdict on a copy goes out after the original, ${state}, was deleted`, async t => {
  const team = teamOf(t, { authors: ["alice"] }), alice = await team.device("alice"), bob = await team.device("bob"), git = recordedHistory(team), copy = "Docs/report v2.md";
  await git.commit(["A", PAGE]);
  await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  if (state === "already approved") { await bob.step("approved"); await git.commit(["M", PAGE]); }
  alice.write(copy, alice.text().replace("Body", "Second version"));
  await git.commit(["A", copy]);
  alice.remove(PAGE);
  await git.commit(["D", PAGE]);
  const before = bob.text(copy);
  await bob.step("changes-requested", { file: copy, expected: "pending" });
  await judge(bob, before, copy);
});

for (const [name, to] of [["waits for its reviewer", ""], ["has a request for changes", "changes-requested"], ["is approved", "approved"]]) {
  test(`whoever may ask for the review of a renamed page brings its lost line back while it ${name}`, async t => {
    const team = teamOf(t, { authors: ["agent"] }), alice = await team.device("alice"), bob = await team.device("bob"), git = recordedHistory(team), renamed = "Docs/renamed.md";
    bob.edit(text => text.replace("  - bob\n", "  - alice\n  - bob\n"));
    await git.commit(["A", PAGE]);
    await alice.run(reviews => reviews.request(PAGE));
    await git.commit(["M", PAGE]);
    if (to) { await bob.step(to); await git.commit(["M", PAGE]); }
    alice.rename(PAGE, renamed);
    await git.commit(["R", PAGE, renamed]);
    alice.edit(text => text.replace(/^> \[!.*\n\n/m, ""), renamed);
    await git.commit(["M", renamed]);
    const before = bob.text(renamed), { state } = await bob.run(reviews => reviews.request(renamed));
    assert.equal(state, to === "changes-requested" ? to : "pending");
    const testChange = await judge(bob, before, renamed);
    assert.equal(testChange("carol", bob.text(renamed)), false, "a member who may not ask for the review");
  });
}

test("a replacement review syncs only for a current reviewer missing from the previous voter list", async t => {
  const team = teamOf(t, { authors: ["alice"] }), bob = await team.device("bob");
  await bob.run(reviews => reviews.request(PAGE));
  bob.edit(raw => raw.replace("  - bob\n", "  - alice\n"));
  const before = bob.text(), old = bob.row().decisionId;
  await team.sync();
  const alice = await team.device("alice");
  let bound;
  const mutate = alice.plugin.api.mutate;
  alice.plugin.api.mutate = (...args) => {
    if (args[0] === "ballot") bound = alice.text();
    return mutate(...args);
  };
  await alice.step("approved");
  const testChange = await judge(alice, before);
  assert.equal(testChange("alice", bound), true, "the hook syncs even before the verdict");
  assert.equal(testChange("bob", alice.text()), false);
  const get = alice.plugin.api.get;
  alice.plugin.api.get = (kind, id) => {
    const decision = get(kind, id);
    return id === old ? { ...decision, values: { ...decision.values, eligible: ["alice"] } } : decision;
  };
  assert.equal(testChange("alice", alice.text()), false, "a live decision that already accepts Alice stays");
});

test("Sync lets a new reviewer's decision out with the earlier request for changes in its line, and with nobody else's name", async t => {
  const team = teamOf(t, { authors: ["alice"] }), alice = await team.device("alice"), bob = await team.device("bob");
  await alice.run(reviews => reviews.request(PAGE));
  await team.sync();
  await bob.step("changes-requested");
  bob.edit(raw => raw.replace("  - bob\n", "  - bob\n  - alice\n"));
  await team.sync();
  const before = alice.text(), { mutate } = alice.plugin.api;
  alice.plugin.api.mutate = async (kind, ...rest) => { if (kind === "ballot") throw new Error("journal busy"); return mutate(kind, ...rest); };
  await assert.rejects(alice.step("approved"), /journal busy/);
  assert.match(alice.line(), /bob 要求修改/);
  const testChange = await judge(alice, before);
  assert.equal(testChange("alice", alice.text().replace("bob 要求修改", "carol 要求修改")), false);
});

test("Sync accepts a new reviewer's decision without resetting the page's earlier review properties", async t => {
  const team = reviewTeam(t, { files: { [PAGE]: "---\norigin: agent\nstatus: review\norbit_reviewers: [bob]\norbit_review: revised\norbit_review_round: 3\n---\n\nBody\n" }, access: rules });
  const bob = await team.device("bob");
  await bob.run(reviews => reviews.request(PAGE));
  bob.edit(raw => raw.replaceAll("bob", "alice"));
  await team.sync();
  const alice = await team.device("alice"), before = alice.text(), mutate = alice.plugin.api.mutate;
  let bound;
  alice.plugin.api.mutate = (...args) => {
    if (args[0] === "ballot") bound = alice.text();
    return mutate(...args);
  };
  await alice.step("changes-requested");
  const testChange = await judge(alice, before);
  assert.ok(bound.includes("orbit_review_round: 3"));
  assert.equal(testChange("alice", bound), true, "the hook can sync before the vote");
  assert.equal(testChange("alice", bound.replace("orbit_review_round: 3", "orbit_review_round: 1")), false);
});

test("Sync recognizes a stale approval corrected to the recorded changes request, but not another actor's edits", async t => {
  const team = teamOf(t, { authors: ["alice"] }), bob = await team.device("bob");
  await bob.run(reviews => reviews.request(PAGE));
  await bob.step("changes-requested");
  const before = bob.text().replace("!warning", "!success").replace("bob 要求修改", "bob 已审阅通过");
  const testChange = await judge(bob, before);
  assert.equal(testChange("alice", bob.text()), false);
  assert.equal(testChange("bob", bob.text().replace("bob 要求修改", "bob 改过了")), false);
});

test("a stranger's own decision is not permission to add a review to an agent page without a banner", async t => {
  const team = teamOf(t, { authors: ["agent"], line: "" }), bob = await team.device("bob");
  const before = bob.text();
  await bob.run(reviews => reviews.request(PAGE));
  const testChange = await judge(bob, before);
  const get = bob.plugin.api.get;
  bob.plugin.api.get = (kind, id) => {
    const rec = get(kind, id);
    return kind === "decision" && rec ? { ...rec, values: { ...rec.values, owner: "alice" } } : rec;
  };
  assert.equal(testChange("alice", bob.text()), false);
});
