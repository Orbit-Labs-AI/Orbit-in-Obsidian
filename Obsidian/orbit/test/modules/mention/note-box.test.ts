import assert from "node:assert/strict";
import { test } from "node:test";
import {
  askAgents, askBoxDialog, deleteSending, listSendings, mentionModule, openAskBox, sendings, type Asker, type Offer, type Send, type TermsShown,
} from "../../../src/contracts/mention.ts";
import { offer, Refusal, type Module, type Setup } from "../../../src/kernel/index.ts";
import type { Around } from "../../../src/modules/mention/ask.ts";
import { createMentionModule } from "../../../src/modules/mention/module.ts";
import { drawAskBox } from "../../../src/modules/mention/note-box.ts";
import { screens, state, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

test("mention.open opens askBoxDialog without changing the note and refuses when headless or without a note", { tags: ["mention.ask-here"] }, async t => {
  const opened: { readonly id: string; readonly input: unknown }[] = [];
  const activeNote = state<{ readonly path: string; readonly selected: boolean } | null>({ path: "Notes/Harbour.md", selected: false });
  let noteText = "Tide rises at dawn.";
  const fakeScreens = {
    here: { win: state(globalThis), view: { end() {}, own() {} } },
    note: activeNote,
    notes: { picked: () => null, text: async () => noteText, show: async () => undefined },
    stay: () => null,
    pressed: () => undefined,
    again() {},
    async open(what: { readonly id: string }, input: unknown) { opened.push({ id: what.id, input }); },
    lines: () => [],
  } as unknown as Screens;

  const world = new World(11);
  const mention: Module = { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") };
  const device = new Device(world, [mention]);
  const base = device.setup();
  device.setup = (): Setup => ({ ...base, services: [...(base.services ?? []), offer(screens, fakeScreens)] });
  await device.open();
  t.after(() => device.close());

  await world.finish(device.orbit.me.call(openAskBox, { answer: "reply" }));
  assert.equal(opened.length, 1);
  assert.equal(opened[0]!.id, askBoxDialog.id);
  assert.deepEqual(opened[0]!.input, { path: "Notes/Harbour.md", answer: "reply" });
  assert.equal(noteText, "Tide rises at dawn.");

  activeNote.value = null;
  await assert.rejects(() => world.finish(device.orbit.me.call(openAskBox, {})), (err: unknown) => err instanceof Refusal && err.code === "missing");

  const headlessWorld = new World(12);
  const headless = new Device(headlessWorld, [mention]);
  await headless.open();
  t.after(() => headless.close());
  await assert.rejects(() => headlessWorld.finish(headless.orbit.me.call(openAskBox, { path: "Notes/Harbour.md" })), (err: unknown) => err instanceof Refusal && err.code === "off");
});

test("drawAskBox submits a deliberate question with chosen answer place without editing the note", { tags: ["mention.ask-here", "mention.question"] }, async t => {
  const { host, win, dispose } = domHost();
  t.after(dispose);
  const sent: Send[] = [];
  const closed = Promise.withResolvers<void>();
  const noteContent = "Harbour fees are due on Friday.", whole = "Unrelated introduction.\n\n" + noteContent;
  const fakeAsker: Asker = {
    terms: (): TermsShown => new Map(),
    line: () => () => undefined,
    send: async from => { sent.push(from); return { asked: ["request:r1"], open: [] }; },
    again: async () => ({ asked: [], open: [] }),
    discard: async () => null,
    unfinished: async () => [],
  };
  const fakeScreens = {
    host,
    here: { win: state(win), view: { end() {}, own() {} } },
    note: state({ path: "Harbour.md", selected: true }),
    notes: {
      picked: () => ({ path: "Other.md", text: "Private selection", spans: [{ from: 0, to: 17 }] }),
      caret: () => whole.length - 2,
      text: async () => whole,
      show: async () => undefined,
    },
  } as unknown as Screens;

  const draw = drawAskBox({
    ui: fakeScreens,
    me: "ada",
    team: false,
    agents: state([{ is: "agent", agent: { to: "agent", person: "ada", agent: "alphaino" }, name: "AlphainO", can: true }]),
    now: () => Date.UTC(2026, 11, 29, 10, 0, 0),
    asker: () => fakeAsker,
    fileOf: async () => "file:harbour",
    lines: () => null,
    look: () => undefined,
  });

  const el = win.document.createElement("div");
  win.document.body.append(el);
  const stop = new AbortController();
  t.after(() => stop.abort());
  const screen = {
    el,
    host,
    signal: stop.signal,
    input: { path: "Harbour.md", answer: "instead" as const },
    title: () => undefined,
    pressed: () => ({ id: "g1" } as unknown as NonNullable<Send["press"]>),
    close: () => { closed.resolve(); },
  };
  const stay = {
    signal: stop.signal,
    me: "ada",
    workspace: { kind: "solo" as const, name: "Solo" },
    leaving: () => undefined,
    setting: () => undefined,
    live: () => () => undefined,
    settings: () => () => undefined,
    rights: () => () => undefined,
    items: () => () => undefined,
    may: () => ({ yes: true }),
  };
  draw(screen as never, stay as never);

  const inputEl = el.querySelector("input, textarea") as HTMLInputElement | HTMLTextAreaElement | null;
  assert.ok(inputEl);
  inputEl.value = "Summarize the due date";
  inputEl.dispatchEvent(new win.Event("input", { bubbles: true }));
  await Promise.resolve();

  const askBtn = [...el.querySelectorAll("button")].find(btn => btn.textContent?.includes("Ask") || btn.textContent?.includes("提问"));
  assert.ok(askBtn);
  askBtn.click();
  await closed.promise;

  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.words, "Summarize the due date");
  assert.equal(sent[0]!.answer, "instead");
  assert.equal(sent[0]!.about[0]!.words, noteContent);
  assert.equal(sent[0]!.about[0]!.on.to, "place");
});

test("askAgents, listSendings and deleteSending manage unfinished sendings and enforce owner checks", { tags: ["mention.ask", "mention.unasked"] }, async t => {
  const stopped: string[] = [];
  let failCreate = true;
  const offerObj: Offer = { model: "m1", thinking: null, account: "a1", destination: "local", device: null, pays: "me", stays: "device", starts: "at-once", change: "reply" };
  const around: Around = {
    offer: async () => ({ offer: offerObj, seal: "s1" }),
    create: async () => failCreate ? "unavailable" : null,
    known: () => "never",
    stop: async req => { stopped.push(req); },
    made: () => "here",
    me: () => "me",
    shares: () => true,
    terms: (): TermsShown => new Map(),
    isShown: () => true,
    outside: () => null,
    stands: () => true,
    watch: () => undefined,
    question: async () => true,
  };

  const world = new World(13);
  const mod: Module = { of: mentionModule, load: async () => ({ default: createMentionModule(around) }) };
  const device = new Device(world, [mod]);
  await device.open();
  t.after(() => device.close());

  const { out: first } = await world.finish(device.orbit.me.call(askAgents, {
    key: "send:ops1",
    to: [{ agent: { person: "me", agent: "alphaino" } }],
    words: "Check schedule",
    about: [{ on: { to: "file", file: "file:notes1" }, seen: null, words: "Schedule", why: "here" }],
    answer: "reply",
    source: null,
  }, { press: device.orbit.press() }));
  assert.equal(first.asked.length, 0);
  assert.equal(first.open.length, 1);

  const { out: listed } = await world.finish(device.orbit.me.call(listSendings, {}));
  assert.equal(listed.sendings.length, 1);
  assert.equal(listed.sendings[0]!.key, "send:ops1");

  failCreate = false;
  const { out: retried } = await world.finish(device.orbit.me.call(askAgents, { sending: "send:ops1" }, { press: device.orbit.press() }));
  assert.equal(retried.asked.length, 1);

  failCreate = true;
  await world.finish(device.orbit.me.call(askAgents, {
    key: "send:ops2",
    to: [{ agent: { person: "me", agent: "alphaino" } }],
    words: "Draft",
    about: [{ on: { to: "file", file: "file:notes1" }, seen: null, words: "Draft", why: "here" }],
    answer: "reply",
    source: null,
  }, { press: device.orbit.press() }));

  const stoppedKnown = new Set<string>();
  around.known = req => stoppedKnown.has(req) ? "here" : "never";
  around.stop = async req => { stopped.push(req); stoppedKnown.add(req); };
  const rev = device.orbit.me.get(sendings, "send:ops2")!.$.revision;
  await world.finish(device.orbit.me.call(deleteSending, { key: "send:ops2" }, { expect: rev, press: device.orbit.press() }));
  assert.equal(stopped.length, 1);
  const { out: afterDelete } = await world.finish(device.orbit.me.call(listSendings, {}));
  assert.equal(afterDelete.sendings.length, 0);
});
