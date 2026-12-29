import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { requests } from "../../../src/contracts/agent.ts";
import { below, commentOf } from "../../../src/contracts/comment.ts";
import { dailyRemote } from "../../../src/contracts/crew.ts";
import { choices } from "../../../src/contracts/delivery.ts";
import { removeDevice, updateAgent } from "../../../src/contracts/identity.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { inlay, state } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { agent, Mac, pair } from "./pair.ts";

async function progress(t: TestContext, mac: Mac, language: "en" | "zh", key: string) {
  const { host, win, life, flushFrames, dispose, errors } = domHost();
  t.after(dispose);
  (host.language as ReturnType<typeof state<string>>).value = language;
  const el = win.document.createElement("div"), stay = mac.orbit.stay(mac.orbit.me, life.signal);
  stay.items(below, items => {
    const draw = items.find(item => item.module === "delivery")?.code?.draw;
    if (draw) inlay(draw, el, life, stay, { host, input: { on: commentOf(key) }, pressed: () => mac.orbit.press() });
  });
  await mac.rest(); await new Promise(resolve => setImmediate(resolve)); flushFrames();
  assert.deepEqual(errors.map(String), []);
  return el;
}

async function capped(alice: Mac, limit: number) {
  await alice.orbit.me.call(updateSettings, { for: "device", set: { [dailyRemote.id]: limit } }, { press: alice.orbit.press() });
  await alice.rest();
}

const labels = (el: HTMLElement) => [...el.querySelectorAll("button")].map(button => button.textContent ?? "");

test("at the daily limit a request waits for one ask even when the device rule allows the peer", { tags: ["agent.limits", "delivery.check", "delivery.reach"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  assert.equal([...alice.orbit.me.all(choices)].some(row => row.allow === true), true);
  await capped(alice, 1);
  const first = await bob.send(alice, "first");
  await alice.copy(bob);
  await alice.copy(bob);
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request]);
  const second = await bob.send(alice, "second");
  await alice.copy(bob);
  await bob.copy(alice);
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request]);
  assert.equal((await alice.state(second.request)).state, "arrived");
  assert.equal((await bob.state(second.request)).events.at(-1)?.state, "arrived");
  const english = await progress(t, alice, "en", "second");
  assert.match(english.textContent!, /daily remote request limit \(1\) for today/i);
  assert.ok(labels(english).some(label => label.includes("Allow once")));
  assert.ok(labels(english).some(label => label.includes("Decline")));
  const chinese = await progress(t, alice, "zh", "second");
  assert.match(chinese.textContent!, /每日异地请求上限（1 个）/);
  assert.ok(labels(chinese).some(label => label.includes("仅允许这一次")));
  assert.ok(labels(chinese).some(label => label.includes("拒绝")));
});

test("allowing the daily-limit ask once admits only that request and the next one still asks", { tags: ["agent.limits", "delivery.check", "agent.rules"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  await capped(alice, 1);
  const first = await bob.send(alice, "first");
  await alice.copy(bob);
  await alice.copy(bob);
  const second = await bob.send(alice, "second");
  await alice.copy(bob);
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request]);
  const view = await progress(t, alice, "en", "second");
  const once = [...view.querySelectorAll("button")].find(button => button.textContent?.includes("Allow once"));
  assert.ok(once);
  once.click();
  await alice.rest(); await alice.rest();
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request, second.request]);
  assert.equal((await alice.state(second.request)).state, "answered");
  await bob.copy(alice);
  assert.equal((await bob.state(second.request)).state, "answered");
  const third = await bob.send(alice, "third");
  await alice.copy(bob);
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request, second.request]);
  assert.equal((await alice.state(third.request)).state, "arrived");
  const again = await progress(t, alice, "en", "third");
  assert.match(again.textContent!, /daily remote request limit \(1\) for today/i);
  assert.ok(labels(again).some(label => label.includes("Allow once")));
});

test("declining the daily-limit ask records a signed refusal and never runs the request", { tags: ["agent.limits", "delivery.check", "delivery.reach"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  await capped(alice, 1);
  const first = await bob.send(alice, "first");
  await alice.copy(bob);
  await alice.copy(bob);
  const second = await bob.send(alice, "second");
  await alice.copy(bob);
  assert.equal((await alice.state(second.request)).state, "arrived");
  const view = await progress(t, alice, "en", "second");
  const decline = [...view.querySelectorAll("button")].find(button => button.textContent?.includes("Decline"));
  assert.ok(decline);
  decline.click();
  await alice.rest(); await alice.rest();
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request]);
  assert.equal(alice.orbit.me.get(requests, second.request), undefined);
  await bob.copy(alice);
  const receipt = await bob.state(second.request);
  assert.equal(receipt.state, "refused");
  assert.equal(receipt.events.at(-1)?.why, "declined");
});

test("expired, off and removed devices end without a run when the daily limit is reached", { tags: ["agent.limits", "delivery.check", "delivery.reach"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  await capped(alice, 1);
  const first = await bob.send(alice, "first");
  await alice.copy(bob);
  await alice.copy(bob);
  const expired = await bob.send(alice, "expired");
  await alice.copy(bob);
  assert.equal((await alice.state(expired.request)).state, "arrived");
  alice.clock.advance(60_001);
  bob.clock.advance(60_001);
  await alice.rest(); await alice.rest();
  assert.equal((await alice.state(expired.request)).state, "refused");
  assert.equal((await alice.state(expired.request)).events.at(-1)?.why, "expired");
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request]);
  const expiredView = await progress(t, alice, "en", "expired");
  assert.equal(labels(expiredView).some(label => label.includes("Allow once")), false);
  await alice.press(updateAgent, { agent, answers: false });
  const off = await bob.send(alice, "off");
  await alice.copy(bob);
  assert.equal((await alice.state(off.request)).state, "refused");
  assert.equal((await alice.state(off.request)).events.at(-1)?.why, "off");
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request]);
  await alice.press(updateAgent, { agent, answers: true });
  await alice.press(removeDevice, { key: bob.address.key });
  const gone = await bob.send(alice, "gone");
  await alice.copy(bob);
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request]);
  assert.ok(["waiting", "untrusted"].includes((await alice.state(gone.request)).aside ?? ""));
  assert.equal((await bob.state(gone.request)).state, "unheard");
  const goneView = await progress(t, alice, "en", "gone");
  assert.equal(labels(goneView).some(label => label.includes("Allow once")), false);
});

test("an unconfirmed device at the daily limit is left aside and never runs or asks to allow it", { tags: ["agent.limits", "delivery.check"] }, async t => {
  const bob = new Mac("Bob", 1), alice = new Mac("Alice", 2);
  for (const mac of [bob, alice]) { await mac.open(); t.after(() => mac.orbit.close()); }
  await alice.press(updateAgent, { name: "AlphainO", agent, answers: true });
  await bob.copy(alice); await bob.trust(alice);
  await capped(alice, 0);
  const { request } = await bob.send(alice);
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  assert.equal((await alice.state(request)).aside, "waiting");
  assert.equal((await bob.state(request)).state, "unheard");
  const view = await progress(t, alice, "en", "sending");
  assert.match(view.textContent!, /unconfirmed device is waiting/i);
  assert.equal(labels(view).some(label => label.includes("Allow once")), false);
});
