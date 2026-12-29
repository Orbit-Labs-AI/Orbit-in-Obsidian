import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { agentModule, BUILT_IN, drivers, receiveRequest, requests, type Handoff, type Why } from "../../../src/contracts/agent.ts";
import { answering, type Answering } from "../../../src/contracts/answer.ts";
import { below, commentModule, commentOf, comments, createComment, replyTo } from "../../../src/contracts/comment.ts";
import { allow, evidence, letters, send, status, stop } from "../../../src/contracts/delivery.ts";
import { triggers, type TriggerCode } from "../../../src/contracts/editor.ts";
import { getIdentity, identityModule, identityReads, identitySeed, thisDevice, trustDevice, unlinkRecords, updateAgent, type IdentityReads, type ThisDevice } from "../../../src/contracts/identity.ts";
import { asking, asks, digestOf, mentionModule, sendings, TRIGGER, type Asker, type RequestKey } from "../../../src/contracts/mention.ts";
import { workers } from "../../../src/contracts/services.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import { contract, give, implement, offer, Orbit, type Module, type Operation } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { verify } from "../../../src/modules/delivery/proof.ts";
import { startOn } from "../../../src/modules/comment/window/sending.ts";
import type { Row } from "../../../src/modules/mention/list.ts";
import { device } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";
import { inlay, screens, state, type Screens } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Program } from "../agent/bench.ts";
import { Lab } from "../alphaino/lab.ts";

const agent = BUILT_IN;
const text = "@Alice/AlphainO please check this table", note = "file:table";
const delivery = modules.find(({ of }) => of.id === "delivery");

class Mac {
  readonly disk = new Disk();
  readonly local = new Disk();
  readonly clock = new Time();
  readonly secrets = projection();
  readonly program = new Program();
  readonly person: string;
  readonly random: ReturnType<typeof random>;
  orbit!: Orbit;
  host!: ThisDevice;
  answers!: Answering;
  identity!: IdentityReads;
  ui?: ReturnType<typeof domHost>;
  worker?: Lab;
  tasks = false;
  kind: "team" | "solo" = "team";
  constructor(name: string, seed: number) {
    this.person = name;
    this.random = random(seed);
    this.program.work = async handoff => this.reply(handoff);
  }
  async reply(handoff: Handoff): Promise<Why | null> {
    const draft = this.answers.begin(handoff);
    draft.say("The totals agree.");
    return draft.finish();
  }
  get address() { return { device: this.host.id, key: this.host.key! }; }
  async open() {
    this.host = await device(this.secrets, async () => { throw new Error("unexpected renewal"); });
    const of = contract({ id: "sample", gives: [give(drivers, { id: "sample.driver", feature: "agent.request", data: { agent } })] });
    const sample: Module = { of, load: async () => ({ default: implement(of, () => ({ gives: { "sample.driver": this.program } })) }) };
    const front: Screens | undefined = this.ui && {
      host: this.ui.host, here: this.ui.ground, note: state(null), lines: () => [],
      stay: signal => this.orbit.stay(this.orbit.me, signal), pressed: () => this.orbit.press(),
      open: async () => { throw new Error("unexpected window"); },
    };
    this.orbit = await Orbit.open({
      disk: this.disk, local: this.local, clock: this.clock, device: { id: this.host.id },
      random: n => Array.from({ length: n }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[this.random(36)]).join(""), hash: async input => hash(input),
    }, [
      ...modules.filter(({ of }) => of === identityModule || of === agentModule || of === delivery?.of || front && of === mentionModule),
      ...this.tasks ? modules.filter(({ of }) => ["detail", "editor", "project", "task"].includes(of.id)) : [],
      { of: commentModule, load: async () => ({ default: createCommentModule({
        privacy: (target, eye) => target === note || this.tasks && target.startsWith("task:") && eye.get(tasks, target as `task:${string}`)?.$.private === false ? "shared" : "private",
      }) }) },
      ...this.worker ? this.worker.device.modules.filter(({ of }) => of !== agentModule && of !== commentModule) : [sample],
    ], { workspace: { kind: this.kind, name: "Tables" }, language: "en", person: this.person,
      services: [...front ? [offer(screens, front)] : [], ...this.worker ? [offer(workers, this.worker.workers.service)] : [], offer(thisDevice, this.host), offer(identitySeed, { name: this.person + " Mac", called: this.person, form: "computer" })] });
    await this.orbit.caughtUp();
    await this.orbit.me.call(getIdentity, {});
    this.orbit.me.items(answering, ([item]) => { if (item?.code) this.answers = item.code; });
    this.orbit.me.items(identityReads, ([item]) => { if (item?.code) this.identity = item.code; });
    this.orbit.me.live(comments, {}, () => {});
    await this.rest();
  }
  async rest() {
    for (let i = 0; i < 4; i++) await this.orbit.still();
    assert.deepEqual(this.orbit.problems.map(p => [p.where, String(p.error)]), []);
  }
  async press<I, O>(operation: Operation<I, O, never>, input: I, plan?: string) {
    const { out } = await this.orbit.me.call(operation, input, { press: this.orbit.press(), ...plan && { plan } });
    await this.rest();
    return out;
  }
  async copy(from: Mac, take = (_line: string) => true) {
    for (const [path, line] of from.disk.data) if (take(line)) this.disk.data.set(path, line);
    this.disk.notify();
    await this.rest();
  }
  async trust(other: Mac, person = other.person) { await this.press(trustDevice, { key: other.address.key, person }); }
  async send(to: Mac, key = "sending") {
    const input = this.ask(to, key);
    const { plan } = await this.orbit.me.call(send, input, { dry: true });
    await this.press(createComment, { on: { item: note }, comment: commentOf(key), text, names: input.ask.names });
    await this.press(send, input, plan?.seal);
    return { request: input.ask.request };
  }
  async state(request: RequestKey) {
    return (await this.orbit.me.call(status, { request })).out;
  }
  async permit(other: Mac, yes = true) {
    await this.press(allow, { key: other.address.key, agent, allow: yes });
  }
  async restart() { await this.orbit.close(); await this.open(); }
  ask(to: Mac, key = "sending") {
    const target = { to: "agent", agent, person: to.person } as const;
    const [ask] = asks({ key, asker: this.person, words: text, answer: "reply", names: [{ from: 0, to: 16, target }], to: [{ agent: target, wish: null }],
      about: [{ on: { to: "item", item: commentOf(key) }, why: "here", seen: null, words: null }, { on: { to: "file", file: note }, why: "here", seen: null, words: null }] });
    return { ask: ask!, until: new Date(this.clock.now() + 60_000).toISOString(), to: to.address };
  }
}

async function pair(t: TestContext, ui?: ReturnType<typeof domHost>, worker?: Lab) {
  const bob = new Mac("Bob", 1), alice = new Mac("Alice", 2);
  if (ui) bob.ui = ui;
  if (worker) { alice.worker = worker; alice.tasks = bob.tasks = true; t.after(() => worker.workers.dispose()); }
  for (const mac of [bob, alice]) { await mac.open(); t.after(() => mac.orbit.close()); }
  await alice.press(updateAgent, { name: "AlphainO", agent, answers: true });
  await bob.copy(alice); await alice.copy(bob);
  await bob.trust(alice); await alice.trust(bob);
  await bob.copy(alice); await alice.copy(bob);
  return { alice, bob };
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
  assert.equal((await verify(alice.identity, signed))?.state, "sent");
  assert.equal(await verify(alice.identity, await bob.host.sign("identity", signed.line)), null);
  assert.equal(await verify(alice.identity, { ...signed, line: signed.line.replace(alice.address.key, bob.address.key) }), null);
  assert.equal(await verify(alice.identity, await bob.host.sign("delivery", "null")), null);
  assert.equal(await verify(alice.identity, await bob.host.sign("delivery", signed.line.replace('"sent"', '"answered"'))), null);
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

for (const withdrawal of ["rule", "trust", "stop"]) test(withdrawal + " withdrawn while running blocks the answer, even if Bob had no start receipt", { tags: ["agent.stop", "agent.rules", "delivery.proof"] }, async t => {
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
  else await alice.press(unlinkRecords, { source: bob.address.key });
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

for (const withdrawal of ["rule", "trust"]) test(withdrawal + " withdrawn after arrival while the model terms are still being read prevents a start", { tags: ["agent.rules", "delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob);
  const { request } = await bob.send(alice);
  const read = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  alice.program.terms = async () => { read.resolve(); await release.promise; return alice.program.current; };
  const incoming = alice.copy(bob);
  await read.promise;
  if (withdrawal === "rule") await alice.orbit.me.call(allow, { key: bob.address.key, agent, allow: false }, { press: alice.orbit.press() });
  else await alice.orbit.me.call(unlinkRecords, { source: bob.address.key }, { press: alice.orbit.press() });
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
  const query = { query: "Alice", note: "", where: "short" as const, sends: true, inside: [], signal: stay.signal };
  const choices = await list.find(query) as readonly Row[];
  const row = choices.find(item => item.is === "agent" && item.agent.person === alice.person);
  assert.ok(row, "Alice is missing from Bob’s list");
  const name = list.text(row, query)!.trim(), words = name + " please check this table";
  const pick = { text: name, value: list.value!(row)!, id: "first", trigger: TRIGGER, from: 0, to: name.length };
  const write = (terms = asker.terms()) => startOn(stay, note, () => {}, { asker, press: () => ({ terms, press: bob.orbit.press() }), fileOf: async () => note, now: () => bob.clock.now() })
    .send(words, { key: "sending", picks: [pick], lapsed: [], base: undefined, action: "send", question: "none" });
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
  const conflict = { ...pick, id: "second", from: name.length + 1, to: name.length * 2 + 1,
    value: JSON.stringify({ ...JSON.parse(pick.value), wish: { model: null, thinking: null, at: bob.address } }) };
  const picks = [pick, conflict], changes: string[] = [];
  const other = ui.win.document.createElement("div");
  ui.win.document.body.append(other);
  list.strip!(picks, other, id => { changes.push(id); }, { text: name + " " + name, picks, lapsed: [] });
  await redraw();
  assert.deepEqual(changes, [], "two different devices must not be silently collapsed into one");
});

for (const withdraw of [false, true]) test("the real worker answers a shared task reply unless the owner's rule changes in the last wait: " + withdraw, { tags: ["delivery.proof", "agent.rules", "alphaino.program"] }, async t => {
  const lab = new Lab();
  const { alice, bob } = await pair(t, undefined, lab);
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
  if (withdraw) lab.door.between = () => alice.orbit.me.call(allow, { agent, key: bob.address.key, allow: false }, { press: alice.orbit.press() });
  await alice.copy(bob);
  for (let step = 0; step < 80; step++) {
    const answer = await alice.state(ask.request);
    if (answer.state === "answered" || answer.state === "refused") break;
    alice.clock.advance(10);
    await new Promise(resolve => setImmediate(resolve));
    await alice.rest();
  }
  const result = await alice.state(ask.request);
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
