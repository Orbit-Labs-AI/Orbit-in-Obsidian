import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, reviewTeam } from "./helpers/review-team.mjs";

async function pending(t) {
  const team = reviewTeam(t), alice = await team.device("alice");
  const { decisionId } = await alice.run(reviews => reviews.request(PAGE));
  await team.sync();
  const bob = await team.device("bob");
  return { team, bob, alice, decisionId };
}

test("an approval counts once while the editor is busy and its banner follows the member's save, not the other way round", async t => {
  const { team, bob } = await pending(t);
  const editor = bob.open(), mutate = bob.plugin.api.mutate;
  bob.plugin.api.mutate = async (...args) => {
    const rec = await mutate(...args);
    if (args[0] === "decision") editor.type("Text typed during the vote\n");
    return rec;
  };
  const result = await bob.step("approved");
  assert.equal(result.state, "approved");
  assert.equal(result.bannerPending, true);
  assert.equal(result.waiting, false);
  assert.ok(bob.notices.some(message => message.includes("recorded")));
  await team.pass(10000);
  assert.match(bob.line(), /danger/);
  editor.save();
  await team.pass(10000);
  assert.match(bob.line(), /success/);
  assert.ok(bob.text().endsWith("Text typed during the vote\n"));
  assert.equal(bob.journal.list("ballot")[0].history.length, 1);
});

test("a transient write error after a vote does not invite a second vote or lose later text", async t => {
  const { team, bob } = await pending(t);
  let writes = 0;
  bob.hooks.set("process", () => { if (++writes === 1) throw new Error("page busy"); });
  const row = await bob.step("changes-requested");
  assert.equal(row.state, "changes-requested");
  bob.edit(text => text + "More text\n");
  await team.pass(10000);
  assert.equal(writes, 2);
  assert.match(bob.line(), /warning/);
  assert.ok(bob.text().endsWith("More text\n"));
});

test("when the saved line is behind after a restart, only the member whose step stands restores it", async t => {
  const { team, bob, alice } = await pending(t);
  const before = bob.text();
  await bob.step("approved");
  bob.write(PAGE, before);
  bob.dispose();
  team.shared.set(PAGE, before);
  for (const [p, data] of bob.disk) if (p !== PAGE) team.shared.set(p, data);
  await team.sync(alice);
  await team.pass(10000);
  assert.equal(alice.text(), before);
  const again = await team.device("bob");
  again.reviews.list();
  await team.pass(10000);
  assert.match(again.line(), /success/);
  assert.equal(again.journal.list("ballot")[0].history.length, 1);
});

for (const [name, change] of [
  ["a new line without a hook", text => text.replace(/\|orbit-review-[a-f0-9-]+/, "")],
  ["a member's words on the line", text => text.replace("待 bob 审阅", "A member's words")],
  ["another hook", text => text.replace(/orbit-review-[a-f0-9-]+/, "orbit-review-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")],
]) test(`a late banner write never replaces ${name}`, async t => {
  const { team, bob } = await pending(t);
  const updated = change(bob.text());
  bob.hooks.set("process", () => { bob.hooks.clear(); bob.write(PAGE, updated); });
  await bob.step("approved");
  bob.reviews.list();
  await team.pass(10000);
  assert.equal(bob.text(), updated);
});

test("an unloaded reviewer leaves no queued banner write behind", async t => {
  const { team, bob } = await pending(t);
  const before = bob.text();
  bob.hooks.set("process", () => { throw new Error("page busy"); });
  await bob.step("approved");
  bob.hooks.clear();
  bob.dispose();
  await team.pass(10000);
  assert.equal(bob.text(), before);
});

test("a recorded verdict on an earlier page retries its review properties and banner together", async t => {
  const team = reviewTeam(t, { files: { [PAGE]: "---\norigin: agent\nstatus: review\norbit_reviewers: [bob]\norbit_review: pending\norbit_review_round: 1\n---\n\nBody\n" } });
  const bob = await team.device("bob");
  await bob.run(reviews => reviews.request(PAGE));
  bob.hooks.set("process", () => { bob.hooks.clear(); throw new Error("disk busy"); });
  const row = await bob.step("approved");
  assert.equal(row.state, "approved");
  await team.pass(10000);
  assert.equal(bob.review(), "approved, round 1");
  assert.match(bob.line(), /已审阅通过/);
});
