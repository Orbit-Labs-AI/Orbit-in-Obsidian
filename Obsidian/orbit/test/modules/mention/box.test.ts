import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { BUILT_IN, cannot, requests, whyNot } from "../../../src/contracts/agent.ts";
import { chatOf, chats, createQuestion, deleteChat, restoreChat, turnOf, turns } from "../../../src/contracts/alphaino.ts";
import { commentOf } from "../../../src/contracts/comment.ts";
import type { PickedItem } from "../../../src/contracts/editor.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { asking, linkTo, mentionModule, noWish, sendings, stops, TRIGGER, type Asker, type AskingField, type Recipient } from "../../../src/contracts/mention.ts";
import { listAccounts, listModels, modelModule, settingUp } from "../../../src/contracts/model.ts";
import { surroundings, workers } from "../../../src/contracts/services.ts";
import { contract, implement, offer, switchModule, type Look } from "../../../src/kernel/index.ts";
import { chatHandlers } from "../../../src/modules/alphaino/chats.ts";
import { sendFrom, turnStanding } from "../../../src/modules/mention/box.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { createFakeSurroundings } from "../../kit/services/surroundings.ts";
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

interface ChatBoxOptions {
  readonly startAlphaino?: boolean;
  readonly busy?: () => boolean;
  readonly onWrite?: (run: () => Promise<void>) => Promise<void>;
  readonly staySignal?: AbortSignal;
  readonly press?: () => ReturnType<Bench["orbit"]["press"]> | undefined;
  readonly onText?: (run: () => Promise<{ readonly text: string; readonly revision: string }>) => Promise<{ readonly text: string; readonly revision: string }>;
  readonly models?: () => {
    readonly models: readonly {
      readonly model: string; readonly name: string; readonly provider: string; readonly providerName: string;
      readonly levels: readonly string[]; readonly seesPictures: boolean; readonly window: number; readonly longest: number;
      readonly price: { readonly read: number; readonly written: number }; readonly dearest: { readonly read: number; readonly written: number };
      readonly chosen: boolean; readonly blocked: null;
    }[];
    readonly accounts: readonly {
      readonly account: `account:${string}`; readonly provider: string; readonly label: string;
      readonly state: "ready"; readonly inUse: boolean; readonly blocked: null; readonly usedUp: boolean;
    }[];
  };
}

async function chatBox(t: TestContext, otherwise: Recipient = here, options: ChatBoxOptions = {}) {
  const { win, host, life, dispose } = domHost();
  const fakeModels = options.models && contract({ id: modelModule.id, uses: [workers, surroundings], operations: { listModels, listAccounts } });
  const more = [
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") },
    { of, load: async () => ({ default: implement(of, context => ({ operations: chatHandlers(context.me) })) }) },
    ...(fakeModels ? [{
      of: fakeModels,
      load: async () => ({
        default: implement(fakeModels, () => ({
          operations: {
            listModels: async () => ({ models: [...options.models!().models], blocked: null }),
            listAccounts: async () => ({ accounts: [...options.models!().accounts], blocked: null }),
          },
        })),
      }),
    }] : []),
  ];
  const bench = new Bench({ more });
  const setup = bench.device.setup.bind(bench.device);
  const seat = {
    host,
    pressed: () => (options.press ? options.press() : bench.orbit.press()),
    stay: (signal: AbortSignal) => {
      const s = bench.orbit.stay(bench.orbit.me, options.staySignal ? AbortSignal.any([signal, options.staySignal]) : signal);
      if (!options.onText) return s;
      return { ...s, text: (of: never, key: never, field: never) => options.onText!(() => s.text(of, key, field)) };
    },
  } as unknown as Screens;
  bench.device.setup = () => {
    const base = setup();
    return {
      ...base,
      ...(fakeModels && { environment: { device: "computer" as const } }),
      services: [...base.services ?? [], offer(screens, seat), ...(fakeModels ? [
        offer(workers, { start() { throw new Error("unused"); } }),
        offer(surroundings, createFakeSurroundings({ signal: t.signal, emit() {} }).service),
      ] : [])],
    };
  };
  t.after(async () => { dispose(); await bench.device.close(); });
  await bench.open();
  if (options.startAlphaino !== false) await bench.soon(bench.orbit.part(of.id).start());
  const loadAsker = async () => {
    const me = bench.orbit.me;
    let gift: Promise<Asker> | undefined;
    const stop = me.items(asking, ([one]) => { if (one) gift = one.load(); });
    await bench.pass();
    const asker = await gift!;
    stop();
    return asker;
  };
  const me = bench.orbit.me;
  const asker = await loadAsker(), { box } = asker;
  const el = win.document.createElement("div"), line = win.document.createElement("div");
  win.document.body.append(el, line);
  let chosen = otherwise;
  const field: AskingField = {
    source: turnOf, about: () => [along], otherwise: () => chosen,
    ...(options.busy && { busy: options.busy }),
    write: async ({ source, words, names, about }, key) => {
      assert.equal(source, turnOf(key));
      const run = async () => { await me.call(createQuestion, { turn: turnOf(key), words, names, about }, { key }); };
      await (options.onWrite ? options.onWrite(run) : run());
    },
  };
  const send = box.send(el, life, field);
  const write = (words: string, picks: readonly PickedItem[] = [], key = "first") =>
    bench.soon(send(words, { key, picks, lapsed: [], action: "send", base: undefined, question: "none" }));
  const press = () => el.dispatchEvent(new win.Event("click", { bubbles: true }));
  const show = async (to = here) => { const stop = box.line(to, line); life.own(stop); await bench.pass(); return stop; };
  return { bench, me, box, asker, life, win, host, el, line, send, show, write, press, loadAsker, choose(to: Recipient) { chosen = to; } };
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
  assert.deepEqual(await bench.soon(box.again(source, here, new win.Event("click"))), whyNot("changed"));
  assert.deepEqual([bench.program.asked, bench.program.runs.length], [offers, 1]);
});

test("no mounted line refuses Send and Go on every time without caching unseen terms", { tags: ["mention.ask", "mention.wish"] }, async t => {
  const { bench, me, box, show, write, press, win, line } = await chatBox(t);
  assert.equal(line.textContent, "");
  press();
  assert.deepEqual(await write("First unseen?"), { failed: me.say(stops.terms) });
  press();
  assert.deepEqual(await write("Second unseen?"), { failed: me.say(stops.terms) });
  assert.deepEqual([bench.program.runs.length, [...me.all(turns)].length, [...me.all(sendings)].length], [0, 0, 0]);

  const stopLine = await show();
  press();
  assert.deepEqual(await write("Shown once"), { done: true, made: source });
  stopLine();
  assert.equal(line.textContent, "");
  const large: Recipient = { ...here, wish: { model: "large-1", thinking: "high" } };
  bench.program.terms = async ({ ask }) => ({
    ...bench.program.current,
    model: ask.wish.model ?? bench.program.current.model,
    thinking: ask.wish.thinking ?? bench.program.current.thinking,
  });
  assert.deepEqual(await bench.soon(box.again(source, large, new win.Event("click"))), whyNot("terms"));
  assert.deepEqual(await bench.soon(box.again(source, large, new win.Event("click"))), whyNot("terms"));
  assert.equal(bench.program.runs.length, 1);
});

test("terms shown in one chat never authorize a stale or different choice in another chat", { tags: ["mention.ask", "mention.wish"] }, async t => {
  const { bench, me, box, life, win, el, line } = await chatBox(t);
  el.remove();
  line.remove();
  const large: Recipient = { ...here, wish: { model: "large-1", thinking: "high" } };
  bench.program.terms = async ({ ask }) => ({
    ...bench.program.current,
    model: ask.wish.model ?? bench.program.current.model,
    thinking: ask.wish.thinking ?? bench.program.current.thinking,
  });
  const chatA = win.document.createElement("div"), elA = win.document.createElement("div"), lineA = win.document.createElement("div");
  const chatB = win.document.createElement("div"), elB = win.document.createElement("div"), lineB = win.document.createElement("div");
  const btnB = win.document.createElement("button");
  chatA.append(elA, lineA);
  chatB.append(elB, lineB, btnB);
  win.document.body.append(chatA, chatB);
  let chosenB: Recipient = here;
  const sendB = box.send(elB, life, {
    source: turnOf, about: () => [along], otherwise: () => chosenB,
    write: async ({ source: turn, words, names, about }, key) => { await me.call(createQuestion, { turn: turn as ReturnType<typeof turnOf>, words, names, about }, { key }); },
  });
  life.own(box.line(large, lineA));
  life.own(box.line(here, lineB));
  await bench.pass();
  assert.match(lineA.textContent!, /large-1/);
  assert.match(lineB.textContent!, /small-1/);
  chosenB = large;
  elB.dispatchEvent(new win.Event("click", { bubbles: true }));
  const resB = await bench.soon(sendB("Stale chat B?", { key: "chat-b", picks: [], lapsed: [], action: "send", base: undefined, question: "none" }));
  assert.deepEqual(resB, { failed: me.say(stops.terms) });
  assert.equal(bench.program.runs.length, 0);

  chosenB = here;
  elB.dispatchEvent(new win.Event("click", { bubbles: true }));
  assert.deepEqual(await bench.soon(sendB("Shown chat B?", { key: "chat-b-ok", picks: [], lapsed: [], action: "send", base: undefined, question: "none" })), { done: true, made: turnOf("chat-b-ok") });
  let clickEvent!: Event;
  btnB.addEventListener("click", event => { clickEvent = event; });
  btnB.dispatchEvent(new win.Event("click", { bubbles: true }));
  assert.deepEqual(await bench.soon(box.again(turnOf("chat-b-ok"), large, clickEvent)), whyNot("terms"));
  assert.equal(bench.program.runs.length, 1);
});

test("remounting box.line renews offers so changed defaults appear at once", { tags: ["mention.wish"] }, async t => {
  const { bench, show, line } = await chatBox(t);
  const stop = await show();
  assert.match(line.textContent!, /small-1/);
  stop();
  bench.program.current = { ...bench.program.current, model: "large-2" };
  await show();
  assert.match(line.textContent!, /large-2/);
});

test("box.send ignores clicks while flushing or in-flight even when field.busy is omitted", { tags: ["mention.ask", "mention.wish"] }, async t => {
  let releaseWrite!: () => void;
  let holdWrite = false;
  const { bench, me, show, press, write, send, choose, el } = await chatBox(t, here, {
    onWrite: async run => {
      if (holdWrite) await new Promise<void>(resolve => { releaseWrite = resolve; });
      await run();
    },
  });
  const large: Recipient = { ...here, wish: { model: "large-1", thinking: "high" } };
  bench.program.terms = async ({ ask }) => ({
    ...bench.program.current,
    model: ask.wish.model ?? bench.program.current.model,
    thinking: ask.wish.thinking ?? bench.program.current.thinking,
  });
  await show(here);
  press();
  el.dataset.state = "sending";
  choose(large);
  await show(large);
  press();
  assert.deepEqual(await write("While flushing"), { failed: me.say(stops.terms) });
  assert.equal(bench.program.runs.length, 0);

  delete el.dataset.state;
  choose(here);
  await show(here);
  holdWrite = true;
  press();
  const first = send("In flight", { key: "first", picks: [], lapsed: [], action: "send", base: undefined, question: "none" });
  await bench.pass(100);
  press();
  releaseWrite();
  assert.deepEqual(await bench.soon(first), { done: true, made: source });
  const second = await write("No press after in-flight", [], "second");
  assert.deepEqual(second, { failed: me.say(whyNot("ask-first")) });
  assert.equal(bench.program.runs.length, 1);
});

test("concurrent box.again calls on the same turn serialize and never create duplicate requests", { tags: ["mention.ask", "mention.unasked"] }, async t => {
  const { bench, me, show, write, press, box, win } = await chatBox(t);
  await show();
  press();
  assert.deepEqual(await write("How many?"), { done: true, made: source });
  const baseTerms = bench.program.terms;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  bench.program.terms = async (...args) => { await gate; return baseTerms(...args); };
  const first = box.again(source, here, new win.Event("click"));
  const second = await bench.soon(box.again(source, here, new win.Event("click")));
  assert.deepEqual(second, whyNot("leaving"));
  release();
  assert.equal(await bench.soon(first), null);
  assert.equal(bench.rows().length, 2);
  assert.equal([...me.all(sendings)].length, 0);
});

test("retrying box.again after failure reuses or settles the prior again sending with zero orphans", { tags: ["mention.unasked"] }, async t => {
  const { bench, me, show, write, press, box, win, life } = await chatBox(t);
  await show();
  press();
  assert.deepEqual(await write("How many?"), { done: true, made: source });
  const baseTerms = bench.program.terms;
  bench.program.terms = async ({ ask }) => ({
    ...bench.program.current,
    model: ask.wish.model ?? bench.program.current.model,
    thinking: ask.wish.thinking ?? bench.program.current.thinking,
  });
  let failOnSecondRead = 0;
  const normal = bench.program.terms;
  bench.program.terms = async (...args) => {
    if (failOnSecondRead > 0 && args[0].ask.words === "How many?" && --failOnSecondRead === 0) throw cannot("unavailable");
    return normal(...args);
  };
  failOnSecondRead = 2;
  assert.ok(await bench.soon(box.again(source, here, new win.Event("click"))));
  assert.equal([...me.all(sendings)].length, 1);
  assert.equal(await bench.soon(box.again(source, here, new win.Event("click"))), null);
  assert.equal(bench.program.runs.length, 2);
  assert.equal([...me.all(sendings)].length, 0);
  const pane = win.document.createElement("div");
  life.own(box.under(source, pane));
  await bench.pass();
  assert.equal(pane.textContent, "");

  failOnSecondRead = 2;
  assert.ok(await bench.soon(box.again(source, here, new win.Event("click"))));
  assert.equal([...me.all(sendings)].length, 1);
  const large: Recipient = { ...here, wish: { model: "large-1", thinking: "high" } };
  await show(large);
  assert.equal(await bench.soon(box.again(source, large, new win.Event("click"))), null);
  assert.equal(bench.program.runs.length, 3);
  assert.equal(bench.program.runs[2]!.terms.model, "large-1");
  assert.equal([...me.all(sendings)].length, 0);
  bench.program.terms = baseTerms;
});

test("closing the stay while posting a new turn still stops dispatch and keeps the posted words recoverable", { tags: ["mention.ask", "mention.unasked"] }, async t => {
  const closeStay = new AbortController();
  const { bench, me, show, write, press } = await chatBox(t, here, {
    staySignal: closeStay.signal,
    onWrite: async run => { await run(); closeStay.abort(); },
  });
  await show();
  press();
  assert.deepEqual(await write("How many?"), { failed: me.say(whyNot("closed")) });
  assert.equal(bench.program.runs.length, 0);
  assert.deepEqual([...me.all(sendings)].map(row => row.source), [source]);
});

test("aborting stay right after storing an again sending halts before dispatch and clears the sending", { tags: ["mention.ask", "mention.unasked"] }, async t => {
  const closeStay = new AbortController();
  const { bench, me, show, write, press, box, win } = await chatBox(t, here, { staySignal: closeStay.signal });
  await show();
  press();
  assert.deepEqual(await write("How many?"), { done: true, made: source });
  const origWrite = bench.device.local.write.bind(bench.device.local);
  bench.device.local.write = async (path, text) => {
    await origWrite(path, text);
    if (text.includes("again:") && !closeStay.signal.aborted) closeStay.abort();
  };
  const refused = await bench.soon(box.again(source, here, new win.Event("click")));
  assert.deepEqual(refused, whyNot("closed"));
  assert.equal(bench.program.runs.length, 1);
  assert.equal([...me.all(requests)].filter(row => row.state === "stopped").length, 1);
  assert.equal([...me.all(sendings)].length, 0);
});

test("box.line shows agent, model, thinking level, payer account and destination at rest and keeps its popover reactive", { tags: ["mention.wish"] }, async t => {
  let resolveOffer!: (value: { model: string; thinking: string | null; account: string; destination: string; seal: string }) => void;
  const offerReady = new Promise<{ model: string; thinking: string | null; account: string; destination: string; seal: string }>(resolve => { resolveOffer = resolve; });
  const { bench, box, win, host, life, line } = await chatBox(t, here, {
    models: () => ({
      models: [{
        model: "openai/gpt-5", name: "GPT-5", provider: "openai", providerName: "OpenAI",
        levels: ["low", "medium", "high"], seesPictures: true, window: 200_000, longest: 16_000,
        price: { read: 1, written: 2 }, dearest: { read: 1, written: 2 }, chosen: true, blocked: null,
      }],
      accounts: [
        { account: "account:personal", provider: "openai", label: "Personal", state: "ready", inUse: true, blocked: null, usedUp: false },
        { account: "account:work", provider: "openai", label: "Work", state: "ready", inUse: false, blocked: null, usedUp: false },
      ],
    }),
  });
  bench.program.terms = () => offerReady;
  const chosen: Recipient = { ...here, wish: { model: "openai/gpt-5", thinking: "high" } };
  life.own(box.line(chosen, line, () => {}));
  await bench.pass(50);
  const trigger = line.querySelector("button");
  assert.ok(trigger);
  assert.match(line.textContent!, /AlphainO/);
  assert.match(line.textContent!, /looking up the account/);
  trigger.click();
  await bench.pass(50);
  const dialog = win.document.querySelector('[role="dialog"]');
  assert.ok(dialog);
  assert.match(dialog.textContent!, /looking up the account/);

  resolveOffer({ model: "openai/gpt-5", thinking: "high", account: "account:personal", destination: "api.openai.com", seal: "seal-gpt5" });
  await bench.pass();
  for (const part of [/AlphainO/, /GPT-5/, /High/, /Personal/, /api.openai.com/]) {
    assert.match(line.textContent!, part, `at rest en: ${line.textContent}`);
    assert.match(dialog.textContent!, part, `popover en: ${dialog.textContent}`);
  }
  assert.doesNotMatch(dialog.textContent!, /looking up the account/);
  (host.language as { value: "zh" | "en" }).value = "zh";
  await bench.pass();
  for (const part of [/AlphainO/, /GPT-5/, /高/, /Personal/, /api.openai.com/]) {
    assert.match(line.textContent!, part, `at rest zh: ${line.textContent}`);
  }
});

test("without pre-starting alphaino, box.under, box.send and box.again log zero Unopened faults and never leak raw English", { tags: ["mention.ask", "mention.unasked"] }, async t => {
  const { bench, me, show, write, press, box, win, life, loadAsker } = await chatBox(t, here, { startAlphaino: false });
  await show();
  press();
  assert.deepEqual(await write("Before alphaino starts"), { done: true, made: source });
  assert.deepEqual(bench.orbit.problems, []);
  const missing = await bench.soon(box.again(turnOf("missing"), here, new win.Event("click")));
  assert.deepEqual(missing, whyNot("changed"));
  assert.doesNotMatch(missing!.en, /Unopened|not open here/i);
  assert.deepEqual(bench.orbit.problems, []);

  const normalTerms = bench.program.terms;
  let reads = 0;
  bench.program.terms = async (...args) => {
    if (args[0].ask.words === "Before alphaino starts" && ++reads === 2) throw cannot("unavailable");
    return normalTerms(...args);
  };
  assert.ok(await bench.soon(box.again(source, here, new win.Event("click"))));
  assert.equal([...me.all(sendings)].length, 1);
  await bench.again();
  const restarted = await loadAsker();
  const pane = win.document.createElement("div");
  life.own(restarted.box.under(commentOf("unrelated"), pane));
  await bench.pass();
  assert.deepEqual(bench.orbit.problems, []);
  const chatPane = win.document.createElement("div");
  life.own(restarted.box.under(source, chatPane));
  await bench.pass();
  assert.match(chatPane.textContent!, /not asked yet|还没有请求/);
  assert.deepEqual(bench.orbit.problems, []);
});

test("toggling modelModule after mention starts attaches and detaches model and payer reads", { tags: ["mention.wish"] }, async t => {
  const { bench, me, life, line, loadAsker } = await chatBox(t, here, {
    models: () => ({
      models: [{
        model: "openai/gpt-5", name: "GPT-5", provider: "openai", providerName: "OpenAI",
        levels: ["high"], seesPictures: true, window: 200_000, longest: 16_000,
        price: { read: 1, written: 2 }, dearest: { read: 1, written: 2 }, chosen: true, blocked: null,
      }],
      accounts: [
        { account: "account:personal", provider: "openai", label: "Personal", state: "ready", inUse: true, blocked: null, usedUp: false },
        { account: "account:work", provider: "openai", label: "Work", state: "ready", inUse: false, blocked: null, usedUp: false },
      ],
    }),
  });
  bench.program.current = { model: "openai/gpt-5", thinking: "high", account: "account:personal", destination: "api.openai.com", seal: "seal-toggle" };
  const toggle = (module: string, on: boolean) => bench.soon(me.call(switchModule, { module, on, for: "device" }, { press: bench.orbit.press() }));
  await toggle(modelModule.id, false);
  await toggle(mentionModule.id, false);
  await toggle(mentionModule.id, true);
  const restarted = await loadAsker();
  life.own(restarted.box.line(here, line));
  await bench.pass();
  assert.doesNotMatch(line.textContent!, /GPT-5/);
  await toggle(modelModule.id, true);
  await bench.pass();
  assert.match(line.textContent!, /GPT-5/);
  assert.match(line.textContent!, /Personal/);
  await toggle(modelModule.id, false);
  await bench.pass();
  assert.doesNotMatch(line.textContent!, /GPT-5/);
});

test("guards on turnStanding, sendFrom, field.busy and box.again reject invalid or raced calls", { tags: ["mention.ask", "mention.unasked"] }, async t => {
  const fakeLook = (row: unknown, chatRow?: unknown): Look => ({
    get: (of: { id: string }) => (of.id === turns.id ? row : chatRow) as never,
    fate: () => "unknown",
  } as unknown as Look);
  assert.equal(turnStanding(fakeLook({ $: { private: false }, chat, after: null }), source), "hidden");
  assert.equal(turnStanding(fakeLook({ $: { private: true }, chat, after: source }), source), "hidden");
  assert.equal(turnStanding(fakeLook({ $: { private: true }, chat: null, after: null }), source), "hidden");

  let busy = false;
  const { bench, me, asker, show, press, write, choose, box, win } = await chatBox(t, here, { busy: () => busy });
  const large: Recipient = { ...here, wish: { model: "large-1", thinking: "high" } };
  bench.program.terms = async ({ ask }) => ({
    ...bench.program.current,
    model: ask.wish.model ?? bench.program.current.model,
    thinking: ask.wish.thinking ?? bench.program.current.thinking,
  });
  await show(here);
  const direct = sendFrom(me, {
    source: turnOf, about: () => [along], otherwise: () => here,
    write: async () => undefined,
  }, {
    asker, fileOf: async () => "file:boats", now: () => bench.world.now, signal: me.signal,
    press: () => ({ press: undefined, terms: asker.terms() }),
  });
  assert.deepEqual(
    await bench.soon(direct("Without gesture", { key: "no-press", picks: [], lapsed: [], action: "send", base: undefined, question: "none" })),
    { failed: me.say(whyNot("ask-first")) },
  );

  press();
  busy = true;
  choose(large);
  await show(large);
  press();
  assert.deepEqual(await write("Busy guarded"), { failed: me.say(stops.terms) });
  busy = false;
  choose(here);
  await show(here);
  press();
  assert.deepEqual(await write("Posted"), { done: true, made: source });

  assert.deepEqual(await bench.soon(box.again(commentOf("c1"), here, new win.Event("click"))), whyNot("changed"));
  assert.deepEqual(
    await bench.soon(box.again(source, { agent: { person: "bob", agent: BUILT_IN }, wish: null }, new win.Event("click"))),
    whyNot("not-shared"),
  );
  assert.deepEqual(
    await bench.soon(box.again(source, { ...here, wish: { ...noWish, at: { device: "other", key: "k" } } }, new win.Event("click"))),
    whyNot("not-shared"),
  );

  const noPress = await chatBox(t, here, { press: () => undefined });
  await noPress.show(here);
  assert.deepEqual(await noPress.bench.soon(noPress.box.again(source, here, new noPress.win.Event("click"))), whyNot("ask-first"));

  let deleteDuringText = false;
  let racedMe!: typeof me;
  const raced = await chatBox(t, here, {
    onText: async run => {
      const out = await run();
      if (deleteDuringText) {
        deleteDuringText = false;
        await racedMe.call(deleteChat, { chat }, { expect: racedMe.get(chats, chat)!.$.revision });
      }
      return out;
    },
  });
  racedMe = raced.me;
  await raced.show();
  raced.press();
  assert.deepEqual(await raced.write("Before race"), { done: true, made: source });
  deleteDuringText = true;
  assert.deepEqual(await raced.bench.soon(raced.box.again(source, here, new raced.win.Event("click"))), whyNot("changed"));
  assert.equal(raced.bench.program.runs.length, 1);
});
test("a comment that can't be saved says what failed instead of blaming the agent", { tags: ["mention.ask"] }, async t => {
  const { bench, me, asker } = await chatBox(t, here);
  const unconfirmed = "Orbit could not confirm the save. Existing records are still on disk.";
  const direct = sendFrom(me, {
    source: () => commentOf("c1"), about: () => [], otherwise: () => null,
    write: async () => { throw new Error(unconfirmed); },
  }, {
    asker, fileOf: async () => "file:boats", now: () => bench.world.now, signal: me.signal,
    press: () => ({ press: undefined, terms: asker.terms() }),
  });
  assert.deepEqual(
    await bench.soon(direct("A plain comment", { key: "save-fails", picks: [], lapsed: [], action: "send", base: undefined, question: "none" })),
    { failed: me.say({ zh: unconfirmed, en: unconfirmed }) },
  );
});

test("box.line offers Connect an account when no model account exists, keeps the chooser once an account exists, and lets typed words send after connecting", { tags: ["mention.wish", "model.why-not"] }, async t => {
  const noModel = { zh: "还没有选择模型。", en: "No model has been chosen yet." };
  const account = { account: "account:personal" as const, provider: "openai", label: "Personal", state: "ready" as const, inUse: true, blocked: null, usedUp: false };
  const model = {
    model: "openai/gpt-5", name: "GPT-5", provider: "openai", providerName: "OpenAI",
    levels: ["low", "medium", "high"], seesPictures: true, window: 200_000, longest: 16_000,
    price: { read: 1, written: 2 }, dearest: { read: 1, written: 2 }, chosen: true, blocked: null,
  };
  let accounts: typeof account[] = [];
  const { bench, box, me, host, life, line, write, press } = await chatBox(t, here, {
    models: () => ({ models: [model], accounts }),
  });
  let setupCalls = 0;
  const listenEnd = new AbortController();
  t.after(() => listenEnd.abort());
  bench.orbit.stay(me, listenEnd.signal).on(settingUp, () => { setupCalls += 1; });
  bench.program.terms = async () => { throw cannot("unavailable", noModel); };
  life.own(box.line(here, line, () => {}));
  await bench.pass(50);

  const connectEn = [...line.querySelectorAll("button")].find(b => b.textContent?.trim() === "Connect an account");
  assert.ok(connectEn, `expected Connect an account button, got: ${line.innerHTML}`);
  assert.equal(connectEn.dataset.tone, "main", "Connect an account in chat stands as the main act");
  const rowEn = line.querySelector(".orbit-action-row");
  const sentenceEn = line.querySelector<HTMLElement>(".orbit-sentence-pattern");
  assert.ok(rowEn && sentenceEn, `expected sentence and action row, got: ${line.innerHTML}`);
  assert.equal(rowEn.contains(sentenceEn), false, "no-account sentence keeps a line of its own outside ActionRow");
  assert.equal(sentenceEn.dataset.size, "text", "chat no-account sentence uses body text size above the field");
  assert.match(sentenceEn.textContent!, /No model account is connected yet, so AlphainO can’t answer\./);
  (host.language as { value: "zh" | "en" }).value = "zh";
  await bench.pass(50);
  const connectZh = [...line.querySelectorAll("button")].find(b => b.textContent?.trim() === "连接账号");
  assert.ok(connectZh, `expected 连接账号 button, got: ${line.innerHTML}`);
  assert.equal(connectZh.dataset.tone, "main");
  assert.match(line.textContent!, /还没有连接模型账号，所以 AlphainO 还不能回答。/);
  const other = line.ownerDocument.createElement("div");
  line.ownerDocument.body.append(other);
  life.own(box.lines!([here], other, undefined, () => {}));
  await bench.pass(50);
  const otherRow = other.querySelector(".orbit-action-row");
  const otherSentence = other.querySelector<HTMLElement>(".orbit-sentence-pattern");
  const otherBtn = [...other.querySelectorAll("button")].find(b => b.textContent?.trim() === "连接账号");
  assert.ok(otherRow && otherSentence && otherBtn, `expected shared strip layout, got: ${other.innerHTML}`);
  assert.equal(otherRow.contains(otherSentence), false, "shared strip sentence keeps a line of its own outside ActionRow");
  assert.equal(otherSentence.dataset.size, "side");
  assert.equal(otherBtn.dataset.tone, "quiet");
  connectZh.click();
  await bench.pass(50);
  assert.equal(setupCalls, 1, "clicking Connect an account opens the setup flow");

  const withAccount = await chatBox(t, here, { models: () => ({ models: [model], accounts: [account] }) });
  withAccount.bench.program.terms = async () => { throw cannot("unavailable", noModel); };
  withAccount.life.own(withAccount.box.line(here, withAccount.line, () => {}));
  await withAccount.bench.pass(50);
  assert.equal([...withAccount.line.querySelectorAll("button")].some(b => b.textContent?.trim() === "Connect an account" || b.textContent?.trim() === "Set up"), false, `account present without model should keep chooser: ${withAccount.line.innerHTML}`);
  assert.match(withAccount.line.textContent!, /AlphainO.*No model has been chosen yet\./);

  accounts = [account];
  bench.program.terms = async () => ({ model: "openai/gpt-5", thinking: "high", account: "account:personal", destination: "api.openai.com", seal: "seal-gpt5" });
  await bench.soon(bench.orbit.part(modelModule.id).stop());
  await bench.soon(bench.orbit.part(modelModule.id).start());
  (host.language as { value: "zh" | "en" }).value = "en";
  await bench.pass(50);
  assert.match(line.textContent!, /AlphainO.*GPT-5.*High.*OpenAI.*api\.openai\.com/);
  press();
  assert.deepEqual(await write("What should I do next?"), { done: true, made: source });
});
