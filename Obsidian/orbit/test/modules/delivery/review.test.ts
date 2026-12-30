import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { requests, stopRequest } from "../../../src/contracts/agent.ts";
import { below, commentOf, comments, createComment, deleteComment, threads } from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { allow, send } from "../../../src/contracts/delivery.ts";
import { updateAgent } from "../../../src/contracts/identity.ts";
import { dailyRemote } from "../../../src/contracts/crew.ts";
import { runSteps, toolModule, undoSteps } from "../../../src/contracts/tool.ts";
import { questions, Refusal, settingsParts, updateSettings, type Line } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { remoteWords } from "../../../src/modules/mention/question.ts";
import { inlay, state } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { createHarness, NOTE_BODY } from "../comment/wired.ts";
import { agent, Mac, note, pair, text } from "./pair.ts";

async function progress(t: TestContext, mac: Mac, language: "en" | "zh" = "en", key = "sending") {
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

async function line(t: TestContext, mac: Mac, language: "en" | "zh" = "en") {
  return (await progress(t, mac, language)).textContent!;
}

async function devices(t: TestContext, solo = false) {
  const bob = new Mac("b-raw", 41), alice = new Mac("a-raw", 42);
  bob.name = "MacBook Pro";
  bob.called = "Bob Miller";
  alice.called = solo ? bob.called : "Alice";
  if (solo) bob.kind = alice.kind = "solo";
  for (const mac of [bob, alice]) { await mac.open(); t.after(() => mac.orbit.close()); }
  await alice.press(updateAgent, { name: "Scout", agent, answers: true });
  await bob.copy(alice); await bob.trust(alice, solo ? bob.person : alice.person);
  await alice.copy(bob);
  return { alice, bob };
}

test("two requests wake together: the second waits for the first and is answered without another press", { tags: ["delivery.catch-up", "agent.rules"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const gate = Promise.withResolvers<void>();
  alice.program.work = async handoff => { await gate.promise; return alice.reply(handoff); };
  const first = await bob.send(alice);
  bob.clock.advance(1);
  const next = await bob.send(alice, "second");
  await alice.copy(bob);
  assert.deepEqual(alice.program.runs.map(x => x.request), [first.request]);
  assert.equal((await alice.state(next.request)).state, "arrived");
  gate.resolve(); await alice.rest();
  assert.deepEqual(alice.program.runs.map(x => x.request), [first.request, next.request]);
  assert.equal((await alice.state(next.request)).state, "answered");
});

test("a remembered grant waits at the daily limit instead of refusing the sender at once", { tags: ["agent.limits", "delivery.reach"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  await alice.orbit.me.call(updateSettings, { for: "device", set: { [dailyRemote.id]: 1 } }, { press: alice.orbit.press() });
  const first = await bob.send(alice, "first");
  await alice.copy(bob);
  await alice.copy(bob);
  const second = await bob.send(alice, "second");
  await alice.copy(bob);
  await bob.copy(alice);
  assert.deepEqual(alice.program.runs.map(run => run.request), [first.request]);
  assert.equal((await alice.state(second.request)).state, "arrived");
  assert.equal((await bob.state(second.request)).events.at(-1)?.state, "arrived");
  assert.match((await progress(t, alice, "en", "second")).textContent!, /daily remote request limit \(1\) for today/i);
  assert.match((await progress(t, alice, "zh", "second")).textContent!, /每日异地请求限额（1 个）/);
  assert.equal(alice.orbit.me.get(requests, second.request), undefined);
});

test("an actual account limit still ends the request", { tags: ["delivery.reach"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  alice.program.terms = async () => { throw new Refusal("limit", "monthly limit"); };
  const { request } = await bob.send(alice);
  await alice.copy(bob); await bob.copy(alice);
  assert.equal((await bob.state(request)).events.at(-1)?.why, "limit");
});

test("an unconfirmed device leaves a private explanation under the comment, never a receipt to the sender", { tags: ["delivery.check", "delivery.proof"] }, async t => {
  const { bob, alice } = await devices(t);
  const { request } = await bob.send(alice);
  await alice.copy(bob);
  assert.match(await line(t, alice), /Confirm.*device/);
  assert.equal((await alice.state(request)).aside, "waiting");
  await alice.restart();
  assert.match(await line(t, alice), /Confirm.*device/);
  await bob.copy(alice);
  assert.equal((await bob.state(request)).state, "unheard");
  assert.equal((await bob.state(request)).aside, null);
  await alice.trust(bob);
  assert.equal((await alice.state(request)).aside, null);
  assert.equal((await alice.state(request)).state, "arrived");
});

test("a broken signature is counted in Advanced, never attributed to the author or sent back", { tags: ["delivery.check"] }, async t => {
  const { bob, alice } = await pair(t);
  await alice.permit(bob);
  const sign = bob.host.sign.bind(bob.host);
  bob.host.sign = async (purpose, line) => {
    const signed = await sign(purpose, line);
    return purpose === "delivery" ? { ...signed, signature: "broken" } : signed;
  };
  const { request } = await bob.send(alice);
  await alice.copy(bob);
  const stay = alice.orbit.stay(alice.orbit.me, alice.orbit.me.signal);
  let displayed: readonly Line[] = [];
  stay.items(settingsParts, parts => {
    const part = parts.find(item => item.module === "delivery" && item.data.at === "agents/runs");
    part?.code?.(stay, rows => { displayed = rows; });
  });
  await alice.rest();
  assert.match(JSON.stringify(displayed), /signature/i);
  assert.doesNotMatch(JSON.stringify(displayed), /Bob|table/);
  assert.equal(alice.program.runs.length, 0);
  assert.equal((await alice.state(request)).events.length, 0);
  assert.equal(await line(t, alice), "");
  await bob.copy(alice);
  assert.equal((await bob.state(request)).state, "unheard");
});

test("a local agent can delete its own comment without a question and the person can undo the deletion", { tags: ["agent.rules", "tool.changes", "comment.delete"] }, async t => {
  const h = await createHarness({ extra: modules.filter(({ of }) => of === toolModule) });
  t.after(() => h.dispose());
  const path = "Notes/Harbour.md";
  h.services.files.put(path, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  const { world, device: { orbit } } = h, { me } = orbit;
  await world.finish(orbit.part(toolModule.id).start());
  const { out: { file } } = await world.finish(me.call(ensureFile, { path }));
  const local = orbit.as({ person: me.me, agent: { id: agent } }, "agent");
  const { out: { comment, thread } } = await world.finish(local.call(createComment, {
    on: { item: file }, text: "Tide table",
  }, { key: "post-comment" }));
  const expect = [me.get(comments, comment)!.$.revision, me.get(threads, thread)!.$.revision];
  const { out } = await world.finish(local.call(runSteps, {
    steps: [{ operation: deleteComment.id, input: { comment }, expect }],
  }, { key: "remove-comment" }));
  assert.equal(out.state, "done");
  assert.equal([...me.all(questions)].length, 0);
  assert.ok(!me.get(comments, comment));
  const restored = await world.finish(me.call(undoSteps, { plan: out.plan }, { press: orbit.press() }));
  assert.equal(restored.out.back, 1);
  assert.equal(me.get(comments, comment)?.comment, comment);
});

test("agent permissions distinguish local tool changes from remote replies and decisions only people can make", { tags: ["agent.rules"] }, async t => {
  const { alice } = await pair(t);
  const stay = alice.orbit.stay(alice.orbit.me, alice.orbit.me.signal);
  let lines: readonly Line[] = [];
  stay.items(settingsParts, parts => {
    parts.find(part => part.id === "agent.rules")?.code?.(stay, visible => { lines = visible; });
  });
  await alice.rest();
  const local = lines.find(line => line.kind === "row" && line.id === "agent.only-answers");
  assert.ok(local?.kind === "row");
  assert.match(local.what.en, /tools.*changes that can be undone.*including deletions.*ask.*can’t be undone.*device.*shared.*private/i);
  assert.match(local.what.zh, /工具.*可撤销.*包括可以恢复的删除.*无法撤销.*设备.*私密.*共享.*确认/);
  assert.match(local.what.en, /votes, approvals and conclusions.*people/i);
  assert.match(local.what.zh, /投票、批准和结论.*人/);
  const notice = lines.find(line => line.kind === "row" && line.what.en.includes("AlphainO"));
  assert.ok(notice?.kind === "row");
  assert.match(notice.what.en, /allow.*device.*shared comments.*daily limit.*my account/i);
  assert.match(notice.what.zh, /允许.*设备.*共享评论.*每日上限.*我的账号/);
});

test("taking permission back asks again; only a refusal rule declines a later request without asking", { tags: ["delivery.check", "agent.rules"] }, async t => {
  const { bob, alice } = await pair(t);
  await alice.permit(bob);
  const first = await bob.send(alice);
  await alice.copy(bob);
  assert.equal((await alice.state(first.request)).state, "answered");
  const row = await progress(t, alice);
  const revoke = [...row.querySelectorAll("button")].find(button => button.textContent?.includes("Stop allowing this device"));
  assert.ok(revoke);
  revoke.click();
  await alice.rest();
  await alice.restart();
  const next = await bob.send(alice, "again");
  await alice.copy(bob);
  assert.equal((await alice.state(next.request)).state, "arrived");
  assert.equal(alice.program.runs.length, 1);
  const waiting = await progress(t, alice, "en", "again");
  assert.match(waiting.textContent!, /Your approval is needed/);
  const refuse = [...waiting.querySelectorAll("button")].find(button => button.textContent?.includes("Always decline this device"));
  assert.ok(refuse);
  refuse.click();
  await alice.rest();
  const third = await bob.send(alice, "declined");
  await alice.copy(bob);
  await bob.copy(alice);
  for (const { request } of [next, third]) assert.equal((await bob.state(request)).events.at(-1)?.why, "declined");
  assert.equal((await alice.state(third.request)).state, "refused");
  const blocked = await progress(t, alice, "en", "declined");
  const clear = [...blocked.querySelectorAll("button")].find(button => button.textContent?.includes("Ask me again"));
  assert.ok(clear);
  clear.click();
  await alice.rest();
  await alice.restart();
  const later = await bob.send(alice, "ask-again");
  await alice.copy(bob);
  assert.equal((await alice.state(later.request)).state, "arrived");
  assert.match((await progress(t, alice, "en", "ask-again")).textContent!, /Your approval is needed/);
  assert.equal(alice.program.runs.length, 1);
  await alice.permit(bob);
  await alice.copy(bob);
  assert.equal((await alice.state(third.request)).state, "refused");
});

test("before Alice spends her account she sees Bob's name and his device, not an ID", { tags: ["delivery.check"] }, async t => {
  const { bob, alice } = await devices(t);
  await alice.trust(bob); await bob.send(alice); await alice.copy(bob);
  const prompt = await line(t, alice);
  assert.match(prompt, /Bob Miller.*MacBook Pro/);
  assert.doesNotMatch(prompt, /b-raw/);
  await alice.permit(bob);
  assert.match(await line(t, alice), /Bob Miller.*MacBook Pro.*Stop allowing/);
});

test("on my own phone the computer never pays and declining does not involve another person", { tags: ["delivery.send", "delivery.reach"] }, async t => {
  const { bob, alice } = await devices(t, true);
  await alice.trust(bob, alice.person);
  const input = { ...bob.ask(bob), to: alice.address };
  const { out, plan } = await bob.orbit.me.call(send, input, { dry: true });
  assert.match(remoteWords({ remote: out })[1], /your model account/);
  assert.match(remoteWords({ remote: out })[0], /你的模型账号/);
  await bob.press(createComment, { on: { item: note }, comment: commentOf("sending"), text, names: input.ask.names });
  await bob.press(send, input, plan?.seal);
  await alice.copy(bob); await bob.copy(alice);
  assert.match(await line(t, bob, "zh"), /你的另一台设备已收到/);
  await alice.press(allow, { request: input.ask.request, key: bob.address.key, agent, allow: false });
  await bob.copy(alice);
  assert.match(await line(t, bob), /You declined/);
  assert.doesNotMatch(await line(t, bob, "zh"), /对方/);
});

test("an owner stopping work is not the sender taking it back", { tags: ["delivery.reach", "agent.stop"] }, async t => {
  const { bob, alice } = await pair(t);
  await alice.permit(bob); alice.program.work = () => new Promise(() => {});
  const { request } = await bob.send(alice);
  await alice.copy(bob); await alice.press(stopRequest, { request }); await bob.copy(alice);
  assert.equal((await bob.state(request)).events.at(-1)?.why, "owner-stop");
});
