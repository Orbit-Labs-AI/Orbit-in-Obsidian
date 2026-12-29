import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { BUILT_IN, cannot, requests } from "../../../src/contracts/agent.ts";
import { chatOf, chats, createQuestion, deleteChat, restoreChat, turnOf, turns } from "../../../src/contracts/alphaino.ts";
import type { PickedItem } from "../../../src/contracts/editor.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { asking, linkTo, mentionModule, noWish, sendings, TRIGGER, type Asker, type AskingField, type Recipient } from "../../../src/contracts/mention.ts";
import { contract, implement, offer } from "../../../src/kernel/index.ts";
import { chatHandlers } from "../../../src/modules/alphaino/chats.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Bench } from "../agent/bench.ts";

const of = contract({ id: "alphaino", collections: [chats, turns], operations: { createQuestion, deleteChat, restoreChat }, reads: [requests] });
const here: Recipient = { agent: { person: "ada", agent: BUILT_IN }, wish: null };
const source = turnOf("first"), chat = chatOf(source);
const along = { on: { to: "file", file: "file:boats" }, why: "here", seen: "now", words: "Two boats" } as const;
const picked = (recipient: Recipient): PickedItem => ({
  trigger: TRIGGER, id: "one", from: 0, to: 9, text: "@AlphainO",
  value: JSON.stringify({ target: { to: "agent", ...recipient.agent }, wish: recipient.wish ?? noWish, ask: true }),
});

async function chatBox(t: TestContext, otherwise: Recipient = here) {
  const { win, host, life, dispose } = domHost();
  const bench = new Bench({ more: [
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") },
    { of, load: async () => ({ default: implement(of, context => ({ operations: chatHandlers(context.me) })) }) },
  ] });
  const setup = bench.device.setup.bind(bench.device);
  const seat = { host, pressed: () => bench.orbit.press(), stay: (signal: AbortSignal) => bench.orbit.stay(bench.orbit.me, signal) } as unknown as Screens;
  bench.device.setup = () => { const base = setup(); return { ...base, services: [...base.services ?? [], offer(screens, seat)] }; };
  t.after(async () => { dispose(); await bench.device.close(); });
  await bench.open();
  await bench.soon(bench.orbit.part(of.id).start());
  const me = bench.orbit.me;
  let gift: Promise<Asker> | undefined;
  const stop = me.items(asking, ([one]) => { if (one) gift = one.load(); });
  await bench.pass();
  const asker = await gift!, { box } = asker;
  stop();
  const el = win.document.createElement("div"), line = win.document.createElement("div");
  win.document.body.append(el, line);
  let chosen = otherwise;
  const field: AskingField = {
    source: turnOf, about: () => [along], otherwise: () => chosen,
    write: async ({ source, words, names, about }, key) => {
      assert.equal(source, turnOf(key));
      await me.call(createQuestion, { turn: turnOf(key), words, names, about }, { key });
    },
  };
  const send = box.send(el, life, field);
  const write = (words: string, picks: readonly PickedItem[] = [], key = "first") =>
    bench.soon(send(words, { key, picks, lapsed: [], action: "send", base: undefined, question: "none" }));
  const press = () => el.dispatchEvent(new win.Event("click", { bubbles: true }));
  const show = async (to = here) => { life.own(box.line(to, line)); await bench.pass(); };
  return { bench, me, box, asker, life, win, line, show, write, press, choose(to: Recipient) { chosen = to; } };
}

test("a chat asks its own agent about its posted turn, not a pasted name, then asks again without another turn", { tags: ["mention.ask", "mention.recipients"] }, async t => {
  const { box, bench, me, show, write, press, win, line } = await chatBox(t);
  await show();
  assert.match(line.textContent!, /small-1/);
  const words = `[@B](${linkTo({ to: "agent", person: "bob", agent: "other" })}) How many?`;
  press();
  assert.deepEqual(await write(words), { done: true, made: source });
  const [first] = bench.program.runs;
  assert.equal(bench.program.runs.length, 1);
  assert.deepEqual(first!.ask.to, { to: "agent", ...here.agent });
  assert.deepEqual(first!.ask.about.map(h => h.on), [{ to: "item", item: source }, along.on]);
  assert.deepEqual(me.get(turns, source)?.about, [along]);
  assert.equal([...me.all(sendings)].length, 0);
  const kept = { on: { to: "item", item: first!.request }, seen: null, words: null, why: "here" } as const;
  assert.equal(await bench.soon(box.again(source, here, new win.Event("click"), [kept])), null);
  assert.deepEqual(bench.program.runs.map(r => r.ask.words), [words, words]);
  assert.deepEqual(bench.program.runs[1]?.ask.about.map(h => h.on), [{ to: "item", item: source }, along.on, kept.on]);
  assert.equal([...me.all(turns)].length, 1);
});

test("a picked local agent takes the place of the chat default, including the chosen model", { tags: ["mention.recipients", "mention.wish"] }, async t => {
  const { bench, show, press, write } = await chatBox(t, { agent: { person: "ada", agent: "other" }, wish: null });
  const to = { ...here, wish: { model: "small-1", thinking: null } };
  await show(to);
  press();
  assert.deepEqual(await write("@AlphainO How many?", [picked(to)]), { done: true, made: source });
  assert.deepEqual(bench.program.runs.map(r => [r.ask.to.agent, r.ask.wish]), [[BUILT_IN, to.wish]]);
});

test("terms belong to the press: no press, an unread line, or a changed account leaves the chat draft untouched", { tags: ["mention.ask", "mention.wish"] }, async t => {
  const { bench, me, show, press, write } = await chatBox(t);
  press();
  assert.ok("failed" in await write("How many?"));
  await show();
  assert.ok("failed" in await write("How many?"));
  press();
  bench.program.current = { ...bench.program.current, account: "other-account" };
  assert.ok("failed" in await write("How many?"));
  assert.deepEqual([bench.program.runs.length, [...me.all(turns)].length, [...me.all(sendings)].length], [0, 0, 0]);
  press();
  assert.deepEqual(await write("How many?"), { done: true, made: source });
  assert.equal(bench.program.runs[0]?.terms.account, "other-account");
});

test("a chat is never offered to a remote device or another person, even from a restored pick", { tags: ["mention.ask", "mention.recipients"] }, async t => {
  const { bench, me, press, write } = await chatBox(t);
  for (const to of [
    { ...here, wish: { ...noWish, at: { device: "other-device", key: "there" } } },
    { agent: { person: "bob", agent: BUILT_IN }, wish: null },
  ]) {
    press();
    assert.ok("failed" in await write("@AlphainO private cargo?", [picked(to)]));
  }
  assert.deepEqual([bench.program.asked, bench.program.runs.length, [...me.all(turns)].length], [0, 0, 0]);
});

test("another previously shown choice cannot take over a press while the draft is being saved", { tags: ["mention.wish"] }, async t => {
  const { bench, me, show, press, write, choose } = await chatBox(t);
  const second = { ...here, wish: { model: "small-1", thinking: null } };
  await show(second);
  await show();
  press();
  choose(second);
  assert.ok("failed" in await write("Private cargo?"));
  assert.deepEqual([bench.program.runs.length, [...me.all(turns)].length], [0, 0]);
});

test("a pending Go on belongs to its original turn and follows chat deletion and restore", { tags: ["mention.unasked"] }, async t => {
  const { bench, me, show, write, press, box, asker, win, life } = await chatBox(t);
  await show();
  press();
  assert.ok("done" in await write("How many?"));
  const terms = bench.program.terms;
  let reads = 0;
  bench.program.terms = async (...args) => {
    if (args[0].ask.words === "How many?" && ++reads === 2) throw cannot("unavailable");
    return terms(...args);
  };
  assert.ok(await bench.soon(box.again(source, here, new win.Event("click"))));
  bench.program.terms = terms;
  const pane = win.document.createElement("div");
  life.own(box.under(source, pane));
  const visible = async () => { await bench.pass(); await new Promise(done => setImmediate(done)); return pane.textContent!; };
  assert.match(await visible(), /not asked yet|还没有请求/);
  const [pending] = await bench.soon(asker.unfinished());
  assert.ok(pending);
  await bench.soon(me.call(deleteChat, { chat }, { expect: me.get(chats, chat)!.$.revision }));
  assert.equal(await visible(), "");
  assert.equal((await bench.soon(asker.unfinished())).length, 0);
  const again = () => bench.soon(asker.again(pending.sending.key, asker.terms(), me.signal, bench.orbit.press()));
  assert.ok("stopped" in await again());
  await bench.soon(me.call(restoreChat, { chat }, { expect: bench.orbit.store.lookUp.deleted(chats, chat)!.$.revision }));
  assert.match(await visible(), /not asked yet|还没有请求/);
  assert.ok("asked" in await again());
  assert.equal(bench.program.runs.length, 2);
  assert.equal(await visible(), "");
});

test("a hidden chat cannot be asked again", { tags: ["mention.unasked"] }, async t => {
  const { bench, me, show, write, press, box, win } = await chatBox(t);
  await show();
  press();
  assert.ok("done" in await write("How many?"));
  await bench.soon(me.call(deleteChat, { chat }, { expect: me.get(chats, chat)!.$.revision }));
  const offers = bench.program.asked;
  assert.ok(await bench.soon(box.again(source, here, new win.Event("click"))));
  assert.deepEqual([bench.program.asked, bench.program.runs.length], [offers, 1]);
});
