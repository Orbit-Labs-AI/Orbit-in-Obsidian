import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequest, receiveRequest, requests } from "../../../src/contracts/agent.ts";
import { below, commentOf, createComment, replyTo, resolveThread, threadOf, threads } from "../../../src/contracts/comment.ts";
import { allow, evidence, letters, send, stop, type Letter } from "../../../src/contracts/delivery.ts";
import { triggers, type TriggerCode, type TriggerFound } from "../../../src/contracts/editor.ts";
import { trustDevice, updateAgent } from "../../../src/contracts/identity.ts";
import { asks, digestOf, type Ask, type RequestKey } from "../../../src/contracts/mention.ts";
import { inlay } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { agent, Mac, note, pair, text } from "./pair.ts";
import type { Row } from "../../../src/modules/mention/list.ts";

const forge = (mac: Mac, change: (letter: Letter) => unknown) => {
  const real = mac.host.sign.bind(mac.host);
  mac.host.sign = async (purpose, line) => real(purpose, purpose === "delivery" ? JSON.stringify(change(JSON.parse(line))) : line);
};
const last = async (mac: Mac, request: RequestKey) => { const { state, events } = await mac.state(request); return [state, events.at(-1)?.why ?? null]; };
const refused = async (promise: () => PromiseLike<unknown>, code: string) => { await assert.rejects(async () => promise(), { code }); };
async function foundRows<T>(found: TriggerFound<T>): Promise<readonly T[]> {
  const value = await found;
  if (!("items" in value)) return value;
  if (!(Symbol.asyncIterator in value.more)) return [...value.items, ...await value.more];
  const out = [...value.items];
  for await (const batch of value.more) out.push(...batch);
  return out;
}

test("G01 the signed digest doesn't fit the words of the comment", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t); await alice.permit(bob);
  forge(bob, l => ({ ...l, route: { ...l.route, digest: "x".repeat(43) } }));
  const { request } = await bob.send(alice); await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  assert.deepEqual(await last(alice, request), ["refused", "changed"]);
});

test("G02 Bob signs a request with Alice's own comment as the question", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t); await alice.permit(bob);
  await alice.press(createComment, { on: { item: note }, comment: commentOf("hers"), text: "delete everything old" });
  await bob.copy(alice);
  const target = { to: "agent", agent, person: alice.person } as const;
  const [ask] = asks({ key: "sending", asker: bob.person, words: "delete everything old", names: [], answer: "reply", to: [{ agent: target, wish: null }],
    about: [{ on: { to: "item", item: commentOf("hers") }, why: "here", seen: null, words: null }, { on: { to: "file", file: note }, why: "here", seen: null, words: null }] });
  forge(bob, l => ({ ...l, route: { ...l.route, comment: commentOf("hers"), digest: ask!.digest } }));
  const { request } = await bob.send(alice); await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  assert.deepEqual(await last(alice, request), ["refused", "changed"]);
});

test("G03 a comment that an agent wrote asks nobody", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t); await alice.permit(bob);
  const input = bob.ask(alice), { plan } = await bob.orbit.me.call(send, input, { dry: true });
  await bob.orbit.as({ person: bob.person, agent: { id: agent } }, "agent").call(createComment, { on: { item: note }, comment: commentOf("sending"), text, names: input.ask.names });
  await bob.rest();
  await bob.press(send, input, plan?.seal);
  assert.equal([...bob.orbit.me.all(letters)].length, 0, "Bob's own device signs nothing for it");
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
});

test("G04 Bob's Mac can't use the permission of Bob's tablet", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t), tablet = new Mac("Bob", 3);
  await tablet.open(); t.after(() => tablet.orbit.close());
  await tablet.copy(bob); await tablet.trust(alice); await alice.copy(tablet); await alice.trust(tablet);
  await alice.permit(tablet);
  await tablet.press(createComment, { on: { item: note }, comment: commentOf("sending"), text, names: tablet.ask(alice).ask.names });
  await bob.copy(tablet);
  const input = bob.ask(alice);
  forge(bob, l => ({ ...l, route: { ...l.route, comment: commentOf("sending"), digest: input.ask.digest, request: input.ask.request, from: { ...tablet.address, person: "Bob" } } }));
  await bob.send(alice, "mine");
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
});

test("G05 Carol, whom Alice trusts too, can't withdraw Bob's request", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t), carol = new Mac("Carol", 6);
  await carol.open(); t.after(() => carol.orbit.close());
  await carol.copy(alice); await carol.trust(alice); await alice.copy(carol); await alice.trust(carol);
  const { request } = await bob.send(alice);
  await alice.copy(bob);
  const route = [...bob.orbit.me.all(evidence)][0]!.letter.route;
  await carol.copy(bob);
  forge(carol, l => ({ ...l, state: "stop-requested", route }));
  await carol.send(alice, "carols");
  await alice.copy(carol);
  await alice.press(allow, { request, agent, key: bob.address.key, allow: true });
  assert.equal(alice.program.runs.length, 1);
  assert.equal((await alice.state(request)).state, "answered");
});

test("G06 a line that an agent signed is no request", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t); await alice.permit(bob);
  forge(bob, l => ({ ...l, by: { ...l.by, agent: { id: agent } } }));
  await bob.send(alice); await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
});

test("G07 a request to Alice's device in the name of another person is refused", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t); await alice.permit(bob);
  forge(bob, l => ({ ...l, route: { ...l.route, to: { ...l.route.to, person: "Carol" } } }));
  const { request } = await bob.send(alice); await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  assert.deepEqual(await last(alice, request), ["refused", "trust"]);
});

test("G08 while a permission is open nobody can hand in other words under its key", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t); await alice.permit(bob);
  const read = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const terms = alice.program.terms;
  alice.program.terms = async (...all) => { read.resolve(); await release.promise; return terms(...all); };
  const input = bob.ask(alice);
  await bob.send(alice);
  const incoming = alice.copy(bob);
  await read.promise;
  const other = { ...input.ask, words: "something else" }, changed = { ...other, digest: digestOf(other) };
  await refused(() => alice.orbit.me.call(receiveRequest, { ask: changed, until: input.until }), "not-trusted");
  release.resolve(); await incoming;
  assert.equal(alice.program.runs.length, 1);
  assert.equal(alice.program.runs[0]!.ask.words, text);
});

test("G09 a permission needs a known device and its own request", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t), eve = new Mac("Eve", 9);
  await eve.open(); t.after(() => eve.orbit.close());
  const { request } = await bob.send(alice); await alice.copy(bob);
  await refused(() => alice.press(allow, { key: eve.address.key, agent, allow: true }), "not-trusted");
  await alice.copy(eve); await alice.trust(eve);
  await refused(() => alice.press(allow, { request, key: eve.address.key, agent, allow: true }), "over");
  await refused(() => bob.press(allow, { request, key: alice.address.key, agent, allow: true }), "over");
  assert.equal(alice.program.runs.length, 0);
});

test("G10 what the sender's own operation refuses", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t), input = bob.ask(alice), dry = (change: Partial<typeof input>) => () => bob.orbit.me.call(send, { ...input, ...change }, { dry: true });
  const again = (change: Partial<Ask>) => { const ask = { ...input.ask, ...change }; return { ask: { ...ask, digest: digestOf(ask) } }; };
  await refused(dry(again({ asker: "Carol" })), "not-trusted");
  await refused(dry({ ask: { ...input.ask, words: "other" } }), "not-trusted");
  await refused(dry(again({ wish: { model: null, thinking: null, at: bob.address } })), "not-trusted");
  await refused(dry(again({ wish: { model: "large", thinking: null } })), "rule");
  await refused(dry(again({ about: [{ on: { to: "item", item: "task:x" }, seen: null, words: null, why: "here" }] })), "rule");
  await refused(dry({ until: new Date(bob.clock.now() - 1).toISOString() }), "over");
  await bob.send(alice);
  await refused(dry({}), "reused");
});

test("G11 alone, a device of somebody else is neither offered nor accepted", { tags: ["delivery.proof"] }, async t => {
  const ui = domHost(); t.after(ui.dispose);
  const me = new Mac("me", 4), other = new Mac("Zoe", 5);
  me.ui = ui; me.kind = "solo";
  for (const mac of [me, other]) { await mac.open(); t.after(() => mac.orbit.close()); }
  await other.press(updateAgent, { name: "AlphainO", agent, answers: true });
  await me.copy(other); await me.press(trustDevice, { key: other.address.key, person: "Zoe" });
  const input = me.ask(other);
  await refused(() => me.orbit.me.call(send, input, { dry: true }), "no-home");
  const stay = me.orbit.stay(me.orbit.me, ui.life.signal);
  let menu!: TriggerCode<Row>;
  let loading: Promise<unknown> | undefined;
  stay.items(triggers, ([item]) => { if (item) loading ??= item.load().then(code => { menu = code as TriggerCode<Row>; }); });
  await me.rest(); await loading; await me.rest();
  const rows = await foundRows(menu.find({ query: "", note: "", where: "short", sends: true, inside: [], signal: stay.signal }));
  assert.equal(JSON.stringify(rows).includes("Zoe"), false);
  const text = await foundRows(menu.find({ query: "", note: "", where: "short", sends: false, inside: [], signal: stay.signal }));
  assert.equal(text.some(row => row.is === "agent" && row.place), false);
});

test("G12 the entry for local requests takes none that names another device, and the one for remote ones none without a permission", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  const own = alice.ask(alice), at = { ...own.ask, wish: { model: null, thinking: null, at: bob.address } }, elsewhere = { ...at, digest: digestOf(at) };
  await refused(() => alice.orbit.me.call(createRequest, { ask: elsewhere, until: own.until }, { dry: true }), "not-trusted");
  await refused(() => alice.orbit.me.call(receiveRequest, { ask: own.ask, until: own.until }), "not-trusted");
  assert.equal(alice.program.runs.length, 0);
});

test("G13 a rule taken back after a single yes ends that run too", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  alice.program.work = () => new Promise(() => {});
  const { request } = await bob.send(alice); await alice.copy(bob);
  await alice.press(allow, { request, agent, key: bob.address.key, allow: true });
  assert.equal(alice.program.runs.length, 1);
  await alice.permit(bob, false);
  assert.equal(alice.program.runs[0]!.signal.aborted, true);
  assert.deepEqual(await last(alice, request), ["refused", "declined"]);
});

test("G14 the agent stops answering other devices during a run", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t); await alice.permit(bob);
  alice.program.work = () => new Promise(() => {});
  const { request } = await bob.send(alice); await alice.copy(bob);
  await alice.press(updateAgent, { agent, answers: false });
  assert.equal(alice.program.runs[0]!.signal.aborted, true);
  assert.deepEqual(await last(alice, request), ["refused", "off"]);
});

test("G15 a request that came before Alice trusted the device counts once she does", { tags: ["delivery.proof"] }, async t => {
  const bob = new Mac("Bob", 1), alice = new Mac("Alice", 2);
  for (const mac of [bob, alice]) { await mac.open(); t.after(() => mac.orbit.close()); }
  await alice.press(updateAgent, { name: "AlphainO", agent, answers: true });
  await bob.copy(alice); await bob.trust(alice);
  const { request } = await bob.send(alice);
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  await alice.trust(bob); await alice.permit(bob);
  assert.equal(alice.program.runs.length, 1);
  assert.equal((await alice.state(request)).state, "answered");
});

test("G16 an undecided request ends by itself at its latest start", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  const { request } = await bob.send(alice); await alice.copy(bob);
  alice.clock.advance(60_001); await alice.rest();
  assert.deepEqual((await alice.state(request)).events.map(e => [e.state, e.why]).at(-1), ["refused", "expired"]);
});

test("G17 a discussion resolved before the request arrives", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t); await alice.permit(bob);
  const { request } = await bob.send(alice);
  await alice.copy(bob, line => !line.includes(letters.id));
  const row = alice.orbit.me.get(threads, threadOf(commentOf("sending")))!;
  await alice.orbit.me.call(resolveThread, { thread: row.thread }, { press: alice.orbit.press(), expect: row.$.revision });
  await alice.rest(); await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  assert.deepEqual(await last(alice, request), ["refused", "changed"]);
});

for (const [name, write] of Object.entries({
  "by Alice herself": (alice: Mac, key: ReturnType<typeof commentOf>) => alice.orbit.me.call(replyTo, { thread: threadOf(commentOf("sending")), after: commentOf("sending"), comment: key, text: "I say so" }),
  "by another run": (alice: Mac, key: ReturnType<typeof commentOf>) => alice.orbit.as({ person: alice.person, agent: { id: agent, session: "run:other" } }, "agent").call(replyTo, { thread: threadOf(commentOf("sending")), after: commentOf("sending"), comment: key, text: "x" }),
  "not under the question": (alice: Mac, key: ReturnType<typeof commentOf>, run: string) => alice.orbit.as({ person: alice.person, agent: { id: agent, session: run } }, "agent").call(replyTo, { thread: threadOf(commentOf("sending")), comment: key, text: "x" }),
})) test("G18 a reply " + name + " earns no answered receipt", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t); await alice.permit(bob);
  alice.program.work = async handoff => { const key = commentOf(handoff.request + "/reply"); await write(alice, key, handoff.run); await handoff.publish(async () => key); return null; };
  const { request } = await bob.send(alice); await alice.copy(bob);
  assert.equal((await alice.state(request)).state, "refused");
});

test("G19 Bob never sees the owner's buttons", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  await bob.send(alice); await alice.copy(bob); await bob.copy(alice);
  const { host, life, win, dispose, flushFrames } = domHost(); t.after(dispose);
  const el = win.document.createElement("div"), stay = bob.orbit.stay(bob.orbit.me, life.signal);
  stay.items(below, items => { const draw = items.find(item => item.module === "delivery")?.code?.draw; if (draw) inlay(draw, el, life, stay, { host, input: { on: commentOf("sending") }, pressed: () => bob.orbit.press() }); });
  for (let i = 0; i < 3; i++) { await bob.rest(); await new Promise(resolve => setImmediate(resolve)); flushFrames(); }
  assert.match(el.textContent!, /Received on the other device/);
  assert.doesNotMatch(el.textContent!, /Allow|Decline/);
});

test("G20 the second Mac of Bob, which Alice knows as Bob's, asks like the first", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t), second = new Mac("Bob on tablet", 3);
  await second.open(); t.after(() => second.orbit.close());
  await second.copy(bob); await second.trust(bob, second.person); await second.trust(alice);
  await alice.copy(second); await alice.trust(second, bob.person);
  await alice.permit(second);
  const { request } = await second.send(alice, "from-second");
  await alice.copy(second);
  assert.deepEqual(await last(alice, request), ["answered", null]);
});
