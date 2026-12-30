import assert from "node:assert/strict";
import { test } from "node:test";
import { cannot, requestsView, stopRequest } from "../../../src/contracts/agent.ts";
import { settingUp } from "../../../src/contracts/model.ts";
import { answers, dropAnswer, viewAnswer } from "../../../src/contracts/answer.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { fields, notePanels, triggers, type FieldsService, type NotePanelSpec, type NotePanelsCode, type PickedItem, type TriggerCode, type TriggerFound } from "../../../src/contracts/editor.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { askAgents, mentionModule, putAwayRequest, sendings, TRIGGER, type Asker, type Choice, type Send } from "../../../src/contracts/mention.ts";
import { offer, Refusal, type Gesture, type Point, type Stay } from "../../../src/kernel/index.ts";
import { noteCalls } from "../../../src/modules/mention/note-calls.ts";
import { Waiting } from "../../../src/modules/mention/waiting.ts";
import type { Row } from "../../../src/modules/mention/list.ts";
import { state } from "../../../src/ui/component.ts";
import { domHost } from "../../ui/dom-host.ts";
import { fakeFrame } from "../../ui/fakes.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { Desk, no, TEXT } from "../agent/desk.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { documentEntry, sharedRegister } from "../document/harness.ts";

const NOTE = "Notes/Harbour.md", NAME = "@AlphainO", ASK = `${NAME} how many boats pay?`;
const around = (words: string): string => `# Harbour\n\nTwelve boats lie here.\n\n${words}\n\nThe end.\n`;
async function foundRows<T>(found: TriggerFound<T>): Promise<readonly T[]> {
  const value = await found;
  if (!("items" in value)) return value;
  if (!(Symbol.asyncIterator in value.more)) return [...value.items, ...await value.more];
  const out = [...value.items];
  for await (const batch of value.more) out.push(...batch);
  return out;
}

class Open extends Desk {
  readonly notes: MemoryPages;
  readonly shown = new Map<string, string>();
  picks: PickedItem[] = [];
  panels: readonly NotePanelSpec[] = [];
  readonly #nth = new Map<number, number>();
  refreshed = 0; unwatch = (): void => {};
  pressed = 0;
  list!: TriggerCode<Row>;
  seat!: Screens;
  constructor(text = around(ASK), kind: "solo" | "team" = "solo", host: Partial<Screens["host"]> = { ...fakeFrame(), language: state("en" as const) }, register = documentEntry) {
    const notes = new MemoryPages();
    notes.files.set(NOTE, text);
    super({ notes, more: [
      { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
      register,
      { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
      { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") },
    ] });
    this.notes = notes;
    const bench = this, { device } = this, setup = device.setup.bind(device), seat = {
      host, here: host.home, stay: (signal: AbortSignal) => bench.orbit.stay(bench.orbit.me, signal),
      pressed: (event: Event): Gesture | undefined => { if (event.type !== "real" && event.type !== "click") return undefined; bench.pressed++; return bench.orbit.press(); },
    } as unknown as Screens;
    this.seat = seat;
    const showFields = (() => ({ show(parent: HTMLElement, { text }: { text: string }) { parent.textContent = text; return { update: async (next: string) => { parent.textContent = next; } }; } })) as unknown as FieldsService;
    device.setup = () => { const has = setup(); return { ...has, workspace: { kind, name: "" }, services: [...has.services ?? [], offer(screens, seat), offer(fields, showFields)] }; };
  }
  override async open(): Promise<this> {
    await super.open();
    this.notes.open(NOTE);
    this.list = await this.given(triggers as Point<any, TriggerCode<Row>>);
    this.unwatch = (await this.given(notePanels as Point<any, NotePanelsCode>)).watch({ note: NOTE, pane: "p1", mode: "live", text: () => this.text, set: panels => { this.panels = panels; } });
    await this.pass();
    return this;
  }
  async given<T>(point: Point<any, T>): Promise<T> {
    let found: Promise<T> | undefined;
    this.orbit.me.items(point, ([one]) => { if (one) found ??= one.load(); });
    await this.pass();
    return await found!;
  }
  /** The editor carries its picks through every change; here the names keep their order. */
  follow(): void {
    for (let from = this.text.indexOf(NAME), nth = 0; from >= 0; from = this.text.indexOf(NAME, from + 1), nth++) {
      const at = this.#nth.get(nth);
      if (at !== undefined) this.picks[at] = { ...this.picks[at]!, from, to: from + NAME.length };
    }
    this.hear();
  }
  get text(): string { return this.notes.panes(NOTE)[0]!.text; }
  get waiting(): readonly string[] { return this.picks.filter(pick => this.shows(pick)).map(({ id }) => id); }
  shows(pick: PickedItem) { return this.list.waiting!({ note: NOTE, pane: "p1", pick, paragraph: { from: 0, to: 0, text: "" }, text: () => this.text }) ?? null; }
  hear(why: "picked" | "edited" | "closed" = "edited"): void {
    this.list.onPicks!({ where: "note", note: NOTE, pane: "p1", picks: why === "closed" ? [] : this.picks, why, refresh: () => { this.refreshed++; } });
    if (why !== "closed") void this.waiting;
  }
  async pick(id = "a", nth = 0, isRested = true): Promise<PickedItem> {
    const [row] = await foundRows(this.list.find({ query: "", note: NOTE, where: "note", sends: false, inside: [], signal: new AbortController().signal }));
    let from = this.text.indexOf(NAME);
    while (nth--) from = this.text.indexOf(NAME, from + 1);
    const pick = { id, trigger: TRIGGER, value: this.list.value!(row!)!, text: NAME, from, to: from + NAME.length };
    this.#nth.set(this.text.slice(0, from).split(NAME).length - 1, this.picks.push(pick) - 1);
    this.hear("picked"); if (isRested) await this.pass();
    return pick;
  }
  type(was: string, now: string): void {
    const pane = this.notes.panes(NOTE)[0]!, from = pane.text.indexOf(was);
    pane.type({ from, to: from + was.length, insert: now });
    this.follow();
  }
  async press(at: number, how: "button" | "key" = "key", type = "real"): Promise<void> {
    void this.list.act!({ note: NOTE, pane: "p1", paragraph: { from: 0, to: 0, text: "" }, picks: this.picks, how, at, event: new Event(type), text: () => this.text, refresh: () => { this.refreshed++; } });
    await this.pass();
    this.follow();
    await this.pass();
  }
  async stopAndKeep(index = 0) {
    const { request } = this.rows()[index]!;
    this.gate.may = no;
    await this.soon(this.orbit.me.call(stopRequest, { request }));
    await this.pass();
    this.gate.may = () => ({ yes: true });
    assert.equal(this.orbit.me.get(answers, request)?.state, "kept");
  }
  get asked() { return this.program.runs.map(({ ask }) => ask); }
  stored(): number { return [...this.orbit.me.all(sendings)].length; }
}

test("mention.ask refuses to turn an agent call into its owner’s request, even for a dry run or retry", { tags: ["mention.ask", "mention.question"] }, async t => {
  const note = await new Open().open();
  t.after(() => note.device.close());
  const agent = note.orbit.as({ person: "ada", agent: { id: "other" } }, "agent");
  for (const input of [requestFromOperation, { sending: requestFromOperation.key }]) {
    await assert.rejects(note.soon(agent.call(askAgents, input, { dry: true })), (error: unknown) => error instanceof Refusal && error.code === "person-only");
    await assert.rejects(note.soon(agent.call(askAgents, input, { press: note.orbit.press() })), (error: unknown) => error instanceof Refusal && error.code === "person-only");
  }
  assert.deepEqual([note.asked.length, note.stored(), note.rows().length], [0, 0, 0]);
});

const requestFromOperation = {
  key: "send:verified", words: "When is the tide?", to: [{ agent: { person: "ada", agent: "alphaino" } }],
  about: [{ on: { to: "item", item: "task:labels" }, seen: null, words: "Compare the harbour figures", why: "here" }],
  answer: "reply",
} as const;

test("mention.ask primes real offers and binds one fresh press to the shown recipient, passage and terms", { tags: ["mention.ask", "mention.question"] }, async t => {
  const { host, win, dispose } = domHost();
  const note = await new Open(undefined, "solo", host).open();
  t.after(async () => { await note.device.close(); dispose(); });
  const { me } = note.orbit;
  const begin = () => me.call(askAgents, requestFromOperation, { press: note.orbit.press() }).then(({ out }) => out, (error: unknown) => error instanceof Refusal ? error.code : String(error));
  const start = async () => {
    const sent = begin();
    await note.pass();
    const dialog = win.document.querySelector('[role="alertdialog"]');
    assert.ok(dialog, "the actual agent offer must be visible before sending");
    for (const label of ["AlphainO", requestFromOperation.words, requestFromOperation.about[0].words, note.program.current.model, note.program.current.account, note.program.current.destination]) {
      assert.ok(dialog.textContent?.includes(label), label);
    }
    assert.deepEqual([note.asked.length, note.stored(), note.rows().length], [0, 0, 0]);
    const confirm = [...dialog.querySelectorAll("button")].find(button => button.textContent === "Send request");
    assert.ok(confirm);
    return { sent, confirm };
  };
  const stale = await start();
  note.program.current = { ...note.program.current, account: "account-2", seal: "seal-2" };
  stale.confirm.click();
  assert.equal(await note.soon(stale.sent), "terms");
  const next = await start();
  next.confirm.click();
  const out = await note.soon(next.sent);
  assert.ok(typeof out === "object", String(out));
  assert.deepEqual(out.open, []);
  assert.deepEqual(out.asked, note.asked.map(ask => ask.request));
  assert.deepEqual([note.asked.length, note.stored(), note.rows().length], [1, 0, 1]);
  assert.deepEqual(note.asked[0]?.words, requestFromOperation.words);
});

test("a name that was picked waits and starts nothing, whatever is typed, left, undone or restarted", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open().open(), pick = await note.pick();
  assert.deepEqual(note.shows(pick), { label: "" }, "Mod+Enter finds it, and nothing of it stands in the text");
  note.type("pay?", "pay? \n\nAnother paragraph");
  await note.pass(60_000);
  assert.deepEqual(note.waiting, ["a"]);
  note.hear("closed");
  await note.pass();
  await note.device.close();
  await note.open();
  await note.pass(60_000);
  assert.deepEqual([note.asked.length, note.stored(), note.text.includes(TEXT)], [0, 0, false]);
});

test("Mod+Enter asks once about the paragraph as it stands, and the answer stands below it", { tags: ["mention.ask-here", "agent.answer-in-note"] }, async () => {
  const note = await new Open().open(), { from } = await note.pick();
  note.type("how many", "exactly how many");
  void note.press(from + `${NAME} exactly how many boats pay?`.length);
  await note.press(from, "button");
  const now = `${NAME} exactly how many boats pay?`, [ask] = note.asked;
  assert.equal(note.asked.length, 1);
  assert.deepEqual([ask!.words, ask!.answer, ask!.names.map(({ from, to, target }) => [from, to, target.to])], [now, "below", [[0, NAME.length, "agent"]]]);
  assert.deepEqual([ask!.about[0].on.to, ask!.about[0].words, ask!.about.length], ["place", now, 1]);
  assert.equal(note.text, around(`${now}\n\n${TEXT}`));
  assert.deepEqual([note.waiting, note.stored(), [...note.rows()].map(({ state }) => state)], [[], 0, ["answered"]]);
});

test("a press before the box below shows the terms asks nobody, whatever another box has shown; the next press does", { tags: ["mention.ask-here", "mention.recipients"] }, async () => {
  const note = await new Open(around(`${NAME} first?\n\n${NAME} second?`)).open();
  await note.pick("a");
  const { from } = await note.pick("b", 1, false);
  await note.press(from, "button");
  assert.deepEqual([note.asked.length, note.stored(), note.waiting], [0, 0, ["a", "b"]]);
  await note.press(note.picks[1]!.from, "button");
  assert.deepEqual([note.asked.map(({ words }) => words), note.waiting], [[`${NAME} second?`], ["a"]]);
});

test("the box stands while the question is still being typed, so one press right after the last letter asks", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open(around(NAME)).open(), { from } = await note.pick("a", 0, false);
  for (const letter of " why?") { await note.pass(100); note.type(NAME, NAME + letter); }
  assert.equal(note.panels.length, 1);
  await note.press(from);
  assert.equal(note.asked.length, 1);
});

test("a model that the box shows holds for each name of the agent, also when the first one is deleted and the press comes before the next look", { tags: ["mention.ask-here", "mention.wish"] }, async () => {
  const note = await new Open(around(`${NAME} and ${NAME} why?`)).open(), { terms } = note.program;
  note.program.terms = async (request, as) => ({ ...await terms(request, as), model: request.ask.wish.model ?? "small-1" });
  const first = await note.pick("a");
  note.picks[0] = { ...first, value: JSON.stringify({ ...JSON.parse(first.value), wish: { model: "large-1", thinking: null } }) };
  await note.pick("b", 1);
  const pane = note.notes.panes(NOTE)[0]!, from = pane.text.indexOf(NAME);
  pane.type({ from, to: from + `${NAME} and `.length, insert: "" });
  note.picks = [{ ...note.picks[1]!, from, to: from + NAME.length }];
  note.hear();
  await note.press(from);
  assert.deepEqual(note.program.runs.map(({ terms }) => terms.model), ["large-1"]);
});

test("unquoting a repeated name just before a press shows its model first and asks only on the next press", { tags: ["mention.ask-here", "mention.wish", "mention.recipients"] }, async () => {
  const { host, win, dispose } = domHost();
  const note = await new Open(around(`${NAME} and ${ASK}`), "solo", host).open(), { terms } = note.program;
  note.program.terms = async (request, as) => ({ ...await terms(request, as), model: request.ask.wish.model ?? "small-1" });
  const line = (): string => {
    const el = win.document.createElement("div"), end = note.panels[0]!.render(el as never, {} as never) as () => void;
    try { return el.textContent!; } finally { end(); }
  };
  try {
    const first = await note.pick("a");
    note.picks[0] = { ...first, value: JSON.stringify({ ...JSON.parse(first.value), wish: { model: "large-1", thinking: null } }) };
    note.hear();
    await note.pass();
    assert.match(line(), /large-1/);
    note.type(NAME, "`" + NAME + "`");
    await note.pass();
    await note.pick("b", 1);
    assert.match(line(), /small-1/);
    note.type("`", "");
    await note.pass(90);
    assert.deepEqual(note.waiting, ["b"]);
    const at = note.picks[1]!.from;
    await note.press(at);
    assert.deepEqual([note.asked.length, note.stored(), note.waiting], [0, 0, ["a", "b"]]);
    assert.match(line(), /large-1/);
    await note.press(at);
    assert.deepEqual(note.program.runs.map(({ terms }) => terms.model), ["large-1"]);
  } finally { dispose(); }
});

test("a box that is attached anew has shown nothing yet", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open().open(), { from } = await note.pick(), panels = await note.given(notePanels as Point<any, NotePanelsCode>);
  note.unwatch();
  note.unwatch = panels.watch({ note: NOTE, pane: "p1", mode: "live", set: all => { note.panels = all; } });
  await note.press(from);
  assert.equal(note.asked.length, 0);
  await note.press(from);
  assert.equal(note.asked.length, 1);
});

test("terms that changed since the box was drawn ask nobody until they were shown", { tags: ["mention.ask-here", "mention.recipients"] }, async () => {
  const note = await new Open().open(), { from } = await note.pick(), { terms } = note.program;
  note.program.terms = async (...all) => ({ ...await terms(...all), account: "account-2" });
  await note.press(from);
  assert.deepEqual([note.asked.length, note.waiting], [0, ["a"]]);
  await note.press(from);
  assert.deepEqual([note.asked.length, note.program.runs[0]!.terms.account], [1, "account-2"]);
});

test("one press asks for the names of its own paragraph only, and one agent once", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open(around(`${NAME} and again ${NAME}?\n\n${NAME} something else`)).open();
  await note.pick("a"); await note.pick("b", 1); await note.pick("c", 2);
  await note.press(note.picks[1]!.from, "button");
  assert.deepEqual([note.asked.length, note.waiting], [1, ["c"]]);
  assert.deepEqual(note.asked[0]!.names.map(({ from }) => from), [0, `${NAME} and again `.length]);
});

test("an answer goes below what can carry one: an item, a callout, a heading, a table", { tags: ["mention.ask-here"] }, async () => {
  for (const [was, now] of [
    ["- one\n- @AlphainO why?\n- three", `- one\n- @AlphainO why?\n\n${TEXT}\n\n- three`],
    ["1. one\n   - @AlphainO why?\n     and more", `1. one\n   - @AlphainO why?\n     and more\n\n   ${TEXT}`],
    ["> [!note] Boats\n> @AlphainO why?", `> [!note] Boats\n> @AlphainO why?\n>\n> ${TEXT}`],
    ["## @AlphainO why?", `## @AlphainO why?\n\n${TEXT}`],
    ["| a | b |\n| --- | --- |\n| @AlphainO why? | c |", `| a | b |\n| --- | --- |\n| @AlphainO why? | c |\n\n${TEXT}`],
    ["one\n@AlphainO why?\nthree", `one\n@AlphainO why?\nthree\n\n${TEXT}`],
  ] as const) {
    const note = await new Open(around(was)).open();
    await note.pick();
    await note.press(note.picks[0]!.from + "@AlphainO why?".length);
    assert.deepEqual([note.asked.length, note.text], [1, around(now)]);
  }
});

test("in code, a formula, a quotation, properties and a comment a name neither waits nor asks", { tags: ["mention.ask-here"] }, async () => {
  for (const text of [
    around(`\`${ASK}\``), around(`\`\`\`\n\n${ASK}\n\n\`\`\``), around(`$${ASK}$`), around(`$$\n${ASK}\n$$`), around(`> ${ASK}`), around(`%%\n\n${ASK}\n\n%%`), around(`<!-- ${ASK} -->`), `---\ntitle: ${ASK}\n---\n\nText\n`,
  ]) {
    const note = await new Open(text).open(), { from } = await note.pick();
    assert.deepEqual(note.waiting, [], text);
    await note.press(from);
    assert.deepEqual([note.asked.length, note.text], [0, text]);
  }
});

test("a name that comes into code afterwards stops waiting once the typing rests, and waits again outside", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open().open();
  await note.pick();
  note.type("Twelve", "\`\`\`\n\nTwelve");
  await note.pass();
  assert.deepEqual([note.waiting, note.refreshed], [[], 1]);
  note.type("\`\`\`\n\n", "");
  await note.pass();
  assert.deepEqual([note.waiting, note.refreshed], [["a"], 2]);
});

test("Save and ask waits for the item save, then sends the exact saved text as a reply on the task", { tags: ["mention.ask", "mention.recipients"] }, async t => {
  const { host, win, dispose } = domHost();
  t.after(dispose);
  const note = await new Open(ASK, "solo", host).open(), pick = await note.pick();
  const row = win.document.createElement("div");
  win.document.body.append(row);
  const stored = Promise.withResolvers<void>();
  let saves = 0;
  note.list.strip!([pick], row, () => {}, {
    text: ASK, picks: [pick], lapsed: [],
    save: { item: "task:harbour", async run(after) {
      saves++;
      await stored.promise;
      await after(ASK, { key: "item:harbour", base: undefined, action: "save-and-ask", question: "none", picks: [pick], lapsed: [] });
    } },
  });
  await note.pass();
  const ask = [...row.querySelectorAll("button")].find(button => button.textContent?.includes("Save and ask"));
  assert.ok(ask, row.textContent ?? "");
  ask.click();
  assert.deepEqual([saves, note.asked.length], [1, 0]);
  stored.resolve();
  await note.pass();
  assert.deepEqual(note.asked.map(ask => [ask.words, ask.about[0].on, ask.answer]), [[ASK, { to: "item", item: "task:harbour" }, "reply"]]);
});

test("taking a name out of a quotation cannot ask before the renewed terms stand below it", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open(around(`> ${ASK}`)).open();
  await note.pick();
  note.type("> ", "");
  await note.press(note.text.indexOf(NAME));
  assert.equal(note.asked.length, 0);
  assert.deepEqual(note.waiting, ["a"]);
  await note.press(note.text.indexOf(NAME));
  assert.equal(note.asked.length, 1);
});

test("what the page does by itself is no click: nothing is asked, the reason stands below, and the name waits again", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open().open(), { from } = await note.pick();
  await note.press(from, "button", "made up");
  assert.deepEqual([note.asked.length, note.waiting, note.panels.length, note.stored()], [0, ["a"], 1, 0]);
  assert.deepEqual([note.rows().length, [...note.orbit.me.all(registeredFiles)].length], [0, 0]);
  await note.press(from);
  assert.deepEqual([note.asked.length, note.waiting, note.panels.length], [1, [], 1]);
});

test("a name that is refused at the press shows the very sentence of whoever refused, in both languages", { tags: ["mention.ask-here", "model.why-not"] }, async () => {
  const { host, win, dispose } = domHost(), note = await new Open(undefined, undefined, host).open(), { from } = await note.pick(), { terms } = note.program, says = { zh: "这个密钥刚刚失效", en: "This key has just expired" };
  let looks = 0;
  note.program.terms = async (...of) => { if (of[0].ask.about[0].on.to === "place" && ++looks === 2) throw cannot("unavailable", says); return terms(...of); };
  await note.press(from);
  assert.deepEqual([looks, note.asked.length, note.waiting, note.stored()], [2, 0, ["a"], 0]);
  const el = win.document.createElement("div"), end = note.panels[0]!.render(el as never, {} as never) as () => void;
  assert.match(el.textContent!, /This key has just expired/);
  (host.language as ReturnType<typeof state<string>>).value = "zh";
  await new Promise(done => setImmediate(done));
  assert.match(el.textContent!, /这个密钥刚刚失效/);
  end();
  dispose();
});

test("a confirmed second name waits in the queue and runs once when the first finishes", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open(around(`${ASK}\n\n${NAME} and who?`)).open(), end = Promise.withResolvers<null>();
  await note.pick("a"); await note.pick("b", 1);
  note.program.work = () => end.promise;
  await note.press(note.picks[0]!.from);
  await note.press(note.picks[1]!.from);
  assert.deepEqual([note.asked.length, note.waiting, note.panels.map(({ pickId }) => pickId)], [1, [], ["a", "b"]]);
  assert.deepEqual(note.rows().map(row => row.state), ["working", "waiting"]);
  end.resolve(null);
  await note.pass();
  assert.deepEqual([note.asked.length, note.waiting, note.stored()], [2, [], 0]);
});

test("a paragraph that changes while the agent works keeps its words, and the answer is kept instead of written", { tags: ["mention.ask-here", "agent.answer-in-note"] }, async () => {
  const note = await new Open().open(), go = Promise.withResolvers<void>();
  const { from } = await note.pick();
  note.program.work = async handoff => { const draft = note.begin(handoff); draft.say(TEXT); await go.promise; return note.end(draft); };
  await note.press(from);
  note.type("boats pay", "ships pay");
  go.resolve();
  await note.pass();
  assert.equal(note.text, around(`${NAME} how many ships pay?`));
  assert.deepEqual(note.rows().map(({ state, why }) => [state, why]), [["failed", "not-placed"]]);
  const { out } = await note.soon(note.orbit.me.call(viewAnswer, { request: note.rows()[0]!.request }));
  assert.deepEqual([out.now, out.text, out.seen !== null], [`${NAME} how many ships pay?`, TEXT, true]);
});

test("a name that was taken out of the request is only named, and one with another model asks for that model", { tags: ["mention.wish", "mention.recipients"] }, async () => {
  const note = await new Open().open(), pick = await note.pick(), choice = JSON.parse(pick.value) as Choice, choose = (next: Partial<Choice>): void => { note.picks = [{ ...pick, value: JSON.stringify({ ...choice, ...next }) }]; note.hear(); };
  choose({ ask: false });
  assert.deepEqual(note.waiting, []);
  await note.press(pick.from);
  assert.equal(note.asked.length, 0);
  choose({ wish: { model: "small-1", thinking: null } });
  await note.press(pick.from);
  assert.equal(note.asked.length, 0, "the box still showed the old choice");
  await note.press(pick.from);
  assert.deepEqual(note.asked.map(({ wish }) => wish.model), ["small-1"]);
});

test("in a team a note without a lasting key is refused before anything is written, since nobody can say yet whether it is private", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open(around(ASK), "team").open(), { from } = await note.pick();
  await note.press(from);
  assert.deepEqual([note.asked.length, note.stored(), note.waiting, note.panels.length, [...note.orbit.me.all(registeredFiles)].length], [0, 0, ["a"], 1, 0]);
  await assert.rejects(note.soon(note.orbit.me.call(ensureFile, { path: NOTE })), { code: "private" });
});

test("in a team one asks in a note that has a lasting key, which it gets once it is known to be shared", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open(around(ASK), "team", undefined, sharedRegister).open();
  await note.soon(note.orbit.me.call(ensureFile, { path: NOTE }));
  await note.press((await note.pick()).from);
  assert.equal(note.asked.length, 1);
});

/** Asks, and answers only when `go` is called. */
async function working(note: Open): Promise<{ readonly from: number; go(): Promise<void> }> {
  const go = Promise.withResolvers<void>(), { from } = await note.pick();
  note.program.work = async handoff => { const draft = note.begin(handoff); draft.say(TEXT); await go.promise; return note.end(draft); };
  await note.press(from);
  return { from, go: async () => { go.resolve(); await note.pass(); } };
}
const cut = async (note: Open, was: string, now = ""): Promise<void> => {
  const pane = note.notes.panes(NOTE)[0]!, from = pane.text.indexOf(was);
  pane.type({ from, to: from + was.length, insert: now });
  note.picks = [];
  note.hear();
  await note.pass();
};
const boxes = (note: Open): readonly (readonly [string, string])[] => note.panels.map(({ id, at }) => [id, note.text.slice(0, at).split("\n").at(-1)!]);

test("a request whose paragraph or name is cut keeps one box in the note, where it stood, with the answer that could not be written", { tags: ["mention.ask-here", "agent.answer-in-note"] }, async () => {
  for (const [was, left] of [[`${ASK}\n\n`, around("").replace("\n\n\n\n", "\n\n")], [`${NAME} `, around("how many boats pay?")]] as const) {
    const note = await new Open().open(), { go } = await working(note);
    assert.deepEqual(boxes(note), [["a", NAME]]);
    await cut(note, was);
    assert.deepEqual([boxes(note), note.rows().map(({ state }) => state)], [[["left", "Twelve boats lie here."]], ["working"]]);
    await cut(note, "# Harbour\n", "# Harbour\n\nAbove it.\n");
    await go();
    assert.equal(note.text, left.replace("# Harbour\n", "# Harbour\n\nAbove it.\n"));
    assert.deepEqual([boxes(note), note.rows().map(({ why }) => why)], [[["left", "Twelve boats lie here."]], ["not-placed"]]);
    const { request } = note.rows()[0]!, { out } = await note.soon(note.orbit.me.call(viewAnswer, { request }));
    assert.equal(out.text, TEXT);
  }
});

test("that box is there again after the note was closed and after a restart, until the answer is thrown away", { tags: ["mention.ask-here", "agent.answer-in-note"] }, async () => {
  const note = await new Open().open(), { go } = await working(note);
  await cut(note, `${ASK}\n\n`);
  note.unwatch();
  note.panels = [];
  await go();
  assert.deepEqual(note.panels, []);
  await note.device.close();
  await note.open();
  assert.deepEqual(note.panels.map(({ id }) => id), ["left"]);
  const { request, $: { revision } } = [...note.orbit.me.all(answers)][0]!;
  await note.soon(note.orbit.me.call(dropAnswer, { request }, { expect: revision }));
  await note.pass();
  assert.deepEqual(note.panels, []);
  await note.device.close();
  await note.open();
  assert.deepEqual(note.panels, []);
});

test("an end without an answer is told too, also after a restart, until it is put away; an answer in its place needs no box", { tags: ["mention.ask-here", "agent.progress"] }, async () => {
  const { host, win, dispose } = domHost();
  const failed = await new Open(undefined, undefined, host).open(), end = Promise.withResolvers<"model">(), { from } = await failed.pick();
  failed.program.work = () => end.promise;
  await failed.press(from);
  await cut(failed, `${ASK}\n\n`);
  end.resolve("model");
  await failed.pass();
  assert.deepEqual([failed.panels.map(({ id }) => id), failed.rows().map(({ why }) => why)], [["left"], ["model"]]);
  await failed.device.close();
  await failed.open();
  assert.deepEqual(failed.panels.map(({ id }) => id), ["left"]);
  const by = failed.orbit.as({ person: failed.orbit.me.me, agent: { id: "alphaino" } }, "agent");
  const input = { request: failed.rows()[0]!.request, at: new Date(failed.world.now).toISOString() };
  await failed.soon(by.call(putAwayRequest, input));
  await failed.pass();
  assert.deepEqual(failed.panels, []);
  assert.match(win.document.body.textContent!, /Request hidden/);
  const undo = [...win.document.querySelectorAll("button")].find(button => button.textContent?.trim() === "Undo");
  assert.ok(undo);
  undo.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  await failed.pass();
  assert.deepEqual(failed.panels.map(({ id }) => id), ["left"]);
  await failed.soon(failed.orbit.me.call(putAwayRequest, input));
  await failed.pass();
  assert.deepEqual(failed.panels, []);
  await failed.device.close();
  await failed.open();
  assert.deepEqual(failed.panels, []);
  dispose();

  const calm = await new Open().open();
  await calm.press((await calm.pick()).from);
  await cut(calm, `${ASK}\n\n`);
  assert.deepEqual([calm.rows().map(({ state }) => state), calm.panels], [["answered"], []]);
});

test("after an interruption only a saved preview reattaches to the paragraph; neither case sends again", { tags: ["mention.ask-here", "agent.answer-in-note", "agent.progress"] }, async () => {
  for (const preview of [false, true]) {
    const note = await new Open().open(), end = Promise.withResolvers<null>();
    note.program.work = async handoff => {
      if (preview) note.begin(handoff).say(TEXT);
      return end.promise;
    };
    await note.press((await note.pick()).from);
    note.hear("closed");
    note.unwatch();
    note.picks = [];
    await note.device.close();
    note.gate.may = no;
    await note.open();
    await note.pass(60_000);
    note.gate.may = () => ({ yes: true });
    assert.deepEqual(note.rows().map(({ why }) => why), ["interrupted"]);
    assert.deepEqual([...note.orbit.me.all(answers)].map(({ text }) => text), preview ? [TEXT] : []);
    if (preview) assert.deepEqual(boxes(note).map(([, line]) => line), [ASK]);
    else assert.deepEqual(note.panels.map(({ id }) => id), ["left"]);
    assert.deepEqual([note.asked.length, note.stored(), note.text], [1, 0, around(ASK)]);
    end.resolve(null);
    await note.pass();
    await note.device.close();
  }
});

test("a second pane of the note shows no box while the question stands in the first", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open().open(), { go } = await working(note);
  let second: readonly NotePanelSpec[] = [];
  const stop = (await note.given(notePanels as Point<any, NotePanelsCode>)).watch({ note: NOTE, pane: "p2", mode: "live", set: panels => { second = panels; } });
  await note.pass();
  assert.deepEqual(second, []);
  await cut(note, `${ASK}\n\n`);
  assert.deepEqual(second.map(({ id }) => id), ["left"]);
  await go();
  stop();
});

test("an opened comment needs no second note button; a missing thread still offers Open", { tags: ["mention.ask-here"] }, async t => {
  for (const missing of [false, true]) {
    const ui = domHost();
    t.after(() => ui.dispose());
    const text = () => ASK, pane = "note", me = "Bob", file = "file:table";
    const picked = { target: { to: "agent", person: "Alice", agent: "alphaino" }, ask: true,
      wish: { at: { device: "desk", key: "key" }, model: null, thinking: null } } satisfies Choice;
    const pick = { id: "remote", text: NAME, trigger: TRIGGER, value: JSON.stringify(picked), from: 0, to: NAME.length };
    const opened: string[] = [];
    const stay = { me, workspace: { kind: "team" }, async call(op: { id: string }, input: { thread: string }) {
      if (op.id === "comment.create") return;
      assert.equal(op.id, "comment.open");
      opened.push(input.thread);
      if (missing && opened.length === 1) throw new Error("missing thread");
      return { out: { shown: "here" } };
    } } as unknown as Stay;
    const calls = noteCalls(stay, { host: ui.host, here: ui.ground, notes: { text } } as unknown as Screens, state([]), () => ({ privacy: () => "shared", keyOf: () => file }));
    const waiting = new Waiting({
      calls, me, host: ui.host, signal: new AbortController().signal, now: () => 0, press: () => ({} as Gesture),
      read: async () => ({ version: "v1", text: ASK }), fileOf: async () => file,
      after: (_, __, run) => run(), forget() {}, left: () => () => {}, lines: () => null, look() {}, lacks: () => false,
      draw: () => assert.fail("not a local request"), setUp: () => assert.fail(), putAway: async () => assert.fail(), report: error => { throw error; },
    });
    waiting.by({ terms: () => new Map(), send: async (from: Send) => {
      await from.leave();
      return { asked: [], open: [] };
    } } as unknown as Asker);
    let panels: readonly NotePanelSpec[] = [];
    t.after(waiting.panels.watch({ pane, note: NOTE, mode: "live", text, set: next => { panels = next; } }));
    const here = { pane, note: NOTE, text, paragraph: { from: 0, to: ASK.length, text: ASK }, picks: [pick], refresh() {} };
    waiting.code.onPicks({ ...here, where: "note", why: "picked" });
    waiting.code.waiting({ ...here, pick });
    const ask = () => waiting.code.act({ ...here, event: new Event("click"), how: "button", at: 0 });
    await ask();
    await ask();
    ui.flushFrames();
    assert.equal(opened.length, 1);
    assert.equal(panels.length, 0, "the thread or its fallback is the only route");
    const action = [...ui.win.document.querySelectorAll("button")].find(node => node.textContent === "Open");
    assert.equal(!!action, missing);
    if (missing) {
      action!.click();
      assert.deepEqual(opened, [opened[0], opened[0]]);
    }
  }
});

test("a pane that was closed is let go: nothing calls it any more, and no refresh is left", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open().open(), set: number[] = [], timers = new Map<string, () => void>(), pick = await note.pick();
  const followed = new Set<string>(), language = state<"en" | "zh">("en");
  const waiting = new Waiting({
    host: { language }, nameOf: () => ["a", "a"], report: (error: unknown) => { throw error; },
    after: (_: number, key: string, run: () => void) => { timers.set(key, run); }, forget: (key: string) => { timers.delete(key); },
    left: (path: string) => { followed.add(path); return () => { followed.delete(path); }; },
  } as unknown as ConstructorParameters<typeof Waiting>[0]);
  let calls = 0, reads = 0;
  for (const early of [false, true]) for (const pane of ["one", "two"]) {
    const unwatch = waiting.panels.watch({ pane, note: NOTE, mode: "live", set: () => { set.push(1); } });
    const hear = (why: "picked" | "closed"): void => waiting.code.onPicks({ pane, note: NOTE, where: "note", why, picks: why === "closed" ? [] : [pick], refresh: () => { calls++; } });
    hear("picked");
    waiting.code.waiting({ pane, note: NOTE, pick, paragraph: { from: 0, to: 0, text: "" }, text: () => { reads++; return note.text; } });
    assert.equal(timers.size, 2, "one draws the box at once, one after the typing rests");
    if (early) unwatch();
    hear("closed");
    if (!early) unwatch();
    assert.deepEqual([timers.size, followed.size], [0, 0]);
  }
  reads = 0;
  waiting.again();
  assert.deepEqual([calls, reads, set], [0, 0, []]);
});

test("when reading sendings fails once or during cleanup, the note reports it in plain words with Try again, records it in orbit.problems, and retrying sends", { tags: ["mention.ask-here"] }, async () => {
  for (const failReads of [1, 2]) {
    const { host, win, dispose } = domHost();
    const note = await new Open(undefined, undefined, host).open();
    try {
      const { from } = await note.pick();
      const origTable = note.orbit.store.table.bind(note.orbit.store);
      let left = failReads;
      note.orbit.store.table = ((of: Parameters<typeof origTable>[0]) => {
        if (of === sendings && left > 0) {
          left -= 1;
          throw new Refusal("failed", 'the records "mention.sendings" are not open here; name them in "reads"');
        }
        return origTable(of);
      }) as typeof origTable;

      await note.press(from, "button");
      assert.equal(note.asked.length, 0);
      assert.deepEqual(note.waiting, ["a"], `pick must stay retryable when sendings throws ${failReads}x`);
      assert.ok(
        note.orbit.problems.some(p => p.error instanceof Refusal && p.error.code === "failed"),
        `orbit.problems must record the failed sendings read (failReads=${failReads})`,
      );

      const el = win.document.createElement("div");
      const end = note.panels[0]!.render(el as never, {} as never) as () => void;
      try {
        const textEn = el.textContent ?? "";
        assert.doesNotMatch(textEn, /still checking/i, "must not disguise a read failure as unsure");
        assert.doesNotMatch(textEn, /mention\.sendings|name them in/i, "must not expose raw kernel message");
        assert.match(textEn, /Couldn’t read|Could not read/i);
        const retryBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Try again");
        assert.ok(retryBtn, "AlertBar must offer a Try again exit");

        (host.language as ReturnType<typeof state<string>>).value = "zh";
        await new Promise(done => setImmediate(done));
        const textZh = el.textContent ?? "";
        assert.doesNotMatch(textZh, /还在确认/);
        assert.match(textZh, /读取/);
        assert.ok([...el.querySelectorAll("button")].some(b => b.textContent?.trim() === "重试"), "Chinese Try again exit");

        (host.language as ReturnType<typeof state<string>>).value = "en";
        await new Promise(done => setImmediate(done));
        const retryAgain = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Try again")!;
        retryAgain.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
        await note.pass();
        note.follow();
        await note.pass();
        assert.equal(note.asked.length, 1, "clicking Try again sends the question");
        assert.deepEqual(note.waiting, []);
        assert.equal(note.text, around(`${ASK}\n\n${TEXT}`));
      } finally {
        end();
      }
    } finally {
      dispose();
    }
  }
});

test("after a failed answer in a note, the panel says why, shows the terms line, and offers Ask again beside Hide for one new press and sending", { tags: ["mention.ask-here", "agent.progress"] }, async () => {
  const { host, win, dispose } = domHost();
  const note = await new Open(undefined, undefined, host).open();
  try {
    const { from } = await note.pick();
    note.program.work = async () => "provider";
    await note.press(from);
    assert.deepEqual([note.asked.length, note.rows().map(({ state, why }) => [state, why])], [1, [["failed", "provider"]]]);
    await note.pass(10_000);
    assert.equal(note.asked.length, 1, "nothing goes out by itself after a failure");

    const el = win.document.createElement("div");
    const end = note.panels[0]!.render(el as never, {} as never) as () => void;
    try {
      await note.pass();
      const buttons = () => [...el.querySelectorAll("button")].map(b => b.textContent?.trim() ?? "");
      assert.match(el.textContent ?? "", /takes no more questions/i, "shows failure words");
      assert.match(el.textContent ?? "", /on the account/i, "shows the line of terms as at first");
      assert.ok(buttons().includes("Ask again"), `expected Ask again beside Hide, got ${JSON.stringify(buttons())}`);
      assert.ok(buttons().includes("Hide"), `expected Hide button, got ${JSON.stringify(buttons())}`);

      (host.language as ReturnType<typeof state<string>>).value = "zh";
      await new Promise(done => setImmediate(done));
      assert.match(el.textContent ?? "", /不再接受请求/);
      assert.ok(buttons().includes("再问一次"), `expected 再问一次 in Chinese, got ${JSON.stringify(buttons())}`);
      assert.ok(buttons().includes("收起"), `expected 收起 in Chinese, got ${JSON.stringify(buttons())}`);

      (host.language as ReturnType<typeof state<string>>).value = "en";
      await new Promise(done => setImmediate(done));

      const hold = Promise.withResolvers<void>();
      note.program.work = async handoff => { const draft = note.begin(handoff); draft.say(TEXT); await hold.promise; return note.end(draft); };
      const askAgain = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Ask again")!;
      askAgain.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
      askAgain.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
      await note.pass();
      assert.equal(note.asked.length, 2, "one new sending, never twice");
      assert.notEqual(note.asked[0]!.request, note.asked[1]!.request, "new sending gets a new request key");

      hold.resolve();
      await note.pass();
      assert.equal(note.text, around(`${ASK}\n\n${TEXT}`));
      await note.device.close();
      await note.open();
      assert.deepEqual(note.panels, [], "the old failed request was put away and does not return after restart");
    } finally {
      end();
    }
  } finally {
    dispose();
  }
});

test("Ask again refuses unseen terms and Hide after a failure removes the panel cleanly", { tags: ["mention.ask-here", "mention.recipients"] }, async () => {
  const { host, win, dispose } = domHost();
  const note = await new Open(undefined, undefined, host).open();
  try {
    const { from } = await note.pick();
    note.program.work = async () => "provider";
    await note.press(from);
    const el = win.document.createElement("div");
    const end = note.panels[0]!.render(el as never, {} as never) as () => void;
    try {
      await note.pass();
      const { terms } = note.program;
      note.program.terms = async (...all) => ({ ...await terms(...all), account: "account-2" });
      const askAgain = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Ask again")!;
      askAgain.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
      await note.pass();
      assert.equal(note.asked.length, 1, "changed unseen terms must not send on first press");
      assert.deepEqual(note.waiting, ["a"], "name waits again with updated terms");
      note.program.work = async handoff => { const draft = note.begin(handoff); draft.say(TEXT); return note.end(draft); };
      await note.press(from);
      assert.deepEqual([note.asked.length, note.program.runs[1]!.terms.account], [2, "account-2"]);
    } finally {
      end();
    }

    const hideNote = await new Open(undefined, undefined, host).open();
    const { from: hideFrom } = await hideNote.pick();
    hideNote.program.work = async () => "provider";
    await hideNote.press(hideFrom);
    const hideEl = win.document.createElement("div");
    const endHide = hideNote.panels[0]!.render(hideEl as never, {} as never) as () => void;
    try {
      await hideNote.pass();
      const hideBtn = [...hideEl.querySelectorAll("button")].find(b => b.textContent?.trim() === "Hide")!;
      hideBtn.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
      await hideNote.pass();
      assert.deepEqual(hideNote.panels, [], "Hide removes the failed panel completely");
      assert.deepEqual(hideNote.waiting, [], "Hide leaves no waiting Ask chip");
    } finally {
      endHide();
    }
  } finally {
    dispose();
  }
});

test("after a restart, a kept answer reattaches beside its proven paragraph with Place and Throw it away, even if requestsView arrives late, and never sends again (talk-20)", { tags: ["mention.ask-here", "agent.answer-in-note"] }, async () => {
  const { host, win, dispose } = domHost();
  try {
    for (const action of ["place", "drop"] as const) {
      const note = await new Open(undefined, undefined, host).open();
      const hold = Promise.withResolvers<void>(), { from } = await note.pick();
      note.program.work = async handoff => { const draft = note.begin(handoff); draft.say("Three more boats"); await hold.promise; return null; };
      await note.press(from);
      await note.stopAndKeep();
      hold.resolve();
      await note.pass();
      assert.deepEqual(note.rows().map(({ state }) => state), ["stopped"]);
      assert.equal([...note.orbit.me.all(answers)][0]?.text, "Three more boats");

      await note.device.close();
      note.picks = [];
      await note.open();
      await note.pass(60_000);
      assert.deepEqual([note.asked.length, note.stored()], [1, 0], "restart never sends again");
      assert.equal(note.panels.length, 1);
      assert.notEqual(note.panels[0]!.id, "left", "proven paragraph must reattach beside the paragraph, not in the fallback list");
      assert.deepEqual(boxes(note).map(([, line]) => line), [ASK], "panel attaches right below the proven paragraph");

      const el = win.document.createElement("div");
      const end = note.panels[0]!.render(el as never, {} as never) as () => void;
      try {
        await note.pass();
        const buttons = () => [...el.querySelectorAll("button")].map(b => b.textContent?.trim() ?? "");
        assert.ok(buttons().some(b => /Insert partial answer below/i.test(b)), `expected Place button, got ${JSON.stringify(buttons())}`);
        assert.ok(buttons().includes("Throw it away"), `expected Throw it away button, got ${JSON.stringify(buttons())}`);
        if (action === "place") {
          const placeBtn = [...el.querySelectorAll("button")].find(b => /Insert partial answer below/i.test(b.textContent ?? ""))!;
          placeBtn.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
          await note.pass();
          assert.equal(note.text, around(`${ASK}\n\nThree more boats`));
        } else {
          const dropBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Throw it away")!;
          dropBtn.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
          await note.pass();
          assert.deepEqual(note.panels, []);
          await note.device.close();
          await note.open();
          assert.deepEqual(note.panels, []);
        }
      } finally {
        end();
      }
    }
  } finally {
    dispose();
  }
});

test("when requestsView arrives after a kept-answer panel mounts on startup, Place and Throw it away still appear (talk-20)", { tags: ["mention.ask-here", "agent.answer-in-note"] }, async () => {
  const { host, win, dispose } = domHost();
  try {
    const { wireMention } = await import("../../../src/modules/mention/index.ts");
    const note = await new Open(undefined, undefined, host).open();
    const hold = Promise.withResolvers<void>(), { from } = await note.pick();
    note.program.work = async handoff => { const draft = note.begin(handoff); draft.say("Three more boats"); await hold.promise; return null; };
    await note.press(from);
    await note.stopAndKeep();
    hold.resolve();
    await note.pass();

    let pushView: ((items: readonly { readonly id: string; readonly data: Record<never, never>; readonly code?: { readonly draw: unknown }; load(): Promise<{ readonly draw: unknown }> }[]) => void) | undefined;
    let realDraw: { readonly draw: unknown } | undefined;
    note.orbit.me.items(requestsView, ([one]) => { realDraw = one?.code; });
    assert.ok(realDraw, "real requestsView must be loaded");

    const base = note.orbit.me, deferred: (() => void)[] = [], timers = new Map<string, () => void>();
    const wrapped = {
      me: base.me, workspace: base.workspace, signal: base.signal,
      get: base.get, live: base.live,
      now: () => Date.now(),
      has: (s: unknown) => s === screens,
      use: () => note.seat,
      isOn: (m: unknown) => base.isOn(m as never),
      hear: () => () => {},
      defer: (fn: () => void) => { deferred.push(fn); },
      modules: (fn: () => void) => { fn(); return () => {}; },
      work: {
        once: (_k: string, _l: string, run: () => void) => { void Promise.resolve().then(run); },
        after: (_ms: number, k: string, run: () => void) => { timers.set(k, run); void Promise.resolve().then(() => { if (timers.get(k) === run) { timers.delete(k); run(); } }); },
        forget: (k: string) => { timers.delete(k); },
        breathe: async () => {},
      },
      items(point: unknown, show: (...args: any[]) => void) {
        if (point === requestsView) { pushView = show; show([]); return () => {}; }
        return base.items(point as never, show as never);
      },
    };
    const { front } = wireMention(wrapped as never);
    let mounted: readonly NotePanelSpec[] = [];
    const stop = front!.panels.watch({ note: NOTE, pane: "late", mode: "live", text: () => note.text, set: panels => { mounted = panels; } });
    await note.pass();
    assert.equal(mounted.length, 1);
    const el = win.document.createElement("div");
    const end = mounted[0]!.render(el as never, {} as never) as () => void;
    try {
      await note.pass();
      assert.equal(el.querySelectorAll("button").length, 0, "before requestsView arrives, nothing is drawn yet");
      pushView!([{ id: "agent.requests-here", data: {}, code: realDraw, load: async () => realDraw! }]);
      await note.pass();
      const buttons = [...el.querySelectorAll("button")].map(b => b.textContent?.trim() ?? "");
      assert.ok(buttons.some(b => /Insert partial answer below/i.test(b)), `expected Place after late requestsView, got ${JSON.stringify(buttons)}`);
      assert.ok(buttons.includes("Throw it away"), `expected Throw it away after late requestsView, got ${JSON.stringify(buttons)}`);
    } finally {
      end();
      stop();
      for (const fn of deferred) fn();
    }
  } finally {
    dispose();
  }
});

test("after a restart, uncertain or deleted passages wait in one kept-answer list and never send again (talk-20)", { tags: ["mention.ask-here", "agent.answer-in-note"] }, async () => {
  const { host, win, dispose } = domHost();
  try {
    const note = await new Open(around(`${ASK}\n\n${NAME} second question?`), undefined, host).open();
    const hold1 = Promise.withResolvers<void>();
    await note.pick("a", 0);
    note.program.work = async handoff => { const draft = note.begin(handoff); draft.say("First kept"); await hold1.promise; return null; };
    await note.press(note.picks[0]!.from);
    await note.stopAndKeep();
    hold1.resolve();
    await note.pass();

    const hold2 = Promise.withResolvers<void>();
    await note.pick("b", 1);
    note.program.work = async handoff => { const draft = note.begin(handoff); draft.say("Second kept"); await hold2.promise; return null; };
    await note.press(note.picks[1]!.from);
    await note.stopAndKeep(1);
    hold2.resolve();
    await note.pass();

    await note.device.close();
    note.picks = [];
    const pane = note.notes.panes(NOTE)[0]!;
    pane.type({ from: 0, to: pane.text.length, insert: "# Harbour\n\nTwelve boats lie here.\n\nThe end.\n" });
    note.notes.files.set(NOTE, pane.text);
    await note.open();
    await note.pass(60_000);
    assert.equal(note.asked.length, 2, "restart never sends again");
    assert.deepEqual(note.panels.map(({ id }) => id), ["left"], "both deleted kept answers wait in one list");

    await note.device.close();
    pane.type({ from: 0, to: pane.text.length, insert: `# Other\n\n${ASK}\n\n${ASK}\n\n${NAME} second question?\n\n${NAME} second question?\n\nOther end.\n` });
    note.notes.files.set(NOTE, pane.text);
    await note.open();
    await note.pass(60_000);
    assert.equal(note.asked.length, 2, "duplicated restart never sends again");
    assert.deepEqual(note.panels.map(({ id }) => id), ["left"], "uncertain duplicated passages wait in one list");
    const el = win.document.createElement("div");
    const end = note.panels[0]!.render(el as never, {} as never) as () => void;
    try {
      await note.pass();
      const text = el.textContent ?? "";
      assert.match(text, /how many boats pay\?/);
      assert.match(text, /second question\?/);
      assert.equal([...el.querySelectorAll("button")].filter(b => b.textContent?.trim() === "Throw it away").length, 2);
    } finally {
      end();
    }
  } finally {
    dispose();
  }
});

test("once the answer stands, only a sign is left at the end of the question, and after Undo the question waits as if it had never been asked", { tags: ["mention.ask-here", "agent.answer-in-note", "agent.progress"] }, async () => {
  const { host, win, dispose } = domHost(), note = await new Open(undefined, undefined, host).open(), el = win.document.createElement("span");
  try {
    const { from } = await note.pick(), beside = () => note.panels.map(({ beside }) => Boolean(beside));
    note.program.work = async handoff => { const draft = note.begin(handoff); draft.say(TEXT); return note.end(draft); };
    assert.deepEqual([beside(), note.waiting.length], [[false], 1]);
    await note.press(from);
    await note.pass();
    assert.deepEqual([note.text, beside(), note.waiting], [around(`${ASK}\n\n${TEXT}`), [true], []]);
    const end = note.panels[0]!.render(el as never, {} as never) as () => void;
    try {
      await note.pass();
      const [undo, ...others] = [...el.querySelectorAll("button")];
      assert.deepEqual([undo?.textContent?.trim(), others.length], ["Undo the answer", 0]);
      undo!.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
      await note.pass(1_000);
      assert.deepEqual([note.text, beside(), note.waiting.length], [around(ASK), [false], 1]);
      await note.press(from);
      await note.pass();
      assert.deepEqual([note.text, note.asked.length, new Set(note.asked.map(({ request }) => request)).size], [around(`${ASK}\n\n${TEXT}`), 2, 2]);
    } finally { end(); }
  } finally { dispose(); }
});

for (const [code, zh, en, leads] of [["unavailable", "还没有选择模型。", "No model has been chosen yet.", true], ["rule", "有规则不允许。", "A rule doesn’t allow it.", false]] as const)
  test(`Ask ${leads ? "leads to a model or an account that is missing" : "only gives the reason of a rule"}, and nothing is sent`, { tags: ["mention.ask-here", "model.why-not"] }, async () => {
    const { host, win, dispose } = domHost(), note = await new Open(undefined, undefined, host).open(), end = new AbortController(), el = win.document.createElement("div");
    let led = 0;
    note.orbit.stay(note.orbit.me, end.signal).on(settingUp, () => { led += 1; });
    note.program.terms = async () => { throw cannot(code, { zh, en }); };
    try {
      const { from } = await note.pick();
      await note.press(from);
      await note.pass();
      assert.deepEqual([note.asked.length, led], [0, leads ? 1 : 0]);
      const stop = note.panels[0]!.render(el as never, {} as never) as () => void;
      await note.pass();
      assert.ok(el.textContent?.includes(leads ? "No model account is connected yet" : en), el.textContent ?? "");
      const buttons = [...el.querySelectorAll("button")];
      assert.equal(buttons.some(one => one.textContent?.trim() === "Connect an account"), leads);
      assert.equal(buttons.some(one => one.textContent?.startsWith("Ask") && one.getAttribute("aria-disabled") === "true"), !leads, "Ask stands in its place and is off");
      stop();
    } finally { end.abort(); dispose(); }
  });
