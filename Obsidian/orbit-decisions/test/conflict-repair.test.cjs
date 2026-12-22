"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { voteTeam, refusalOf, MINUTE } = require("./helpers/vote-team.cjs");

const buttonsOf = section => [...section.querySelectorAll("button")];
const namesOf = section => buttonsOf(section).map(button => button.textContent.trim());
const press = (screen, section, name) => {
  const button = buttonsOf(section).find(entry => entry.textContent.trim() === name);
  assert.ok(button, `a button "${name}" among: ${namesOf(section).join(", ")}`);
  screen.host.click(button);
  return screen.host.settle(20);
};

async function changedApart(t, { format = 2, admins = [], logins = ["alice", "alice", "bob"], values = {}, first, second }) {
  const team = voteTeam(t, { format, admins });
  const [one, two, other] = [await team.device(logins[0]), await team.device(logins[1]), await team.device(logins[2])];
  const owner = logins[0] === "alice" ? one : two;
  const id = await owner.decide(values);
  await team.sync();
  team.pass(MINUTE);
  await one.api.mutate("decision", id, first);
  team.pass(MINUTE);
  await two.api.mutate("decision", id, second);
  await team.sync();
  return { team, id, one, two, other };
}

describe("repairing a vote that two devices changed at once", () => {
  const TITLES = [{ title: "Which supplier?" }, { title: "Which supplier in 2027?" }];
  const cases = [
    { field: "priority", format: 1, first: { priority: "high" }, second: { priority: "urgent" }, older: "High", newer: "Urgent" },
    { field: "rationale", format: 1, first: { rationale: "Budget is 5000" }, second: { rationale: "Budget is 8000" }, older: "Budget is 5000", newer: "Budget is 8000" },
    { field: "permission", format: 1, first: { permission: "owner" }, second: { permission: "participants" }, older: "Owner only", newer: "Participants and editors" },
    { field: "title", first: TITLES[0], second: TITLES[1], older: "Which supplier?", newer: "Which supplier in 2027?" },
    { field: "options", first: { options: [{ id: "a", label: "North" }, { id: "b", label: "South" }] }, second: { options: [{ id: "a", label: "East" }, { id: "b", label: "West" }] }, older: "North / South", newer: "East / West" },
    { field: "mode", first: { mode: "multiple" }, second: { mode: "single" }, older: "Multiple choices", newer: "Single choice" },
    { field: "allowOther", first: { allowOther: true }, second: { allowOther: false }, older: "Allow Other", newer: "No Other" },
    { field: "links", first: { links: [{ kind: "page", target: "Notes/Budget.md", relation: "link" }] }, second: { links: [{ kind: "page", target: "Notes/Offers.md", relation: "link" }] }, older: "Budget", newer: "Offers" },
    { field: "eligible", first: { eligible: ["alice", "bob"] }, second: { eligible: ["bob", "carol"] }, older: "alice, bob", newer: "bob, carol" },
    { field: "quorum", first: { quorum: 2 }, second: { quorum: 3 }, older: "2 voters", newer: "3 voters" },
  ];

  for (const { field, format = 2, values, first, second, older, newer } of cases) {
    it(`two versions of the ${field} stop the vote only until its owner chooses one: the newest is chosen first, the other is one click away`, async t => {
      const { team, id, one, other } = await changedApart(t, { format, values, first, second });
      assert.deepEqual(Object.keys(one.get(id).conflicts), [field]);
      assert.notEqual(await refusalOf(() => other.vote(id, ["a"])), "accepted");

      const screen = await one.screen(), modal = screen.host.openDialog(id), step = modal.child.repairEl;
      await screen.host.settle();
      assert.equal(step.hidden, false);
      const pressed = () => [...step.querySelectorAll("button")].filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.textContent.trim());
      assert.deepEqual(namesOf(step).filter(name => [older, newer].includes(name)), [older, newer]);
      assert.deepEqual(pressed(), [newer]);
      await press(screen, step, older);
      assert.deepEqual(pressed(), [older]);
      await press(screen, step, "Resolve conflicts");
      modal.close();
      await team.sync();
      for (const device of team.devices) assert.deepEqual([device.get(id).conflicts, device.get(id).values[field]], [{}, first[field]]);
      assert.equal(await refusalOf(() => other.vote(id, ["a"])), "accepted");
    });
  }

  it("a version saved again later counts as the newest, and one saved twice is offered once", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), { host } = await alice.screen();
    const { savedVersions, newestVersions } = host.load("orbit-decisions/src/vote-view.js");
    const entry = (event, value, minute) => ({ event, value, actor: "alice", at: new Date(Date.now() + minute * MINUTE).toISOString() });
    const record = { conflicts: { priority: [entry("e1", "high", 1), entry("e2", "urgent", 2), entry("e3", "high", 3)], status: [entry("e4", "open", 1), entry("e5", "closed", 2)] } };
    assert.deepEqual(savedVersions(record, "priority").map(version => version.event), ["e2", "e3"]);
    assert.deepEqual(newestVersions(record), { priority: "high" });
  });

  it("an admin repairs what the owner and the admin changed at once; another member reads who can, and gets no step", async t => {
    const { team, id, one, two, other } = await changedApart(t, { format: 1, admins: ["dave"], logins: ["alice", "dave", "bob"], first: { priority: "high" }, second: { priority: "urgent" } });
    const bobs = await other.screen(), theirs = bobs.host.openDialog(id);
    await bobs.host.settle();
    assert.equal(theirs.child.repairEl.hidden, true);
    assert.match(theirs.child.bannerEl.textContent, /changed on two devices at the same time. alice or a maintainer resolves it/);
    theirs.close();

    const daves = await two.screen(), modal = daves.host.openDialog(id);
    await daves.host.settle();
    assert.match(modal.child.bannerEl.textContent, /changed on two devices at the same time. Choose what stays below/);
    await press(daves, modal.child.repairEl, "Resolve conflicts");
    modal.close();
    await team.sync();
    assert.deepEqual([one.get(id).conflicts, one.get(id).values.priority], [{}, "urgent"]);
  });

  it("a version of the options without the recorded result asks for a result among them, and the votes propose one", async t => {
    const options = labels => labels.map((label, index) => ({ id: ["a", "b", "c"][index], label }));
    const team = voteTeam(t, { format: 2 }), one = await team.device("alice"), two = await team.device("alice"), bob = await team.device("bob"), carol = await team.device("carol"), dave = await team.device("dave");
    const id = await one.decide({ options: options(["North", "South", "East"]) });
    await team.sync();
    await bob.vote(id, ["c"]); await carol.vote(id, ["c"]); await dave.vote(id, ["a"]);
    await team.sync();
    team.pass(MINUTE);
    await one.api.mutate("decision", id, { status: "closed", outcome: "c" });
    await one.api.mutate("decision", id, { status: "open", outcome: "" });
    await one.api.mutate("decision", id, { options: options(["North", "South", "East side"]) });
    await one.api.mutate("decision", id, { status: "closed", outcome: "c" });
    team.pass(MINUTE);
    await two.api.mutate("decision", id, { options: options(["North", "South"]) });
    await team.sync();
    assert.deepEqual(Object.keys(one.get(id).conflicts), ["options"]);
    const screen = await one.screen(), modal = screen.host.openDialog(id), step = modal.child.repairEl;
    await screen.host.settle();
    assert.match(step.textContent, /From the votes: Closed · North/);
    await press(screen, step, "Resolve conflicts");
    modal.close();
    await team.sync();
    assert.deepEqual([bob.get(id).conflicts, bob.get(id).values.options.length, bob.get(id).values.outcome], [{}, 2, "a"]);
  });

  it("a decision with conflicting changes can still be archived, unarchived and deleted by its owner", async t => {
    const { id, one } = await changedApart(t, { format: 1, first: { priority: "high" }, second: { priority: "urgent" } });
    const screen = await one.screen(), modal = screen.host.openDialog(id), dialog = modal.child;
    await screen.host.settle();
    assert.deepEqual([dialog.archiveButton.disabled, dialog.deleteButton.disabled], [false, false]);
    screen.host.click(dialog.archiveButton);
    await screen.host.settle(20);
    assert.ok(one.get(id).archived);
    assert.equal(dialog.repairEl.hidden, true, "an archived decision takes no repair");
    screen.host.click(dialog.archiveButton);
    await screen.host.settle(20);
    assert.equal(Boolean(one.get(id).archived), false);
    screen.plugin.offerUndo = () => {};
    await dialog.deleteDecision();
    assert.equal(one.get(id), null);
    modal.close();
  });

  it("the repair keeps only versions that somebody saved, names every conflicting field, and refuses a quorum above the voters", async t => {
    const { id, one } = await changedApart(t, { first: { quorum: 3, eligible: [] }, second: { quorum: 2, eligible: ["alice", "bob"] } });
    const { plugin } = await one.screen(), repair = patch => plugin.repairVote(id, { expectedHeads: one.heads(id), actor: "alice", patch });
    assert.equal(await refusalOf(() => repair({ quorum: 2 })), "invalid");
    assert.equal(await refusalOf(() => repair({ quorum: 1, eligible: [] })), "invalid");
    assert.equal(await refusalOf(() => repair({ quorum: 3, eligible: ["alice", "bob"] })), "invalid");
    assert.equal(await refusalOf(() => repair({ quorum: 2, eligible: [], priority: "high" })), "invalid");
    assert.equal(await refusalOf(() => repair({ quorum: 2, eligible: [] })), "accepted");
    assert.deepEqual([one.get(id).conflicts, one.get(id).values.quorum, one.get(id).values.eligible], [{}, 2, []]);
  });

  it("a page review takes the repair for its priority, and its verdict stays with the review's own steps", async t => {
    const review = { title: "审阅：Agent page", options: [{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }], eligible: ["bob"], rationale: "审阅 [[Notes/Agent page|Agent page]]" };
    const { id, one } = await changedApart(t, { format: 1, values: review, first: { priority: "high" }, second: { priority: "urgent" } });
    const screen = await one.screen(), modal = screen.host.openDialog(id);
    await screen.host.settle();
    await press(screen, modal.child.repairEl, "Resolve conflicts");
    assert.deepEqual(one.get(id).conflicts, {});
    modal.close();
  });

  it("a result whose option was removed on another device is named, only standing options can be chosen, and after the repair every device votes on", async t => {
    const team = voteTeam(t, { format: 2 }), laptop = await team.device("alice"), desktop = await team.device("alice"), bob = await team.device("bob");
    const id = await laptop.decide();
    await team.sync();
    await bob.vote(id, ["b"]);
    await team.sync();
    team.pass(MINUTE);
    const one = await laptop.screen(), two = await desktop.screen();
    await one.request({ operation: "decision.end", id, expectedHeads: laptop.heads(id) });
    await two.request({ operation: "decision.edit", id, expectedHeads: desktop.heads(id), patch: { options: ["First approach", "Third approach"] } });
    await team.sync();
    for (const device of team.devices) assert.deepEqual(Object.keys(device.get(id)?.conflicts || { gone: true }), ["outcome"]);

    const modal = one.host.openDialog(id), step = modal.child.repairEl;
    await one.host.settle();
    assert.equal(step.hidden, false);
    assert.match(step.textContent, /“Second approach” is no longer among the options/);
    assert.equal(namesOf(step).includes("Unavailable option"), false, "a removed option is no choice");
    await press(one, step, "Closed");
    await press(one, step, "Third approach");
    await press(one, step, "Resolve conflicts");
    assert.deepEqual([laptop.get(id).conflicts, laptop.get(id).values.status, laptop.get(id).values.outcome], [{}, "closed", "option-1"]);
    modal.close();
    await team.sync();
    for (const device of team.devices) assert.equal(device.state(id).outcome, "option-1");
  });
});
