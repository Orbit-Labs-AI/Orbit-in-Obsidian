import assert from "node:assert/strict";
import { test } from "node:test";
import {
  askAgents, askBoxDialog, deleteSending, listSendings, mentionModule, openAskBox, sendings, type Asker, type Offer, type Send, type TermsShown,
} from "../../../src/contracts/mention.ts";
import { offer, Refusal, type Module, type Setup } from "../../../src/kernel/index.ts";
import type { Around } from "../../../src/modules/mention/ask.ts";
import { createMentionModule } from "../../../src/modules/mention/module.ts";
import type { Place } from "../../../src/contracts/identity.ts";
import { drawAskBox } from "../../../src/modules/mention/note-box.ts";
import { Names } from "../../../src/modules/mention/names.ts";
import { stripOf, type Model } from "../../../src/modules/mention/strip.ts";
import type { AgentRow } from "../../../src/modules/mention/list.ts";
import { screens, state, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { pass, termsBench } from "./wish-harness.ts";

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
  const fakeAsker: Pick<Asker, "terms" | "send"> = {
    terms: (): TermsShown => new Map(),
    send: async from => { sent.push(from); return { asked: ["request:r1"], open: [] }; },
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
    wishLine: () => null,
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
  assert.deepEqual(sent[0]!.to[0]!.wish, { model: null, thinking: null });
});

test("note ask box lays out passage, question field, answer place, model line and Ask at the left, and sends the chosen model and thinking level", { tags: ["mention.ask-here", "mention.wish", "model.thinking"] }, async t => {
  const { host, win, dispose } = domHost();
  const noteContent = "Twelve boats lie here on the water and pay each morning.";
  const whole = "Harbour fees\n\n" + noteContent + "\n\nThe harbour closes at ten.\n";
  const row: AgentRow = {
    is: "agent", agent: { to: "agent", person: "ada", agent: "alphaino" }, name: "AlphainO", can: true,
    place: { agent: "alphaino", name: "AlphainO", person: "ada", device: "mac-1", key: "place-key-1", on: "ask", mine: true } as unknown as Place,
  };
  const modelList: Model[] = [
    { model: "sample/small", name: "Small", provider: "sample", providerName: "Sample", levels: ["low", "high"], blocked: null },
    { model: "sample/large", name: "Large", provider: "sample", providerName: "Sample", levels: ["medium", "high"], blocked: null },
    { model: "sample/solo", name: "Solo", provider: "sample", providerName: "Sample", levels: ["low"], blocked: null },
    { model: "sample/blocked", name: "Blocked", provider: "sample", providerName: "Sample", levels: ["low"], blocked: ["Unavailable here", "Unavailable here"] },
  ];
  const { offers, asker, created } = termsBench(wish => {
    const model = wish.model ?? "sample/small";
    return { model, thinking: wish.thinking ?? (model === "sample/large" ? "medium" : "low") };
  });
  const strip = stripOf({
    host, agents: state([row]), models: state(modelList),
    payers: state([{ provider: "sample", account: "account:home", label: "Home" }]),
    offers, names: () => new Names([{ address: row.agent, names: ["AlphainO"] }], false), setUp() {},
  });
  const fakeScreens = {
    host,
    here: { win: state(win), view: { end() {}, own() {} } },
    note: state({ path: "Harbour.md", selected: true }),
    notes: {
      picked: () => ({ path: "Harbour.md", text: whole, spans: [{ from: whole.indexOf(noteContent), to: whole.indexOf(noteContent) + noteContent.length }] }),
      caret: () => whole.indexOf(noteContent) + 3,
      text: async () => whole,
      show: async () => undefined,
    },
  } as unknown as Screens;
  const screensFor = { me: "ada", team: false, agents: state([row]), asker: () => asker, fileOf: async () => "file:harbour" as const };
  const draw = drawAskBox({
    ui: fakeScreens, ...screensFor,
    now: () => Date.UTC(2026, 11, 30, 1, 0, 0),
    wishLine: strip.wishLine,
    look: going => { for (const { agent, choice } of going) offers.of(agent, choice.wish); },
  });

  const el = win.document.createElement("div");
  win.document.body.append(el);
  const stop = new AbortController(), closed = Promise.withResolvers<void>();
  const screen = {
    el, host, signal: stop.signal, input: { path: "Harbour.md", answer: "below" },
    title: () => undefined,
    pressed: () => ({ id: "g19" } as unknown as NonNullable<Send["press"]>),
    close: () => closed.resolve(),
  };
  const stay = {
    signal: stop.signal, me: "ada", workspace: { kind: "solo", name: "Solo" },
    leaving: () => undefined, setting: () => undefined, live: () => () => undefined,
    settings: () => () => undefined, rights: () => () => undefined, items: () => () => undefined,
    may: () => ({ yes: true }),
  };
  draw(screen as never, stay as never);
  await pass();
  t.after(() => { stop.abort(); strip.end(); dispose(); });

  const root = el.querySelector<HTMLElement>(".orbit-root")!;
  assert.ok(root);
  const askRowOf = () => [...root.querySelectorAll<HTMLElement>(":scope > .orbit-action-row")].at(-1)!;
  const reasonBesideAsk = () => askRowOf().querySelectorAll<HTMLElement>(".orbit-sentence-pattern");
  const line3 = () => root.children[3] as HTMLElement;
  const chooser = () => line3().querySelector<HTMLElement>(".orbit-editable-word");
  const chooserValue = () => chooser()!.querySelector<HTMLElement>("[id$='-value']")?.textContent ?? "";

  assert.equal(root.children[0]?.classList.contains("orbit-sentence-pattern"), true, "passage stays at the top");
  assert.match(root.children[0]!.textContent ?? "", /提问的原文|What was asked/, "passage sentence as today");
  assert.match(root.children[0]!.textContent ?? "", /Twelve boats lie here/, "passage names what is asked");
  assert.equal(root.children[1]?.classList.contains("orbit-writing-field"), true, "question field second");
  assert.equal(root.querySelector<HTMLTextAreaElement>("textarea")?.placeholder, "Ask a question");
  assert.equal(root.children[2]?.classList.contains("orbit-segmented"), true, "answer place third");
  assert.equal(line3().classList.contains("orbit-action-row"), true, "line 3 holds the chooser and what is read along");
  assert.equal(el.querySelectorAll(".orbit-alert-bar").length, 0, "no coloured box at the foot");
  assert.equal(reasonBesideAsk().length, 1, "blocked reason stands once beside Ask");
  assert.equal(reasonBesideAsk()[0]!.textContent, "Write a question");
  assert.equal(askRowOf().querySelector(".orbit-action-row-end button"), null, "Ask is not at the right end");
  const askButton = askRowOf().querySelector<HTMLButtonElement>("button[data-tone='main']");
  assert.ok(askButton);
  assert.equal(askButton.getAttribute("aria-disabled"), "true");

  const inputEl = el.querySelector("textarea, input") as HTMLTextAreaElement;
  inputEl.value = "Which boats pay?";
  inputEl.dispatchEvent(new win.Event("input", { bubbles: true }));
  await pass();

  assert.equal(reasonBesideAsk().length, 0, "no blocked reason once question is ready");
  assert.equal(askButton.getAttribute("aria-disabled"), null);
  assert.ok(chooser(), "model and thinking level chooser in line 3");
  assert.equal(chooserValue(), "Small · Low", "model and level are shown together");
  assert.match(line3().textContent ?? "", /on your Sample account · The words go to nowhere\.example\./, "what is read along stands beside the chooser");

  const openPopover = () => win.document.querySelector<HTMLElement>(".orbit-layer[data-kind='popover']");
  const radioOptions = (group: HTMLElement) => [...group.querySelectorAll<HTMLElement>("[data-orbit-option]")].map(one => one.dataset.orbitOption);
  const modelGroup = (slip: HTMLElement) => [...slip.querySelectorAll<HTMLElement>("[role='radiogroup']")].find(one => one.querySelector("[data-orbit-option='sample/small']"))!;
  const levelGroup = (slip: HTMLElement) => [...slip.querySelectorAll<HTMLElement>("[role='radiogroup']")].find(one => one.querySelector("[data-orbit-option='high']"));

  chooser()!.click();
  await pass();
  let slip = openPopover();
  assert.ok(slip, "one press on the line opens models and levels");
  assert.deepEqual(radioOptions(modelGroup(slip)), ["", "sample/small", "sample/large", "sample/solo", "sample/blocked"], "models offer the default and every listed model");
  assert.ok(levelGroup(slip), "levels of the model in use are shown on the same press");
  assert.deepEqual(radioOptions(levelGroup(slip)!), ["", "low", "high"], "the default level and the levels Small offers");

  const blockedOption = modelGroup(slip).querySelector<HTMLElement>("[data-orbit-option='sample/blocked']");
  assert.equal(blockedOption?.getAttribute("aria-disabled"), "true");
  blockedOption!.click();
  await pass();
  assert.equal(chooserValue(), "Small · Low", "a blocked model cannot be chosen");

  modelGroup(slip).querySelector<HTMLElement>("[data-orbit-option='sample/solo']")!.click();
  await pass();
  slip = openPopover();
  assert.equal(slip, null, "choosing a model with one level closes the slip");
  assert.equal(chooserValue(), "Solo", "for a model with one level only its name is shown");

  chooser()!.click();
  await pass();
  slip = openPopover();
  assert.ok(slip, "the chooser opens again");
  modelGroup(slip).querySelector<HTMLElement>("[data-orbit-option='sample/large']")!.click();
  await pass();
  slip = openPopover();
  assert.ok(slip, "slip stays open so its levels can be chosen next");
  assert.ok(levelGroup(slip), "level chooser shown for a model with several levels");
  assert.deepEqual(radioOptions(levelGroup(slip)!), ["", "medium", "high"], "only levels the chosen model offers");
  levelGroup(slip)!.querySelector<HTMLElement>("[data-orbit-option='medium']")!.click();
  await pass();
  assert.equal(openPopover(), null, "choosing a level closes the slip");
  assert.equal(chooserValue(), "Large · Medium");

  askButton.click();
  await Promise.race([closed.promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Ask did not send")), 3000))]);
  assert.equal(created.length, 1, "the request passed the shown-terms check and was created");
  assert.deepEqual(created[0]!.wish, { model: "sample/large", thinking: "medium", at: { device: "mac-1", key: "place-key-1" } });
  assert.equal(created[0]!.words, "Which boats pay?");
  assert.equal(created[0]!.answer, "below");
});

test("without an account the sentence and its act replace all of line 3, once, and the passage stays at the top", { tags: ["mention.ask-here", "mention.wish"] }, async t => {
  const { host, win, dispose } = domHost();
  const noteContent = "Twelve boats lie here on the water and pay each morning.";
  const whole = "Harbour fees\n\n" + noteContent + "\n\nThe harbour closes at ten.\n";
  const row: AgentRow = { is: "agent", agent: { to: "agent", person: "ada", agent: "alphaino" }, name: "AlphainO", can: true };
  const modelList: Model[] = [{ model: "sample/small", name: "Small", provider: "sample", providerName: "Sample", levels: ["low", "high"], blocked: null }];
  let setups = 0;
  const { offers, asker } = termsBench(wish => ({ model: wish.model ?? "sample/small", thinking: "low" }), () => ["No model account is connected yet, so AlphainO can’t answer.", "No model account is connected yet, so AlphainO can’t answer."]);
  const strip = stripOf({
    host, agents: state([row]), models: state(modelList), payers: state([]),
    offers, names: () => new Names([{ address: row.agent, names: ["AlphainO"] }], false), setUp() { setups++; },
  });
  const fakeScreens = {
    host,
    here: { win: state(win), view: { end() {}, own() {} } },
    note: state({ path: "Harbour.md", selected: true }),
    notes: {
      picked: () => ({ path: "Harbour.md", text: whole, spans: [{ from: whole.indexOf(noteContent), to: whole.indexOf(noteContent) + noteContent.length }] }),
      caret: () => whole.indexOf(noteContent) + 3,
      text: async () => whole,
      show: async () => undefined,
    },
  } as unknown as Screens;
  const draw = drawAskBox({
    ui: fakeScreens, me: "ada", team: false, agents: state([row]),
    now: () => Date.UTC(2026, 11, 30, 1, 0, 0),
    asker: () => asker,
    fileOf: async () => "file:harbour",
    wishLine: strip.wishLine,
    look: going => { for (const { agent, choice } of going) offers.of(agent, choice.wish); },
  });
  const el = win.document.createElement("div");
  win.document.body.append(el);
  const stop = new AbortController();
  const screen = {
    el, host, signal: stop.signal, input: { path: "Harbour.md", answer: "below" },
    title: () => undefined, pressed: () => ({ id: "g20" } as unknown as NonNullable<Send["press"]>), close: () => undefined,
  };
  const stay = {
    signal: stop.signal, me: "ada", workspace: { kind: "solo", name: "Solo" },
    leaving: () => undefined, setting: () => undefined, live: () => () => undefined,
    settings: () => () => undefined, rights: () => () => undefined, items: () => () => undefined, may: () => ({ yes: true }),
  };
  draw(screen as never, stay as never);
  await pass();
  t.after(() => { stop.abort(); strip.end(); dispose(); });

  const root = el.querySelector<HTMLElement>(".orbit-root")!;
  assert.equal(root.children[0]?.classList.contains("orbit-sentence-pattern"), true, "passage stays at the top");
  assert.match(root.children[0]!.textContent ?? "", /Twelve boats lie here/);
  const line3 = root.children[3] as HTMLElement;
  assert.equal(line3.classList.contains("orbit-action-row"), true, "line 3 is the no-account line");
  assert.match(line3.textContent ?? "", /No model account is connected yet, so AlphainO can’t answer\./);
  assert.equal(root.querySelector(".orbit-editable-word"), null, "no model chooser stands without an account");
  const sentenceCount = [...root.querySelectorAll<HTMLElement>(".orbit-sentence-pattern")].filter(one => one.textContent?.includes("No model account is connected yet")).length;
  assert.equal(sentenceCount, 1, "the no-account sentence stands once, never below line 3 as well");
  const connect = [...line3.querySelectorAll<HTMLButtonElement>("button")].find(one => one.textContent?.trim() === "Connect an account");
  assert.ok(connect, "its act stands in the same line");
  assert.equal(connect.dataset.tone, "quiet");
  assert.doesNotMatch(root.textContent ?? "", /Write a question|Select text or put the cursor/, "only the account obstacle is shown");
  connect.click();
  assert.equal(setups, 1);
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
