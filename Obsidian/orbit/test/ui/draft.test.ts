import assert from "node:assert/strict";
import { test } from "node:test";
import { Draft } from "../../src/ui/draft.ts";
import { fakeClock, fakeKeep } from "./fakes.ts";

const start = { title: "Old", text: "" };
/** What a field can hold. The empty ones are easily taken for "nothing there". */
type Value = string | number | boolean | null;
const EMPTY: readonly Value[] = ["", null, 0, false];

test("typed words are kept without a save, at most one write in 400 ms, and come back", () => {
  const clock = fakeClock(), keep = fakeKeep();
  const draft = new Draft("task:1", start, keep, clock);
  for (const title of ["N", "Ne", "New"]) { draft.fields.title.value = title; clock.pass(100); }
  assert.equal(keep.writes, 0);
  clock.pass(100);
  assert.equal(keep.writes, 1);
  const again = new Draft("task:1", start, keep, clock);
  assert.deepEqual([again.restored, again.values.value], [true, { title: "New", text: "" }]);
  again.discard();
  assert.deepEqual([again.changed.value, new Draft("task:1", start, keep, clock).restored], [false, false]);
});

test("a failed write keeps the words, a stored one removes them", async () => {
  const clock = fakeClock(), keep = fakeKeep(), draft = new Draft("task:1", start, keep, clock);
  draft.fields.title.value = "New";
  assert.equal(await draft.save(() => Promise.reject(new Error("offline"))), "failed");
  assert.deepEqual([draft.busy.value, (draft.failure.value!.error as Error).message, new Draft("task:1", start, keep, clock).fields.title.value], [false, "offline", "New"]);
  assert.equal(await draft.save(async () => {}), "stored");
  assert.deepEqual([keep.size, draft.changed.value], [0, false]);
});

test("an edit back to the starting words during a write survives the live echo of that write", async () => {
  const keep = fakeKeep(), clock = fakeClock(), draft = new Draft("note", { title: "A" }, keep, clock);
  draft.fields.title.value = "B";
  const saving = draft.save(async () => {});
  draft.fields.title.value = "A";
  draft.follow({ title: "B" });
  const outcome = await saving;
  assert.deepEqual([outcome, new Draft("note", { title: "B" }, keep, clock).fields.title.value], ["stored, but newer input waits", "A"]);
});

test("a late acknowledgment cannot make a colleague's newer text into my draft", async () => {
  const keep = fakeKeep(), clock = fakeClock(), draft = new Draft("note", { title: "A" }, keep, clock);
  draft.fields.title.value = "B";
  const saving = draft.save(async () => {});
  draft.follow({ title: "B" });
  draft.follow({ title: "C" });
  await saving;
  assert.deepEqual([draft.changes(), new Draft("note", { title: "D" }, keep, clock).fields.title.value], [{}, "D"]);
});

test("what is typed while a write runs is neither lost nor taken for stored", async () => {
  const clock = fakeClock(), keep = fakeKeep(), draft = new Draft("task:1", start, keep, clock), sent: unknown[] = [];
  let finish = () => {};
  draft.fields.title.value = "First";
  const saving = draft.save(values => { sent.push(values); return new Promise<void>(done => { finish = done; }); });
  assert.equal(await draft.save(async () => { sent.push("twice"); }), "busy");
  draft.fields.title.value = "Second";
  finish();
  assert.equal(await saving, "stored, but newer input waits");
  assert.deepEqual(sent, [{ title: "First", text: "" }]);
  assert.equal(new Draft("task:1", { ...start, title: "First" }, keep, clock).fields.title.value, "Second");
});

test("a write that ends late never takes away what was typed since in a window opened again", async () => {
  const clock = fakeClock(), keep = fakeKeep(), first = new Draft("task:1", start, keep, clock);
  let finish = () => {};
  first.fields.title.value = "First";
  const saving = first.save(() => new Promise<void>(done => { finish = done; }));
  const second = new Draft("task:1", start, keep, clock);
  second.fields.title.value = "First and more";
  second.flush();
  finish();
  await saving;
  assert.equal(new Draft("task:1", start, keep, clock).fields.title.value, "First and more");
});

test("a draft brings back only what was typed; the other fields show what others have written since", async () => {
  const clock = fakeClock(), keep = fakeKeep(), draft = new Draft("task:1", { title: "Old", owner: "Lin", note: "" }, keep, clock);
  draft.fields.title.value = "Mine";
  draft.flush();
  const again = new Draft("task:1", { title: "Old", owner: "Ada", note: "new" }, keep, clock);
  assert.deepEqual(again.values.value, { title: "Mine", owner: "Ada", note: "new" });
  assert.deepEqual([again.changes(), again.overtaken.value], [{ title: "Mine" }, []]);
  const both = new Draft("task:1", { title: "Theirs", owner: "Ada", note: "" }, keep, clock);
  assert.deepEqual([both.values.value.title, both.overtaken.value], ["Mine", ["title"]], "both have changed it: the member has to know");
});

test("editing a restored field that started empty still needs a choice before overwriting another person's value", async () => {
  const keep = fakeKeep(), clock = fakeClock();
  const first = new Draft<{ due: string | null }>("task", { due: null }, keep, clock);
  first.fields.due.value = "Monday";
  first.flush();
  const again = new Draft("task", { due: "Tuesday" }, keep, clock);
  assert.deepEqual(again.overtaken.value, ["due"]);
  again.fields.due.value = "Wednesday";
  const sent: string[] = [];
  const send = async ({ due }: { due: string }) => { sent.push(due); };
  assert.deepEqual([await again.save(send), sent], ["overtaken", []]);
  again.fields.due.insist();
  assert.deepEqual([await again.save(send), sent], ["stored", ["Wednesday"]]);
});

test("a field that was, is or becomes empty in any way warns like every other, before and after it was kept", async () => {
  for (const before of [...EMPTY, "Old"]) for (const theirs of [...EMPTY, "Theirs"]) for (const mine of [...EMPTY, "Mine"]) for (const kept of [false, true]) {
    if (new Set([before, theirs, mine]).size < 3) continue;
    const keep = fakeKeep(), clock = fakeClock(), first = new Draft<{ a: Value }>("x", { a: before }, keep, clock);
    first.fields.a.value = "typed first";
    if (kept) first.flush();
    const draft = kept ? new Draft<{ a: Value }>("x", { a: theirs }, keep, clock) : first, sent: Value[] = [], send = async ({ a }: { a: Value }) => { sent.push(a); }, where = JSON.stringify({ before, theirs, mine, kept });
    draft.follow({ a: theirs });
    draft.fields.a.value = mine;
    assert.deepEqual([draft.fields.a.value, draft.overtaken.value, await draft.save(send), sent], [mine, ["a"], "overtaken", []], where);
    draft.fields.a.insist();
    assert.deepEqual([await draft.save(send), sent, draft.changed.value], ["stored", [mine], false], where);
  }
});

test("a device whose memory throws while saving fails this one save and leaves nothing under way", async () => {
  const keep = fakeKeep(), draft = new Draft<{ a: string | null }>("x", { a: null }, { read: key => keep.read(key), write: (key, value) => { if (broken) throw new Error("Storage full"); return keep.write(key, value); } }, fakeClock()), sent: unknown[] = [];
  const send = async (_: unknown, changes: unknown) => { sent.push(changes); };
  let broken = true;
  draft.fields.a.value = "words";
  await assert.rejects(draft.save(send), /Storage full/);
  assert.deepEqual([draft.busy.value, String(draft.failure.value?.error), draft.changes(), sent], [false, "Error: Storage full", { a: "words" }, []]);
  broken = false;
  assert.deepEqual([await draft.save(send), sent, draft.changed.value], ["stored", [{ a: "words" }], false]);
});

test("after reopening twice, a failed device read on Save loses neither the conflict decision nor an unrelated edit", async () => {
  for (const before of EMPTY) {
    const keep = fakeKeep(), clock = fakeClock(), sent: unknown[] = [];
    let failRead = false;
    const open = (due: Value) => new Draft("task", { due, title: "Old" }, {
      read(key) {
        if (failRead) { failRead = false; throw new Error("Unavailable"); }
        return keep.read(key);
      },
      write: keep.write.bind(keep),
    }, clock);
    const first = open(before);
    first.fields.due.value = "Monday";
    first.flush();
    const second = open("Tuesday");
    second.fields.due.value = "Wednesday";
    second.flush();
    const third = open("Tuesday"), send = async (_: unknown, changes: unknown) => { sent.push(changes); };
    third.fields.title.value = "标题";
    assert.deepEqual([await third.save(send), sent], ["overtaken", []]);
    third.fields.due.yield();
    failRead = true;
    assert.deepEqual([await third.save(send), third.busy.value, sent], ["failed", false, []]);
    assert.deepEqual([await third.save(send), sent], ["stored", [{ title: "标题" }]]);
    assert.equal(open("Tuesday").changed.value, false);
  }
});

test("while a dialog is open, untouched fields follow what others write and typed ones stay", () => {
  const clock = fakeClock(), keep = fakeKeep(), draft = new Draft("task:1", { title: "Old", owner: "Lin" }, keep, clock);
  draft.fields.title.value = "Mine";
  draft.follow({ title: "Old", owner: "Ada" });
  assert.deepEqual([draft.values.value, draft.changes(), draft.overtaken.value], [{ title: "Mine", owner: "Ada" }, { title: "Mine" }, []]);
  draft.follow({ title: "Theirs", owner: "Ada" });
  assert.deepEqual([draft.values.value.title, draft.overtaken.value], ["Mine", ["title"]]);
  draft.discard();
  assert.deepEqual([draft.values.value, draft.overtaken.value, draft.changed.value], [{ title: "Theirs", owner: "Ada" }, [], false]);
});

/** The same numbers for the same seed, so that a failure can be run again. */
function chance(seed: number) {
  const next = () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  return { below: (limit: number) => Math.floor(next() * limit), one: <T>(from: readonly T[]) => from[Math.floor(next() * from.length)]!, of: (share: number) => next() < share };
}

type Field = "a" | "b";
type Commit = { readonly word: Value; readonly mine: boolean };
/** The member's last word in a field: `firm` if it differed from all he knew to be stored, `seen` the last commit he knew when he began. */
type Act = { word: Value; firm: boolean; seen: number };
const FIELDS: readonly Field[] = ["a", "b"];

/**
 * The slow and simple reference. It remembers everything that was ever stored and by whom, and what the member did last in
 * each field. From this alone it says what has to be seen; it knows nothing of how a draft keeps its books. Nothing typed may
 * ever be lost. Of the warning it says nothing where two writes had the same words, because nobody can tell these apart.
 */
async function world(seed: number, steps: number) {
  const { below, one, of } = chance(seed), keep = fakeKeep(), trace: string[] = [];
  const first = (field: Field): Value => of(0.5) ? one(EMPTY) : `${field}0`;
  const stored: Record<Field, Commit[]> = { a: [{ word: first("a"), mine: false }], b: [{ word: first("b"), mine: false }] };
  const known: Record<Field, number> = { a: 0, b: 0 }, acts: Record<Field, Act | null> = { a: null, b: null };
  let heard: Record<Field, number> = { a: 0, b: 0 }, safe = structuredClone(acts), refusals = 0, words = 0;
  const wentOut = new Map<Value, number>();
  /** He was told words that he had sent himself, but twice, or that somebody else had stored as well. What comes next may then look foreign though it is his own. */
  const unclear: Record<Field, boolean> = { a: false, b: false };
  let write: { sent: Partial<Record<Field, Value>>; landed: boolean; news: Set<Field>; done(): void; fail(): void; outcome: Promise<string> } | null = null;
  const underWay = (field: Field) => write !== null && field in write.sent;
  const live = of(0.8), last = (field: Field) => stored[field].length - 1, now = () => ({ a: stored.a.at(-1)!.word, b: stored.b.at(-1)!.word });
  let clock = fakeClock(), draft = new Draft<Record<Field, Value>>("x", now(), keep, clock);
  const act = (field: Field, word: Value, seen = acts[field]?.seen ?? known[field]) => { acts[field] = { word, seen, firm: word !== stored[field][known[field]]!.word }; };
  const word = (field: Field): Value => of(0.2) ? one(EMPTY) : of(0.5) ? `${field}${++words}` : of(0.5) ? stored[field][known[field]]!.word : one(stored[field]).word;

  const events: Record<string, () => unknown> = {
    type() { const field = one(FIELDS), text = word(field); act(field, text); draft.fields[field].value = text; return `${field}=${text}`; },
    other() { const field = one(FIELDS), text = word(field); if (text !== now()[field] && text !== write?.sent[field]) stored[field].push({ word: text, mine: false }); return `${field}=${text}`; },
    news() {
      if (!live) return;
      const next = { a: heard.a + below(last("a") - heard.a + 1), b: heard.b + below(last("b") - heard.b + 1) };
      for (const field of FIELDS) if (stored[field][next[field]]!.word !== stored[field][known[field]]!.word) {
        known[field] = next[field];
        write?.news.add(field);
        const { word, mine } = stored[field][next[field]]!, doing = acts[field];
        if (wentOut.has(word) && (!mine || wentOut.get(word)! > 1)) unclear[field] = true;
        if (doing && word === doing.word && (mine || wentOut.has(word))) doing.firm = false;
      }
      heard = next;
      draft.follow({ a: stored.a[next.a]!.word, b: stored.b[next.b]!.word });
      return JSON.stringify(next);
    },
    async save() {
      if (write) return;
      if (draft.overtaken.peek().length) { assert.equal(await draft.save(() => assert.fail("written over the words of others")), "overtaken"); return; }
      let ends = { done() {}, fail() {} };
      const sent = draft.changes(), outcome = draft.save(() => new Promise<void>((done, fail) => { ends = { done, fail: () => fail(new Error("offline")) }; }));
      for (const text of Object.values(sent)) wentOut.set(text, (wentOut.get(text) ?? 0) + 1);
      write = { sent, landed: false, news: new Set(), ...ends, outcome };
      return JSON.stringify(sent);
    },
    land() { if (!write || write.landed) return; write.landed = true; for (const [field, text] of Object.entries(write.sent)) stored[field as Field].push({ word: text, mine: true }); return ""; },
    async answer() {
      if (!write) return;
      const { sent, landed, news, done, fail, outcome } = write;
      write = null;
      (landed ? done : fail)();
      const said = await outcome;
      if (!landed) { assert.equal(said, "failed"); return said; }
      for (const field of Object.keys(sent) as Field[]) {
        if (!news.has(field)) { known[field] = stored[field].findLastIndex(commit => commit.mine); unclear[field] = false; }
        if (acts[field]!.word === sent[field]) acts[field] = null;
      }
      if (said === "stored") assert.deepEqual(FIELDS.filter(field => acts[field]?.firm), [], "stored means that nothing typed waits");
      return said;
    },
    insist() { for (const field of draft.overtaken.peek()) { acts[field]!.seen = known[field]; draft.fields[field].insist(); } return ""; },
    yield() { const field = one(FIELDS), before = draft.fields[field].edit.peek(); draft.fields[field].yield(); if (before) act(field, stored[field][known[field]]!.word, known[field]); return field; },
    time() { clock.pass(100 + below(500)); return ""; },
    crash() {
      if (keep.refusals !== refusals || !of(0.5)) return;
      write = null;
      acts.a = safe.a && { ...safe.a }; acts.b = safe.b && { ...safe.b };
      for (const field of FIELDS) { known[field] = heard[field] = last(field); const doing = acts[field]; if (doing?.word === now()[field]) acts[field] = null; }
      clock = fakeClock();
      draft = new Draft<Record<Field, Value>>("x", now(), keep, clock);
      return "";
    },
    device() { keep.full = !keep.full && of(0.3); return String(keep.full); },
  };
  const names = [...Object.keys(events), "type", "type", "news", "land", "answer", "save"];

  for (let step = 0; step < steps; step += 1) {
    const name = one(names), told = await events[name]!();
    if (told === undefined) continue;
    trace.push(`${name} ${told}`);
    const where = `seed ${seed}: ${trace.join(", ")}`, changes = draft.changes();
    for (const field of FIELDS) {
      const own = stored[field].findLastIndex(commit => commit.mine);
      if (!acts[field]?.firm && changes[field] === undefined && !underWay(field) && own <= known[field]) acts[field] = null;
      const doing = acts[field], shown = draft.fields[field].peek(), truth = stored[field].at(-1)!, base = stored[field][known[field]]!.word;
      if (doing?.firm) assert.deepEqual([shown, changes[field]], [doing.word, doing.word], `what was typed is there; ${where}`);
      if (!doing) assert.deepEqual([shown, changes[field]], [base, undefined], `what was not typed is what is stored; ${where}`);
      if (changes[field] !== undefined) assert.equal(changes[field], doing!.word, `only the member's own words are written; ${where}`);
      const quiet = !write && known[field] === last(field) && (!live || heard[field] === last(field));
      if (!quiet) continue;
      if (doing && !doing.firm) assert.ok(shown === doing.word || shown === truth.word && !truth.mine, `his own older words never win over his newer ones; ${where}`);
      if (!doing || changes[field] === undefined) continue;
      const back = truth.word === stored[field][doing.seen]!.word;
      const ours = stored[field].slice(doing.seen + 1).some(({ word, mine }) => mine || wentOut.has(word));
      const twice = truth.mine && ((wentOut.get(doing.word) ?? 0) > 1 || stored[field].filter(({ word }) => word === truth.word).length > 1);
      if (back && ours || twice || !truth.mine && wentOut.has(truth.word)) continue;
      const foreign = !truth.mine && last(field) > Math.max(doing.seen, own) && truth.word !== doing.word && !back;
      const warned = draft.overtaken.peek().includes(field);
      if (warned && unclear[field]) continue;
      assert.equal(warned, foreign, `he hears of the words of others, and only of theirs; ${where}`);
    }
    if (clock.waiting() || draft.unkept.peek()) continue;
    safe = structuredClone(acts);
    refusals = keep.refusals;
    const never = { a: "never", b: "never" }, again = new Draft("x", never, keep, clock).changes();
    assert.deepEqual(again, changes, `what is said to be kept is on the device; ${where}`);
  }
}

test("in every order of typing, writes, news, choices, crashes and a full device nothing typed is lost and nothing foreign becomes the member's", async () => {
  for (let seed = 1; seed <= 3000; seed += 1) await world(seed, 40);
});

test("two windows on the same matter: each keeps what it typed, the later words of a field stay, and nobody takes away those of the other", async () => {
  const start = { a: "a0", b: "b0", c: "c0" }, names = ["a", "b", "c"] as const, never = { a: "never", b: "never", c: "never" };
  for (let seed = 1; seed <= 1000; seed += 1) {
    const { below, one, of } = chance(seed), clock = fakeClock(), keep = fakeKeep(), trace: string[] = [];
    const windows = [0, 1].map(() => ({ draft: new Draft("x", start, keep, clock), typed: {} as Partial<Record<keyof typeof start, string>> }));
    const held: Partial<Record<keyof typeof start, { word: string; by: number }>> = {};
    for (let step = 0; step < 25; step += 1) {
      const by = below(2), { draft, typed } = windows[by]!, name = one(names);
      const flushed = () => { for (const [field, word] of Object.entries(typed)) { held[field as typeof name] = { word, by }; delete typed[field as typeof name]; } };
      if (of(0.6)) { const word = `${name}${seed}-${step}`; draft.fields[name].value = word; typed[name] = word; trace.push(`${by} types ${word}`); }
      else if (of(0.5)) { draft.flush(); flushed(); trace.push(`${by} keeps`); }
      else {
        const works = of(0.5), sent = draft.changes(), outcome = await draft.save(works ? async () => {} : () => Promise.reject(new Error("offline")));
        flushed();
        assert.equal(outcome, works ? "stored" : "failed");
        if (works) for (const field of Object.keys(sent) as (typeof name)[]) if (held[field]?.by === by) delete held[field];
        trace.push(`${by} ${outcome}`);
      }
      assert.deepEqual(new Draft("x", never, keep, fakeClock()).changes(), Object.fromEntries(names.filter(field => held[field]).map(field => [field, held[field]!.word])), `seed ${seed}: ${trace.join(", ")}`);
    }
  }
});

test("what a full device did not take is said, stays here, and is kept as soon as there is room", () => {
  const clock = fakeClock(), keep = fakeKeep(), draft = new Draft("x", { a: "" }, keep, clock);
  keep.full = true;
  draft.fields.a.value = "words";
  clock.pass(400);
  assert.deepEqual([draft.unkept.value, draft.changes(), keep.size], [true, { a: "words" }, 0]);
  keep.full = false;
  draft.flush();
  assert.deepEqual([draft.unkept.value, new Draft("x", { a: "" }, keep, clock).changes()], [false, { a: "words" }]);
});

test("a dialog with fewer fields leaves the kept words of the others alone", () => {
  const clock = fakeClock(), keep = fakeKeep(), whole = new Draft("x", { a: "", b: "" }, keep, clock);
  whole.fields.b.value = "a long note";
  whole.flush();
  const quick = new Draft("x", { a: "" }, keep, clock);
  quick.fields.a.value = "title";
  quick.flush();
  quick.discard();
  assert.deepEqual(new Draft("x", { a: "", b: "" }, keep, clock).changes(), { b: "a long note" });
});

test("after a write that was refused the member can go back to what is stored, and nothing is left to save", async () => {
  const clock = fakeClock(), keep = fakeKeep(), draft = new Draft("x", { a: "old" }, keep, clock), refuse = () => Promise.reject(new Error("offline"));
  draft.fields.a.value = "new";
  await draft.save(refuse);
  draft.discard();
  assert.deepEqual([draft.changed.value, draft.fields.a.value, keep.size], [false, "old", 0]);
  draft.fields.a.value = "new";
  const saving = draft.save(refuse);
  draft.fields.a.value = "old";
  await saving;
  assert.deepEqual([draft.changed.value, keep.size], [false, 0]);
});

/** One field whose writes end when the test says so. */
function owner(start: string) {
  const draft = new Draft("x", { owner: start }, fakeKeep(), fakeClock());
  return {
    draft, type(value: string) { draft.fields.owner.value = value; }, news(value: string) { draft.follow({ owner: value }); },
    send() { let ends = { done() {}, fail() {} }; const saving = draft.save(() => new Promise<void>((done, fail) => { ends = { done, fail: () => fail(new Error("offline")) }; })); return { async done() { ends.done(); return saving; }, async fail() { ends.fail(); return saving; } }; },
    now: () => [draft.fields.owner.value, draft.changed.value, draft.overtaken.value.length > 0],
  };
}

test("the same words stored by somebody else are no reason to forget the member's: the next news may bring others", async () => {
  const same = owner("Lin");
  same.type("Ada");
  const first = same.send();
  same.news("Ada");
  await first.fail();
  same.news("Bo");
  assert.deepEqual(same.now(), ["Ada", true, true]);
  const later = owner("Lin");
  later.type("Cy");
  const second = later.send();
  later.type("Ada");
  later.news("Ada");
  await second.fail();
  later.news("Bo");
  assert.deepEqual(later.now(), ["Ada", true, true]);
});

test("what was sent and stored is typed again after more was typed, and nothing is left to save", async () => {
  const { type, send, now } = owner("Lin");
  type("Ada");
  const writing = send();
  type("Bo");
  await writing.done();
  type("Ada");
  assert.deepEqual(now(), ["Ada", false, false]);
});

test("words typed after news had come stay when the write before them is refused, even if somebody else stores the same", async () => {
  const { type, send, news, now } = owner("Lin");
  type("Ada");
  const writing = send();
  news("Bo");
  type("Lin");
  news("Lin");
  await writing.fail();
  assert.deepEqual(now(), ["Lin", true, false]);
  news("Cy");
  assert.deepEqual(now(), ["Lin", true, true]);
});

test("a choice made while older words of the member are on their way is not undone when these arrive", async () => {
  const { draft, type, send, news, now } = owner("Lin");
  type("Ada");
  const writing = send();
  news("Bo");
  await writing.done();
  type("Bo");
  assert.deepEqual(now(), ["Bo", true, false]);
  news("Ada");
  assert.deepEqual([now(), draft.changes()], [["Bo", true, false], { owner: "Bo" }]);
});

test("old news told again is not taken for the echo of a write, and the echo is never taken for somebody else's", async () => {
  const { type, send, news, now } = owner("Lin");
  type("Ada");
  await send().done();
  type("Lin");
  const back = send();
  news("Lin");
  await back.fail();
  type("Bo");
  news("Ada");
  assert.deepEqual(now(), ["Bo", true, false]);
  const again = owner("Lin");
  again.type("Ada");
  await again.send().done();
  again.type("Lin");
  const writing = again.send();
  again.type("Bo");
  again.news("Lin");
  await writing.done();
  assert.deepEqual(again.now(), ["Bo", true, false], "his own words, although they read like the oldest news");
  const twice = owner("Lin");
  twice.type("Ada");
  await twice.send().done();
  twice.news("Lin");
  twice.type("Ada");
  const second = twice.send();
  twice.type("Bo");
  await second.fail();
  twice.news("Ada");
  assert.deepEqual(twice.now(), ["Bo", true, false], "a refused write takes back only itself, not the same words that were stored before");
});
