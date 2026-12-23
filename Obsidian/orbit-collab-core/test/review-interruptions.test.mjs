import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, pageText, reviewTeam } from "./helpers/review-team.mjs";
import { recordedHistory } from "./helpers/review-history.mjs";

async function reviewer(t) {
  const team = reviewTeam(t), alice = await team.device("alice");
  await alice.run(reviews => reviews.request(PAGE));
  await team.sync();
  return { team, bob: await team.device("bob") };
}

test("a member who types on through every save keeps each word, and the line follows the vote after the last save", async t => {
  const { team, bob } = await reviewer(t), editor = bob.open(), mutate = bob.plugin.api.mutate;
  bob.plugin.api.mutate = async (kind, ...rest) => {
    const record = await mutate(kind, ...rest);
    if (kind === "decision") editor.type("word 0\n");
    return record;
  };
  assert.equal((await bob.step("approved")).bannerPending, true);
  bob.plugin.api.mutate = mutate;
  for (let word = 1; word < 5; word++) {
    editor.save();
    editor.type(`word ${word}\n`);
    await team.pass(2000);
    assert.match(bob.line(), /danger/);
  }
  editor.save();
  await team.pass(2000);
  assert.match(bob.line(), /success/);
  assert.ok(bob.text().endsWith("word 0\nword 1\nword 2\nword 3\nword 4\n"));
});

test("an approved page that was written anew stays unapproved when the request for its review breaks off", async t => {
  const team = reviewTeam(t), alice = await team.device("alice"), bob = await team.device("bob"), git = recordedHistory(team), { mutate } = alice.plugin.api, { process } = alice.app.vault;
  const waits = async round => { for (const device of team.devices) assert.deepEqual([device.review(), (await device.run(reviews => reviews.check(PAGE))).state], [`pending, round ${round}`, "pending"], device.name); };
  await git.commit(["A", PAGE]);
  await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  await bob.step("approved");
  await git.commit(["M", PAGE]);
  alice.write(PAGE, pageText(["bob"], { body: "Nobody has read this" }));
  await git.commit(["M", PAGE]);
  alice.plugin.api.mutate = () => { throw new Error("disk full"); };
  assert.equal(await alice.refused(reviews => reviews.request(PAGE)), "disk full");
  alice.plugin.api.mutate = mutate;
  await git.commit(["M", PAGE]);
  await waits(1);
  alice.app.vault.process = () => { throw new Error("the page is locked"); };
  assert.equal(await alice.refused(reviews => reviews.request(PAGE)), "the page is locked");
  alice.app.vault.process = process;
  await git.commit(["M", PAGE]);
  await waits(2);
  await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  await waits(2);
});

async function writtenAnew(t) {
  const team = reviewTeam(t), alice = await team.device("alice"), bob = await team.device("bob"), git = recordedHistory(team);
  await git.commit(["A", PAGE]);
  await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  await bob.step("approved");
  await git.commit(["M", PAGE]);
  alice.write(PAGE, pageText(["bob"], { body: "Nobody has read this" }));
  await git.commit(["M", PAGE]);
  return { team, bob, git };
}

const BREAKS = {
  "the journal cannot be written": bob => { bob.plugin.api.mutate = () => { throw new Error("disk full"); }; },
  "the vote cannot be saved": bob => { const { mutate } = bob.plugin.api; bob.plugin.api.mutate = (kind, ...rest) => { if (kind === "ballot") throw new Error("disk full"); return mutate(kind, ...rest); }; },
  "the page is locked": bob => { bob.app.vault.process = () => { throw new Error("the page is locked"); }; },
  "the account changes once the line is written": bob => { const { process } = bob.app.vault; bob.app.vault.process = async (...values) => { const text = await process(...values); bob.as("carol"); return text; }; },
};
for (const verdict of ["changes-requested", "approved"]) for (const [how, breakOff] of Object.entries(BREAKS)) test(`an approved page that was written anew stays unapproved when the verdict "${verdict}" on it breaks off because ${how}`, async t => {
  const { team, bob, git } = await writtenAnew(t), { mutate } = bob.plugin.api, { process } = bob.app.vault;
  const states = async () => { for (const device of team.devices) assert.deepEqual([device.review().split(",")[0], (await device.run(reviews => reviews.check(PAGE))).state], ["pending", "pending"], device.name); };
  breakOff(bob);
  assert.notEqual(await bob.refused(reviews => reviews.transition(PAGE, verdict, { expected: "pending" })), "accepted");
  Object.assign(bob.plugin.api, { mutate });
  bob.app.vault.process = process;
  bob.as("bob");
  await git.commit(["M", PAGE]);
  await states();
  await bob.step(verdict);
  await git.commit(["M", PAGE]);
  for (const device of team.devices) assert.deepEqual([device.review(), (await device.run(reviews => reviews.check(PAGE))).state], [`${verdict}, round 2`, verdict], device.name);
});

test("the approval of a page that was written anew is a vote of its own, with its own time", async t => {
  const { team, bob, git } = await writtenAnew(t), votes = () => bob.plugin.api.list("ballot").flatMap(ballot => ballot.history.map(({ at }) => at)), [first] = votes();
  await team.pass(3600000);
  await bob.step("approved");
  await git.commit(["M", PAGE]);
  const [, second, ...more] = votes();
  assert.deepEqual([Date.parse(second) - Date.parse(first) >= 3600000, more], [true, []]);
  for (const device of team.devices) assert.equal(device.review(), "approved, round 2", device.name);
});

test("an approved page that was written anew stays unapproved when an agent's request ties it to its decision", async t => {
  const { team, bob, git } = await writtenAnew(t);
  assert.equal((await bob.run(reviews => reviews.ensureDecision(PAGE))).state, "pending");
  await git.commit(["M", PAGE]);
  for (const device of team.devices) assert.deepEqual([device.review(), (await device.run(reviews => reviews.check(PAGE))).state], ["pending, round 2", "pending"], device.name);
});

test("a step that still waits when the account changes is not recorded for anybody, and the member reads why", async t => {
  const steps = { "pending": reviews => reviews.transition(PAGE, "approved", { expected: "pending" }), "approved": reviews => reviews.request(PAGE) };
  for (const [state, press] of Object.entries(steps)) for (const waitsFor of ["the review service", "the step before it", "the journal"]) {
    const team = reviewTeam(t, { files: { [PAGE]: pageText(["bob", "carol"]) } }), alice = await team.device("alice"), what = `${state}, waiting for ${waitsFor}`;
    await alice.run(reviews => reviews.request(PAGE));
    if (state === "approved") { await team.sync(); await (await team.device("bob")).step("approved"); await team.sync(); }
    else await team.sync();
    const bob = await team.device("bob"), before = [bob.review(), bob.text(), JSON.stringify(bob.records())], change = () => { bob.as("carol"); };
    if (waitsFor === "the review service") { const { ready } = bob.reviews; bob.reviews.ready = async () => { change(); return ready.call(bob.reviews); }; }
    if (waitsFor === "the step before it") void bob.reviews.enqueue(PAGE, async () => change());
    if (waitsFor === "the journal") { const { readFresh } = bob.reviews; bob.reviews.readFresh = async file => { const read = await readFresh.call(bob.reviews, file); change(); return read; }; }
    assert.match(await bob.refused(press), /Your account changed before this was saved, so nothing was changed/, what);
    assert.deepEqual([bob.review(), bob.text(), JSON.stringify(bob.records())], before, what);
  }
});

test("a step pressed while Orbit still reads the account belongs to the account it reads", async t => {
  const { team, bob } = await reviewer(t), { ready } = bob.reviews;
  bob.as(null);
  bob.reviews.ready = async () => { bob.as("bob"); return ready.call(bob.reviews); };
  assert.equal((await bob.step("approved")).state, "approved");
  await team.sync();
  assert.deepEqual(bob.records().filter(id => id.startsWith("ballot:")).map(id => id.split("--").at(-1)), ["bob"]);
});

test("a page that cannot be written is tried again once a minute at most, however often the lists are drawn", async t => {
  const { team, bob } = await reviewer(t);
  let writes = 0;
  bob.hooks.set("process", () => { writes += 1; throw new Error("EACCES"); });
  assert.equal((await bob.step("approved")).state, "approved");
  await team.pass(1000);
  assert.equal(writes, 2);
  for (let second = 0; second < 40; second++) { bob.reviews.list(); await team.pass(1000); }
  assert.equal(writes, 2);
  await team.pass(60000);
  bob.reviews.list();
  await team.pass(1000);
  assert.equal(writes, 3);
});
