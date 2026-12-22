import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, reviewTeam } from "./helpers/review-team.mjs";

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
