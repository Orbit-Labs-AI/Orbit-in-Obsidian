import assert from "node:assert/strict";
import { test } from "node:test";
import { commentOf, createComment } from "../../../src/contracts/comment.ts";
import { letters, send } from "../../../src/contracts/delivery.ts";
import { digestOf, type Ask, type Wish } from "../../../src/contracts/mention.ts";
import { fits, read, restore, verify } from "../../../src/modules/delivery/proof.ts";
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

const letterLine = (mac: Mac, request: string) => {
  const row = [...mac.orbit.me.all(letters)].find(item => item.line.includes(request));
  assert.ok(row, "no signed letter was published for " + request);
  return row.line;
};

test("the longest escaped model and level are sent and answered, and the next request is not held up", { tags: ["delivery.send", "delivery.proof", "mention.wish"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const model = '"\\\u0001'.repeat(400).slice(0, 400), thinking = "\u0002".repeat(80);
  const ask = await askWithWish(bob, alice, "long", wishOf(alice, model, thinking));
  const line = letterLine(bob, ask.request);
  assert.ok(line.length > 2_000, "this letter is longer than the record used to keep: " + line.length);
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  assert.equal((await alice.state(ask.request)).state, "refused");
  await bob.copy(alice);
  assert.equal((await bob.state(ask.request)).events.at(-1)?.why, "unavailable");
  const later = await askWithWish(bob, alice, "later", wishOf(alice, null, null));
  await alice.copy(bob); await bob.copy(alice);
  assert.equal((await bob.state(later.request)).state, "answered");
  assert.equal(alice.program.runs.length, 1);
});

test("the receipt of a request that fills the old record crosses, and after a restart nothing stays unheard", { tags: ["delivery.send", "delivery.proof", "delivery.reach"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const plain = await askWithWish(bob, alice, "plain", wishOf(alice, null, null));
  await alice.copy(bob); await bob.copy(alice);
  assert.equal((await bob.state(plain.request)).state, "answered");
  const base = letterLine(bob, plain.request).length;
  const model = "\u0001".repeat(Math.floor((1_999 - base - 11) / 6));
  assert.ok(model.length > 0 && model.length <= 400, "the model must stay within its 400 characters: " + model.length);
  const ask = await askWithWish(bob, alice, "long", wishOf(alice, model, null));
  const sent = letterLine(bob, ask.request).length;
  assert.ok(sent <= 2_000, "the request itself must fit the record it used to have: " + sent);
  await alice.copy(bob);
  await bob.copy(alice);
  assert.equal((await bob.state(ask.request)).state, "refused");
  assert.equal((await bob.state(ask.request)).events.at(-1)?.why, "unavailable");
  await alice.restart(); await bob.restart();
  await alice.copy(bob); await bob.copy(alice);
  const later = await askWithWish(bob, alice, "later", wishOf(alice, null, null));
  await alice.copy(bob); await bob.copy(alice);
  assert.equal((await bob.state(later.request)).state, "answered");
  assert.equal((await bob.state(later.request)).events.map(event => event.state).join(","), "sent,arrived,started,answered");
});

test("a letter may be published only while its signed line fits its record", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  const ask = await askWithWish(bob, alice, "sending", wishOf(alice, "small-1", null));
  const letter = read(letterLine(bob, ask.request));
  assert.ok(letter);
  assert.equal(fits(letter), true);
  assert.equal(fits({ ...letter, route: { ...letter.route, model: "x".repeat(11_000) } }), false);
});
