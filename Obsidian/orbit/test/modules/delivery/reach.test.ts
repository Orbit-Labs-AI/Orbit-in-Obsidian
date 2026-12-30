import assert from "node:assert/strict";
import { test } from "node:test";
import { createQuestion } from "../../../src/contracts/alphaino.ts";
import { keyEntry, type KeyEntry } from "../../../src/contracts/auth.ts";
import { choose, chooseAccount, createConsent, exchanges, status } from "../../../src/contracts/model.ts";
import type { Net } from "../../../src/contracts/services.ts";
import { sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { switchModule, updateSettings } from "../../../src/kernel/index.ts";
import { receiveRequest, requests, stopRequest } from "../../../src/contracts/agent.ts";
import { below, commentOf, comments, createComment, replyTo } from "../../../src/contracts/comment.ts";
import { allow, evidence, letters, publish, remember, send, stop } from "../../../src/contracts/delivery.ts";
import { triggers, type TriggerCode, type TriggerFound } from "../../../src/contracts/editor.ts";
import { removeDevice, updateAgent } from "../../../src/contracts/identity.ts";
import { asking, digestOf, sendings, TRIGGER, type Asker } from "../../../src/contracts/mention.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import { verify } from "../../../src/modules/delivery/proof.ts";
import { sendFrom } from "../../../src/modules/mention/box.ts";
import { startOn } from "../../../src/modules/comment/window/sending.ts";
import type { Row } from "../../../src/modules/mention/list.ts";
import { inlay, state } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { about } from "../alphaino/harbour.ts";
import { Lab } from "../alphaino/lab.ts";
import { agent, Mac, note, pair, text } from "./pair.ts";

async function foundRows<T>(found: TriggerFound<T>): Promise<readonly T[]> {
  const value = await found;
  if (!("items" in value)) return value;
  if (!(Symbol.asyncIterator in value.more)) return [...value.items, ...await value.more];
  const out = [...value.items];
  for await (const batch of value.more) out.push(...batch);
  return out;
}

test("Bob hears only signed progress; one reply is Alice’s agent’s, in Bob’s shared thread", { tags: ["delivery.send", "delivery.reach", "delivery.proof", "agent.request", "agent.answer-in-note"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const { request } = await bob.send(alice);
  const state = (mac: Mac) => mac.state(request);
  assert.equal((await state(bob)).state, "unheard");
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1);
  const reply = alice.orbit.me.get(comments, commentOf(request + "/reply"));
  assert.equal(reply?.after, commentOf("sending"));
  assert.equal(reply?.$.made.by?.person, alice.person);
  assert.equal(reply?.$.made.by?.agent?.id, agent);
  assert.equal(alice.orbit.me.get(requests, request)?.state, "answered");
  await bob.copy(alice);
  for (const mac of [bob, alice]) {
    const { events } = await state(mac);
    assert.deepEqual(events.map(e => e.state), ["sent", "arrived", "started", "answered"]);
    assert.deepEqual(events.map(e => e.device), [bob.host.id, alice.host.id, alice.host.id, alice.host.id]);
    assert.ok(events.every(e => Date.parse(e.at) === bob.clock.now()));
  }
  await alice.restart(); await bob.restart();
  await alice.copy(bob); await bob.copy(alice);
  assert.equal(alice.program.runs.length, 1);
  assert.equal((await state(bob)).state, "answered");
});

test("a reply and completion in one frame earn a receipt before the next input, on first and remembered approval", { tags: ["delivery.reach", "delivery.proof", "delivery.once"] }, async t => {
  const { alice, bob } = await pair(t);
  const expected: string[] = [];
  for (const name of ["first", "remembered"]) {
    const { request } = await bob.send(alice, name);
    const next = Promise.withResolvers<void>(), frame = alice.clock.frame;
    const write = Promise.withResolvers<void>();
    let held = false;
    alice.disk.hook = async kind => {
      if (kind === "write" && alice.orbit.me.get(requests, request)?.state === "publishing") {
        held = true;
        alice.clock.frame = () => next.promise;
      }
    };
    alice.program.work = async handoff => {
      await write.promise;
      try {
        return await alice.reply(handoff);
      } finally {
        delete alice.disk.hook;
        alice.clock.frame = frame;
        next.resolve();
      }
    };
    await alice.copy(bob);
    if (name === "first") {
      assert.equal((await alice.state(request)).state, "arrived");
      await alice.permit(bob);
    }
    await bob.copy(alice);
    assert.equal((await bob.state(request)).state, "started");
    write.resolve();
    await next.promise;
    await alice.rest();
    assert.equal(held, true);
    assert.equal(alice.orbit.me.get(requests, request)?.state, "answered");
    assert.equal((await alice.state(request)).state, "answered");
    await bob.copy(alice);
    assert.deepEqual((await bob.state(request)).events.map(event => event.state), ["sent", "arrived", "started", "answered"]);
    await alice.copy(bob);
    expected.push(request);
    assert.deepEqual(alice.program.runs.map(run => run.request), expected);
  }
});

test("a damaged file then a whole request before the comment and a second copy start only once", { tags: ["delivery.once", "delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const { request } = await bob.send(alice);
  const file = [...bob.disk.data].find(([,line]) => line.includes(letters.id))!;
  assert.ok(file);
  alice.disk.data.set(file[0], file[1].slice(0, -36));
  alice.disk.notify(); await alice.rest();
  assert.equal(alice.program.runs.length, 0);
  await alice.copy(bob, line => line.includes(letters.id));
  assert.equal((await alice.state(request)).state, "arrived");
  assert.equal(alice.program.runs.length, 0);
  await alice.copy(bob); await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1);
  assert.equal((await alice.state(request)).state, "answered");
});

test("a driver returning the expected reply key cannot earn an answered receipt without the actual agent reply", { tags: ["delivery.proof", "delivery.reach"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  alice.program.work = async handoff => {
    await handoff.publish(async () => commentOf(handoff.request + "/reply"));
    return null;
  };
  const { request } = await bob.send(alice);
  await alice.copy(bob); await bob.copy(alice);
  assert.equal((await bob.state(request)).state, "refused");
  assert.equal((await bob.state(request)).events.at(-1)?.why, "not-placed");
});

test("a signature for a different purpose, an altered address and a forged agent admission give no authority", { tags: ["delivery.proof", "agent.rules"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const { ask, until } = bob.ask(alice);
  await assert.rejects(async () => alice.orbit.me.call(receiveRequest, { ask, until }), { code: "not-trusted" });
  await bob.send(alice);
  const [signed] = [...bob.orbit.me.all(letters)];
  assert.ok(signed);
  assert.equal((await verify(alice.identity, signed)).letter?.state, "sent");
  assert.equal((await verify(alice.identity, await bob.host.sign("identity", signed.line))).letter, null);
  assert.equal((await verify(alice.identity, { ...signed, line: signed.line.replace(alice.address.key, bob.address.key) })).letter, null);
  assert.equal((await verify(alice.identity, await bob.host.sign("delivery", "null"))).letter, null);
  assert.equal((await verify(alice.identity, await bob.host.sign("delivery", signed.line.replace('"sent"', '"answered"')))).letter, null);
  assert.equal(alice.program.runs.length, 0);
});

test("the final receipt arriving before the earlier two never moves back to working", { tags: ["delivery.reach", "delivery.once"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const { request } = await bob.send(alice);
  await alice.copy(bob);
  for (const name of ["answered", "started", "arrived"]) {
    await bob.copy(alice, line => line.includes(letters.id) && line.includes(name));
    assert.equal((await bob.state(request)).state, "answered");
  }
  assert.equal((await bob.state(request)).events.length, 4);
});

test("without Alice’s rule a request waits, then one yes only covers that question", { tags: ["delivery.check", "agent.rules"] }, async t => {
  const { alice, bob } = await pair(t);
  const { request } = await bob.send(alice);
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  assert.equal((await alice.state(request)).state, "arrived");
  await alice.press(allow, { request, agent, key: bob.address.key, allow: true });
  assert.equal((await alice.state(request)).state, "answered");
  const next = await bob.send(alice, "next");
  await alice.copy(bob);
  assert.equal((await alice.state(next.request)).state, "arrived");
  await alice.press(allow, { ...next, agent, key: bob.address.key, allow: false });
  await bob.copy(alice);
  assert.equal((await bob.state(next.request)).events.at(-1)?.why, "declined");
  assert.equal(alice.program.runs.length, 1);
});

test("expiry during sleep is refused on arrival, silence on the sender is never evidence of a start or its absence", { tags: ["delivery.catch-up", "delivery.reach"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const { request } = await bob.send(alice);
  alice.clock.advance(60_001); bob.clock.advance(60_001);
  assert.equal((await bob.state(request)).state, "unheard");
  await alice.copy(bob); await bob.copy(alice);
  assert.equal((await bob.state(request)).events.at(-1)?.why, "expired");
  assert.equal(alice.program.runs.length, 0);
});

test("a copied request cannot wake another vault or another device of Alice", { tags: ["delivery.proof", "delivery.once"] }, async t => {
  const { alice, bob } = await pair(t);
  const other = new Mac("Alice", 3);
  await other.open(); t.after(() => other.orbit.close());
  await other.copy(bob); await other.trust(bob);
  await other.press(updateAgent, { name: "AlphainO", agent, answers: true });
  await other.permit(bob);
  const { request } = await bob.send(alice);
  await other.copy(bob);
  assert.equal(other.program.runs.length, 0);
  assert.equal((await other.state(request)).events.length, 0);
});

test("a stop must name Alice’s device and stands even if the request comes later", { tags: ["delivery.once", "delivery.send", "agent.stop"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const { request } = await bob.send(alice);
  await assert.rejects(bob.press(stop, { request, to: bob.address }), { code: "not-trusted" });
  await bob.press(stop, { request, to: alice.address });
  await alice.copy(bob, line => line.includes("stop-requested"));
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  assert.equal((await alice.state(request)).events.at(-1)?.why, "stopped");
});

for (const withdrawal of ["rule", "removal", "stop"]) test(withdrawal + " withdrawn while running blocks the answer, even if Bob had no start receipt", { tags: ["agent.stop", "agent.rules", "delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  alice.program.work = () => new Promise(() => {});
  const { request } = await bob.send(alice);
  await alice.copy(bob);
  const handoff = alice.program.runs[0]!;
  assert.equal(handoff.signal.aborted, false);
  if (withdrawal === "stop") {
    await bob.press(stop, { request, to: alice.address });
    await alice.copy(bob);
  } else if (withdrawal === "rule") await alice.permit(bob, false);
  else await alice.press(removeDevice, { key: bob.address.key });
  assert.equal(handoff.signal.aborted, true);
  await assert.rejects(handoff.publish(async () => { throw new Error("must not publish"); }), error => ["rule", "over"].includes((error as Error & { code: string }).code));
  assert.equal(alice.orbit.me.get(comments, commentOf(request + "/reply")), undefined);
  assert.equal((await alice.state(request)).state, "refused");
});

test("private note text is not a delivery payload, even for someone Bob trusts", { tags: ["delivery.private"] }, async t => {
  const { alice, bob } = await pair(t), input = bob.ask(alice);
  const secret = "private lab notes: irrelevant";
  const changed = { ...input.ask, about: [{ ...input.ask.about[0], words: secret }] as const };
  await assert.rejects(async () => bob.orbit.me.call(send, { ...input, ask: { ...changed, digest: digestOf(changed) } }, { dry: true }), { code: "rule" });
  await bob.send(alice);
  assert.equal([...bob.disk.data.values()].some(line => line.includes(secret)), false);
  assert.equal([...bob.orbit.me.all(letters)].some(row => row.line.includes(text)), false);
  assert.equal([...bob.disk.data.values()].some(line => line.includes(evidence.id)), false);
});

test("a second verified device of Bob can withdraw, but nobody can withdraw after seeing the start", { tags: ["delivery.send", "agent.stop"] }, async t => {
  const { alice, bob } = await pair(t), tablet = new Mac("Bob on tablet", 3);
  await tablet.open(); t.after(() => tablet.orbit.close());
  await tablet.copy(bob); await tablet.trust(bob, tablet.person); await tablet.trust(alice);
  await alice.copy(tablet); await alice.trust(tablet, bob.person);
  await alice.permit(bob);
  const { request } = await bob.send(alice);
  await tablet.copy(bob);
  await tablet.press(stop, { request, to: alice.address });
  await alice.copy(tablet);
  assert.equal(alice.program.runs.length, 0);
  assert.equal((await alice.state(request)).events.at(-1)?.why, "stopped");
  const next = await bob.send(alice, "again");
  await alice.copy(bob); await bob.copy(alice);
  assert.equal((await bob.state(next.request)).state, "answered");
  await assert.rejects(bob.press(stop, { ...next, to: alice.address }), { code: "over" });
});

test("a phone and its owner's computer have different local IDs but name one another as mine", { tags: ["delivery.send", "delivery.proof"] }, async t => {
  const phone = new Mac("me-phone", 4), computer = new Mac("me-mac", 5);
  for (const mac of [phone, computer]) { mac.kind = "solo"; await mac.open(); t.after(() => mac.orbit.close()); }
  await computer.press(updateAgent, { name: "AlphainO", agent, answers: true });
  await phone.copy(computer); await computer.copy(phone);
  await phone.trust(computer, phone.person); await computer.trust(phone, computer.person);
  await computer.permit(phone);
  const input = { ...phone.ask(phone), to: computer.address };
  const { plan } = await phone.orbit.me.call(send, input, { dry: true });
  await phone.press(createComment, { on: { item: note }, comment: commentOf("sending"), text, names: input.ask.names });
  await phone.press(send, input, plan?.seal);
  await computer.copy(phone); await phone.copy(computer);
  assert.equal(computer.program.runs.length, 1);
  assert.equal((await phone.state(input.ask.request)).state, "answered");
});

for (const withdrawal of ["rule", "removal"]) test(withdrawal + " withdrawn after arrival while the model terms are still being read prevents a start", { tags: ["agent.rules", "delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const { request } = await bob.send(alice);
  const read = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  alice.program.terms = async () => { read.resolve(); await release.promise; return alice.program.current; };
  const incoming = alice.copy(bob);
  await read.promise;
  if (withdrawal === "rule") await alice.orbit.me.call(allow, { key: bob.address.key, agent, allow: false }, { press: alice.orbit.press() });
  else await alice.orbit.me.call(removeDevice, { key: bob.address.key }, { press: alice.orbit.press() });
  release.resolve();
  await incoming;
  assert.equal(alice.program.runs.length, 0);
  assert.equal((await alice.state(request)).state, "refused");
});

test("a withdrawal reaches the owner while the model terms are pending, not after a run has begun", { tags: ["delivery.send", "agent.stop"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const { request } = await bob.send(alice);
  const read = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), heard = Promise.withResolvers<void>();
  alice.program.terms = async () => { read.resolve(); await release.promise; return alice.program.current; };
  const incoming = alice.copy(bob);
  await read.promise;
  await bob.press(stop, { request, to: alice.address });
  const off = alice.orbit.me.live(evidence, {}, rows => { if (rows.some(item => item.letter.state === "stop-requested")) heard.resolve(); });
  const withdrawal = alice.copy(bob);
  await heard.promise;
  off(); release.resolve();
  await Promise.all([incoming, withdrawal]);
  assert.equal(alice.program.runs.length, 0);
  assert.equal((await alice.state(request)).events.at(-1)?.why, "stopped");
});

test("the owner can approve once under the shared comment, while the sender can withdraw only until a start is known", { tags: ["delivery.check", "delivery.reach"] }, async t => {
  const { alice, bob } = await pair(t);
  await bob.send(alice);
  await alice.copy(bob);
  const { host, life, win, errors, dispose, flushFrames } = domHost();
  t.after(dispose);
  const view = async (mac: Mac) => {
    const el = win.document.createElement("div");
    const stay = mac.orbit.stay(mac.orbit.me, life.signal);
    stay.items(below, items => {
      const draw = items.find(item => item.module === "delivery")?.code?.draw;
      if (draw) inlay(draw, el, life, stay, { host, input: { on: commentOf("sending") }, pressed: () => mac.orbit.press() });
    });
    await mac.rest(); await new Promise(resolve => setImmediate(resolve));
    flushFrames();
    return el;
  };
  const owner = await view(alice), sender = await view(bob);
  assert.match(owner.textContent!, /Allow once/);
  assert.match(owner.textContent!, /Bob Mac/);
  assert.match(sender.textContent!, /Nothing heard yet/);
  assert.match(sender.textContent!, /Withdraw/);
  const button = [...owner.querySelectorAll("button")].find(item => item.textContent?.includes("Allow once"));
  button!.click();
  await alice.rest(); await bob.copy(alice);
  await new Promise(resolve => setImmediate(resolve)); flushFrames();
  assert.match(sender.textContent!, /Answered/);
  assert.doesNotMatch(sender.textContent!, /Withdraw/);
  (host.language as ReturnType<typeof state<string>>).value = "zh";
  await new Promise(resolve => setImmediate(resolve)); flushFrames();
  assert.match(sender.textContent!, /已回答/);
  assert.equal(errors.length, 0);
});

test("the comment picker offers Alice’s named Mac and the press covers the displayed payer, device and scope", { tags: ["delivery.send", "mention.choose", "mention.recipients", "mention.ask"] }, async t => {
  const ui = domHost(); t.after(ui.dispose);
  const { alice, bob } = await pair(t, ui);
  await alice.permit(bob);
  const stay = bob.orbit.stay(bob.orbit.me, ui.life.signal);
  let ready: Promise<Asker> | undefined, menu: Promise<TriggerCode<Row>> | undefined;
  stay.items(asking, ([item]) => { if (item) ready ??= item.load(); });
  stay.items(triggers, ([item]) => { if (item) menu ??= item.load() as Promise<TriggerCode<Row>>; });
  await bob.rest();
  const asker = await ready!, list = await menu!;
  await bob.rest();
  const query = { query: "Alice", note: "", where: "short" as const, sends: true, asksAgents: true, inside: [], signal: stay.signal };
  const choices = await foundRows(list.find(query));
  const row = choices.find(item => item.is === "agent" && item.agent.person === alice.person);
  assert.ok(row, "Alice is missing from Bob’s list");
  const name = list.text(row, query)!.trim(), words = name + " please check this table";
  const pick = { text: name, value: list.value!(row)!, id: "first", trigger: TRIGGER, from: 0, to: name.length };
  const write = (terms = asker.terms(), key = "sending") => startOn(stay, note, () => {}, { fileOf: async () => note, bind: field => sendFrom(stay, field, { asker, signal: stay.signal, press: () => ({ terms, press: bob.orbit.press() }), fileOf: async () => note, now: () => bob.clock.now() }) })
    .send(words, { key, picks: [pick], lapsed: [], base: undefined, action: "send", question: "none" });
  assert.ok("failed" in await write(), "nothing leaves before the terms were visible");
  const line = ui.win.document.createElement("div");
  list.strip!([pick], line, () => {}, { text: words, picks: [pick], lapsed: [] });
  const redraw = async () => { await bob.rest(); await new Promise(resolve => setImmediate(resolve)); ui.flushFrames(); };
  await redraw();
  assert.match(line.textContent!, /Alice Mac/);
  assert.match(line.textContent!, /shared discussion/);
  assert.match(line.textContent!, /Alice.*account/);
  const shown = asker.terms();
  assert.equal([...bob.orbit.me.all(letters)].length, 0);
  await alice.press(updateAgent, { agent, name: "Alice’s helper" });
  await bob.copy(alice); await redraw();
  assert.ok("failed" in await write(shown), "a changed agent name cannot be accepted with the earlier terms");
  assert.equal([...bob.orbit.me.all(comments)].length, 0);
  await redraw();
  assert.match(line.textContent!, /Alice’s helper/);
  const sent = write();
  await redraw();
  const press = [...ui.win.document.querySelectorAll("button")].find(item => item.textContent?.includes("Send request"));
  assert.ok(press, ui.win.document.body.textContent + String(ui.errors));
  press.click(); await redraw();
  assert.ok("done" in await sent);
  await bob.rest(); await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1);
  assert.equal(alice.program.runs[0]?.ask.words, words);
  assert.equal([...bob.orbit.me.all(letters)].length, 1);
  assert.equal([...bob.orbit.me.all(sendings)].length, 0);
  assert.deepEqual(ui.errors.map(String), []);
  await bob.copy(alice); await redraw();
  const again = write(asker.terms(), "same-agent");
  await redraw();
  assert.doesNotMatch(ui.win.document.body.textContent!, /Send request/, "the same confirmed device and agent do not ask again");
  assert.ok("done" in await again);
  await bob.rest(); await alice.copy(bob);
  assert.equal(alice.program.runs.length, 2);
  const reasons = await foundRows(list.find({ ...query, asksAgents: false }));
  assert.equal(reasons.some(item => item.is === "agent" && item.place), false, "a reason field has Send but cannot ask an agent");
  const conflict = { ...pick, id: "second", from: name.length + 1, to: name.length * 2 + 1,
    value: JSON.stringify({ ...JSON.parse(pick.value), wish: { model: null, thinking: null, at: bob.address } }) };
  const picks = [pick, conflict], changes: string[] = [];
  const other = ui.win.document.createElement("div");
  ui.win.document.body.append(other);
  list.strip!(picks, other, id => { changes.push(id); }, { text: name + " " + name, picks, lapsed: [] });
  await redraw();
  assert.deepEqual(changes, [], "two different devices must not be silently collapsed into one");
});

async function askOnTask(alice: Mac, bob: Mac) {
  await alice.permit(bob);
  const task = (await bob.press(createTask, { title: "Check table totals" })).tasks[0]!;
  const { thread } = await bob.press(createComment, { on: { item: task }, text: "Check the monthly totals." });
  const input = bob.ask(alice);
  const anchor = { ...input.ask.about[0], on: { to: "item", item: thread } } as const;
  const changed = { ...input.ask, about: [input.ask.about[0], anchor, { ...anchor, on: { to: "item", item: task } }] as const };
  const ask = { ...changed, digest: digestOf(changed) };
  const { plan } = await bob.orbit.me.call(send, { ...input, ask }, { dry: true });
  await bob.press(replyTo, { comment: commentOf("sending"), thread, text, names: ask.names });
  await bob.press(send, { ...input, ask }, plan?.seal);
  return { ask, thread };
}

async function finishTask(alice: Mac, bob: Mac, ask: ReturnType<Mac["ask"]>["ask"]) {
  await alice.copy(bob);
  for (let step = 0; step < 80; step++) {
    const answer = await alice.state(ask.request);
    if (answer.state === "answered" || answer.state === "refused") break;
    alice.clock.advance(10);
    await new Promise(resolve => setImmediate(resolve));
    await alice.rest();
  }
  const result = await alice.state(ask.request);
  return result;
}

test("private instructions reach only the owner's chat, not shared comments or teammate replies", { tags: ["alphaino.instructions", "alphaino.program", "delivery.reach"] }, async t => {
  const marker = "OWNER_ONLY_INSTRUCTIONS";
  const settings = { for: "person", set: { "alphaino.instructions": marker } } as const;
  const local = await new Lab().open();
  t.after(() => local.device.close());
  const begin = t.mock.method(local.answering, "begin");
  await local.soon(local.orbit.me.call(updateSettings, settings));
  const words = "Check my totals.";
  const { turn } = (await local.soon(local.orbit.me.call(createQuestion, { words }))).out;
  const chat = await local.send(local.request({ key: turn, words, about: [about(turn)] }));
  await local.ends(chat);
  const shared = await local.ask();
  await local.ends(shared);
  assert.deepEqual(local.state(shared), ["answered", null]);
  assert.deepEqual(begin.mock.calls.map(call => call.arguments[1]?.hasPrivate), [true, false]);

  const remote = new Lab();
  const { alice, bob } = await pair(t, undefined, remote);
  const reply = t.mock.method(alice.answers, "begin");
  await alice.orbit.me.call(updateSettings, settings);
  const { ask } = await askOnTask(alice, bob);
  assert.equal((await finishTask(alice, bob, ask)).state, "answered");
  assert.equal(reply.mock.calls[0]?.arguments[1]?.hasPrivate, false);
  assert.deepEqual({
    chat: local.door.sent[0]!.event.body.includes(marker),
    shared: local.door.sent[1]!.event.body.includes(marker),
    remote: remote.door.sent[0]!.event.body.includes(marker),
  }, { chat: true, shared: false, remote: false });
});

for (const withdraw of [false, true]) test("the real worker answers a shared task reply unless the owner's rule changes in the last wait: " + withdraw, { tags: ["delivery.proof", "agent.rules", "alphaino.program"] }, async t => {
  const lab = new Lab();
  const { alice, bob } = await pair(t, undefined, lab);
  const { ask, thread } = await askOnTask(alice, bob);
  if (withdraw) lab.door.between = () => alice.orbit.me.call(allow, { agent, key: bob.address.key, allow: false }, { press: alice.orbit.press() });
  const result = await finishTask(alice, bob, ask);
  assert.equal(result.state, withdraw ? "refused" : "answered", JSON.stringify({ events: result.events, worker: lab.heard }));
  assert.ok(lab.door.asked > 0);
  assert.equal(lab.door.sent.length, withdraw ? 0 : 1);
  await bob.copy(alice);
  const answer = bob.orbit.me.get(comments, commentOf(ask.request + "/reply"));
  if (withdraw) assert.equal(answer?.comment, undefined);
  else {
    assert.match(lab.door.sent[0]!.event.body, /Check the monthly totals/);
    assert.equal(answer?.thread, thread);
    assert.equal(answer?.after, commentOf("sending"));
    assert.equal(answer?.$.made.by?.agent?.id, agent);
  }
});

for (const scenario of ["approved", "withdrawn at the wire", "never consented"] as const) test("remote model charge: " + scenario, { tags: ["agent.rules", "delivery.proof", "model.cost-limit"] }, async t => {
  const end = new AbortController(), providers = new StandInProviders(), ring = new Map<string, string>(), lab = new Lab();
  t.after(() => end.abort());
  const web = createFakeNet({ signal: end.signal, handler: async (request, signal) => {
    const reply = await providers.answer(request, signal);
    const answer = providers.answers.at(-1);
    if (answer) { answer.say("Totals agree."); answer.end(); }
    return reply;
  } });
  let changed = false, decided = false, reserved = false;
  const open: Net["open"] = async (input, signal) => {
    const { body } = input;
    if (typeof body !== "function" || scenario !== "withdrawn at the wire" || changed) return web.service.open(input, signal);
    reserved = [...alice.orbit.me.all(exchanges)].length > 0;
    const release = Promise.withResolvers<void>(), frame = alice.clock.frame;
    alice.clock.frame = () => release.promise;
    try {
      await alice.orbit.me.call(allow, { key: bob.address.key, agent, allow: false }, { press: alice.orbit.press() });
      changed = true;
      return await web.service.open({ ...input, body: () => { decided = true; return body(); } }, signal);
    } finally {
      alice.clock.frame = frame;
      release.resolve();
    }
  };
  const { alice, bob } = await pair(t, undefined, lab, {
    signal: end.signal,
    net: Object.assign(Object.create(web.service) as Net, { open }),
    secrets: { get: async name => ring.get(name), set: async (name, value) => { if (value === null) ring.delete(name); else ring.set(name, value); } },
  });
  let ready: Promise<KeyEntry> | undefined;
  const me = alice.orbit.me;
  me.items(keyEntry, ([item]) => { if (item) ready ??= item.load(); });
  await alice.rest();
  const { account } = await (await ready!).connect({ provider: "google", label: "Test", key: sampleKeys.google }, { caller: me, press: alice.orbit.press() });
  const model = "google/gemini-4-neon";
  await alice.press(choose, { model, level: "high" });
  await alice.press(chooseAccount, { account });
  if (scenario !== "never consented") {
    const input = { account, model, notice: (await me.call(status, {})).out.terms!.notice };
    await alice.press(createConsent, input, (await me.call(createConsent, input, { dry: true })).plan!.seal);
  }
  const { ask } = await askOnTask(alice, bob);
  const result = await finishTask(alice, bob, ask);
  const charged = [...me.all(exchanges)].filter(row => row.cost > 0 || !row.counted);
  assert.equal(result.state, scenario === "approved" ? "answered" : "refused", JSON.stringify(result));
  assert.equal(providers.answers.length, scenario === "approved" ? 1 : 0);
  if (scenario === "withdrawn at the wire") {
    assert.equal(reserved && changed && decided, true);
    assert.equal(result.events.at(-1)?.why, "declined");
    await bob.copy(alice);
    assert.equal((await bob.state(ask.request)).events.at(-1)?.why, "declined");
  }
  if (scenario !== "approved") assert.equal(charged.length, 0);
});

test("an interrupted run is not launched again, even if its receipt has not crossed yet", { tags: ["delivery.catch-up", "delivery.once"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  alice.program.work = () => new Promise(() => {});
  const { request } = await bob.send(alice);
  await alice.copy(bob);
  assert.equal((await alice.state(request)).state, "started");
  await alice.restart(); await alice.copy(bob);
  await bob.restart(); await bob.copy(alice);
  assert.equal(alice.program.runs.length, 1);
  assert.equal((await bob.state(request)).events.at(-1)?.why, "interrupted");
});

for (const frameMode of ["immediate", "coalesced"] as const) for (const approval of ["fresh-once", "remembered"] as const) test("final receipt under " + frameMode + " frame with " + approval + " approval keeps owner-only rights, exact destination and resists delayed duplicates", { tags: ["delivery.reach", "delivery.proof", "delivery.once", "delivery.check"] }, async t => {
  const { alice, bob } = await pair(t);
  if (approval === "remembered") await alice.permit(bob);
  const key = frameMode + "-" + approval;
  const { request } = await bob.send(alice, key);
  const next = Promise.withResolvers<void>(), frame = alice.clock.frame, write = Promise.withResolvers<void>();
  let held = false;
  if (frameMode === "coalesced") {
    alice.disk.hook = async kind => {
      if (kind === "write" && alice.orbit.me.get(requests, request)?.state === "publishing") {
        held = true;
        alice.clock.frame = () => next.promise;
      }
    };
    const origOnce = alice.orbit.work.once.bind(alice.orbit.work);
    let slowed = false;
    alice.orbit.work.once = (jobKey, lane, run, also, owner) => {
      if (!slowed && jobKey === "delivery:delivery" && held) {
        slowed = true;
        return origOnce(jobKey, lane, async () => {
          for (let i = 0; i < 8; i++) await Promise.resolve();
          return await run();
        }, also, owner);
      }
      return origOnce(jobKey, lane, run, also, owner);
    };
    alice.program.work = async handoff => {
      await write.promise;
      try { return await alice.reply(handoff); }
      finally {
        delete alice.disk.hook;
        alice.clock.frame = frame;
        next.resolve();
      }
    };
  }
  await alice.copy(bob);
  if (approval === "fresh-once") {
    assert.equal((await alice.state(request)).state, "arrived");
    await alice.press(allow, { request, agent, key: bob.address.key, allow: true });
  }
  if (frameMode === "coalesced") {
    await bob.copy(alice);
    assert.equal((await bob.state(request)).state, "started");
    write.resolve();
    await next.promise;
    await alice.rest();
    assert.equal(held, true);
  }
  assert.equal(alice.orbit.me.get(requests, request)?.state, "answered");
  assert.deepEqual((await alice.state(request)).events.map(event => event.state), ["sent", "arrived", "started", "answered"]);
  await bob.copy(alice);
  assert.deepEqual((await bob.state(request)).events.map(event => event.state), ["sent", "arrived", "started", "answered"]);
  const origin = alice.orbit.me.get(comments, commentOf(key));
  const reply = alice.orbit.me.get(comments, commentOf(request + "/reply"));
  assert.ok(origin && reply);
  assert.equal(reply.after, origin.comment);
  assert.equal(reply.thread, origin.thread);
  assert.equal(reply.$.made.by?.person, alice.person);
  assert.equal(reply.$.made.by?.agent?.id, agent);
  assert.equal(reply.$.made.device, alice.host.id);
  assert.equal([...alice.orbit.me.all(comments)].filter(row => row.after === origin.comment).length, 1);
  assert.equal([...alice.orbit.me.all(letters)].filter(row => row.line.includes(request) && row.line.includes('"answered"')).length, 1);
  assert.equal(alice.program.runs.length, 1);
  const forged = alice.orbit.as({ person: alice.person, agent: { id: agent, session: "run:forged" } }, "agent");
  await assert.rejects(async () => forged.call(remember, { id: "forged-receipt" }), { code: "not-trusted" });
  await assert.rejects(async () => forged.call(publish, { id: "forged-receipt" }), { code: "not-trusted" });
  if (approval === "fresh-once") {
    const follow = await bob.send(alice, key + "-second");
    await alice.copy(bob);
    assert.equal((await alice.state(follow.request)).state, "arrived");
    assert.equal(alice.program.runs.length, 1);
  }
  alice.clock.advance(10_000); bob.clock.advance(10_000);
  await alice.copy(bob, line => line.includes(letters.id));
  await alice.restart(); await bob.restart();
  await alice.copy(bob); await bob.copy(alice);
  assert.equal(alice.program.runs.length, 1);
  assert.equal([...alice.orbit.me.all(comments)].filter(row => row.after === origin.comment).length, 1);
  assert.deepEqual((await bob.state(request)).events.map(event => event.state), ["sent", "arrived", "started", "answered"]);
});

test("a run that fails on Alice's Mac ends in a signed refused receipt on both sides, and Bob can ask again", { tags: ["delivery.reach", "delivery.proof", "delivery.send"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const fail = Promise.withResolvers<void>();
  alice.program.work = async handoff => {
    const draft = alice.answers.begin(handoff);
    draft.say("Nine of ");
    await fail.promise;
    return "unavailable";
  };
  const { request } = await bob.send(alice);
  await alice.copy(bob);
  assert.equal((await alice.state(request)).state, "started");
  fail.resolve();
  await alice.rest();
  await bob.copy(alice);
  assert.equal(alice.orbit.me.get(requests, request)?.state, "failed");
  const aliceSaw = await alice.state(request);
  assert.deepEqual(aliceSaw.events.map(event => event.state), ["sent", "arrived", "started", "refused"]);
  assert.equal(aliceSaw.events.at(-1)?.why, "unavailable");
  await bob.copy(alice);
  const bobSaw = await bob.state(request);
  assert.deepEqual(bobSaw.events.map(event => event.state), ["sent", "arrived", "started", "refused"]);
  assert.equal(bobSaw.events.at(-1)?.why, "unavailable");
  for (const mac of [alice, bob]) {
    const { host, life, win, errors, dispose, flushFrames } = domHost();
    t.after(dispose);
    const el = win.document.createElement("div"), stay = mac.orbit.stay(mac.orbit.me, life.signal);
    stay.items(below, items => {
      const draw = items.find(item => item.module === "delivery")?.code?.draw;
      if (draw) inlay(draw, el, life, stay, { host, input: { on: commentOf("sending") }, pressed: () => mac.orbit.press() });
    });
    await mac.rest(); await new Promise(resolve => setImmediate(resolve)); flushFrames();
    assert.match(el.textContent!, /Couldn’t answer/);
    assert.match(el.textContent!, /The agent couldn’t finish\. Ask again\./);
    assert.doesNotMatch(el.textContent!, /Working/);
    assert.deepEqual(errors.map(String), []);
  }
  alice.program.work = async handoff => alice.reply(handoff);
  const again = await bob.send(alice, "again");
  await alice.copy(bob); await bob.copy(alice);
  assert.equal(alice.program.runs.length, 2);
  assert.equal((await bob.state(again.request)).state, "answered");
});

for (const kind of ["sender-withdraw", "owner-stop"] as const) test("cancellation by " + kind + " settles one refused receipt without a reply or restart on delayed duplicate", { tags: ["delivery.reach", "delivery.once", "agent.stop"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  alice.program.work = () => new Promise(() => {});
  const { request } = await bob.send(alice, kind);
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1);
  assert.equal((await alice.state(request)).state, "started");
  if (kind === "sender-withdraw") {
    await bob.press(stop, { request, to: alice.address });
    await alice.copy(bob);
  } else {
    await bob.copy(alice);
    assert.equal((await bob.state(request)).state, "started");
    await alice.press(stopRequest, { request });
  }
  const expectedWhy = kind === "sender-withdraw" ? "stopped" : "owner-stop";
  assert.equal(alice.program.runs[0]!.signal.aborted, true);
  assert.equal(alice.orbit.me.get(comments, commentOf(request + "/reply")), undefined);
  assert.equal((await alice.state(request)).state, "refused");
  assert.equal((await alice.state(request)).events.at(-1)?.why, expectedWhy);
  await bob.copy(alice);
  assert.equal((await bob.state(request)).state, "refused");
  assert.equal((await bob.state(request)).events.at(-1)?.why, expectedWhy);
  alice.clock.advance(10_000);
  await alice.copy(bob, line => line.includes(letters.id));
  await alice.restart();
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1);
  assert.equal(alice.orbit.me.get(comments, commentOf(request + "/reply")), undefined);
  assert.equal((await alice.state(request)).state, "refused");
  assert.equal((await alice.state(request)).events.at(-1)?.why, expectedWhy);
});

test("the real worker whose model connection breaks after words ends the call with a refused receipt on both sides", { tags: ["delivery.reach", "delivery.proof", "agent.request"] }, async t => {
  const lab = new Lab();
  const { alice, bob } = await pair(t, undefined, lab);
  lab.door.play = sent => { sent.say("Nine of "); sent.no("stream-cut"); };
  const { ask } = await askOnTask(alice, bob);
  const result = await finishTask(alice, bob, ask);
  assert.equal(result.state, "refused");
  assert.equal(result.events.at(-1)?.why, "stream-cut");
  await bob.copy(alice);
  assert.equal((await bob.state(ask.request)).state, "refused");
  assert.equal((await bob.state(ask.request)).events.at(-1)?.why, "stream-cut");
});



test("local account, billing and offline run reasons travel back only as unavailable and never as local-settings copy", { tags: ["delivery.reach", "delivery.private", "delivery.proof"] }, async t => {
  for (const localWhy of ["payment", "key-refused", "account", "denied", "offline", "net-off"] as const) {
    const { alice, bob } = await pair(t);
    await alice.permit(bob);
    alice.program.work = async () => localWhy;
    const { request } = await bob.send(alice, "leak-" + localWhy);
    await alice.copy(bob); await bob.copy(alice);
    assert.equal(alice.orbit.me.get(requests, request)?.why, localWhy);
    assert.equal((await bob.state(request)).state, "refused");
    assert.equal((await bob.state(request)).events.at(-1)?.why, "unavailable", localWhy);
    for (const row of alice.orbit.me.all(letters)) {
      assert.equal(row.line.includes('"' + localWhy + '"'), false, localWhy + " leaked in " + row.line);
    }
    const { host, life, win, errors, dispose, flushFrames } = domHost();
    t.after(dispose);
    const el = win.document.createElement("div"), stay = bob.orbit.stay(bob.orbit.me, life.signal);
    stay.items(below, items => {
      const draw = items.find(item => item.module === "delivery")?.code?.draw;
      if (draw) inlay(draw, el, life, stay, { host, input: { on: commentOf("leak-" + localWhy) }, pressed: () => bob.orbit.press() });
    });
    await bob.rest(); await new Promise(resolve => setImmediate(resolve)); flushFrames();
    assert.match(el.textContent!, /Couldn’t answer/);
    assert.match(el.textContent!, /The agent couldn’t finish\. Ask again\./);
    assert.doesNotMatch(el.textContent!, /account credit|API key|account settings|device is offline|network access|Check your connection/);
    assert.deepEqual(errors.map(String), []);
  }
});

test("a failed run whose model is paid by the colleague reports unavailable rather than payment through the real worker", { tags: ["delivery.reach", "delivery.private", "alphaino.program"] }, async t => {
  const lab = new Lab();
  const { alice, bob } = await pair(t, undefined, lab);
  lab.door.play = sent => sent.no("payment");
  const { ask } = await askOnTask(alice, bob);
  const result = await finishTask(alice, bob, ask);
  assert.equal(result.state, "refused");
  assert.equal(result.events.at(-1)?.why, "unavailable", JSON.stringify(result.events));
  await bob.copy(alice);
  assert.equal((await bob.state(ask.request)).events.at(-1)?.why, "unavailable");
});

test("switching off the agent module on Alice's Mac mid-run signs a refused receipt for Bob and still cleans up", { tags: ["delivery.reach", "delivery.once", "agent.stop"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  alice.program.work = () => new Promise(() => {});
  const { request } = await bob.send(alice);
  await alice.copy(bob); await bob.copy(alice);
  assert.equal((await bob.state(request)).state, "started");
  await alice.press(switchModule, { module: "agent", on: false, for: "device" });
  await alice.rest();
  assert.equal((await alice.state(request)).state, "refused", JSON.stringify(await alice.state(request)));
  await bob.copy(alice);
  const bobSaw = await bob.state(request);
  assert.equal(bobSaw.state, "refused");
  assert.equal(bobSaw.events.at(-1)?.why, "unavailable");
  await alice.press(switchModule, { module: "agent", on: true, for: "device" });
  await alice.rest();
  await bob.copy(alice);
  const afterOn = await bob.state(request);
  assert.equal(afterOn.state, "refused");
  assert.equal(afterOn.events.filter(event => event.state === "refused").length, 1);
  assert.deepEqual(afterOn.events.map(event => event.state), ["sent", "arrived", "started", "refused"]);
});
