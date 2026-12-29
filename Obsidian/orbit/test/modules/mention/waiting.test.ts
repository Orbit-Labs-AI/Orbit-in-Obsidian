import assert from "node:assert/strict";
import { test } from "node:test";
import { cannot } from "../../../src/contracts/agent.ts";
import { viewAnswer } from "../../../src/contracts/answer.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { notePanels, triggers, type NotePanelSpec, type NotePanelsCode, type PickedItem, type TriggerCode } from "../../../src/contracts/editor.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { mentionModule, sendings, TRIGGER, type Choice } from "../../../src/contracts/mention.ts";
import { offer, type Gesture, type Point } from "../../../src/kernel/index.ts";
import type { Row } from "../../../src/modules/mention/list.ts";
import { state } from "../../../src/ui/component.ts";
import { domHost } from "../../ui/dom-host.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { Desk, TEXT } from "../agent/desk.ts";
import { MemoryPages } from "../docmodel/pages.ts";

const NOTE = "Notes/Harbour.md", NAME = "@AlphainO", ASK = `${NAME} how many boats pay?`;
const around = (words: string): string => `# Harbour\n\nTwelve boats lie here.\n\n${words}\n\nThe end.\n`;

class Open extends Desk {
  readonly notes: MemoryPages;
  readonly shown = new Map<string, string>();
  picks: PickedItem[] = [];
  panels: readonly NotePanelSpec[] = [];
  readonly #nth = new Map<number, number>();
  refreshed = 0;
  pressed = 0;
  list!: TriggerCode<Row>;
  constructor(text = around(ASK), kind: "solo" | "team" = "solo", host: Partial<Screens["host"]> = { language: state("en" as const) }) {
    const notes = new MemoryPages();
    notes.files.set(NOTE, text);
    super({ notes, more: [
      { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
      { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
      { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
      { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") },
    ] });
    this.notes = notes;
    const bench = this, { device } = this, setup = device.setup.bind(device), seat = {
      host, stay: (signal: AbortSignal) => bench.orbit.stay(bench.orbit.me, signal),
      pressed: (event: Event): Gesture | undefined => { if (event.type !== "real") return undefined; bench.pressed++; return bench.orbit.press(); },
    } as unknown as Screens;
    device.setup = () => { const has = setup(); return { ...has, workspace: { kind, name: "" }, services: [...has.services ?? [], offer(screens, seat)] }; };
  }
  override async open(): Promise<this> {
    await super.open();
    this.notes.open(NOTE);
    this.list = await this.given(triggers as Point<any, TriggerCode<Row>>);
    (await this.given(notePanels as Point<any, NotePanelsCode>)).watch({ note: NOTE, pane: "p1", mode: "live", set: panels => { this.panels = panels; } });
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
  async pick(id = "a", nth = 0): Promise<PickedItem> {
    const [row] = await this.list.find({ query: "", note: NOTE, where: "note", sends: false, inside: [], signal: new AbortController().signal }) as readonly Row[];
    let from = this.text.indexOf(NAME);
    while (nth--) from = this.text.indexOf(NAME, from + 1);
    const pick = { id, trigger: TRIGGER, value: this.list.value!(row!)!, text: NAME, from, to: from + NAME.length };
    this.#nth.set(this.text.slice(0, from).split(NAME).length - 1, this.picks.push(pick) - 1);
    this.hear("picked");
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
  get asked() { return this.program.runs.map(({ ask }) => ask); }
  stored(): number { return [...this.orbit.me.all(sendings)].length; }
}

test("a name that was picked waits and starts nothing, whatever is typed, left, undone or restarted", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open().open(), pick = await note.pick();
  assert.equal(note.shows(pick)?.label, "Ask");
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

test("what the page does by itself is no click: nothing is asked, the reason stands below, and the name waits again", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open().open(), { from } = await note.pick();
  await note.press(from, "button", "made up");
  assert.deepEqual([note.asked.length, note.waiting, note.panels.length, note.stored()], [0, ["a"], 1, 0]);
  await note.press(from);
  assert.deepEqual([note.asked.length, note.waiting, note.panels.length], [1, [], 1]);
});

test("a name that is refused at the press shows the very sentence of whoever refused, in both languages", { tags: ["mention.ask-here", "model.why-not"] }, async () => {
  const { host, win, dispose } = domHost(), note = await new Open(undefined, undefined, host).open(), { from } = await note.pick(), { terms } = note.program, says = { zh: "这个密钥刚刚失效", en: "This key has just expired" };
  let looks = 0;
  note.program.terms = async (...of) => { if (++looks === 2) throw cannot("unavailable", says); return terms(...of); };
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

test("while another request runs the name is not asked, says so, and can be asked afterwards", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open(around(`${ASK}\n\n${NAME} and who?`)).open(), end = Promise.withResolvers<null>();
  await note.pick("a"); await note.pick("b", 1);
  note.program.work = () => end.promise;
  await note.press(note.picks[0]!.from);
  await note.press(note.picks[1]!.from);
  assert.deepEqual([note.asked.length, note.waiting, note.panels.map(({ pickId }) => pickId)], [1, ["b"], ["a", "b"]]);
  end.resolve(null);
  await note.pass();
  await note.press(note.picks[1]!.from);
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
  assert.deepEqual(note.asked.map(({ wish }) => wish.model), ["small-1"]);
});

test("in a team a note without a lasting key is refused before anything is written, since nobody can say yet whether it is private", { tags: ["mention.ask-here"] }, async () => {
  const note = await new Open(around(ASK), "team").open(), { from } = await note.pick();
  await note.press(from);
  assert.deepEqual([note.asked.length, note.stored(), note.waiting, note.panels.length, [...note.orbit.me.all(registeredFiles)].length], [0, 0, ["a"], 1, 0]);
  await note.soon(note.orbit.me.call(ensureFile, { path: NOTE }));
  await note.press(from);
  assert.equal(note.asked.length, 1);
});
