import { it } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTeam, page, HOUR, MINUTE, SESSION, OTHER_SESSION } from "./helpers/member-devices.mjs";

const file = "Notes/plan.md";
const plan = (...lines) => ({ [file]: page(["# Plan", ...lines], { Owner: "bob" }) });
const mention = (...lines) => ({ [file]: page(["# Plan", ...lines], { Owner: "carol" }) });
const readAll = bob => bob.read(...bob.rows().map(r => r.id));
const finish = async (team, bob) => {
  await bob.pulled();
  await team.clock.advance(2 * MINUTE);
  await bob.cycle();
};

it("reading one row for three edits covers all three after a restart and on a device that pulls them separately", async t => {
  const team = createTeam(t, { files: plan() });
  const desk = await team.ready("bob", "desk"), laptop = await team.ready("bob", "laptop");
  team.commit("alice", plan("One."), { session: SESSION });
  await finish(team, desk);
  await finish(team, laptop);
  team.commit("alice", plan("One.", "Two."), { session: OTHER_SESSION });
  team.commit("alice", plan("One.", "Two.", "Three."), { session: "c3d4e5f6a1b2" });
  await finish(team, desk);
  assert.deepEqual(desk.rows().map(row => row.added), [3]);
  await desk.restart();
  readAll(desk);
  await team.share(desk, laptop);
  await team.clock.advance(40 * MINUTE);
  const banners = laptop.banners.length;
  await finish(team, laptop);
  assert.deepEqual(laptop.unread(), []);
  assert.equal(laptop.banners.length, banners);
  desk.plugin.markActivity(desk.rows().map(row => row.id), false, "bob");
  await team.share(desk, laptop);
  assert.ok(laptop.rows().length > 0 && laptop.rows().every(row => !row.read));
});

it("opening edit history marks only the version it shows even if the same row grows while it opens", async t => {
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob");
  const first = team.commit("carol", plan("One."), { session: SESSION });
  await finish(team, bob);
  const [opened] = bob.plugin.delivery.inbox("bob");
  const second = team.commit("carol", plan("One.", "Two."), { session: SESSION });
  bob.plugin.openEditHistory = async span => {
    assert.equal(span.change.head, first);
    await finish(team, bob);
  };
  await bob.plugin.openActivity("bob", opened.id, bob.api);
  const [current] = bob.plugin.activity("bob");
  assert.deepEqual([current.id, current.change.head, current.read], [opened.id, second, false]);
  assert.equal(bob.plugin.activityRead(opened), true);
  await bob.restart();
  assert.deepEqual(bob.unread().map(row => row.id), [opened.id]);
});

it("reading the old edit between analysis and delivery leaves a new edit unread and opens it at its own base", async t => {
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob");
  const first = team.commit("alice", plan("One."), { session: SESSION });
  await finish(team, bob);
  const old = bob.rows()[0].id, delivery = bob.plugin.delivery, ingest = delivery.ingest.bind(delivery);
  let clicked = false;
  delivery.ingest = (actor, batch, api) => {
    if (!clicked && batch.rows?.some(row => row.kind === "edit")) { clicked = true; bob.read(old); }
    return ingest(actor, batch, api);
  };
  team.commit("alice", plan("One.", "Two."), { session: OTHER_SESSION });
  await finish(team, bob);
  assert.ok(clicked);
  assert.deepEqual(bob.rows().map(row => [row.added, row.read]), [[1, false], [1, true]]);
  assert.equal(delivery.inbox("bob")[0].change.base, first);
});

for (const joined of [false, true]) it("reading a " + (joined ? "combined" : "single") + " edit covers only the commits shown, even when another device pulls the whole session", async t => {
  const team = createTeam(t, { files: plan() });
  const desk = await team.ready("bob", "desk"), laptop = await team.ready("bob", "laptop");
  const lines = [];
  const write = (text, session = OTHER_SESSION) => {
    lines.push(text);
    return team.commit("carol", plan(...lines), { session });
  };
  if (joined) {
    write("First session.", SESSION);
    await finish(team, desk);
  }
  const first = write("Before the pause.");
  await desk.pulled();
  await team.clock.advance(85000);
  await desk.cycle();
  assert.deepEqual(desk.rows().map(r => r.added), [lines.length]);
  readAll(desk);
  await team.share(desk, laptop);
  const second = write("The price has changed.");
  for (const device of [desk, laptop]) {
    await finish(team, device);
    const unread = device.plugin.activity("bob").filter(r => !r.read);
    assert.deepEqual(unread.map(r => [r.added, r.change?.base, r.change?.head]), [[1, first, second]], device.name);
  }
  assert.equal(desk.rows().filter(r => r.read).length, 1);
  await desk.restart();
  readAll(laptop);
  await team.share(laptop, desk);
  assert.deepEqual(desk.unread(), []);
  write("And so has the deadline.");
  await finish(team, desk);
  assert.deepEqual(desk.plugin.activity("bob").filter(r => !r.read).map(r => [r.added, r.change?.base]), [[1, second]]);
});

it("a legacy read mark on the original row does not cover a continuation with its own ID", async t => {
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob");
  const first = team.commit("carol", plan("One."), { session: SESSION });
  await finish(team, bob);
  const [row] = bob.rows();
  bob.plugin.store().set(`r:${row.id}`, 1);
  bob.plugin.changed();
  assert.deepEqual(bob.unread(), []);
  team.commit("carol", plan("One.", "Two."), { session: SESSION });
  await finish(team, bob);
  assert.deepEqual(bob.plugin.activity("bob").filter(r => !r.read).map(r => r.change?.base), [first]);
});

it("a row read while its longer version is being saved stays unread, and the next part starts where the reader stopped", async t => {
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob");
  team.commit("carol", plan("One."), { session: SESSION });
  await finish(team, bob);
  const { delivery } = bob.plugin, { save } = delivery;
  let clicked = false;
  delivery.save = async (state, change) => {
    if (!clicked && state.actors.bob.inbox[0]?.added === 2) { clicked = true; readAll(bob); }
    return save(state, change);
  };
  const second = team.commit("carol", plan("One.", "Two."), { session: SESSION });
  await finish(team, bob);
  assert.ok(clicked);
  assert.deepEqual(bob.rows().map(row => [row.added, row.read]), [[2, false]]);
  readAll(bob);
  team.commit("carol", plan("One.", "Two.", "Three."), { session: SESSION });
  await finish(team, bob);
  assert.deepEqual(bob.plugin.activity("bob").filter(r => !r.read).map(r => [r.added, r.change?.base]), [[1, second]]);
});

it("after an update in the middle of a session, a row read in the older build covers only what it showed", async t => {
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob");
  const first = team.commit("carol", plan("One."), { session: SESSION });
  await finish(team, bob);
  bob.plugin.store().set(`r:${bob.rows()[0].id}`, 1);
  await team.clock.until(bob.flush());
  bob.end();
  await team.clock.settle();
  const rewrite = (path, change) => { const value = JSON.parse(bob.disk.text(path)); change(value); bob.disk.outside.write(path, JSON.stringify(value)); };
  rewrite(bob.stateFile, value => { delete value.coverage; });
  for (const path of bob.accountFiles()) rewrite(path, value => { delete value.entries["feed:parts"]; });
  team.commit("carol", plan("One.", "Two."), { session: SESSION });
  await team.clock.advance(3 * MINUTE);
  await bob.start();
  await finish(team, bob);
  assert.deepEqual(bob.plugin.activity("bob").map(r => [r.added, r.change?.base === first, r.read]), [[1, true, false], [1, false, true]]);
});

it("reading an older edit on a second device before syncing keeps both versions read without a new banner", async t => {
  const team = createTeam(t, { files: plan() });
  const desk = await team.ready("bob", "desk"), laptop = await team.ready("bob", "laptop");
  team.commit("carol", plan("One."), { session: SESSION });
  await finish(team, desk);
  team.commit("carol", plan("One.", "Two."), { session: SESSION });
  await finish(team, laptop);
  readAll(laptop);
  team.clock.sleepComputer(9 * HOUR);
  const [older] = desk.plugin.delivery.inbox("bob");
  readAll(desk);
  const banners = desk.banners.length;
  await team.share(desk, laptop);
  await finish(team, desk);
  await laptop.cycle();
  assert.deepEqual([laptop.unread().length, desk.unread().length, desk.banners.length - banners], [0, 0, 0]);
  const [newer] = desk.plugin.delivery.inbox("bob");
  assert.notEqual(newer.head, older.head);
  desk.plugin.markActivity([newer.id], false, "bob");
  await team.share(desk, laptop);
  assert.equal(laptop.unread().length, 1);
  assert.equal(laptop.plugin.activityRead(older), true);
});

it("a read mark arriving after a longer version of the session never hides the unseen tail", async t => {
  const team = createTeam(t, { files: plan() });
  const desk = await team.ready("bob", "desk"), laptop = await team.ready("bob", "laptop");
  team.commit("carol", plan("One."), { session: SESSION });
  await finish(team, desk);
  readAll(desk);
  team.commit("carol", plan("One.", "Two."), { session: SESSION });
  await finish(team, laptop);
  await team.share(desk, laptop);
  assert.equal(laptop.unread().length, 1);
  readAll(laptop);
  await team.share(laptop, desk);
  await finish(team, desk);
  assert.deepEqual(desk.unread(), []);
});

it("a rebuilt stretch of Git history still matches a remembered edit older than six hours", async t => {
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob");
  const base = bob.head();
  team.commit("alice", plan("One."));
  await bob.pulled();
  await team.clock.advance(6 * MINUTE);
  readAll(bob);
  assert.equal(bob.rows().length, 1);
  const original = bob.rows()[0].id, banners = bob.banners.length;
  team.clock.spend(10 * HOUR);
  const feed = bob.plugin.feed, git = await feed.git(), head = bob.head();
  const commits = await git.log(base, head, { details: true }), replacement = "f".repeat(40);
  feed.memory.window = null;
  const rebuilt = Object.create(git);
  rebuilt.log = async () => commits.map(c => ({ ...c, sha: replacement }));
  rebuilt.graph = async () => new Map([[replacement, [base]]]);
  rebuilt.diff = (from, to, ...args) => git.diff(from, to === replacement ? head : to, ...args);
  rebuilt.blobs = async specs => {
    const named = specs.map(spec => spec.replace(replacement, head)), blobs = await git.blobs(named);
    return new Map(specs.map((spec, i) => [spec, blobs.get(named[i])]));
  };
  await team.clock.until(feed.window("bob", bob.api, rebuilt, feed.modules(), { base, head: replacement, quiet: false }));
  assert.deepEqual(bob.rows().map(r => [r.id, r.read]), [[original, true]]);
  assert.equal(bob.cursor(), replacement);
  assert.equal(bob.banners.length, banners);
});

it("a merge inside an editing session keeps each author's lines, mentions and read marks separate across pulls", async t => {
  const minutes = (contract = [], costs = []) => plan("## Contract", ...contract, "", "## Costs", ...costs);
  const team = createTeam(t, { files: minutes() }), { lab, clock } = team;
  const desk = await team.ready("bob", "desk"), laptop = await team.ready("bob", "laptop");
  const folder = lab.clone("carol"), git = (...args) => lab.git(folder, ...args);
  const edit = files => {
    writeFileSync(join(folder, file), files[file]);
    const date = new Date(clock.now()).toISOString();
    Object.assign(lab.env, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
    git("commit", "-qam", `Edit costs\n\nOrbit-Editing: ${SESSION} ${file}`);
  };
  const contract = "@bob sign the contract.", costs = "@bob check the total.";
  edit(minutes([], ["Budget."]));
  await clock.advance(5000);
  team.commit("alice", minutes([contract]), { session: OTHER_SESSION });
  await finish(team, desk);
  const first = desk.rows().find(r => r.kind === "mention");
  assert.equal(first.sender, "alice");
  readAll(desk);
  git("pull", "-q", "--no-rebase", "--no-edit", "origin", lab.branch);
  const final = minutes([contract], ["Budget.", costs]);
  edit(final);
  git("push", "-q", "origin", lab.branch);
  await finish(team, laptop);
  await finish(team, desk);
  const line = text => final[file].split("\n").indexOf(text) + 1;
  for (const bob of [laptop, desk]) {
    const mentions = bob.rows().filter(r => r.kind === "mention").sort((a, b) => a.line - b.line);
    assert.deepEqual(mentions.map(r => [r.sender, r.line, r.read]), [["alice", line(contract), bob === desk], ["carol", line(costs), false]]);
    assert.equal(mentions[0].id, first.id);
    assert.deepEqual(bob.rows().filter(r => r.kind === "edit").map(r => [r.sender, r.added]).sort(), [["alice", 1], ["carol", 2]]);
  }
});

it("a resumed session whose base predates the feed window never takes credit for another writer's mention", async t => {
  const team = createTeam(t, { files: mention() }), bob = await team.ready("bob");
  const first = "@bob sign the contract.", second = "@bob check the total.";
  team.commit("carol", mention("Budget."), { session: SESSION });
  await finish(team, bob);
  team.commit("alice", mention(first, "Budget."), { session: OTHER_SESSION });
  await finish(team, bob);
  team.commit("carol", mention(first, "Budget.", second), { session: SESSION });
  await finish(team, bob);
  assert.deepEqual(bob.unread().map(r => r.sender).sort(), ["alice", "carol"]);
});

it("a later mention in the same session has its own unread row after the first was read, above or below it", async t => {
  for (const above of [false, true]) {
    const team = createTeam(t, { files: mention() });
    const bob = await team.ready("bob");
    const first = "@小鲍 check the price.", second = "@小鲍 sign today.";
    team.commit("alice", mention(first), { session: SESSION });
    await finish(team, bob);
    readAll(bob);
    const line = bob.rows()[0].line;
    team.commit("alice", mention(...(above ? [second, first] : [first, second])), { session: SESSION });
    await finish(team, bob);
    assert.deepEqual(bob.unread().map(r => r.line), [above ? line : line + 1]);
    assert.equal(bob.rows().length, 2);
  }
});

it("a typo fix after an announcement stays quiet while a rewritten request still reaches the reader", async t => {
  const team = createTeam(t, { files: mention() });
  const bob = await team.ready("bob");
  team.commit("alice", mention("@小鲍 please chek the list."), { session: SESSION });
  await finish(team, bob);
  readAll(bob);
  const banners = bob.banners.length;
  await bob.restart();
  await team.clock.advance(40 * MINUTE);
  team.commit("alice", mention("@小鲍 please check the list."), { session: SESSION });
  await finish(team, bob);
  assert.deepEqual(bob.rows().map(r => r.read), [true]);
  assert.equal(bob.banners.length, banners);
  team.commit("alice", mention("@小鲍 tell Carol to delay the launch."), { session: SESSION });
  await finish(team, bob);
  assert.deepEqual(bob.unread().map(r => r.kind), ["mention"]);
});

for (const early of [false, true]) it("a typo corrected after a " + (early ? "five-minute" : "finished") + " mention stays read on a device that pulls both versions together", async t => {
  const team = createTeam(t, { files: mention() });
  const desk = await team.ready("bob", "desk"), laptop = await team.ready("bob", "laptop");
  const first = "@小鲍 please chek the list before noon today.";
  if (early) {
    for (let i = 0; i < 9; i++) {
      team.commit("alice", mention(first, "Word ".repeat(i + 1)), { session: SESSION });
      await desk.pulled();
      await team.clock.advance(45000);
    }
  } else {
    team.commit("alice", mention(first), { session: SESSION });
    await finish(team, desk);
  }
  assert.deepEqual(desk.unread().map(r => r.kind), ["mention"]);
  readAll(desk);
  if (!early) await team.share(desk, laptop);
  const corrected = first.replace("chek", "check");
  team.commit("alice", mention(corrected, "Final."), { session: SESSION });
  await finish(team, desk);
  assert.deepEqual(desk.rows().map(r => r.read), [true]);
  if (early) await team.share(desk, laptop);
  const banners = laptop.banners.length;
  await finish(team, laptop);
  assert.deepEqual(laptop.unread(), []);
  assert.equal(laptop.banners.length, banners);
  team.commit("alice", mention(corrected, "@小鲍 revise the offer."), { session: SESSION });
  await finish(team, laptop);
  assert.deepEqual(laptop.unread().map(r => r.kind), ["mention"]);
});

it("a corrected mention and a new one that reach the second device together: only the new one is unread there", async t => {
  const team = createTeam(t, { files: mention() });
  const desk = await team.ready("bob", "desk"), laptop = await team.ready("bob", "laptop");
  team.commit("alice", mention("@小鲍 please chekc the budget of the spring event."), { session: SESSION });
  await finish(team, desk);
  readAll(desk);
  await team.share(desk, laptop);
  team.commit("alice", mention("@小鲍 please check the budget of the spring event.", "@小鲍 and call the printer about the posters today."), { session: SESSION });
  for (const device of [laptop, desk]) {
    await finish(team, device);
    assert.deepEqual(device.rows().map(row => [row.line, row.read]).sort(), [[6, true], [7, false]], device.name);
  }
  assert.equal(laptop.banners.length, 1);
});

it("a single unread mention row covers every line that joined it when another device pulls the lines separately", async t => {
  const team = createTeam(t, { files: mention() });
  const desk = await team.ready("bob", "desk"), laptop = await team.ready("bob", "laptop");
  team.commit("alice", mention("@小鲍 check this."), { session: SESSION });
  await finish(team, desk);
  await finish(team, laptop);
  team.commit("alice", mention("@小鲍 sign today.", "@小鲍 check this."), { session: SESSION });
  await finish(team, desk);
  assert.equal(desk.rows().length, 1);
  readAll(desk);
  await team.share(desk, laptop);
  await finish(team, laptop);
  assert.deepEqual(laptop.unread(), []);
});

it("an edit that only one device has received stays unread when the other device's read marks arrive", async t => {
  const team = createTeam(t, { files: plan() });
  const desk = await team.ready("bob", "desk"), laptop = await team.ready("bob", "laptop");
  team.commit("alice", plan("One."), { session: SESSION });
  await finish(team, desk);
  readAll(desk);
  team.commit("alice", plan("One.", "Two."), { session: OTHER_SESSION });
  await finish(team, laptop);
  await team.share(desk, laptop);
  assert.equal(laptop.unread().length, 1);
  readAll(laptop);
  await team.share(desk, laptop);
  await finish(team, desk);
  assert.deepEqual(desk.unread(), []);
});

it("a restart in the middle of a long edit neither repeats nor loses the mention already shown, and the edit still arrives", async t => {
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob");
  let words = 0;
  const type = async times => {
    for (let i = 0; i < times; i++) {
      words += 1;
      team.commit("alice", plan("@小鲍 stop the release.", "Word ".repeat(words)));
      await bob.pulled();
      await team.clock.advance(2 * MINUTE);
    }
  };
  await type(4);
  assert.deepEqual(bob.rows().map(r => r.kind), ["mention"]);
  await bob.restart();
  await type(1);
  assert.deepEqual(bob.rows().map(r => r.kind), ["mention"]);
  readAll(bob);
  await type(4);
  assert.deepEqual(bob.unread(), []);
  assert.equal(bob.banners.length, 1);
  await team.clock.advance(6 * MINUTE);
  await bob.cycle();
  assert.deepEqual(bob.unread().map(r => r.kind), ["edit"]);
  assert.equal(bob.rows().length, 2);
  assert.equal(bob.cursor(), bob.head());
});
