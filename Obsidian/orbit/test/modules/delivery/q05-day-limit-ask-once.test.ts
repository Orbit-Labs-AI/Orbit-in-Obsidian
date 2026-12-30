import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { requests } from "../../../src/contracts/agent.ts";
import { below, commentOf, createComment } from "../../../src/contracts/comment.ts";
import { dailyRemote } from "../../../src/contracts/crew.ts";
import { allow, choices, send } from "../../../src/contracts/delivery.ts";
import { removeDevice, updateAgent } from "../../../src/contracts/identity.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { inlay, state } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { agent, Mac, note, pair, text } from "./pair.ts";

async function mounted(t: TestContext, mac: Mac, language: "en" | "zh", key: string) {
  const { host, win, life, flushFrames, dispose, errors } = domHost();
  t.after(dispose);
  (host.language as ReturnType<typeof state<string>>).value = language;
  const el = win.document.createElement("div"), stay = mac.orbit.stay(mac.orbit.me, life.signal);
  stay.items(below, items => {
    const draw = items.find(item => item.module === "delivery")?.code?.draw;
    if (draw) inlay(draw, el, life, stay, { host, input: { on: commentOf(key) }, pressed: () => mac.orbit.press() });
  });
  const flush = async () => {
    await mac.rest(); await new Promise(resolve => setImmediate(resolve)); flushFrames();
    assert.deepEqual(errors.map(String), []);
  };
  await flush();
  return { el, flush };
}

async function progress(t: TestContext, mac: Mac, language: "en" | "zh", key: string) {
  return (await mounted(t, mac, language, key)).el;
}

async function longSend(bob: Mac, alice: Mac, key: string, until: number) {
  const input = { ...bob.ask(alice, key), until: new Date(until).toISOString() };
  const { plan } = await bob.orbit.me.call(send, input, { dry: true });
  await bob.press(createComment, { on: { item: note }, comment: commentOf(key), text, names: input.ask.names });
  await bob.press(send, input, plan?.seal);
  return { request: input.ask.request };
}

async function capped(alice: Mac, limit: number) {
  await alice.orbit.me.call(updateSettings, { for: "device", set: { [dailyRemote.id]: limit } }, { press: alice.orbit.press() });
  await alice.rest();
}

const labels = (el: HTMLElement) => [...el.querySelectorAll("button")].map(button => button.textContent ?? "");

test("zero daily remote requests means each request needs approval, not that every request is refused", { tags: ["agent.limits"] }, () => {
  assert.match(dailyRemote.what.en, /0.*each request.*approval/i);
  assert.match(dailyRemote.what.zh, /0.*每.*请求.*你.*确认/);
  assert.match(dailyRemote.says.some!.en, /automatically/);
  assert.match(dailyRemote.says.some!.zh, /自动/);
  assert.match(dailyRemote.says.none!.en, /approval.*each request/);
  assert.match(dailyRemote.says.none!.zh, /每条.*确认/);
});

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
  assert.match(chinese.textContent!, /每日异地请求限额（1 个）/);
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

test("an open comment switches to the daily-limit ask when another request reaches the cap", { tags: ["agent.limits", "delivery.check"] }, async t => {
  const { alice, bob } = await pair(t);
  await capped(alice, 1);
  const view = await mounted(t, alice, "en", "second");
  const second = await longSend(bob, alice, "second", alice.clock.now() + 86_400_000);
  await alice.copy(bob);
  await view.flush();
  assert.equal((await alice.state(second.request)).state, "arrived");
  assert.match(view.el.textContent!, /Your approval is needed/);
  assert.ok(labels(view.el).some(label => label.includes("Always allow this device")));
  const first = await bob.send(alice, "first");
  await alice.copy(bob);
  await alice.press(allow, { request: first.request, key: bob.address.key, agent, allow: true });
  await alice.rest(); await alice.rest();
  await view.flush();
  assert.equal((await alice.state(first.request)).state, "answered");
  assert.equal((await alice.state(second.request)).state, "arrived");
  assert.match(view.el.textContent!, /daily remote request limit \(1\) for today/i);
  assert.ok(labels(view.el).some(label => label.includes("Allow once")));
  assert.equal(labels(view.el).some(label => label.includes("Always allow this device")), false);
});

test("raising the daily limit updates an open comment without any new request", { tags: ["agent.limits", "delivery.check"] }, async t => {
  const { alice, bob } = await pair(t);
  await capped(alice, 1);
  const first = await bob.send(alice, "first");
  await alice.copy(bob);
  await alice.press(allow, { request: first.request, key: bob.address.key, agent, allow: true });
  await alice.rest(); await alice.rest();
  assert.equal((await alice.state(first.request)).state, "answered");
  const second = await longSend(bob, alice, "second", alice.clock.now() + 86_400_000);
  await alice.copy(bob);
  const view = await mounted(t, alice, "en", "second");
  await view.flush();
  assert.equal((await alice.state(second.request)).state, "arrived");
  assert.match(view.el.textContent!, /daily remote request limit \(1\) for today/i);
  await alice.orbit.me.call(updateSettings, { for: "device", set: { [dailyRemote.id]: 5 } }, { press: alice.orbit.press() });
  await alice.rest(); await alice.rest();
  await view.flush();
  assert.equal((await alice.state(second.request)).state, "arrived");
  assert.doesNotMatch(view.el.textContent!, /daily remote request limit/i);
  assert.ok(labels(view.el).some(label => label.includes("Always allow this device")));
});

test("raising the daily limit wakes a request paused under the standing rule", { tags: ["agent.limits", "delivery.check", "delivery.reach"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  await capped(alice, 1);
  const first = await bob.send(alice, "first");
  await alice.copy(bob);
  await alice.copy(bob);
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request]);
  const second = await bob.send(alice, "second");
  await alice.copy(bob);
  const view = await mounted(t, alice, "en", "second");
  await view.flush();
  assert.equal((await alice.state(second.request)).state, "arrived");
  assert.match(view.el.textContent!, /daily remote request limit \(1\) for today/i);
  await alice.orbit.me.call(updateSettings, { for: "device", set: { [dailyRemote.id]: 5 } }, { press: alice.orbit.press() });
  await alice.rest(); await alice.rest();
  await view.flush();
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request, second.request]);
  assert.equal((await alice.state(second.request)).state, "answered");
  assert.doesNotMatch(view.el.textContent!, /daily remote request limit/i);
});

test("across midnight the daily-limit ask uses today's cap and keeps Allow once visible", { tags: ["agent.limits", "delivery.check"] }, async t => {
  const { alice, bob } = await pair(t);
  await capped(alice, 1);
  const start = alice.clock.now();
  const waiting = await longSend(bob, alice, "midnight", start + 2 * 86_400_000);
  await alice.copy(bob);
  assert.equal((await alice.state(waiting.request)).state, "arrived");
  alice.clock.advance(86_400_000);
  bob.clock.advance(86_400_000);
  await alice.rest();
  const today = await bob.send(alice, "today");
  await alice.copy(bob);
  await alice.press(allow, { request: today.request, key: bob.address.key, agent, allow: true });
  await alice.rest(); await alice.rest();
  assert.equal((await alice.state(today.request)).state, "answered");
  await alice.press(allow, { key: bob.address.key, agent, allow: true });
  await alice.rest(); await alice.rest();
  assert.equal((await alice.state(waiting.request)).state, "arrived");
  assert.deepEqual(alice.program.runs.map(run => run.request), [today.request]);
  const view = await progress(t, alice, "en", "midnight");
  assert.match(view.textContent!, /daily remote request limit \(1\) for today/i);
  assert.ok(labels(view).some(label => label.includes("Allow once")));
  assert.ok(labels(view).some(label => label.includes("Decline")));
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
