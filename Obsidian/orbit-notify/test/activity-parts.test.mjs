import { it } from "node:test";
import assert from "node:assert/strict";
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
