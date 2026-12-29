import assert from "node:assert/strict";
import { test } from "node:test";
import { commentOf, createComment } from "../../../src/contracts/comment.ts";
import { letters, send } from "../../../src/contracts/delivery.ts";
import { digestOf, type Ask, type Wish } from "../../../src/contracts/mention.ts";
import { read, restore, verify } from "../../../src/modules/delivery/proof.ts";
import { Mac, note, pair, text } from "./pair.ts";

const wishOf = (to: Mac, model: string | null, thinking: string | null): Wish => ({ model, thinking, at: to.address });

async function askWithWish(from: Mac, to: Mac, key: string, wish: Wish): Promise<Ask> {
  const base = from.ask(to, key);
  const ask = { ...base.ask, wish, digest: digestOf({ ...base.ask, wish }) };
  const input = { ...base, ask };
  const { plan } = await from.orbit.me.call(send, input, { dry: true });
  await from.press(createComment, { on: { item: note }, comment: commentOf(key), text, names: ask.names });
  await from.press(send, input, plan?.seal);
  return ask;
}

const sentLine = (mac: Mac) => {
  const [row] = [...mac.orbit.me.all(letters)];
  assert.ok(row, "no signed letter was published");
  assert.ok(row.line.length <= 2_000, "a letter must fit the 2,000 characters of its record");
  return row.line;
};

test("a cross-device @ keeps the chosen model and thinking level through the signed route", { tags: ["delivery.send", "delivery.proof", "mention.wish", "agent.request"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  alice.program.current = { ...alice.program.current, thinking: "high" };
  const wish = wishOf(alice, "small-1", "high");
  const ask = await askWithWish(bob, alice, "sending", wish);
  const line = sentLine(bob), decoded = read(line);
  assert.ok(decoded, "the signed letter does not decode");
  assert.equal(decoded.route.model, "small-1");
  assert.equal(decoded.route.thinking, "high");
  await alice.copy(bob);
  const restored = restore(alice.orbit.me, decoded.route);
  assert.ok(restored && restored !== "changed", "the route does not restore to a whole ask");
  assert.equal(restored.digest, ask.digest);
  assert.deepEqual(restored.wish, wish);
  assert.equal(alice.program.runs.length, 1);
  assert.deepEqual(alice.program.runs[0]!.ask.wish, wish);
  assert.equal((await alice.state(ask.request)).state, "answered");
  await bob.copy(alice);
  assert.equal((await bob.state(ask.request)).state, "answered");
});

test("a model or level changed in a signed request is refused by the digest and by the signature", { tags: ["delivery.proof", "delivery.check"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  alice.program.current = { ...alice.program.current, thinking: "high" };
  const ask = await askWithWish(bob, alice, "sending", wishOf(alice, "small-1", "high"));
  const [row] = [...bob.orbit.me.all(letters)];
  assert.ok(row, "no signed letter was published");
  const [path, stored] = [...bob.disk.data].find(([, line]) => line.includes(letters.id))!;
  assert.ok(path, "no stored letter");
  const decoded = read(row.line);
  assert.ok(decoded);
  await alice.copy(bob, line => !line.includes(letters.id));
  assert.equal(restore(alice.orbit.me, { ...decoded.route, model: "big-9" }), "changed");
  assert.equal(restore(alice.orbit.me, { ...decoded.route, thinking: "low" }), "changed");
  assert.equal(restore(alice.orbit.me, { ...decoded.route, model: null }), "changed");
  const forged = { key: row.key, line: row.line.replaceAll('"small-1"', '"big-9"'), signature: row.signature };
  assert.deepEqual(await verify(alice.identity, forged), { letter: null, aside: { why: "broken" } });
  alice.disk.data.set(path, stored.replaceAll("small-1", "big-9"));
  alice.disk.notify();
  await alice.rest();
  assert.equal(alice.program.runs.length, 0, "a letter signed for another model must not run");
  assert.equal((await alice.state(ask.request)).state, "unheard");
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1);
  assert.equal((await alice.state(ask.request)).state, "answered");
});

for (const [model, thinking] of [["big-9", null], [null, "high"], ["small-1", "high"]] as const) test("a device that cannot run the asked model " + model + " and level " + thinking + " refuses instead of choosing its own", { tags: ["delivery.proof", "agent.rules", "mention.wish"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const ask = await askWithWish(bob, alice, "sending", wishOf(alice, model, thinking));
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  assert.equal((await alice.state(ask.request)).state, "refused");
  assert.equal((await alice.state(ask.request)).events.at(-1)?.why, "unavailable");
  await bob.copy(alice);
  assert.equal((await bob.state(ask.request)).events.at(-1)?.why, "unavailable");
});

test("a request without a model or level travels as before and its letter stays within the record", { tags: ["delivery.send", "delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const ask = await askWithWish(bob, alice, "sending", wishOf(alice, null, null));
  const line = sentLine(bob), decoded = read(line);
  assert.ok(decoded, "a letter without model and level must still decode");
  assert.equal("model" in decoded.route, false);
  assert.equal("thinking" in decoded.route, false);
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1);
  assert.deepEqual(alice.program.runs[0]!.ask.wish, wishOf(alice, null, null));
  assert.equal((await alice.state(ask.request)).state, "answered");
});
