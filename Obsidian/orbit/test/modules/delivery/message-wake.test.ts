import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { turnOf } from "../../../src/contracts/alphaino.ts";
import { createRequest, requests } from "../../../src/contracts/agent.ts";
import type { ComposerOptions, FieldsService } from "../../../src/contracts/editor.ts";
import { commentModule, commentOf, threadOf, comments, getThread, listThreads, threads } from "../../../src/contracts/comment.ts";
import { dailyRemote } from "../../../src/contracts/crew.ts";
import { allow, letters, send, type Route } from "../../../src/contracts/delivery.ts";
import { updateAgent } from "../../../src/contracts/identity.ts";
import { asking, asks, digestOf, recipients, TRIGGER, type Asker, type Picked, type Wish } from "../../../src/contracts/mention.ts";
import {
  createFromOrbit, createMessage, messageOf, messages, withdrawMessage,
  type MessageKey, type Recipient,
} from "../../../src/contracts/message.ts";
import { dialogs, updateSettings, type Draw } from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { read, restore, verify } from "../../../src/modules/delivery/proof.ts";
import { noteCalls } from "../../../src/modules/mention/note-calls.ts";
import { underMessage } from "../../../src/modules/delivery/view.ts";
import { inlay, mount, state, type Screens } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { SINCE } from "../comment/anchor-stand.ts";
import { agent, Mac, note, pair } from "./pair.ts";

const wishOf = (to: Mac, model: string | null = null, thinking: string | null = null): Wish => ({ model, thinking, at: to.address });

async function messagePair(t: TestContext, ui?: { bob?: ReturnType<typeof domHost>; alice?: ReturnType<typeof domHost>; passages?: boolean }) {
  const bob = new Mac("Bob", 11), alice = new Mac("Alice", 22);
  bob.messages = alice.messages = true;
  bob.signs = alice.signs = true;
  if (ui?.bob) bob.ui = ui.bob;
  if (ui?.passages) bob.passages = alice.passages = true;
  if (ui?.alice) alice.ui = ui.alice;
  for (const mac of [bob, alice]) { await mac.open(); t.after(() => mac.orbit.close()); }
  await alice.press(updateAgent, { name: "AlphainO", agent, answers: true });
  await bob.copy(alice); await alice.copy(bob);
  await bob.trust(alice); await alice.trust(bob);
  await bob.copy(alice); await alice.copy(bob);
  return { alice, bob };
}

function makeMessageAsk(from: Mac, to: Mac, key: string, words: string, wish: Wish, names: readonly { from: number; to: number; target: { to: "agent"; person: string; agent: string } }[] = []) {
  const msgKey = messageOf(key, { person: from.person }, false);
  const target = { to: "agent" as const, person: to.person, agent };
  const [base] = asks({
    key, asker: from.person, words, answer: "reply", names: [...names],
    to: [{ agent: target, wish }],
    about: [{ on: { to: "item", item: msgKey }, why: "here", seen: null, words: null }],
  });
  return {
    message: msgKey,
    input: { ask: base!, until: new Date(from.clock.now() + 60_000).toISOString(), to: to.address },
  };
}

async function postAndSend(from: Mac, to: Mac, key: string, words: string, wish: Wish, extraTo: readonly Recipient[] = [], names: readonly { from: number; to: number; target: { to: "agent"; person: string; agent: string } }[] = []) {
  const { message, input } = makeMessageAsk(from, to, key, words, wish, names);
  const { plan } = await from.orbit.me.call(send, input, { dry: true });
  await from.press(createMessage, {
    to: [{ to: "agent", person: to.person, agent }, ...extraTo],
    text: words,
    ...(names.length ? { names: [...names] } : {}),
    sending: key,
  });
  await from.press(send, input, plan?.seal);
  return { message, ask: input.ask, input };
}

test("one review asks locally below and remotely in one anchored team comment, even on a second press", { tags: ["mention.ask-here", "delivery.send", "comment.write"] }, async t => {
  const ui = domHost();
  t.after(() => ui.dispose());
  const { alice, bob } = await messagePair(t, { bob: ui, passages: true });
  const stay = bob.orbit.me;
  let asker: Asker | undefined;
  t.after(stay.items(asking, items => { asker = items[0]?.code; }));
  await bob.rest();
  const key = "note:paragraph", comment = commentOf(key), words = "@Alice @Bob Count the rows?", at = note + "/p/abc";
  let shared = true, opened: unknown;
  const path = "Table.md";
  const calls = noteCalls(stay, {
    host: ui.host, here: ui.ground, notes: { text: async () => words },
    open: async (_dialog: unknown, input: unknown) => { opened = input; },
  } as unknown as Screens, state([]), () => ({ privacy: () => shared ? "shared" : "private", keyOf: () => note }));
  const send = async (extra = false) => asker!.send(await calls.prepare({
    key, asker: bob.person, words, source: null,
    about: [{ on: { to: "place", place: at }, seen: SINCE, words, why: "here" }],
    answer: "below", names: [], dropped: [], at: new Date(bob.clock.now()).toISOString(),
    to: [{ agent: { person: bob.person, agent }, wish: null }, { agent: { person: alice.person, agent }, wish: wishOf(alice) },
      ...extra ? [{ agent: { person: "Carol", agent }, wish: wishOf(alice) }] : []],
    press: bob.orbit.press(), terms: asker!.terms(),
    leave: async () => undefined,
  }, note, path, words));
  shared = false;
  await assert.rejects(send(), { code: "not-shared" });
  const privateLine = ui.win.document.createElement("div");
  const refusal = mount(ui.host, privateLine, () => calls.blocked(path, { person: alice.person, agent }));
  assert.match(privateLine.textContent!, /Only you can see this note/);
  privateLine.querySelector("button")!.click();
  assert.deepEqual(opened, { to: [{ to: "agent", person: alice.person, agent }] });
  refusal.end();
  assert.equal([...stay.all(comments)].length, 0);
  shared = true;
  const tooMany = await send(true);
  assert.ok("stopped" in tooMany && tooMany.says?.en.includes("one colleague"));
  const stale = send();
  await bob.rest();
  shared = false;
  ui.win.document.querySelector<HTMLButtonElement>(".orbit-confirm button")!.click();
  await assert.rejects(stale, { code: "changed" });
  assert.equal([...stay.all(comments)].length, 0);
  shared = true;
  const first = send();
  await bob.rest();
  const review = ui.win.document.querySelector(".orbit-confirm");
  assert.match(review?.textContent ?? "", /team can see it/);
  assert.equal([...stay.all(comments)].length, 0);
  assert.deepEqual(await send(), { stopped: "leaving" });
  review!.querySelector("button")!.click();
  const out = await first;
  assert.ok("asked" in out, JSON.stringify(out));
  assert.equal(out.asked.length, 2, JSON.stringify(out.open));
  await bob.rest();
  assert.equal(bob.program.runs[0]?.ask.answer, "below");
  assert.equal(bob.program.runs[0]?.ask.about[0].on.to, "place");
  assert.equal(stay.get(threads, threadOf(comment))?.anchors.length, 1);
  assert.equal(stay.get(comments, comment)?.said.text, words);
  assert.deepEqual(await send(), { stopped: "sent" });
  await alice.copy(bob);
  await alice.permit(bob);
  assert.equal(alice.program.runs.length, 1);
  const ask = alice.program.runs[0]!.ask;
  assert.equal(ask.answer, "reply");
  assert.deepEqual(ask.about.map(h => h.on), [{ to: "item", item: comment }, { to: "file", file: note }]);
  await alice.reaches(ask.request, "answered");
  await bob.copy(alice);
  assert.equal([...stay.all(comments)].filter(c => c.thread === threadOf(comment) && c.said.text === "The totals agree.").length, 1);
});

test("a private chat publishes only the current words after a fresh yes and links to the signed answer", { tags: ["mention.ask", "delivery.send", "message.write"] }, async t => {
  const ui = domHost();
  t.after(() => ui.dispose());
  const { alice, bob } = await messagePair(t, { bob: ui });
  let asker: Asker | undefined;
  t.after(bob.orbit.me.items(asking, items => { asker = items[0]?.code; }));
  await bob.rest();
  const root = ui.win.document.createElement("div");
  ui.win.document.body.append(root);
  const send = asker!.box.send(root, ui.life, {
    source: turnOf, byMessage: true, otherwise: () => null,
    about: () => [{ on: { to: "file", file: "file:hidden" }, seen: "old", words: "PRIVATE PASSAGE", why: "chosen" }],
    write: async ({ words }) => { assert.equal(words, question); },
  });
  const question = "@Alice Check the figures?", key = "one-turn", source = turnOf(key);
  const target = { to: "agent", person: alice.person, agent };
  const submit = () => {
    root.dispatchEvent(new ui.win.Event("click"));
    return send(question, { key, action: "send", question: "none", base: undefined, lapsed: [], picks: [
      { id: "a", trigger: TRIGGER, text: "@Alice", from: 0, to: 6, value: JSON.stringify({ target, wish: wishOf(alice), ask: true }) },
    ] });
  };
  const dialog = () => ui.win.document.querySelector(".orbit-confirm");
  const button = (pos: number) => dialog()!.querySelectorAll("button")[pos]!;
  const cancelled = submit();
  await bob.rest();
  assert.ok(dialog()?.textContent?.includes(question), "review shows the exact outbound question");
  assert.doesNotMatch(dialog()!.textContent!, /PRIVATE PASSAGE/);
  button(1).click();
  assert.ok("failed" in await cancelled);
  assert.equal([...bob.orbit.me.all(messages)].length, 0);
  const pending = submit();
  await bob.rest();
  assert.match(dialog()!.textContent!, /nothing else from this chat/);
  button(0).click();
  assert.ok("done" in await pending);
  await bob.rest();
  const [message] = [...bob.orbit.me.all(messages)];
  assert.deepEqual(message?.said, { text: question, names: [] });
  assert.deepEqual(message?.about, []);
  assert.deepEqual(message?.to, [target]);
  assert.ok(![...bob.disk.data.values()].some(line => line.includes("PRIVATE PASSAGE")));
  const link = ui.win.document.createElement("div");
  t.after(asker!.box.under(source, link));
  await bob.rest();
  assert.match(link.textContent!, /Asked .* by message/);
  await submit();
  assert.equal([...bob.orbit.me.all(messages)].length, 1);
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0);
  await alice.permit(bob);
  const [run] = alice.program.runs;
  assert.equal(run!.ask.words, question);
  assert.deepEqual(run!.ask.about.map(h => h.on), [{ to: "item", item: message!.message }]);
  await alice.reaches(run!.ask.request, "answered");
  await bob.copy(alice);
  assert.match(link.textContent!, /answered/);
  assert.equal(alice.program.runs.length, 1);
  const got = (await bob.orbit.me.call(listThreads, { on: [message!.message] })).out.threads;
  assert.equal((await bob.orbit.me.call(getThread, { thread: got[0]!.thread })).out.comments[0]!.text, "The totals agree.");
});

test("an agent can propose only one addressed line; only its owner's approval asks, even after an earlier send", { tags: ["mention.ask", "delivery.send"] }, async t => {
  const ui = domHost();
  t.after(() => ui.dispose());
  const { alice, bob } = await messagePair(t, { bob: ui });
  const earlier = await postAndSend(bob, alice, "known-device", "Earlier message", wishOf(alice));
  let asker: Asker | undefined;
  t.after(bob.orbit.me.items(asking, items => { asker = items[0]?.code; }));
  await bob.rest();
  const place = ui.win.document.createElement("div");
  ui.win.document.body.append(place);
  const turn = turnOf("answer");
  const endQuote = asker!.box.under(turn, place, "> @{Alice@AlphainO} quoted only");
  await bob.rest();
  assert.ok(!place.querySelector("button"));
  endQuote();
  t.after(asker!.box.under(turn, place, "Private analysis.\n\n@{Alice@AlphainO} Verify Friday’s total?\n\nPrivate footnote."));
  await bob.rest();
  assert.match(place.textContent!, /Review proposed question/);
  place.querySelector("button")!.click();
  await bob.rest();
  const review = ui.win.document.querySelector(".orbit-confirm")!;
  assert.match(review.textContent!, /Verify Friday’s total/);
  assert.match(review.textContent!, /model credits/);
  assert.doesNotMatch(review.textContent!, /Private/);
  assert.equal([...bob.orbit.me.all(messages)].length, 1);
  review.querySelector("button")!.click();
  await bob.rest();
  const made = [...bob.orbit.me.all(messages)].filter(row => row.message !== earlier.message);
  assert.equal(made.length, 1);
  assert.equal(made[0]!.said.text, "Verify Friday’s total?");
  assert.equal(made[0]!.$.made.by?.agent, undefined);
  assert.equal(made[0]!.$.made.by?.person, bob.person);
  assert.match(place.textContent!, /Asked .* by message/);
});

test("two Macs: picked agent message runs once with chosen model/thinking, reply stands under message on both sides, restart and duplicate delivery do not rerun", { tags: ["delivery.send", "delivery.proof", "message.write", "mention.wish"] }, async t => {
  const { alice, bob } = await messagePair(t);
  alice.program.current = { ...alice.program.current, thinking: "high" };
  const wish = wishOf(alice, "small-1", "high");
  const { message, ask } = await postAndSend(bob, alice, "msg-1", "Please verify the release checklist.", wish);

  assert.equal((await bob.state(ask.request)).state, "unheard");
  await alice.copy(bob);
  assert.equal((await alice.state(ask.request)).state, "arrived");
  assert.equal(alice.program.runs.length, 0, "waiting for Alice approval before running");

  await alice.permit(bob, true);
  assert.equal(alice.program.runs.length, 1);
  assert.deepEqual(alice.program.runs[0]!.ask.wish, wish);
  await alice.reaches(ask.request, "answered");

  const aliceThreads = (await alice.orbit.me.call(listThreads, { on: [message] })).out.threads;
  assert.equal(aliceThreads.length, 1);
  const aliceGot = (await alice.orbit.me.call(getThread, { thread: aliceThreads[0]!.thread })).out;
  assert.equal(aliceGot.comments[0]?.text, "The totals agree.");

  await bob.copy(alice);
  assert.equal((await bob.state(ask.request)).state, "answered");
  const bobThreads = (await bob.orbit.me.call(listThreads, { on: [message] })).out.threads;
  assert.equal(bobThreads.length, 1);
  const bobGot = (await bob.orbit.me.call(getThread, { thread: bobThreads[0]!.thread })).out;
  assert.equal(bobGot.comments[0]?.text, "The totals agree.");

  await alice.copy(bob);
  await alice.restart();
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1, "duplicate delivery and restart must never rerun");

  const dup = makeMessageAsk(bob, alice, "msg-1-dup", "Please verify the release checklist.", wish);
  const dupOnSameMsg = {
    ...dup.input,
    ask: (() => {
      const a = {
        ...dup.input.ask,
        about: [{ on: { to: "item" as const, item: message }, why: "here" as const, seen: null, words: null }] as const,
      };
      return { ...a, digest: digestOf(a) };
    })(),
  };
  await assert.rejects(async () => { await bob.orbit.me.call(send, dupOnSameMsg, { dry: true }); }, { code: "reused" });
});

test("eight+ ways that must call nobody: everyone, person, pasted @, synced text without letter, quotes, code, agent-authored, private, old, asWritten, automatic, legacy agents-of", { tags: ["delivery.proof", "message.write", "mention.ask"] }, async t => {
  const { alice, bob } = await messagePair(t);
  await alice.permit(bob, true);

  const target = { to: "agent" as const, person: alice.person, agent };
  const val = JSON.stringify({ target, wish: { model: null, thinking: null, at: alice.address }, ask: true });
  const pickAt = (body: string): Picked => {
    const at = body.indexOf("@Alice/AlphainO");
    return { trigger: TRIGGER, from: at, to: at + "@Alice/AlphainO".length, text: "@Alice/AlphainO", value: val };
  };

  assert.deepEqual(recipients([], parse("@Alice/AlphainO please check"), null, []).to, [], "pasted @ calls nobody");
  const quoted = "> @Alice/AlphainO please check";
  assert.deepEqual(recipients([pickAt(quoted)], parse(quoted), null, []).to, [], "@ in quote calls nobody");
  const inlineCode = "Run `@Alice/AlphainO` please";
  assert.deepEqual(recipients([pickAt(inlineCode)], parse(inlineCode), null, []).to, [], "@ in inline code calls nobody");
  const fencedCode = "```\n@Alice/AlphainO\n```";
  assert.deepEqual(recipients([pickAt(fencedCode)], parse(fencedCode), null, []).to, [], "@ in fenced code calls nobody");

  const { message: syncedOnly } = await bob.press(createMessage, {
    to: [{ to: "agent", person: alice.person, agent }],
    text: "@Alice/AlphainO synced without a signed letter",
    sending: "synced-no-letter",
  });
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0, "synced message text alone starts nobody");
  assert.ok(alice.orbit.me.get(messages, syncedOnly));

  const tryDirectSend = async (msgKey: MessageKey, body: string, sendingKey: string) => {
    const [base] = asks({
      key: sendingKey, asker: bob.person, words: body, answer: "reply", names: [],
      to: [{ agent: target, wish: wishOf(alice) }],
      about: [{ on: { to: "item", item: msgKey }, why: "here", seen: null, words: null }],
    });
    await assert.rejects(
      async () => { await bob.orbit.me.call(send, { ask: base!, until: new Date(bob.clock.now() + 60_000).toISOString(), to: alice.address }, { dry: true }); },
      { code: "rule" },
    );
  };

  const { message: toEveryone } = await bob.press(createMessage, { to: [{ to: "everyone" }], text: "Hello everyone", sending: "m-everyone" });
  await tryDirectSend(toEveryone, "Hello everyone", "req-everyone");

  const { message: toPerson } = await bob.press(createMessage, { to: [{ to: "person", person: alice.person }], text: "Hello Alice", sending: "m-person" });
  await tryDirectSend(toPerson, "Hello Alice", "req-person");

  const { out: { message: fromAgent } } = await bob.orbit.as({ person: bob.person, agent: { id: "pi" } }, "agent").call(createMessage, {
    to: [{ to: "agent", person: alice.person, agent }],
    text: "Agent trying to wake remote agent",
    sending: "m-agent-authored",
  });
  await bob.rest();
  await tryDirectSend(fromAgent, "Agent trying to wake remote agent", "req-agent-authored");
  await assert.rejects(async () => {
    const [localAsk] = asks({
      key: "local-from-agent", asker: bob.person, words: "Agent trying to wake local agent", answer: "reply", names: [],
      to: [{ agent: { person: bob.person, agent }, wish: null }],
      about: [{ on: { to: "item", item: fromAgent }, why: "here", seen: null, words: null }],
    });
    await bob.orbit.me.call(createRequest, { ask: localAsk!, until: new Date(bob.clock.now() + 60_000).toISOString() }, { dry: true });
  }, { code: "rule" });

  const { out: { message: fromOrbit } } = await bob.orbit.me.call(createFromOrbit, {
    matter: "check/auto-1",
    to: [{ to: "agent", person: alice.person, agent }],
    text: "Automatic Orbit notice",
  }, { press: bob.orbit.press() });
  await bob.rest();
  await tryDirectSend(fromOrbit, "Automatic Orbit notice", "req-auto");

  const stubRoute = (msgKey: MessageKey, body: string, key: string): Route => {
    const [base] = asks({
      key, asker: bob.person, words: body, answer: "reply", names: [],
      to: [{ agent: target, wish: wishOf(alice) }],
      about: [{ on: { to: "item", item: msgKey }, why: "here", seen: null, words: null }],
    });
    return {
      request: base!.request, digest: base!.digest, until: new Date(bob.clock.now() + 60_000).toISOString(),
      message: msgKey, picked: true,
      from: { ...bob.address, person: bob.person }, to: { ...alice.address, person: alice.person, agent },
    };
  };
  const fakeLook = (row: unknown) => ({
    get: () => row as never,
    all: () => [] as never,
    fate: () => "here" as const,
  });
  const baseRow = bob.orbit.me.get(messages, syncedOnly)!;
  assert.equal(restore(fakeLook({ ...baseRow, $: { ...baseRow.$, private: true } }), stubRoute(syncedOnly, baseRow.said.text, "r-priv")), "changed", "private message never wakes remote");
  assert.equal(restore(fakeLook({ ...baseRow, $: { ...baseRow.$, made: { ...baseRow.$.made, old: { edition: "team", place: "p", at: "2025-01-01T00:00:00.000Z" } } } }), stubRoute(syncedOnly, baseRow.said.text, "r-old")), "changed", "old-version message never wakes remote");
  assert.equal(restore(fakeLook({ ...baseRow, asWritten: { to: ["Alice"], sure: false, late: false, with: [], about: [] } }), stubRoute(syncedOnly, baseRow.said.text, "r-uncertain")), "changed", "uncertain asWritten message never wakes remote");
  assert.equal(restore(fakeLook({ ...baseRow, to: [{ to: "agents-of", person: alice.person }] }), stubRoute(syncedOnly, baseRow.said.text, "r-wildcard")), "changed", "legacy agents-of wildcard never wakes remote");
  assert.equal(alice.program.runs.length, 0);
});

test("changed model, thinking level, or message text breaks signature/digest; unavailable model is refused rather than substituted", { tags: ["delivery.proof", "delivery.check", "mention.wish"] }, async t => {
  const { alice, bob } = await messagePair(t);
  await alice.permit(bob, true);
  alice.program.current = { ...alice.program.current, thinking: "high" };
  const { ask } = await postAndSend(bob, alice, "msg-tamper", "Original message text", wishOf(alice, "small-1", "high"));
  const [row] = [...bob.orbit.me.all(letters)];
  assert.ok(row);
  const decoded = read(row.line)!;
  await alice.copy(bob, line => !line.includes(letters.id));

  assert.equal(restore(alice.orbit.me, { ...decoded.route, model: "big-9" }), "changed");
  assert.equal(restore(alice.orbit.me, { ...decoded.route, thinking: "low" }), "changed");
  const forged = { key: row.key, line: row.line.replaceAll('"small-1"', '"big-9"'), signature: row.signature };
  assert.deepEqual(await verify(alice.identity, forged), { letter: null, aside: { why: "broken" } });

  const { ask: badModelAsk } = await postAndSend(bob, alice, "msg-bad-model", "Ask with unavailable model", wishOf(alice, "nonexistent-model", "high"));
  await alice.copy(bob, line => !line.includes(ask.request));
  assert.equal(alice.program.runs.length, 0);
  assert.equal((await alice.state(badModelAsk.request)).state, "refused");
  assert.equal((await alice.state(badModelAsk.request)).events.at(-1)?.why, "unavailable");
  await bob.copy(alice);
  assert.equal((await bob.state(badModelAsk.request)).events.at(-1)?.why, "unavailable");
  assert.equal((await bob.state(ask.request)).state, "unheard");
});

test("daily remote limit (Q05) on message requests asks once when reached", { tags: ["delivery.check", "delivery.reach", "agent.rules"] }, async t => {
  const { alice, bob } = await messagePair(t);
  await alice.permit(bob, true);
  await alice.press(updateSettings, { for: "device", set: { [dailyRemote.id]: 1 } });

  const first = await postAndSend(bob, alice, "msg-q05-1", "First message today", wishOf(alice));
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1);
  assert.equal((await alice.state(first.ask.request)).state, "answered");

  const second = await postAndSend(bob, alice, "msg-q05-2", "Second message hits daily limit", wishOf(alice));
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1, "limit reached pauses for one-time approval");
  assert.equal((await alice.state(second.ask.request)).state, "arrived");

  await alice.press(allow, { key: bob.address.key, agent, request: second.ask.request, allow: true });
  assert.equal(alice.program.runs.length, 2, "Allow once overrides daily limit for this message");
  assert.equal((await alice.state(second.ask.request)).state, "answered");
  await bob.copy(alice);
  assert.equal((await bob.state(second.ask.request)).state, "answered");
});

test("withdrawing a message stops unfinished requests both before start and while working", { tags: ["message.withdraw", "delivery.send", "delivery.proof"] }, async t => {
  const { alice, bob } = await messagePair(t);

  const beforeStart = await postAndSend(bob, alice, "msg-stop-before", "Cancel before Alice approves", wishOf(alice));
  await alice.copy(bob);
  assert.equal((await alice.state(beforeStart.ask.request)).state, "arrived");
  const rev1 = bob.orbit.me.get(messages, beforeStart.message)!.$.revision;
  await bob.orbit.me.call(withdrawMessage, { message: beforeStart.message }, { press: bob.orbit.press(), expect: rev1 });
  await bob.rest();
  await alice.copy(bob);
  await alice.permit(bob, true);
  assert.equal(alice.program.runs.length, 0, "withdrawn before start must never run");
  assert.equal((await alice.state(beforeStart.ask.request)).state, "refused");
  assert.equal((await alice.state(beforeStart.ask.request)).events.at(-1)?.why, "stopped");

  let releaseWork: (() => void) | undefined;
  let aborted = false;
  alice.program.work = handoff => new Promise(resolve => {
    handoff.signal.addEventListener("abort", () => { aborted = true; resolve(null); }, { once: true });
    releaseWork = () => { void alice.reply(handoff).then(resolve); };
  });
  const whileWorking = await postAndSend(bob, alice, "msg-stop-working", "Cancel while Alice is working", wishOf(alice));
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1);
  assert.equal((await alice.state(whileWorking.ask.request)).state, "started");
  assert.equal(aborted, false);

  const rev2 = bob.orbit.me.get(messages, whileWorking.message)!.$.revision;
  await bob.orbit.me.call(withdrawMessage, { message: whileWorking.message }, { press: bob.orbit.press(), expect: rev2 });
  await bob.rest();
  await alice.copy(bob);
  assert.equal(aborted, true, "withdrawing message aborts active remote work");
  assert.equal((await alice.state(whileWorking.ask.request)).state, "refused");
  assert.equal((await alice.state(whileWorking.ask.request)).events.at(-1)?.why, "stopped");
  assert.equal((await alice.orbit.me.call(listThreads, { on: [whileWorking.message] })).out.threads.length, 0);
  assert.ok(releaseWork);
});

test("old dev.24 comment letters without message/model/thinking stay valid; malformed letters with both or neither are rejected", { tags: ["delivery.proof"] }, async t => {
  const { alice, bob } = await pair(t);
  await alice.permit(bob, true);
  const { request } = await bob.send(alice, "old-comment-key");
  const [row] = [...bob.orbit.me.all(letters)];
  assert.ok(row);
  const parsed = JSON.parse(row.line) as { route: Record<string, unknown> };
  assert.equal("message" in parsed.route, false);
  assert.equal("model" in parsed.route, false);
  assert.equal("thinking" in parsed.route, false);

  const decoded = read(row.line);
  assert.ok(decoded && decoded.route.comment && !decoded.route.message);
  await alice.copy(bob);
  assert.equal((await alice.state(request)).state, "answered");

  const withBoth = JSON.stringify({ ...parsed, route: { ...parsed.route, message: "message:extra123" } });
  assert.equal(read(withBoth), null, "letter with both comment and message is rejected");
  const { comment: _drop, ...routeWithoutTarget } = parsed.route;
  const withNeither = JSON.stringify({ ...parsed, route: routeWithoutTarget });
  assert.equal(read(withNeither), null, "letter with neither comment nor message is rejected");
});

test("circle-of-readers privacy: message reply never leaks to non-recipients (Carol or unaddressed agent)", { tags: ["access.sight", "message.board", "delivery.proof"] }, async t => {
  const { alice, bob } = await messagePair(t);
  const carol = new Mac("Carol", 33);
  carol.messages = true;
  await carol.open();
  t.after(() => carol.orbit.close());

  await alice.permit(bob, true);
  const { message } = await postAndSend(bob, alice, "msg-circle", "Secret between Bob and Alice agent", wishOf(alice));
  await alice.copy(bob);
  await bob.copy(alice);
  await carol.copy(bob);
  await carol.copy(alice);

  const bobThreads = (await bob.orbit.me.call(listThreads, { on: [message] })).out.threads;
  assert.equal(bobThreads.length, 1);
  const replyThreadId = bobThreads[0]!.thread;
  const bobGot = (await bob.orbit.me.call(getThread, { thread: replyThreadId })).out;
  assert.equal(bobGot.comments[0]?.text, "The totals agree.");

  assert.equal(carol.orbit.me.get(messages, message), undefined, "Carol cannot see message");
  assert.deepEqual([...carol.orbit.me.all(threads)], [], "Carol cannot see reply thread via kernel eye");
  assert.deepEqual([...carol.orbit.me.all(comments)], [], "Carol cannot see reply comment via kernel eye");
  assert.deepEqual((await carol.orbit.me.call(listThreads, { on: [message] })).out.threads, []);
  await assert.rejects(async () => { await carol.orbit.me.call(getThread, { thread: replyThreadId }); }, { code: "missing" });

  const scout = alice.orbit.stay(alice.orbit.as({ person: alice.person, agent: { id: "scout" } }, "agent"), t.signal);
  assert.equal(scout.get(messages, message), undefined, "unaddressed agent cannot see message");
  assert.deepEqual([...scout.all(threads)], [], "unaddressed agent cannot see reply thread");
  assert.deepEqual([...scout.all(comments)], [], "unaddressed agent cannot see reply comment");
});

test("UI: comments part includes message, delivery.on-message renders remote states, and mention box.lines exposes model/level and Leave out", { tags: ["delivery.reach", "mention.wish", "message.board"] }, async t => {
  const commentsPart = commentModule.gives?.find(g => g.id === "comments");
  assert.ok(commentsPart && (commentsPart.data as { on: readonly string[] }).on.includes("message"));

  const aliceUi = domHost(), bobUi = domHost();
  t.after(() => { aliceUi.dispose(); bobUi.dispose(); });
  const { alice, bob } = await messagePair(t, { alice: aliceUi, bob: bobUi });
  const { message } = await postAndSend(bob, alice, "msg-ui", "Check UI status", wishOf(alice, null, "high"));
  await alice.copy(bob);

  const el = aliceUi.win.document.createElement("div");
  aliceUi.win.document.body.append(el);
  const stop = new AbortController();
  t.after(() => stop.abort());
  const stay = alice.orbit.stay(alice.orbit.me, stop.signal);
  inlay(underMessage(() => alice.identity), el, aliceUi.life, stay, {
    host: aliceUi.host, input: { item: message }, pressed: () => alice.orbit.press(),
  });
  await alice.rest();
  assert.match(el.textContent ?? "", /approval is needed|Allow once/i);

  let bobAsker: Asker | undefined;
  const stopItems = bob.orbit.me.items(asking, items => { bobAsker = items[0]?.code; });
  t.after(stopItems);
  await bob.rest();
  assert.ok(bobAsker?.box.lines, "AskingBox exposes lines for recipient-picked agents");

  const slot = bobUi.win.document.createElement("div");
  bobUi.win.document.body.append(slot);
  let leftOut = false;
  const stopLines = bobAsker.box.lines(
    [{ agent: { person: alice.person, agent }, wish: wishOf(alice, null, "high") }],
    slot,
    () => {},
    () => { leftOut = true; },
  );
  t.after(stopLines);
  await bob.rest();
  const text = slot.textContent ?? "";
  assert.match(text, /AlphainO/i);
  assert.match(text, /High/i, "remote agent line displays editable thinking level");
  const leaveBtn = [...slot.querySelectorAll("button")].find(b => b.textContent?.trim() === "Don’t ask for an answer");
  assert.ok(leaveBtn, "recipient-picked agent line offers Leave out button");
  leaveBtn.click();
  assert.equal(leftOut, true, "clicking Leave out removes agent from called list");
});

test("composeDialog end-to-end: pre-Send summary, Leave out keeps reader without waking, first-time colleague wake asks once", { tags: ["message.write", "delivery.send", "mention.ask"] }, async t => {
  const bobUi = domHost();
  t.after(() => bobUi.dispose());
  let bodyText = "";
  let keySeq = 0;
  let lastSendDone: Promise<unknown> | undefined;
  const fakeFields: FieldsService = (() => ({
    field(element: HTMLElement, options: { text?: string; onInput?: () => void }) {
      const input = element.ownerDocument.createElement("input");
      input.value = options.text ?? "";
      input.addEventListener("input", () => options.onInput?.());
      element.append(input);
      return {
        get text() { return input.value; },
        set text(v: string) { input.value = v; },
        get empty() { return !input.value.trim(); },
        focus() {},
      };
    },
    composer(element: HTMLElement, options: ComposerOptions) {
      const doc = element.ownerDocument;
      const root = doc.createElement("div");
      root.className = "orbit-composer";
      const area = doc.createElement("textarea");
      area.className = "cm-content";
      area.value = bodyText;
      area.addEventListener("input", () => { bodyText = area.value; });
      const foot = doc.createElement("div");
      foot.className = "orbit-composer-foot";
      const btn = doc.createElement("button");
      btn.className = "mod-cta";
      btn.textContent = options.sendLabel ?? "Send";
      const runSend = async () => {
        const key = "compose-send-" + String(++keySeq);
        const res = await options.send(area.value, { key, picks: [], lapsed: [], base: undefined, action: "send", question: "none" });
        if ("done" in res) element.dispatchEvent(new doc.defaultView!.Event("orbit-sent"));
        return res;
      };
      btn.addEventListener("click", () => { lastSendDone = runSend(); });
      foot.append(btn);
      root.append(area, foot);
      element.append(root);
      return {
        state: "draft" as const,
        field: {
          get text() { return area.value; },
          set text(v: string) { area.value = v; bodyText = v; },
          get empty() { return !area.value.trim(); },
          focus() {},
        },
        send: runSend,
      };
    },
  })) as unknown as FieldsService;

  const bob = new Mac("Bob", 41), alice = new Mac("Alice", 42);
  bob.messages = alice.messages = true;
  bob.signs = alice.signs = true;
  bob.ui = bobUi;
  bob.fields = fakeFields;
  for (const mac of [bob, alice]) { await mac.open(); t.after(() => mac.orbit.close()); }
  await alice.press(updateAgent, { name: "AlphainO", agent, answers: true });
  await bob.copy(alice); await alice.copy(bob);
  await bob.trust(alice); await alice.trust(bob);
  await bob.copy(alice); await alice.copy(bob);
  await alice.permit(bob, true);

  let drawCompose: Draw | undefined;
  const stopDlgs = bob.orbit.me.items(dialogs, items => {
    const found = items.find(i => i.id === "message.new");
    if (found?.code) drawCompose = found.code;
    else if (found && !drawCompose) void found.load().then(code => { drawCompose = code; }, () => {});
  });
  t.after(stopDlgs);
  const flush = async () => {
    await bob.rest();
    await new Promise(resolve => setImmediate(resolve));
    bobUi.flushFrames();
    await bob.rest();
    await new Promise(resolve => setImmediate(resolve));
    bobUi.flushFrames();
  };
  await flush();
  stopDlgs();
  assert.ok(drawCompose, "message.new dialog registered");

  const openCompose = async (text: string) => {
    bodyText = text;
    const hostEl = bobUi.win.document.createElement("div");
    bobUi.win.document.body.append(hostEl);
    const abort = new AbortController();
    const stay = bob.orbit.stay(bob.orbit.me, abort.signal);
    const life = bobUi.life.child();
    inlay(drawCompose!, hostEl, life, stay, {
      host: bobUi.host,
      input: { to: [{ to: "agent", person: alice.person, agent }] },
      pressed: () => bob.orbit.press(),
      close: () => { abort.abort(); life.end(); hostEl.remove(); },
    });
    await flush();
    return {
      el: hostEl,
      close: () => { abort.abort(); life.end(); hostEl.remove(); },
    };
  };

  const draft = await openCompose("");
  const area = draft.el.querySelector<HTMLTextAreaElement>("textarea")!;
  area.value = "Unsent @Alice";
  area.dispatchEvent(new bobUi.win.Event("input", { bubbles: true }));
  const click = async (selector: string, text: string) => {
    const control = [...bobUi.win.document.querySelectorAll<HTMLElement>(selector)].find(one => (one.querySelector(".orbit-person-mark-name") ?? one).textContent?.trim() === text);
    assert.ok(control, text + ": " + bobUi.win.document.body.textContent?.slice(-350));
    control.click();
    await flush();
  };
  for (const action of ["Ask for a reply", "Invite co-senders"]) {
    await click("button", action);
    await click("[role=option]", "Alice");
    await click("button", "Done");
  }
  assert.match(draft.el.textContent ?? "", /Ask Alice to reply/);
  assert.match(draft.el.textContent ?? "", /Invite Alice to co-send/);
  const expanded = draft.el.querySelector(".orbit-composer-under > p")!.textContent ?? "";
  assert.match(expanded, /^Readers: /);
  assert.match(expanded, /AlphainO/);
  assert.match(expanded, /(?:^|, )Alice(?:,|$)/, "an invited reader outside To must be named");
  draft.close();
  await flush();
  assert.equal([...bob.orbit.me.all(messages)].length, 0);
  assert.equal([...bob.orbit.me.all(letters)].length, 0);

  const d1 = await openCompose("Read this later without waking");
  assert.match(d1.el.textContent ?? "", /Ask for a reply/);
  assert.match(d1.el.textContent ?? "", /Invite co-senders/);
  assert.equal(d1.el.querySelector(".orbit-composer-under > p")?.textContent, "Only the recipients can read it.");
  assert.match(d1.el.textContent ?? "", /Advanced settings: Days on the message board(?!\.)/);
  assert.doesNotMatch(d1.el.textContent ?? "", /Starts no agent/);
  const askSlot1 = d1.el.querySelector<HTMLElement>('[data-slot="ask"]');
  assert.ok(askSlot1 && /AlphainO/i.test(askSlot1.textContent ?? ""), "ask slot lists picked agent before Send");
  const leaveBtn = [...askSlot1.querySelectorAll("button")].find(b => b.textContent?.trim() === "Don’t ask for an answer");
  assert.ok(leaveBtn, "Leave out button shown in ask slot");
  leaveBtn.click();
  await flush();
  assert.match(d1.el.textContent ?? "", /Starts no agent/, "summary updates to Starts no agent after Leave out");
  d1.el.querySelector<HTMLButtonElement>(".orbit-composer-foot button.mod-cta")!.click();
  await flush();
  await lastSendDone;
  await flush();
  assert.equal([...bob.orbit.me.all(messages)].length, 1, "message posted even after Leave out");
  assert.deepEqual([...bob.orbit.me.all(messages)][0]!.to, [{ to: "agent", person: alice.person, agent }], "agent remains in Who reads");
  const reopened = [...bob.orbit.me.all(messages)][0]!;
  assert.equal(reopened.askReply?.length ?? 0, 0);
  assert.equal(reopened.coSenders?.length ?? 0, 0);
  assert.equal([...bob.orbit.me.all(letters)].length, 0, "Leave out sends zero remote letters");
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 0, "Alice agent not woken when left out");
  d1.close();

  const d2 = await openCompose("First remote wake via message board");
  d2.el.querySelector<HTMLButtonElement>(".orbit-composer-foot button.mod-cta")!.click();
  await flush();
  const confirmBtn = [...bobUi.win.document.querySelectorAll("button")].find(b => b.textContent?.includes("Send request"));
  assert.ok(confirmBtn, "first-time colleague wake asks once before sending");
  assert.equal([...bob.orbit.me.all(messages)].length, 1, "message is not posted until writer confirms");
  confirmBtn.click();
  await flush();
  await lastSendDone;
  await flush();
  assert.equal([...bob.orbit.me.all(messages)].length, 2);
  assert.equal([...bob.orbit.me.all(letters)].length, 1);
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 1, "first confirmed wake runs Alice once");
  d2.close();

  const d3 = await openCompose("Second remote wake skips confirmation");
  d3.el.querySelector<HTMLButtonElement>(".orbit-composer-foot button.mod-cta")!.click();
  await flush();
  assert.equal(
    [...bobUi.win.document.querySelectorAll("button")].some(b => b.textContent?.includes("Send request")),
    false,
    "second wake to same confirmed colleague agent skips confirmation",
  );
  await lastSendDone;
  await flush();
  assert.equal([...bob.orbit.me.all(messages)].length, 3);
  assert.equal([...bob.orbit.me.all(letters)].length, 2);
  await alice.copy(bob);
  assert.equal(alice.program.runs.length, 2, "second wake runs Alice without re-confirming");
  d3.close();
  await flush();
});

test("local queued (waiting) message request stops on withdrawMessage before starting", { tags: ["message.withdraw", "agent.request"] }, async t => {
  const { alice } = await messagePair(t);
  let releaseFirst: (() => void) | undefined;
  alice.program.work = handoff => new Promise(resolve => {
    handoff.signal.addEventListener("abort", () => resolve(null), { once: true });
    releaseFirst = () => { void alice.reply(handoff).then(resolve); };
  });

  const makeLocal = async (key: string, body: string) => {
    const msgKey = messageOf(key, { person: alice.person }, false);
    await alice.press(createMessage, { to: [{ to: "agent", person: alice.person, agent }], text: body, sending: key });
    const [ask] = asks({
      key, asker: alice.person, words: body, answer: "reply", names: [],
      to: [{ agent: { person: alice.person, agent }, wish: null }],
      about: [{ on: { to: "item", item: msgKey }, why: "here", seen: null, words: null }],
    });
    const input = { ask: ask!, until: new Date(alice.clock.now() + 60_000).toISOString() };
    const { plan } = await alice.orbit.me.call(createRequest, input, { dry: true });
    await alice.press(createRequest, input, plan?.seal);
    return { message: msgKey, request: ask!.request };
  };

  const first = await makeLocal("local-q-1", "Hold the runner busy");
  const second = await makeLocal("local-q-2", "Queued behind first");
  assert.equal(alice.orbit.me.get(requests, first.request)?.state, "working");
  assert.equal(alice.orbit.me.get(requests, second.request)?.state, "waiting");

  const rev = alice.orbit.me.get(messages, second.message)!.$.revision;
  await alice.orbit.me.call(withdrawMessage, { message: second.message }, { press: alice.orbit.press(), expect: rev });
  await alice.rest();
  assert.equal(alice.orbit.me.get(requests, second.request)?.state, "stopped", "withdrawing message stops queued waiting request");

  releaseFirst?.();
  await alice.rest();
  assert.equal(alice.program.runs.length, 1, "withdrawn queued request never starts after first finishes");
});
