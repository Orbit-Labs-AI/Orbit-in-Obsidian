import assert from "node:assert/strict";
import { test } from "node:test";
import { signal } from "@preact/signals";
import { Writer, type Unsaved } from "../../src/ui/writer.ts";
import { fakeClock, fakeKeep } from "./fakes.ts";

/** The field that shows the value, where there is only one. */
const field = {};
const calm = () => new Promise<void>(done => { setImmediate(done); });

/** A value with its owner, who hears what is stored, and a person who types into its field. */
function world({ clears = false, after = 0, keep = true } = {}) {
  const value = signal("s0"), clock = fakeClock(), device = keep ? fakeKeep() : undefined, log: string[] = [], acts: (string | undefined)[] = [], pending: { value: string; done(): void; refuse(): void }[] = [], told: (Unsaved | null)[] = [], settled: string[] = [];
  let checked = (_: string, __?: Event) => {};
  const way = {
    clears, may: (text: string) => !text.startsWith("bad"), left: (why: Unsaved | null) => { told.push(why); }, done: (text: string) => { settled.push(text); },
    save: (text: string, act?: Event) => new Promise<void>((done, fail) => { checked(text, act); log.push(text); acts.push(act?.type); pending.push({ value: text, done, refuse: () => { fail(new Error("refused")); } }); }),
  };
  const open = () => Writer.open(value, way, device, clock);
  const answer = async (how: "ok" | "no" | "unheard" = "ok") => {
    const one = pending.shift()!;
    if (how === "no") one.refuse(); else { if (how === "ok" && !clears) value.value = one.value; one.done(); }
    await calm();
  };
  return { value, clock, log, acts, pending, told, settled, open, answer, type: (writer: Writer, text: string, act?: Event) => { writer.type(text, after, undefined, act); }, onSend: (check: typeof checked) => { checked = check; } };
}

test("a recovered setting or list entry waits for confirmation through blur and unmount", async () => {
  for (const clears of [false, true]) {
    const device = fakeKeep(), clock = fakeClock(), calls: string[] = [];
    const open = () => Writer.open(signal(clears ? "" : "stored"), { clears, may: () => true, left() {}, save: text => calls.push(text) }, device, clock);
    const first = open();
    first.type("输入中", 0, field);
    const restored = open();
    assert.equal(restored.words.peek(), "输入中");
    restored.ask();
    restored.close(field);
    await calm();
    assert.deepEqual(calls, []);
    const confirmed = open();
    confirmed.ask(true);
    await calm();
    assert.deepEqual(calls, ["输入中"]);
    assert.equal(device.size, 0);
  }
});

test("at most one save is on its way; what is typed meanwhile waits, and only its newest state goes out", async () => {
  const { value, log, pending, open, answer, type } = world(), writer = open();
  type(writer, "one");
  writer.ask();
  for (const text of ["two", "three", "four"]) { type(writer, text); writer.ask(); }
  assert.deepEqual([log, pending.length, writer.words.peek()], [["one"], 1, "four"]);
  await answer();
  assert.deepEqual(log, ["one", "four"]);
  await answer("unheard");
  assert.deepEqual([value.peek(), writer.words.edit.peek()], ["four", null], "an owner who says nothing is told what is stored");
  writer.close(field);
});

test("what waits goes only over the value that our own save has left; else nothing is sent until the person decides", async () => {
  for (const shown of [true, false]) for (const how of ["ok", "no", "unheard"] as const) for (const back of [false, true]) {
    const { value, log, open, answer, type } = world(), writer = open(), where = JSON.stringify({ shown, how, back });
    type(writer, "one");
    writer.ask();
    type(writer, "two");
    if (shown) writer.ask(); else writer.close(field);
    if (how === "ok") value.value = "one";
    value.value = "theirs";
    if (back) value.value = how === "no" ? "theirs again" : "s0";
    const theirs = value.peek();
    await answer(how === "ok" ? "unheard" : how);
    assert.deepEqual([log, value.peek()], [["one"], theirs], where);
    const again = shown ? writer : open();
    assert.deepEqual([again.words.peek(), again.words.overtaken.peek(), again.words.stored.peek()], ["two", true, theirs], where);
    again.ask(true);
    assert.deepEqual(log, ["one"], where);
    again.insist(field);
    again.ask();
    await answer();
    assert.deepEqual([log, value.peek()], [["one", "two"], "two"], where);
    again.close(field);
  }
});

test("words that the person keeps over a newer value while they are on their way are stored over it", async () => {
  const { value, log, open, answer, type } = world(), writer = open();
  type(writer, "mine");
  writer.ask();
  value.value = "mine";
  value.value = "theirs";
  writer.insist(field);
  writer.ask();
  await answer("unheard");
  await answer();
  assert.deepEqual([log, value.peek()], [["mine", "mine"], "mine"]);
  writer.close(field);
});

test("giving up holds from the press down: nothing is sent before the release, and no older value is written back", async () => {
  for (const how of ["ok", "no"] as const) for (const decides of [true, false]) {
    const { value, clock, log, open, answer, type } = world({ after: 400 }), writer = open(), where = JSON.stringify({ how, decides });
    type(writer, "one");
    writer.ask();
    type(writer, "two");
    clock.pass(399);
    writer.press(field);
    clock.pass(5_000);
    await answer(how);
    writer.ask();
    assert.deepEqual(log, ["one"], where);
    if (decides) writer.giveUp(); else writer.release(field);
    clock.pass(5_000);
    if (!decides) await answer();
    writer.ask();
    writer.close(field);
    await calm();
    assert.deepEqual([log, value.peek(), writer.words.peek(), writer.failure.peek()], decides ? [["one"], how === "ok" ? "one" : "s0", value.peek(), null] : [["one", "two"], "two", "two", null], where);
  }
});

test("letters that an input method composes go out only as words, whatever ends meanwhile; what was finished before them is stored even if the field goes", async () => {
  for (const after of [0, 135]) for (const goes of [false, true]) for (const finished of [false, true]) {
    const { value, clock, log, open, answer, type } = world({ after }), writer = open(), where = JSON.stringify({ after, goes, finished });
    type(writer, "one");
    writer.ask();
    if (finished) { type(writer, "one two"); writer.ask(); }
    for (const letter of ["z", "zh", "zho"]) { writer.type(`one two ${letter}`, after, field); clock.pass(200); }
    writer.press(field);
    writer.release(field);
    writer.ask();
    await answer();
    clock.pass(5_000);
    assert.deepEqual(log, ["one"], where);
    if (goes) writer.close(field); else { type(writer, "one two 中"); writer.whole(field); if (after) assert.deepEqual(log, ["one"], `${where}: its time begins anew`); clock.pass(135); writer.ask(); }
    await calm();
    assert.deepEqual(log.slice(1), goes ? finished ? ["one two"] : [] : ["one two 中"], where);
    if (log.length > 1) await answer();
    if (!goes) writer.close(field);
    assert.deepEqual([value.peek(), open().words.edit.peek()], [log.at(-1), null], where);
  }
});

test("what a field has begun ends with it, also when another one shows the value already: its letters and its press hold back nothing more", async () => {
  for (const begun of ["letters", "press"] as const) for (const after of [0, 135]) for (const typed of [false, true]) {
    const { value, clock, log, open, answer, type } = world({ after }), writer = open(), left = {}, taking = {}, where = JSON.stringify({ begun, after, typed });
    type(writer, "done");
    if (begun === "letters") writer.type("donezhong", after, left); else writer.press(left);
    assert.equal(open(), writer);
    writer.close(left);
    clock.pass(135);
    assert.deepEqual([writer.words.peek(), log], ["done", after ? ["done"] : []], `${where}: what was finished goes on, with the time it had`);
    if (typed) { type(writer, "complete"); clock.pass(135); writer.ask(); }
    while (log.length && value.peek() !== log.at(-1)) await answer();
    writer.close(taking);
    while (log.length && value.peek() !== log.at(-1)) await answer();
    assert.deepEqual([value.peek(), log], typed ? ["complete", after ? ["done", "complete"] : ["complete"]] : ["done", ["done"]], where);
  }
});

test("of two fields that show one value, only the one that composes tells that its letters are words; whoever types or presses Enter takes what stands there", async () => {
  for (const takes of ["passes", "types", "Enter", "goes"] as const) {
    const { value, log, open, answer, type } = world(), writer = open(), composes = {}, other = {};
    open();
    type(writer, "one");
    writer.type("onezhong", 0, composes);
    if (takes === "passes") { writer.whole(other); writer.ask(); assert.deepEqual(log, [], takes); writer.type("one中", 0, composes); writer.whole(composes); }
    else if (takes === "types") { type(writer, "one more"); writer.ask(); }
    else if (takes === "Enter") writer.ask(true);
    else { writer.close(other); assert.deepEqual([writer.words.peek(), log], ["onezhong", []], takes); writer.whole(composes); writer.ask(); }
    await answer();
    assert.deepEqual([value.peek(), log.length], [{ passes: "one中", types: "one more", Enter: "onezhong", goes: "onezhong" }[takes], 1], takes);
    writer.close(composes);
    if (takes !== "goes") writer.close(other);
  }
});

test("a field that is gone stores what waits, or says once why it could not, and its words are there again", async () => {
  for (const keep of [true, false]) for (const [why, text, begins] of [["refused", "two", "ok"], ["overtaken", "two", "ok"], ["unfit", "bad", "ok"], ["refused", "two", "no"]] as const) {
    const { value, told, open, answer, type, log } = world({ keep }), writer = open(), where = JSON.stringify({ keep, why, begins });
    type(writer, "one");
    writer.ask();
    type(writer, text);
    writer.close(field);
    assert.equal(told.at(-1), null, where);
    if (why === "overtaken") { value.value = "one"; value.value = "theirs"; await answer("unheard"); } else await answer(begins);
    if (why === "refused") { assert.deepEqual(log, ["one", "two"], where); await answer("no"); }
    assert.equal(told.at(-1), why, where);
    const again = open();
    assert.deepEqual([again.words.peek(), again.failure.peek() !== null], [text, why === "refused"], where);
    if (why === "refused") { const sent = log.length; again.close(field); assert.deepEqual([log.length, open() === again], [sent, true], "closing sends nothing again that was refused"); }
    again.giveUp();
    again.close(field);
    assert.deepEqual([open().words.peek(), told.at(-1)], [value.peek(), null], where);
  }
});

test("closing and opening again joins the save on its way, and nothing is sent twice", async () => {
  const { value, log, open, answer, type } = world(), first = open();
  type(first, "one");
  first.close(field);
  const second = open();
  assert.deepEqual([second === first, second.words.peek()], [true, "one"]);
  second.close(field);
  const third = open();
  type(third, "one and more");
  third.close(field);
  open().close(field);
  assert.deepEqual(log, ["one"]);
  await answer();
  await answer();
  assert.deepEqual([log, value.peek()], [["one", "one and more"], "one and more"]);
  assert.notEqual(open(), first, "nothing is held once all is stored");
});

test("a refused save and one that does not answer leave the words with the reason, and refused words are not sent again by themselves", async () => {
  const { value, clock, log, told, open, answer, type } = world(), writer = open();
  type(writer, "one");
  writer.ask();
  writer.ask();
  await answer("no");
  assert.deepEqual([log, writer.words.peek(), (writer.failure.peek()!.error as Error).message], [["one"], "one", "refused"]);
  writer.ask();
  assert.deepEqual([log, writer.failure.peek()], [["one", "one"], null]);
  clock.pass(10_000);
  assert.deepEqual([writer.silent.peek(), writer.words.peek()], [true, "one"]);
  writer.close(field);
  assert.equal(told.at(-1), "silent");
  assert.equal(open().silent.peek(), true);
  await answer();
  assert.deepEqual([writer.silent.peek(), value.peek(), log.length], [false, "one", 2]);
});

const act = (name: string) => new Event(name);

test("a save brings the press that asked for it: one that waits keeps its own and never takes a later one, and none goes twice", async () => {
  const { acts, open, answer, type } = world(), writer = open();
  type(writer, "one", act("letters"));
  writer.ask(false, act("leaves"));
  type(writer, "two", act("letters"));
  writer.ask(true, act("second Enter"));
  type(writer, "three", act("letters"));
  writer.ask(false, act("leaves later"));
  await answer();
  assert.deepEqual(acts, ["leaves", "second Enter"]);
  writer.ask(true, act("Enter on words that are on their way"));
  await answer();
  assert.deepEqual(acts.length, 2, "nothing is left to store");
  writer.ask(true, act("Enter without new words"));
  await answer();
  type(writer, "four", act("letters"));
  writer.ask(true, act("Enter"));
  await answer("no");
  writer.ask(true, act("Enter again"));
  await answer("no");
  type(writer, "five", act("last letters"));
  writer.close(field, act("last letters"));
  assert.deepEqual(acts.slice(2), ["Enter without new words", "Enter", "Enter again", "last letters"]);
});

test("words that are stored by themselves after a time bring the last typing, also when a composition or a press has held them back", async () => {
  for (const held of ["nothing", "letters", "press"] as const) {
    const { clock, acts, open, answer, type } = world({ after: 400 }), writer = open();
    type(writer, "one", act("typed"));
    if (held === "letters") { writer.type("onezh", 400, field, act("composes")); clock.pass(400); writer.whole(field); }
    if (held === "press") { writer.press(field); clock.pass(400); writer.release(field); }
    clock.pass(400);
    const first = held === "letters" ? "composes" : "typed";
    assert.deepEqual(acts, [first], held);
    await answer();
    type(writer, "two", act("typed again"));
    clock.pass(400);
    assert.deepEqual(acts, [first, "typed again"], held);
    await answer();
    writer.close(field);
  }
});

test("a field is done with words that are stored and stand in it, and says nothing under newer ones, after a refusal, over the words of others and once it has gone", async () => {
  for (const clears of [false, true]) {
    const { value, settled, open, answer, type } = world({ clears }), writer = open(), stand = (text: string) => { type(writer, text); writer.ask(true); };
    if (clears) value.value = "";
    stand("one");
    assert.deepEqual(settled, []);
    await answer();
    assert.deepEqual(settled, ["one"]);
    stand("two");
    type(writer, "two and more");
    await answer();
    assert.deepEqual(settled, ["one"], "newer words stand there");
    writer.ask(true);
    await answer("no");
    assert.deepEqual(settled, ["one"], "refused");
    writer.ask(true);
    await answer();
    assert.deepEqual(settled, ["one", "two and more"]);
    if (!clears) {
      stand("three");
      value.value = "theirs";
      await answer("unheard");
      assert.deepEqual(settled.length, 2, "what others wrote stands there");
    }
    stand("four");
    writer.close(field);
    await answer();
    assert.deepEqual(settled.length, 2, "nobody shows it any more");
  }
});

test("a place whose words go elsewhere is empty after each of them, also for what was typed meanwhile", async () => {
  const { value, log, open, answer, type } = world({ clears: true });
  value.value = "";
  const writer = open();
  type(writer, "one");
  writer.ask();
  await answer();
  assert.deepEqual([writer.words.peek(), writer.words.edit.peek()], ["", null]);
  type(writer, "two");
  writer.ask();
  type(writer, "three");
  await answer();
  assert.deepEqual([writer.words.peek(), writer.words.overtaken.peek()], ["three", false]);
  writer.ask();
  type(writer, "four");
  writer.giveUp();
  await answer("no");
  assert.deepEqual([log, writer.words.peek(), value.peek()], [["one", "two", "three"], "", ""]);
  writer.close(field);
});

test("a local signal awaiting the form action is not an acknowledgement, including after re-opening", () => {
  const keep = fakeKeep(), clock = fakeClock();
  const open = (value = signal("Original")) => Writer.open(value, { may: () => true, left() {} }, keep, clock);
  const field = {}, first = open();
  first.type("Recovered");
  first.ask(false);
  first.close(field);
  const question = signal("Original"), restored = open(question);
  assert.deepEqual([restored.words.peek(), question.peek(), keep.size], ["Recovered", "Recovered", 1]);
  restored.close(field);
  assert.equal(open().words.peek(), "Recovered");
});

test("without a save every letter is stored at once, and giving up brings back what stood before", () => {
  const value = signal("s0"), clock = fakeClock(), told: (Unsaved | null)[] = [], open = () => Writer.open(value, { may: text => !text.startsWith("bad"), left: why => { told.push(why); } }, undefined, clock), writer = open();
  for (const text of ["a", "ab", "", "abc"]) { writer.type(text); assert.equal(value.peek(), text); }
  writer.type("bad");
  assert.deepEqual([value.peek(), writer.words.peek()], ["abc", "bad"]);
  writer.giveUp();
  assert.deepEqual([value.peek(), writer.words.peek()], ["s0", "s0"]);
  writer.type("b");
  writer.ask();
  writer.giveUp();
  assert.equal(value.peek(), "b", "what one has left is stored");
  writer.type("c");
  value.value = "theirs";
  assert.deepEqual([writer.words.peek(), writer.words.overtaken.peek()], ["c", true]);
  writer.insist(field);
  assert.equal(value.peek(), "c");
  writer.type("czhong", 0, field);
  writer.close(field);
  assert.deepEqual([value.peek(), told.at(-1)], ["c", null]);
});

/** Numbers that look random and are the same in every run. */
const dice = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };
const DOES = ["type", "type", "type", "type back", "type the same", "type nonsense", "compose", "compose", "confirm", "second field", "swap", "one goes", "to the other window", "the other is passed", "Enter", "leave", "Escape", "clear", "default", "press", "release", "decide", "keep mine", "answer", "answer", "answer", "answer unheard", "land", "refuse", "refuse", "foreign", "foreign", "a moment", "long silence", "close", "close", "open", "open"] as const;
type Does = typeof DOES[number];

/**
 * A person, a store and somebody else in any order. What he wants and has seen is written down here from what he does and
 * what the store tells, and never read from the writer.
 */
async function live(seed: number, steps: number) {
  const roll = dice(seed), after = roll() < 0.5 ? 0 : 400, { value, clock, log, pending, told, settled, open, answer, onSend } = world({ after, keep: roll() < 0.5 }), done: string[] = [];
  let writer = open(), shown = true, pressed: object | null = null, entering = false, closing = false, serial = 0, sentAt = 0, landed = false, typed = false, news = false;
  /** A save of his was taken while others wrote, and nobody has told yet which came last: then also what he types back is an edit of his. */
  let loose = false;
  /** His words, null when he has none; whether somebody has written since he saw what they stand on; whether he has chosen them over that. */
  let words: string | null = null, unseen = false, chosen = false, refused = false, accepted: string | null = null, lost: string | null = null;
  /** A save that breaks a rule must not pass for one that is refused. */
  let broken: unknown = null;
  /** Whether an input method composes, and his words before that. */
  let half = false, finished: string | null = null;
  /** The fields that show the value, the one in which he is, and the one that composes. */
  let fields: object[] = [{}], at = fields[0]!, composer: object | null = null;
  /** What he does now; what of it asked first for the words that wait; the letters that ask by themselves after a time; what a save has taken with it. */
  let now = act("0"), asked: Event | null = null, timed: Event | null = null;
  const spent = new Set<Event>();
  const asks = () => { if (words !== null && (words !== value.peek() || pending.length && typed)) asked ??= now; timed = null; };
  const passes = () => { if (!pressed && !half && !pending.length) asked = null; };
  const enter = () => { writer = open(); at = {}; fields.push(at); };
  const whole = () => { const ends = half && composer === at; if (ends) half = false; writer.whole(at); if (ends) passes(); };
  const takes = () => { half = false; refused = false; };
  const writes = (text: string, by?: object) => { if (after) { asked = null; timed = now; } writer.type(words = text, after, by, now); };
  const go = (field: object) => {
    fields = fields.filter(one => one !== field);
    shown = fields.length > 0;
    if (pressed === field) pressed = null;
    if (half && composer === field) { half = false; if (finished === null) none(); else words = finished; }
    if (refused && words === lost) asked = timed = null; else if (!shown) asks();
    closing = true;
    writer.close(field, now);
    closing = false;
    passes();
    if (at === field && shown) at = fields[0]!;
  };
  const none = () => { words = null; unseen = chosen = refused = false; };
  const drops = () => { none(); half = false; asked = timed = null; writer.giveUp(); };
  const waits = (ms: number) => { const ends = timed !== null; asked ??= timed; timed = null; clock.pass(ms); if (ends) passes(); };
  const say = (rule: string) => `${rule}\nseed ${seed}: ${done.join(", ")}\nsent ${log.join(" ")}; stored ${value.peek()}; his words ${words}`;
  const allowed = (text: string, by?: Event) => {
    assert.equal(pending.length, 0, say("1: two saves on their way"));
    const first = asked ?? (entering ? now : undefined);
    assert.equal(by?.type, first?.type, say("7: brings another act than the one that asked first"));
    assert.ok(by && !spent.has(by), say("7: an act goes out twice"));
    spent.add(by);
    asked = null;
    assert.ok(!half, say("letters of a composition were sent"));
    assert.ok(!pressed, say("3: sent between press and release"));
    assert.equal(text, words ?? (entering ? value.peek() : null), say("1 and 3: not his newest words, or given up"));
    assert.ok(!unseen, say("2: sent over what somebody else has written since"));
    assert.ok(!(closing && refused && text === lost), say("6: refused words sent again by closing"));
    if (!entering && !chosen) assert.notEqual(text, accepted, say("5: sent twice"));
    assert.ok(!text.startsWith("bad"), say("sent although it does not fit"));
    refused = false;
    landed = news = false;
    sentAt = clock.now();
    typed = words !== null;
  };
  onSend((text, by) => { try { allowed(text, by); } catch (error) { broken ??= error; } });
  const land = () => { const { value: text } = pending[0]!; landed = true; value.value = accepted = text; unseen = chosen = false; };
  const does: Record<Does, () => unknown> = {
    type: () => { takes(); writes(`w${++serial}`); },
    compose: () => { if (!half) finished = words; half = true; composer = at; refused = false; writes(`half${++serial}`, at); },
    confirm: () => { if (half && composer === at) { refused = false; writes(`w${++serial}`, at); whole(); } },
    "second field": () => { if (fields.length < 2) enter(); },
    swap: () => { if (fields.length > 1) return; const left = at; enter(); go(left); },
    "one goes": () => { if (fields.length > 1) go(fields[Math.floor(roll() * 2)]!); },
    "to the other window": () => { at = fields.find(one => one !== at) ?? at; },
    "the other is passed": () => { const other = fields.find(one => one !== at); if (other && other !== composer) { writer.whole(other); asks(); writer.ask(false, now); passes(); } },
    "type back": () => { if (unseen || loose || pending[0] && (news || pending[0].value === value.peek())) return; takes(); writes(value.peek()); },
    "type the same": () => { if (pending[0] && pending[0].value !== value.peek()) { takes(); writes(pending[0].value); } },
    "type nonsense": () => { takes(); writes(`bad${++serial}`); },
    Enter: () => { half = false; entering = true; asks(); writer.ask(true, now); entering = false; passes(); },
    leave: () => { whole(); asks(); writer.ask(false, now); passes(); },
    Escape: drops,
    clear: () => { takes(); writes(""); asks(); writer.ask(false, now); passes(); },
    default: () => { drops(); accepted = null; news = true; value.value = `d${++serial}`; },
    press: () => { pressed = at; asked ??= timed; timed = null; writer.press(at); },
    release: () => { if (pressed) { const by = pressed; pressed = null; writer.release(by); passes(); } },
    decide: () => { if (pressed) { drops(); pressed = null; } },
    "keep mine": () => { if (unseen) { unseen = false; chosen = true; const held = pressed === at; if (held) pressed = null; writer.insist(at); if (held) passes(); } },
    answer: async () => { if (!pending[0]) return; if (!landed) land(); await taken(); },
    "answer unheard": async () => { if (pending[0]) await taken(); },
    land: () => { if (pending[0] && !landed) land(); },
    refuse: async () => {
      if (!pending[0] || landed) return;
      const before = settled.length;
      if (words !== null) refused = true;
      lost = pending[0].value;
      if (words === lost) asked = null;
      await answer("no");
      passes();
      assert.equal(settled.length, before, say("8: done although it was refused"));
    },
    foreign: () => { value.value = `f${++serial}`; accepted = null; news = true; if (words !== null) { unseen = true; chosen = false; } },
    "a moment": () => { waits(450); },
    "long silence": () => { waits(10_000); },
    close: () => { for (const field of [...fields]) go(field); },
    open: () => { enter(); shown = true; },
  };
  const taken = async () => {
    const { value: text } = pending[0]!;
    accepted = news ? null : text;
    if (typed) loose = news && !landed;
    if (words === text && !chosen) none();
    refused = false;
    const before = settled.length, stands = shown && (words === null || words === text);
    await answer("unheard");
    passes();
    assert.deepEqual(settled.slice(before), stands && value.peek() === text ? [text] : [], say("8: done must mean that what was stored stands in the field"));
  };
  const holds = () => {
    if (words !== null && words === value.peek() && !pending.length) none();
    if (shown) assert.equal(writer.words.peek(), words ?? value.peek(), say("the field shows something else"));
    assert.ok(pending.length <= 1, say("1: two saves on their way"));
    if (words !== null && unseen && (shown || pending.length)) assert.ok(writer.words.overtaken.peek(), say("2: he is not asked"));
    if (words !== null && refused && !pending.length) assert.ok(writer.failure.peek(), say("6: refused without a reason"));
    if (pending.length) assert.equal(writer.silent.peek(), clock.now() - sentAt >= 10_000, say("6: silence is not said"));
    const why = told.at(-1);
    if (!shown && !pending.length) assert.equal(why, words === null ? null : words.startsWith("bad") && !refused && !unseen ? "unfit" : why && why, say("4: dropped in silence"));
    if (!shown && words !== null && (!pending.length || writer.silent.peek())) assert.ok(why, say("4: dropped in silence"));
  };
  const step = async (one: Does) => { done.push(one); now = act(`${done.length} ${one}`); await does[one](); await calm(); if (broken) throw broken; holds(); };
  for (let turn = 0; turn < steps; turn += 1) {
    const one = DOES[Math.floor(roll() * DOES.length)]!;
    /** What Enter sends again without a word of his own is nobody's edit, so what others write meanwhile is not told apart from it. */
    if (pending.length && !typed && (one === "foreign" || one === "default")) continue;
    if (one === "open" ? shown : ["answer", "answer unheard", "land", "refuse", "foreign", "a moment", "long silence"].includes(one) ? false : !shown || pressed && !["type", "type back", "type nonsense", "swap", "one goes", "release", "decide", "close"].includes(one)) continue;
    await step(one);
  }
  if (!shown) await step("open");
  await step("release");
  if (half) at = composer!;
  for (let turn = 0; turn < 4; turn += 1) { await step("answer"); await step("keep mine"); await step("leave"); }
  assert.ok(words === null || String(words).startsWith("bad"), say("his words are not stored in the end"));
  await step("close");
  assert.equal(clock.waiting(), 0, say("something still runs"));
  return done.length;
}

const ORDERS = 6_000, PARTS = 4, AT_ONCE = 100;
for (let part = 0; part < PARTS; part += 1) test(`the eight sentences hold for a person, a store and somebody else in any order, part ${part + 1} of ${PARTS}`, async () => {
  let steps = 0;
  for (let seed = part; seed < ORDERS; seed += PARTS * AT_ONCE) for (const lived of await Promise.all(Array.from({ length: AT_ONCE }, (_, at) => seed + at * PARTS).filter(one => one < ORDERS).map(one => live(one, 40)))) steps += lived;
  assert.ok(steps > 100_000 / PARTS, `only ${steps} steps`);
});
