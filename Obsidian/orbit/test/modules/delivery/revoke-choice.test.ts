import assert from "node:assert/strict";
import { test } from "node:test";
import { commentOf, createComment, threads } from "../../../src/contracts/comment.ts";
import { allow, letters, send } from "../../../src/contracts/delivery.ts";
import { updateAgent } from "../../../src/contracts/identity.ts";
import { digestOf } from "../../../src/contracts/mention.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { agent, Mac, pair, text } from "./pair.ts";

const clear = (owner: Mac, sender: Mac) => owner.press(allow, { key: sender.address.key, agent, allow: null });
const runs = (mac: Mac) => mac.program.runs.map(run => run.request);

test("clearing a working standing yes asks again; approving the next request once does not renew it", { tags: ["delivery.check", "agent.rules"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const first = await bob.send(alice, "before");
  await alice.copy(bob);
  assert.equal((await alice.state(first.request)).state, "answered");
  await clear(alice, bob);
  const waiting = await bob.send(alice, "waiting");
  await alice.copy(bob);
  assert.equal((await alice.state(waiting.request)).state, "arrived");
  assert.deepEqual(runs(alice), [first.request]);
  await alice.press(allow, { ...waiting, key: bob.address.key, agent, allow: true });
  const next = await bob.send(alice, "next");
  await alice.copy(bob);
  assert.equal((await alice.state(next.request)).state, "arrived");
  assert.deepEqual(runs(alice), [first.request, waiting.request]);
});

test("an offline request delivered before its comment cannot revive a cleared yes on reopening", { tags: ["delivery.check", "delivery.once"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  await bob.copy(alice);
  await clear(alice, bob);
  const { request } = await bob.send(alice, "offline");
  await alice.restart();
  await alice.copy(bob, line => line.includes(letters.id));
  assert.equal((await alice.state(request)).state, "arrived");
  await alice.restart();
  await alice.copy(bob);
  await alice.copy(bob);
  assert.equal((await alice.state(request)).state, "arrived");
  assert.deepEqual(runs(alice), []);
  await alice.press(allow, { request, key: bob.address.key, agent, allow: true });
  assert.deepEqual(runs(alice), [request]);
});

test("clearing one of Bob's devices leaves his other device denied, even after reopening", { tags: ["delivery.check", "delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t), tablet = new Mac("Bob", 3);
  await tablet.open();
  t.after(() => tablet.orbit.close());
  await tablet.copy(bob);
  await tablet.trust(alice);
  await alice.copy(tablet);
  await alice.trust(tablet);
  await alice.permit(tablet, false);
  await alice.permit(bob);
  await clear(alice, bob);
  await alice.restart();
  const denied = await tablet.send(alice, "tablet");
  await alice.copy(tablet);
  const waiting = await bob.send(alice, "mac");
  await alice.copy(bob);
  assert.equal((await alice.state(denied.request)).state, "refused");
  assert.equal((await alice.state(waiting.request)).state, "arrived");
  await assert.rejects(alice.press(allow, { ...waiting, key: tablet.address.key, agent, allow: true }), Refusal);
  assert.deepEqual(runs(alice), []);
});

test("a refused request is final when a later standing yes and duplicate deliveries meet after reopening", { tags: ["delivery.once", "delivery.check"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  await clear(alice, bob);
  const old = await bob.send(alice, "declined");
  await alice.copy(bob);
  await alice.press(allow, { ...old, key: bob.address.key, agent, allow: false });
  assert.equal((await alice.state(old.request)).state, "refused");
  await bob.copy(alice);
  await alice.restart();
  await alice.permit(bob);
  const fresh = await bob.send(alice, "fresh");
  await alice.copy(bob, line => !line.includes(letters.id));
  await alice.copy(bob);
  await alice.copy(bob);
  assert.equal((await alice.state(old.request)).state, "refused");
  assert.equal((await alice.state(fresh.request)).state, "answered");
  assert.deepEqual(runs(alice), [fresh.request]);
});

test("a request-specific clear is refused and cannot turn a standing no into a question", { tags: ["delivery.check"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob, false);
  const old = await bob.send(alice, "first");
  await alice.copy(bob);
  const invalid = { ...old, agent, key: bob.address.key, allow: null };
  await assert.rejects(alice.press(allow, invalid), Refusal);
  await alice.restart();
  const next = await bob.send(alice, "second");
  await alice.copy(bob);
  for (const { request } of [old, next]) assert.equal((await alice.state(request)).state, "refused");
  assert.deepEqual(runs(alice), []);
});

test("neither the sender nor another Mac of the same owner can answer for the Mac that cleared its yes", { tags: ["delivery.proof", "delivery.check"] }, async t => {
  const { alice, bob } = await pair(t), other = new Mac("Alice", 7);
  await other.open();
  t.after(() => other.orbit.close());
  await other.copy(bob);
  await other.trust(bob);
  await other.press(updateAgent, { name: "AlphainO", agent, answers: true });
  await other.permit(bob);
  await alice.permit(bob);
  await clear(alice, bob);
  const pending = await bob.send(alice);
  await other.copy(bob);
  await alice.copy(bob);
  await assert.rejects(other.press(allow, { ...pending, key: bob.address.key, agent, allow: true }), Refusal);
  await assert.rejects(bob.press(allow, { ...pending, key: alice.address.key, agent, allow: true }), Refusal);
  assert.equal((await alice.state(pending.request)).state, "arrived");
  assert.deepEqual([runs(alice), runs(other)], [[], []]);
});

test("even a standing yes cannot send a private discussion to another device", { tags: ["delivery.private", "delivery.check"] }, async t => {
  const { alice, bob } = await pair(t), file = "file:diary";
  let notified = false;
  Object.assign(bob.orbit.host, { privacy: { tell() { notified = true; } } });
  await alice.permit(bob);
  const input = bob.ask(alice);
  const first = input.ask.about[0];
  const changed = { ...input.ask, about: [first, { ...first, on: { to: "file", file } }] as const };
  const ask = { ...changed, digest: digestOf(changed) };
  const { thread } = await bob.press(createComment, { on: { item: file }, comment: commentOf("sending"), text, names: ask.names });
  assert.ok(notified);
  assert.equal(bob.orbit.me.get(threads, thread)?.$.private, true);
  const { plan } = await bob.orbit.me.call(send, { ...input, ask }, { dry: true });
  await bob.press(send, { ...input, ask }, plan?.seal);
  await bob.restart();
  await alice.copy(bob);
  assert.equal([...bob.orbit.me.all(letters)].length, 0);
  assert.ok(!alice.orbit.me.get(threads, thread));
  assert.equal((await alice.state(ask.request)).events.length, 0);
  assert.deepEqual(runs(alice), []);
});
