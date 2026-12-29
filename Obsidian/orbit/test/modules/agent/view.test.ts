import assert from "node:assert/strict";
import { test } from "node:test";
import { requests, stopRequest } from "../../../src/contracts/agent.ts";
import { answers } from "../../../src/contracts/answer.ts";
import type { FieldsService } from "../../../src/contracts/editor.ts";
import { commentOf, type CommentAct } from "../../../src/contracts/comment.ts";
import type { Key } from "../../../src/kernel/index.ts";
import { inlay } from "../../../src/ui/inlay.ts";
import { comparedOf, drawRequests, lineOf, pressOf, undoBeside, unreadSays } from "../../../src/modules/agent/view.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Desk, no, refused, TEXT } from "./desk.ts";
import { ready } from "./program-lab.ts";
import { NOTE, NoteDesk } from "./note-desk.ts";

const fields = (() => ({
  show(parent: HTMLElement, { text }: { text: string }) {
    parent.textContent = text;
    return { update(next: string) { parent.textContent = next; } };
  },
})) as unknown as FieldsService;
const kept = { how: "instead", whole: true, was: "Nine pay.", now: "Nine pay.", over: null, seen: "1" } as const;
const changed = { ...kept, now: "Ten pay.", seen: "2" } as const;

test("a passage that has changed is replaced only by a press on just the text that the person has looked at", { tags: ["agent.answer-in-note"] }, () => {
  assert.equal(pressOf(kept)?.does, "place");
  assert.equal(pressOf(changed)?.does, "review", "a view that opens gives no permission");
  assert.equal(pressOf(changed, "1")?.does, "review", "nor does a look at an older text");
  assert.deepEqual([pressOf(changed, "2")?.does, pressOf(changed, "2")?.seen], ["place", "2"]);
  assert.equal(pressOf({ ...changed, was: null }, undefined)?.does, "review", "a passage that could not be read when the question was asked counts as changed");
  assert.equal(pressOf({ ...kept, over: "# Fees" })?.does, "review", "so does the same passage in a place that is not certain");
  assert.equal(pressOf({ ...kept, seen: null }), null);
});

test("the button names what will happen, also for an answer that is not finished", { tags: ["agent.answer-in-note"] }, () => {
  const says = (more: object, reviewed?: string) => pressOf({ ...kept, ...more }, reviewed)?.label;
  assert.deepEqual(says({ how: "reply", whole: false, was: null, now: null }), ["发送未完成的回复", "Post partial reply"]);
  assert.deepEqual(says({ how: "below" }), ["插入段落下方", "Insert below the paragraph"]);
  assert.deepEqual(says({ how: "below", was: null, now: "" }), ["加到笔记末尾", "Add at the end of the note"]);
  assert.deepEqual(says({ how: "below", was: null, now: "Nine pay." }), ["插入段落下方", "Insert below the paragraph"]);
  assert.deepEqual(says({ whole: false }), ["用未完成的回答替换原文", "Replace the passage with partial answer"]);
  assert.deepEqual(says({ whole: false, now: "Ten pay.", seen: "2" }), ["核对后用未完成的回答替换", "Compare and replace with partial answer"]);
  assert.deepEqual(says({ whole: false, now: "Ten pay.", seen: "2" }, "2"), ["用未完成的回答替换现在的文字", "Replace what stands there with partial answer"]);
  assert.deepEqual(pressOf({ ...kept, was: "", now: "" }), { does: "place", seen: "1", label: ["替换原文", "Replace the passage"] });
  assert.equal(pressOf({ ...kept, was: "Nine pay.", now: "" })?.does, "review");
});

test("only null means the place is unknown; an empty place still shows all of what will be written", { tags: ["agent.answer-in-note"] }, () => {
  const proposal = "**reviewed** %% Ask Jo first. %%";
  assert.equal(comparedOf({ how: "instead", now: null, text: proposal }), undefined);
  assert.equal(comparedOf({ how: "below", now: "", text: proposal }), undefined);
  assert.deepEqual(comparedOf({ how: "instead", now: "", text: proposal }), {
    alike: "empty",
    goes: null,
    comes: [{ text: proposal, differs: false }],
  });
  assert.equal(comparedOf({ how: "instead", now: "Nine pay.", text: "Ten pay." })?.alike, "partly");
});

test("the line at a request names the agent that was asked", { tags: ["agent.progress", "agent.programs"] }, async t => {
  const own = await new NoteDesk().open(), { ask: { request: mine } } = await own.askNote();
  const at = await ready(t);
  at.acts("hangs");
  const sent = await at.ask("claude", "named");
  assert.equal(await at.sends(sent), null);
  const line = async (desk: Pick<NoteDesk, "orbit" | "answering" | "pass">, request: Key): Promise<string> => {
    const { host, life, win, dispose, flushFrames, errors } = domHost();
    const owner = life.child(), stay = desk.orbit.stay(desk.orbit.me, owner.signal), el = win.document.createElement("div"), place = life.child();
    try {
      inlay(drawRequests(desk.answering, () => ({ host, fields })), el, place, stay, { host, input: { on: request }, pressed: () => desk.orbit.press() });
      await desk.pass();
      flushFrames();
      assert.deepEqual(errors, []);
      return el.textContent!;
    } finally { place.end(); owner.end(); dispose(); }
  };
  const [built, program] = await Promise.all([line(own, mine), line(at, sent.ask.request)]);
  assert.match(built, /AlphainO · Working/);
  assert.match(program, /Claude Code · Working/);
  assert.doesNotMatch(program, /AlphainO/);
  assert.match(program, /Stop/);
  await own.go();
});

test("the line at a request says what became of the answer, apart from how the run ended", { tags: ["agent.progress"] }, () => {
  for (const state of ["writing", "undoing"] as const) {
    const pending = lineOf("answered", { state });
    assert.equal(pending.mark, "running");
    assert.deepEqual(pending.says, state === "writing" ? ["正在写入", "Being written"] : ["正在撤销", "Being taken back"]);
    const doubtful = lineOf("failed", { state, why: "unclear" });
    assert.equal(doubtful.mark, "failed");
    assert.match(doubtful.says[0], /复制回答/);
    assert.match(doubtful.says[1], /copy the answer/);
  }
  const says = (state: "answered" | "stopped", became: "placed" | "dropped" | "undone" | null) => lineOf(state, became ? { state: became } : undefined).says[1];
  assert.deepEqual([says("answered", "placed"), says("answered", "dropped"), says("answered", "undone")], ["Answered", "The answer was thrown away", "The answer was taken back"]);
  assert.deepEqual([says("stopped", null), says("stopped", "placed"), says("stopped", "dropped")], ["Stopped", "Stopped; the unfinished answer was added", "The answer was thrown away"]);
});

for (const language of ["en", "zh"] as const) test(`the partial preview shows and writes the closing line; Copy preserves the model text (${language})`, { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), raw = "The fees:\n\n```js\nconst pay = ", preview = raw + "\n```";
  desk.program.work = async handoff => { desk.begin(handoff).say(raw); return "cut"; };
  const sent = await desk.askNote(), { host, life, win, dispose, flushFrames, errors } = domHost(), el = win.document.createElement("div");
  (host.language as { value: string }).value = language;
  let copied = "";
  Object.defineProperty(win, "navigator", { configurable: true, value: { clipboard: { writeText: async (text: string) => { copied = text; } } } });
  const press = async (label: string) => {
    const button = [...el.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
    assert.ok(button, el.textContent!);
    button.click();
    await desk.pass();
    flushFrames();
  };
  try {
    await drawRequests(desk.answering, () => ({ host, fields }))({
      el, signal: life.signal, input: { on: sent.ask.request, done: true }, title() {}, close() {}, pressed: () => desk.orbit.press(),
    }, desk.orbit.stay(desk.orbit.me, life.signal));
    await desk.pass();
    flushFrames();
    assert.equal(el.querySelector(".orbit-agent-text")?.textContent, preview);
    await press(language === "en" ? "Copy the answer" : "复制回答");
    assert.equal(copied, raw);
    await press(language === "en" ? "Insert partial answer below the paragraph" : "把未完成的回答插入段落下方");
    assert.ok(desk.text.includes(preview));
    await press(language === "en" ? "Undo the answer" : "撤销回答");
    assert.ok(!desk.text.includes(raw));
    assert.equal(errors.length, 0, String(errors[0]));
  } finally { dispose(); }
});

test("replacing inline replies releases their watches without taking Stop from other views", { tags: ["agent.progress", "agent.stop"] }, async () => {
  const desk = await new NoteDesk().open(), { ask: { request } } = await desk.askNote();
  const { host, life, win, dispose, flushFrames, errors } = domHost();
  const owner = life.child(), stay = desk.orbit.stay(desk.orbit.me, owner.signal);
  const baseline = desk.orbit.store.watched;
  const draw = drawRequests(desk.answering, () => ({ host, fields }));
  const mount = async (el: HTMLElement) => {
    const place = life.child();
    inlay(draw, el, place, stay, { host, input: { on: request }, pressed: () => desk.orbit.press() });
    await desk.pass();
    flushFrames();
    return place;
  };
  try {
    const here = win.document.createElement("div"), there = win.document.createElement("div");
    await mount(here);
    const oneOpen = desk.orbit.store.watched;
    assert.ok(oneOpen > baseline);
    for (let i = 0; i < 50; i++) {
      const place = await mount(there);
      assert.match(there.textContent!, /Stop/);
      assert.ok(there.textContent!.includes(TEXT));
      place.end();
    }
    assert.equal(desk.orbit.store.watched, oneOpen);
    await mount(there);
    here.querySelector("button")!.click();
    await desk.pass();
    flushFrames();
    assert.equal(desk.row(request)?.state, "stopped");
    assert.match(there.textContent!, /Stopped/);
    owner.end();
    assert.equal(desk.orbit.store.watched, baseline);
    assert.equal(errors.length, 0);
  } finally {
    dispose();
    await desk.go();
  }
});

test("the person reads the current note before confirming; copying never places the answer", { tags: ["agent.answer-in-note", "agent.progress"] }, async () => {
  const desk = await new NoteDesk().open(), pane = desk.notes.open(NOTE), sent = await desk.askNote();
  desk.notes.turn = async (_path, _origin, work) => { const { write, then } = work({ path: _path, raw: pane.text, panes: [pane] }); return then(write === null); };
  await desk.go();
  const { host, life, win, dispose, flushFrames, errors } = domHost(), el = win.document.createElement("div");
  let copied = "";
  Object.defineProperty(win, "navigator", { configurable: true, value: { clipboard: { writeText: async (text: string) => { copied = text; } } } });
  try {
    await drawRequests(desk.answering, () => ({ host, fields }))({
      el, signal: life.signal, input: { on: sent.ask.request, done: true }, title() {}, close() {}, pressed: () => desk.orbit.press(),
    }, desk.orbit.stay(desk.orbit.me, life.signal));
    await desk.pass();
    flushFrames();
    assert.ok(el.textContent?.includes(TEXT), el.textContent ?? "empty");
    assert.match(el.textContent!, /Check the original place/);
    const buttons = [...el.querySelectorAll("button")];
    assert.deepEqual(buttons.map(button => button.textContent?.trim()), ["Check the note", "Copy the answer"]);
    buttons[1]!.click();
    await desk.pass();
    flushFrames();
    assert.equal(copied, TEXT);
    Object.defineProperty(win, "navigator", { configurable: true, value: {} });
    buttons[1]!.click();
    await desk.pass();
    flushFrames();
    assert.match(el.textContent!, /copy it manually/);
    assert.equal(desk.became(sent)?.state, "writing");
    buttons[0]!.click();
    await desk.pass();
    flushFrames();
    assert.match(el.textContent!, /Nobody has paid yet/);
    const confirm = [...el.querySelectorAll("button")].find(button => button.textContent?.trim() === "It is there");
    assert.ok(confirm);
    confirm.click();
    await desk.pass();
    flushFrames();
    assert.equal(desk.became(sent)?.state, "placed");
    assert.equal(errors.length, 0, String(errors[0]));
  } finally { dispose(); }
});

for (const busy of [true, false]) test(`a ${busy ? "temporary" : "permanent"} Undo refusal leaves the right action and one reason`, { tags: ["agent.answer-in-note", "agent.progress"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote();
  await desk.go();
  const { host, life, win, dispose, flushFrames, errors } = domHost(), el = win.document.createElement("div");
  const undo = () => [...el.querySelectorAll("button")].find(button => button.textContent?.trim() === "Undo the answer");
  const turn = desk.notes.turn.bind(desk.notes);
  try {
    await drawRequests(desk.answering, () => ({ host, fields }))({
      el, signal: life.signal, input: { on: sent.ask.request, done: true }, title() {}, close() {}, pressed: () => desk.orbit.press(),
    }, desk.orbit.stay(desk.orbit.me, life.signal));
    await desk.pass();
    flushFrames();
    assert.ok(undo());
    if (busy) desk.notes.turn = async () => null;
    else desk.notes.outside(NOTE, desk.text.replace(TEXT, "Someone else's text."));
    const before = desk.text;
    undo()!.click();
    await desk.pass();
    flushFrames();
    assert.equal(desk.text, before);
    assert.match(el.textContent!, busy ? /Try again\./ : /The note was not changed\./);
    assert.equal(!!undo(), busy);
    if (busy) {
      desk.notes.turn = turn;
      undo()!.click();
      await desk.pass();
      flushFrames();
      assert.equal(desk.count(), 0);
    }
    assert.equal(errors.length, 0, String(errors[0]));
  } finally { dispose(); }
});

test("the line of an answer says in both languages how many newer replies it doesn't know", { tags: ["agent.progress"] }, () => {
  assert.deepEqual([0, 1, 2].map(unreadSays), [null, ["有 1 条更新的回复没有读到", "1 newer reply wasn’t read"], ["有 2 条更新的回复没有读到", "2 newer replies weren’t read"]]);
});

/** What a window with these comments offers beside them, and for which requests it has asked. */
function window(desk: Desk, on: () => readonly Key[]) {
  const asked: string[] = [], seen: { acts: ReadonlyMap<Key, readonly CommentAct[]> } = { acts: new Map() };
  const open = () => undoBeside({ undoing(request, caller) { asked.push(request); return desk.answering.undoing(request, caller); } })(desk.orbit.stay(desk.orbit.me, new AbortController().signal), on() as never, acts => { seen.acts = acts; });
  return { asked, seen, open, names: () => [...seen.acts.keys()] };
}

test("a window asks for Undo only for the answers it shows", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open(), first = await desk.ask(await desk.question("One?", "one")), about = [{ on: { to: "item", item: await desk.question("Two?", "two") }, seen: null, words: null, why: "here" }] as const;
  const second = await desk.send(desk.request({ key: "comment-2", about }));
  await desk.pass();
  const [one, two] = [first, second].map(({ ask }) => commentOf(`${ask.request}/reply`));
  const shows = window(desk, () => [one!]);
  shows.open();
  await desk.pass();
  assert.deepEqual([shows.asked, shows.names()], [[first.ask.request], [one]]);
  assert.ok(two && two !== one);
});

test("an answer that was kept and then placed by a press can be taken back in every open window, and goes from all of them with one press", { tags: ["agent.answer-in-note", "agent.stop"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  desk.gate.may = no;
  const sent = await desk.ask(question), answer = commentOf(`${sent.ask.request}/reply`), windows = [window(desk, () => [question, answer]), window(desk, () => [question, answer])];
  desk.gate.may = () => ({ yes: true });
  for (const { open } of windows) open();
  await desk.pass();
  assert.deepEqual(windows.map(({ names }) => names()), [[], []]);
  await desk.place(sent, (await desk.look(sent)).seen!);
  await desk.pass();
  assert.deepEqual(windows.map(({ names }) => names()), [[answer], [answer]]);
  await desk.soon(windows[0]!.seen.acts.get(answer)![0]!.run(desk.orbit.press()));
  await desk.pass();
  assert.deepEqual([windows.map(({ names }) => names()), desk.by(TEXT).length, desk.orbit.me.get(answers, sent.ask.request)?.state], [[[], []], 0, "undone"]);
});

test("what Undo keeps in memory goes with the details of an old request", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open(), sent = await desk.ask(await desk.question()), { request } = sent.ask, by = desk.orbit.me;
  const old = await desk.soon(desk.answering.undoing(request, by));
  assert.ok(old);
  const answer = commentOf(`${request}/reply`), shows = window(desk, () => [answer]);
  shows.open();
  await desk.pass();
  const { run } = shows.seen.acts.get(answer)![0]!;
  assert.ok(await desk.soon(desk.answering.undoing(request, by)));
  for (let i = 0; i < 500; i++) await desk.soon(by.call(stopRequest, { request: `request:later-${i}` as never }));
  assert.equal(desk.row(request)?.answer, null);
  await assert.rejects(desk.soon(old(desk.orbit.press())));
  assert.equal(await desk.soon(desk.answering.undoing(request, by)), null);
  await assert.rejects(desk.soon(run(desk.orbit.press())), refused("no-undo"), "nor does the button of a window that was open all the time");
  assert.equal(desk.by(TEXT).length, 1);
});
