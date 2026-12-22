"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { voteTeam, refusalOf, deletePageOf, holdWrites, MINUTE, HOUR, DAY } = require("./helpers/vote-team.cjs");
const { newId } = require("../../orbit-core/runtime/ids.js");
const { eventPath } = require("../../orbit-core/collab/core-constants.js");

const buttonsOf = section => [...section.querySelectorAll("button")];
const namesOf = section => buttonsOf(section).map(button => button.textContent.trim());
const buttonOf = (section, name) => buttonsOf(section).find(entry => entry.textContent.trim() === name);
const pressedIn = section => buttonsOf(section).filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.textContent.trim());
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
    const { savedVersions } = host.load("orbit-decisions/src/vote-view.js");
    const entry = (event, value, minute) => ({ event, value, actor: "alice", at: new Date(Date.now() + minute * MINUTE).toISOString() });
    const record = { conflicts: { priority: [entry("e1", "high", 1), entry("e2", "urgent", 2), entry("e3", "high", 3)], status: [entry("e4", "open", 1), entry("e5", "closed", 2)] } };
    assert.deepEqual(savedVersions(record, "priority").map(version => [version.number, version.event]), [[1, "e2"], [2, "e3"]]);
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
    const third = laptop.get(id).values.options.find(option => option.label === "Third approach").id;
    assert.deepEqual([laptop.get(id).conflicts, laptop.get(id).values.status, laptop.get(id).values.outcome], [{}, "closed", third]);
    modal.close();
    await team.sync();
    for (const device of team.devices) assert.equal(device.state(id).outcome, third);
  });
});

async function repairStep(device, id) {
  const screen = await device.screen(), modal = screen.host.openDialog(id);
  await screen.host.settle();
  const step = modal.child.repairEl;
  assert.equal(step.hidden, false, "the step is offered");
  return {
    screen, step, modal, names: () => namesOf(step), pressed: () => pressedIn(step), press: name => press(screen, step, name),
    resolvable: () => !buttonOf(step, "Resolve conflicts").disabled,
    async resolve() { await press(screen, step, "Resolve conflicts"); modal.close(); assert.deepEqual(device.get(id).conflicts, {}, modal.child.ownerStatus.textContent); },
  };
}
const LABELS = { a: "First approach", b: "Second approach" };
const listed = (...labels) => labels.map(label => ({ id: Object.keys(LABELS).find(key => LABELS[key] === label), label }));

describe("a linked task that disappears while a decision is in conflict", () => {
  async function taskConflict(t, differentLinks) {
    const team = voteTeam(t), one = await team.device("alice"), two = await team.device("alice");
    const first = newId(), second = newId(), tasks = new Map([first, second].map(id => [id, { id, kind: "task", conflicts: {}, values: { title: "Order" } }]));
    for (const device of team.devices) device.journal.externalTask = key => tasks.get(key);
    const id = await one.decide({ taskId: differentLinks ? "" : first });
    await team.sync();
    await one.api.mutate("decision", id, differentLinks ? { taskId: first } : { priority: "high" });
    await two.api.mutate("decision", id, differentLinks ? { taskId: second } : { priority: "urgent" });
    tasks.clear();
    await team.sync();
    return { team, one, id, first };
  }

  it("repairing another field keeps the original task reference without accepting a new missing link", async t => {
    const { team, one, id, first } = await taskConflict(t, false);
    const change = patch => one.api.mutate("decision", id, patch, { resolve: true, expectedHeads: one.heads(id) });
    await assert.rejects(change({ priority: "high", taskId: newId() }), /Linked task is missing/);
    const repair = await repairStep(one, id);
    await repair.press("High");
    await repair.resolve();
    await team.sync();
    for (const d of team.devices) assert.deepEqual([d.get(id).values.priority, d.get(id).values.taskId], ["high", first]);
    await change({ priority: "urgent" });
    assert.deepEqual([one.get(id).values.priority, one.get(id).values.taskId], ["urgent", first]);
    await assert.rejects(change({ taskId: newId() }), /Linked task is missing/);
    await assert.rejects(one.decide({ taskId: first }), /Linked task is missing/);
  });

  it("when none of the conflicting tasks exists, the owner must explicitly unlink before resolving", async t => {
    const { team, one, id, first } = await taskConflict(t, true);
    await assert.rejects(one.api.mutate("decision", id, { taskId: first }, { resolve: true }), /Linked task is missing/);
    const repair = await repairStep(one, id);
    assert.equal(repair.resolvable(), false);
    await repair.press("Remove task link");
    assert.equal(repair.resolvable(), true);
    await repair.resolve();
    await team.sync();
    for (const d of team.devices) assert.equal(d.get(id).values.taskId, "");
  });
});

describe("the result that the repair of an ended vote proposes", () => {
  async function lostResult(t, { closesAt = "", votes = [["bob", "b"]], late = [["carol", "a"]] } = {}) {
    const team = voteTeam(t, { format: 2 }), laptop = await team.device("alice"), desktop = await team.device("alice"), voters = {};
    for (const login of ["bob", "carol", "dave"]) voters[login] = await team.device(login);
    const id = await laptop.decide({ closesAt });
    await team.sync();
    team.pass(MINUTE);
    for (const [login, option] of votes) await voters[login].vote(id, [option]);
    await team.sync();
    team.pass(MINUTE);
    await (await laptop.screen()).request({ operation: "decision.conclude", id, expectedHeads: laptop.heads(id), outcome: "b" });
    await (await desktop.screen()).request({ operation: "decision.edit", id, expectedHeads: desktop.heads(id), patch: { options: ["First approach", "Third approach"] } });
    team.pass(HOUR);
    for (const [login, option] of late) await voters[login].vote(id, [option]);
    await team.sync();
    return { team, id, laptop, voters };
  }

  it("never comes from ballots cast after the end: without any other vote it proposes to vote again, and those ballots count then", async t => {
    const { team, id, laptop } = await lostResult(t), repair = await repairStep(laptop, id);
    assert.match(repair.step.textContent, /From the votes: Voting/);
    assert.deepEqual(repair.pressed(), ["Voting"]);
    await repair.resolve();
    await team.sync();
    for (const device of team.devices) {
      const { phase, outcome, tally } = device.state(id);
      assert.deepEqual([phase, outcome, tally.counts.a, tally.void.map(entry => `${entry.actor} ${entry.reason}`)], ["voting", "", 1, ["bob option-removed"]]);
    }
  });

  it("is the winner among the ballots that were in time, and every device counts the same", async t => {
    const { team, id, laptop } = await lostResult(t, { votes: [["bob", "b"], ["dave", "a"]], late: [["carol", "a"]] }), repair = await repairStep(laptop, id);
    assert.match(repair.step.textContent, /From the votes: Closed · First approach/);
    await repair.resolve();
    await team.sync();
    for (const device of team.devices) {
      const { phase, outcome, tally } = device.state(id);
      assert.deepEqual([phase, outcome, tally.counts.a, tally.void.map(entry => `${entry.actor} ${entry.reason}`)], ["closed", "a", 1, ["bob option-removed", "carol deadline"]]);
    }
  });

  it("is left to the owner once the deadline has passed and no ballot was in time: nothing is resolved before a choice", async t => {
    const { team, id, laptop } = await lostResult(t, { closesAt: "2026-12-01T18:00:00.000Z" });
    team.pass(DAY);
    const repair = await repairStep(laptop, id);
    assert.match(repair.step.textContent, /From the votes: No result/);
    assert.deepEqual([repair.pressed(), repair.resolvable()], [["Closed"], false]);
    await repair.press("Voting");
    assert.match(repair.step.textContent, /Its deadline has passed, so the votes decide: First approach/);
    await repair.press("Closed");
    await repair.press("Third approach");
    await repair.resolve();
    await team.sync();
    for (const device of team.devices) assert.equal(device.get(id).values.options.find(option => option.id === device.state(id).outcome)?.label, "Third approach");
  });

  it("comes from the ballots up to the later of two ends whose results differ", async t => {
    const team = voteTeam(t, { format: 1 }), laptop = await team.device("alice"), desktop = await team.device("alice"), bob = await team.device("bob"), carol = await team.device("carol"), dave = await team.device("dave");
    const id = await laptop.decide();
    await team.sync();
    await bob.vote(id, ["a"]);
    await carol.vote(id, ["b"]);
    await team.sync();
    team.pass(MINUTE);
    await laptop.api.mutate("decision", id, { status: "closed", outcome: "a" });
    team.pass(MINUTE);
    await desktop.api.mutate("decision", id, { status: "closed", outcome: "b" });
    team.pass(HOUR);
    await dave.vote(id, ["b"]);
    await team.sync();
    const repair = await repairStep(laptop, id);
    assert.match(repair.step.textContent, /From the votes: Voting/, "bob and carol are level, and dave came too late");
    await repair.press("Closed");
    assert.deepEqual([repair.names().filter(name => Object.values(LABELS).includes(name)), repair.resolvable()], [Object.values(LABELS), false]);
    await repair.press("First approach");
    await repair.resolve();
    await team.sync();
    for (const device of team.devices) assert.deepEqual([device.state(id).outcome, device.state(id).tally.counts], ["a", { a: 1, b: 1 }]);
  });

  it("follows the later of an end and a reopening, however many other changes either device made before", async t => {
    for (const [last, summary, pressed] of [["reopen", /From the votes: Voting/, ["Voting"]], ["end", /From the votes: Closed · First approach/, ["Closed", "First approach"]]]) {
      const team = voteTeam(t), laptop = await team.device("alice"), desktop = await team.device("alice"), bob = await team.device("bob");
      const id = await laptop.decide();
      await team.sync();
      await bob.vote(id, ["a"]);
      await team.sync();
      await laptop.api.mutate("decision", id, { status: "closed", outcome: "b" });
      await team.sync();
      const reopen = async device => { team.pass(MINUTE); await device.api.mutate("decision", id, { status: "open", outcome: "" }); };
      const end = async device => { team.pass(MINUTE); await device.api.mutate("decision", id, { status: "closed", outcome: "b" }); };
      const busy = async device => { for (const priority of ["high", "urgent", "low"]) await device.api.mutate("decision", id, { priority }); };
      if (last === "reopen") { await busy(laptop); await end(laptop); await reopen(desktop); } else { await busy(desktop); await reopen(desktop); await end(laptop); }
      await team.sync();
      const repair = await repairStep(laptop, id);
      assert.match(repair.step.textContent, summary, `the ${last} came last`);
      assert.deepEqual(repair.pressed(), pressed);
      await repair.resolve();
      t.mock.timers.reset();
    }
  });

  it("is asked for again when votes that change it arrive with the write", async t => {
    const { id, laptop } = await lostResult(t, { votes: [["dave", "a"]], late: [] });
    const third = laptop.get(id).values.options.find(option => option.label === "Third approach").id, repair = await repairStep(laptop, id);
    assert.match(repair.step.textContent, /Closed · First approach/);
    const heads = laptop.heads(id), mutate = laptop.api.mutate, inTime = new Date(Date.now() - HOUR - 30000).toISOString();
    laptop.api.mutate = (...args) => {
      for (const login of ["bob", "carol"]) laptop.store.files.set(...ballotFile(id, login, third, inTime));
      return mutate(...args);
    };
    await repair.press("Resolve conflicts");
    assert.match(repair.modal.child.ownerStatus.textContent, /The votes changed while you chose/);
    assert.deepEqual(laptop.heads(id), heads, "nothing was written");
    repair.modal.close();
  });
});

function ballotFile(id, login, choice, at) {
  const event = { schema: 1, id: newId(), entity: "ballot", entityId: `${id}--${login}`, actor: login, at, parents: [], patch: { owner: login, decisionId: id, choices: [choice], otherText: "", withdrawn: false } };
  return [eventPath(event), `${JSON.stringify(event)}\n`];
}

describe("the repair of a vote whose kind changed while it ended", () => {
  async function ended(t, { mode, end, change, votes = [["bob", ["a"]]] }) {
    const team = voteTeam(t, { format: 2 }), laptop = await team.device("alice"), desktop = await team.device("alice"), voters = {};
    for (const login of ["bob", "carol"]) voters[login] = await team.device(login);
    const id = await laptop.decide({ mode });
    await team.sync();
    for (const [login, choices] of votes) await voters[login].vote(id, choices);
    await team.sync();
    team.pass(MINUTE);
    await laptop.api.mutate("decision", id, { priority: "high" });
    await laptop.api.mutate("decision", id, end);
    team.pass(MINUTE);
    for (const patch of change) await desktop.api.mutate("decision", id, patch);
    await team.sync();
    return { team, id, laptop };
  }

  it("asks for the result of a multiple choice that became a single choice, and proposes the one that the votes give", async t => {
    const { team, id, laptop } = await ended(t, { mode: "multiple", end: { status: "closed", outcome: "" }, change: [{ priority: "urgent" }, { mode: "single" }] });
    assert.deepEqual([Object.keys(laptop.get(id).conflicts), laptop.get(id).values.status, laptop.get(id).values.mode, laptop.get(id).values.outcome], [["priority"], "closed", "single", ""]);
    const repair = await repairStep(laptop, id);
    assert.deepEqual(repair.pressed(), ["Urgent", "Closed", "First approach"]);
    await repair.press("High");
    await repair.resolve();
    await team.sync();
    for (const device of team.devices) assert.deepEqual([device.get(id).values.priority, device.state(id).phase, device.state(id).outcome, device.state(id).tally.counts], ["high", "closed", "a", { a: 1, b: 0 }]);
  });

  it("clears the removed result of a single choice that became a multiple choice, so its final counts stand", async t => {
    const { team, id, laptop } = await ended(t, {
      mode: "single", votes: [["bob", ["b"]], ["carol", ["a"]]], end: { status: "closed", outcome: "b" },
      change: [{ priority: "urgent" }, { mode: "multiple", options: [{ id: "a", label: "First approach" }, { id: "c", label: "Third approach" }] }],
    });
    const repair = await repairStep(laptop, id);
    assert.match(repair.step.textContent, /“Second approach” is no longer among the options/);
    assert.match(repair.step.textContent, /From the votes: Closed · final counts/);
    await repair.resolve();
    await team.sync();
    for (const device of team.devices) assert.deepEqual([device.state(id).phase, device.state(id).outcome, device.state(id).tally.counts], ["closed", "", { a: 1, c: 0 }]);
  });

  it("keeps an end without a result that its owner recorded for a single choice", async t => {
    const { id, laptop } = await ended(t, { mode: "single", end: { status: "closed", outcome: "" }, change: [{ priority: "urgent" }] });
    const repair = await repairStep(laptop, id);
    assert.deepEqual(repair.names().filter(name => ["Voting", "Closed"].includes(name)), [], "nothing to choose about the result");
    await repair.resolve();
    assert.deepEqual([laptop.get(id).values.priority, laptop.get(id).values.status, laptop.get(id).values.outcome], ["urgent", "closed", ""]);
  });

  it("follows the version of the options that is chosen: a result is asked for only while the recorded one is missing from it, and none is left over from another version", async t => {
    const team = voteTeam(t, { format: 2 }), laptop = await team.device("alice"), desktop = await team.device("alice"), bob = await team.device("bob");
    const id = await laptop.decide();
    await team.sync();
    await bob.vote(id, ["b"]);
    await team.sync();
    team.pass(MINUTE);
    await laptop.api.mutate("decision", id, { options: [...listed(...Object.values(LABELS)), { id: "c", label: "Third approach" }] });
    await laptop.api.mutate("decision", id, { status: "closed", outcome: "b" });
    team.pass(MINUTE);
    await desktop.api.mutate("decision", id, { options: [{ id: "a", label: "First approach" }, { id: "d", label: "Fourth approach" }] });
    await team.sync();
    const repair = await repairStep(laptop, id), [older, newer] = ["First approach / Second approach / Third approach", "First approach / Fourth approach"];
    assert.deepEqual(repair.pressed(), [newer, "Voting"]);
    await repair.press("Closed");
    await repair.press("Fourth approach");
    assert.deepEqual([repair.pressed(), repair.resolvable()], [[newer, "Closed", "Fourth approach"], true]);
    await repair.press(older);
    assert.deepEqual([repair.pressed(), repair.names().includes("Closed"), repair.resolvable()], [[older], false, true]);
    await repair.resolve();
    assert.deepEqual([laptop.get(id).values.status, laptop.get(id).values.outcome, laptop.state(id).tally.counts], ["closed", "b", { a: 0, b: 1, c: 0 }]);
  });
});

describe("the repair of a quorum that the voters cannot reach", () => {
  it("offers the highest quorum that they can reach, when no saved one fits a list of voters that a third device shortened", async t => {
    const team = voteTeam(t, { format: 2 }), devices = [await team.device("alice"), await team.device("alice"), await team.device("alice")], bob = await team.device("bob");
    const id = await devices[0].decide();
    await team.sync();
    for (const [index, patch] of [{ quorum: 2 }, { quorum: 3 }, { eligible: ["bob"] }].entries()) {
      team.pass(MINUTE);
      await (await devices[index].screen()).request({ operation: "decision.edit", id, expectedHeads: devices[index].heads(id), patch });
    }
    await team.sync();
    assert.deepEqual(Object.keys(devices[0].get(id).conflicts), ["quorum"]);
    const repair = await repairStep(devices[0], id);
    assert.deepEqual(repair.names().filter(name => /voters/.test(name)).map(name => [name, buttonOf(repair.step, name).disabled]), [["1 voters", false], ["2 voters", true], ["3 voters", true]]);
    assert.deepEqual(repair.pressed(), ["1 voters"]);
    assert.match(repair.step.textContent, /more than the 1 people who can vote/);
    await repair.resolve();
    await team.sync();
    assert.deepEqual([bob.get(id).values.quorum, bob.get(id).values.eligible], [1, ["bob"]]);
    assert.equal(await refusalOf(() => bob.vote(id, ["a"])), "accepted");
  });

  it("asks for it also when only the voters are in conflict, and takes the saved quorum back once the chosen voters reach it", async t => {
    const { id, one } = await changedApart(t, { values: { quorum: 3 }, first: { eligible: ["alice", "bob", "carol"] }, second: { eligible: ["bob", "carol"] } });
    const repair = await repairStep(one, id);
    assert.deepEqual(repair.pressed(), ["bob, carol", "2 voters"]);
    await repair.press("alice, bob, carol");
    assert.deepEqual([repair.pressed(), repair.names().some(name => /voters/.test(name))], [["alice, bob, carol"], false]);
    await repair.press("bob, carol");
    await repair.resolve();
    assert.deepEqual([one.get(id).values.quorum, one.get(id).values.eligible], [2, ["bob", "carol"]]);
  });
});

describe("options that two devices added at once", () => {
  async function added(t, first, second) {
    const team = voteTeam(t, { format: 2 }), laptop = await team.device("alice"), desktop = await team.device("alice"), bob = await team.device("bob");
    const id = await laptop.decide();
    await team.sync();
    team.pass(MINUTE);
    await first(laptop, id);
    await team.sync(laptop, bob);
    await bob.vote(id, [laptop.get(id).values.options.at(-1).id]);
    await team.sync(laptop, bob);
    team.pass(MINUTE);
    await (await laptop.screen()).plugin.endVote(id, { expectedHeads: laptop.heads(id), actor: "alice" });
    team.pass(MINUTE);
    await second(desktop, id);
    await team.sync();
    return { team, id, laptop, bob };
  }
  const edit = label => async (device, id) => (await device.screen()).request({ operation: "decision.edit", id, expectedHeads: device.heads(id), patch: { options: [...Object.values(LABELS), label] } });
  const asEarlierBuilds = label => (device, id) => device.api.mutate("decision", id, { options: [...listed(...Object.values(LABELS)), { id: "option-1", label }] });

  it("get different IDs when they differ, so no vote for one ever counts for the other", async t => {
    const { team, id, laptop, bob } = await added(t, edit("Oslo"), edit("Lima")), repair = await repairStep(laptop, id);
    assert.match(repair.step.textContent, /The recorded result “Oslo” is no longer among the options/);
    assert.deepEqual(repair.pressed(), ["First approach / Second approach / Lima", "Voting"]);
    await repair.resolve();
    await team.sync();
    assert.deepEqual(bob.state(id).tally.void.map(entry => entry.reason), ["option-removed"]);
    assert.deepEqual(Object.values(bob.state(id).tally.counts), [0, 0, 0]);
  });

  it("are one option when they read the same, and its votes stay", async t => {
    const { id, bob } = await added(t, edit("Oslo"), edit("Oslo"));
    assert.deepEqual([bob.get(id).conflicts, bob.state(id).phase, bob.state(id).tally.voters], [{}, "closed", 1]);
  });

  for (const kept of ["Lima", "Oslo"]) {
    it(`with one ID for both, from an earlier build, are told apart: ${kept} is kept under a new ID, and neither the vote nor the recorded result passes on to it`, async t => {
      const { team, id, laptop, bob } = await added(t, asEarlierBuilds("Oslo"), asEarlierBuilds("Lima")), repair = await repairStep(laptop, id);
      assert.match(repair.step.textContent, /Two devices added different options under one ID: “Oslo”, “Lima”/);
      await repair.press(`First approach / Second approach / ${kept}`);
      assert.equal(/“Oslo” is no longer among the options/.test(repair.step.textContent), kept === "Lima", "the recorded result is named while it is missing");
      assert.deepEqual(repair.pressed(), [`First approach / Second approach / ${kept}`, "Voting"]);
      await repair.resolve();
      await team.sync();
      for (const device of team.devices) {
        const { options } = device.get(id).values, { phase, outcome, tally } = device.state(id);
        assert.deepEqual([options.map(option => option.label), options.some(option => option.id === "option-1")], [[...Object.values(LABELS), kept], false]);
        assert.deepEqual([phase, outcome, tally.voters, tally.void.map(entry => `${entry.actor} ${entry.reason}`)], ["voting", "", 0, ["bob option-removed"]]);
      }
      assert.equal(await refusalOf(() => bob.vote(id, [bob.get(id).values.options.at(-1).id])), "accepted");
    });
  }

  it("keep a repair by two devices at once without a new conflict, for both write the same", async t => {
    const { team, id, laptop } = await added(t, asEarlierBuilds("Oslo"), asEarlierBuilds("Lima")), desktop = team.devices[1];
    for (const device of [laptop, desktop]) await (await repairStep(device, id)).resolve();
    await team.sync();
    assert.deepEqual([laptop.get(id).conflicts, laptop.get(id).values.options.at(-1).label], [{}, "Lima"]);
  });
});

describe("two versions that look alike", () => {
  const START = "The deadline for the online order for building A will be moved, because the supplier asked for more time, to ";
  it("are numbered as in the details, and the whole text of the chosen one is shown", async t => {
    const { id, one } = await changedApart(t, { format: 1, first: { rationale: `${START}February.` }, second: { rationale: `${START}March.` } });
    const repair = await repairStep(one, id), versions = repair.names().filter(name => name.startsWith("The deadline"));
    assert.deepEqual(versions.map(name => name.replace(/^.*… · /, "")), ["version 1", "version 2"]);
    assert.deepEqual(versions.map(name => buttonOf(repair.step, name).title.includes(name.endsWith("1") ? "February." : "March.")), [true, true]);
    assert.match(repair.step.textContent, /to March\./);
    await repair.press(versions[0]);
    assert.match(repair.step.textContent, /to February\./);
    assert.equal(/to March\./.test(repair.step.textContent), false);
    const details = [...repair.modal.child.definitionConflicts.querySelectorAll("pre")].map(node => [node.parentNode.textContent.match(/version \d/)[0], node.textContent.slice(START.length)]);
    assert.deepEqual(details, [["version 1", "February."], ["version 2", "March."]]);
    await repair.resolve();
    assert.equal(one.get(id).values.rationale, `${START}February.`);
  });

  it("long results show their actual option numbers, full labels and the text of the selected result before it is saved", async t => {
    const options = [{ id: "a", label: "No change" }, { id: "b", label: `${START}February.` }, { id: "c", label: `${START}March.` }];
    const { id, one } = await changedApart(t, { format: 1, values: { options }, first: { status: "closed", outcome: "c" }, second: { status: "closed", outcome: "b" } });
    const repair = await repairStep(one, id);
    await repair.press("Closed");
    const choices = repair.names().filter(name => name.startsWith("The deadline"));
    assert.deepEqual(choices.map(name => name.replace(/^.*… · /, "")), ["Option 2", "Option 3"]);
    assert.deepEqual(choices.map(name => buttonOf(repair.step, name).title), options.slice(1).map(o => o.label));
    await repair.press(choices[0]);
    assert.match(repair.step.textContent, /to February\./);
    await repair.press(choices[1]);
    assert.match(repair.step.textContent, /to March\./);
    assert.doesNotMatch(repair.step.textContent, /to February\./);
    await repair.resolve();
    assert.equal(one.get(id).values.outcome, "c");
  });

  it("the same holds for pages of one name and for options that differ only at the end of a long label", async t => {
    const page = folder => ({ links: [{ kind: "page", target: `${folder}/Budget.md`, relation: "link" }] }), long = "Book the big meeting room for ";
    for (const [first, second, field] of [
      [page("2026"), page("2027"), "links"],
      [{ options: [...listed("First approach"), { id: "b", label: `${long}Monday` }] }, { options: [...listed("First approach"), { id: "b", label: `${long}Friday` }] }, "options"],
    ]) {
      const { id, one } = await changedApart(t, { first, second }), repair = await repairStep(one, id);
      const versions = repair.names().filter(name => / · version \d$/.test(name));
      assert.equal(versions.length, 2);
      assert.equal(new Set(versions.map(name => buttonOf(repair.step, name).title)).size, 2);
      await repair.press(versions[0]);
      assert.match(repair.step.textContent, field === "links" ? /2026\/Budget/ : /Monday/);
      await repair.resolve();
      assert.deepEqual(one.get(id).values[field], first[field]);
      t.mock.timers.reset();
    }
  });
});

describe("a repair that waits for its turn", () => {
  it("is refused when the page of the decision was deleted before it was written", async t => {
    const { id, one } = await changedApart(t, { format: 1, first: { priority: "high" }, second: { priority: "urgent" } }), repair = await repairStep(one, id), release = await holdWrites(repair.screen);
    await repair.press("Resolve conflicts");
    deletePageOf(repair.screen, id);
    release();
    await repair.screen.host.settle(20);
    assert.deepEqual(Object.keys(one.get(id).conflicts), ["priority"], "nothing was written");
    assert.match(repair.modal.child.ownerStatus.textContent, /Restore the page/);
    repair.modal.close();
  });
});
