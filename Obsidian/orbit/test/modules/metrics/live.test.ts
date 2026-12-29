import assert from "node:assert/strict";
import { test } from "node:test";
import { limits, noteKey, type Observation } from "../../../src/contracts/metrics.ts";
import { Live } from "../../../src/workers/metrics/live.ts";
import { Past } from "../../../src/workers/metrics/past.ts";
import { Store } from "../../../src/workers/metrics/store.ts";

const day = "2026-12-10", next = "2026-12-11", options = { bulk: limits.bulk, keywords: limits.keywords };
function seen(path: string, text: string | null, by: Observation["by"] = "typed", apart = false): Observation {
  return { note: noteKey(path), title: "Notebook", text, bytes: text?.length ?? 0, changed: 123, by, apart, day, hour: 15 };
}

test("the first scan writes no words, cached edits use the diff and a cold save uses only the net change", { tags: ["metrics.personal-word-delta", "metrics.words", "metrics.overview"] }, async () => {
  const store = new Store(), live = new Live(store, options);
  const one = seen("One.md", "---\nkey: v\n---\none two");
  await live.observe([one], true);
  await live.begin(day, "2026-12-10T12:00:00Z", false);
  assert.deepEqual((await live.pending()).rows, [], "the initial timestamp alone is not a day to publish");
  assert.equal((await live.read(day, day)).vault?.words, 2);
  const unchanged = await live.compare([[one.note, one.bytes, one.changed]]);
  assert.deepEqual(unchanged.wants, []);
  await live.observe([seen("One.md", "---\nkey: changed\n---\none two")]);
  assert.equal((await live.pending()).rows[0]?.changes ?? 0, 0);
  await live.observe([seen("One.md", "one three")]);
  const cold = new Live(store, options);
  await cold.observe([seen("One.md", "other four five")]);
  const { rows } = await cold.pending();
  assert.deepEqual(rows[0]?.notes[one.note], { own: 2, ownCut: 1 });
  assert.equal(rows[0]?.since, "2026-12-10T12:00:00Z");
  assert.equal(rows[0]?.changes, 1);
  assert.deepEqual((await cold.read(day, day)).vault, { notes: 1, words: 3 });
});

test("turning sharing off privatizes shared buckets and resuming stamps new shared tallies after cutoff", { tags: ["metrics.member-scope", "metrics.incremental"] }, async () => {
  const store = new Store(), live = new Live(store, options), note = noteKey("One.md");
  await live.observe([seen("One.md", "one two three")]);
  const before = await live.pending();
  assert.deepEqual(before.rows.map(row => row.apart), [false]);

  const offAt = Date.parse("2026-12-10T16:00:00.000Z");
  assert.equal(await live.sharing(false, offAt), true);
  const offRows = (await live.pending()).rows;
  assert.deepEqual(offRows.map(row => [row.day, row.apart]), [[day, true]]);
  assert.deepEqual(offRows[0]?.notes[note], { own: 3, is: "new" });

  const onAt = offAt + 60_000;
  assert.equal(await live.sharing(true, onAt), false);
  await live.observe([{ ...seen("Two.md", "fresh words here"), day: next }]);
  const resumed = (await live.pending()).rows, shared = resumed.find(row => !row.apart)!;
  assert.equal(shared.day, next);
  assert.equal(shared.since, new Date(onAt).toISOString());
  assert.deepEqual(shared.notes[noteKey("Two.md")], { own: 3, is: "new" });
});

test("a device that misses the off toggle privatizes cutoff window buckets when cutoff advances and bounds resume stamps", { tags: ["metrics.member-scope", "metrics.incremental"] }, async () => {
  const store = new Store(), live = new Live(store, options);
  const cutAt = Date.parse("2026-12-10T17:00:00.000Z");
  await live.sharing(true, cutAt - 3_600_000, -Infinity);
  await live.observe([seen("Old.md", "old ".repeat(500))]);
  const unstamped = (await live.pending()).rows.filter(row => !row.apart);
  assert.equal(unstamped.length, 1);
  assert.equal(unstamped[0]?.since, undefined);

  const privatized = await live.sharing(true, cutAt + 5_000, cutAt);
  assert.equal(privatized, true);
  const after = (await live.pending()).rows, sumOwn = (rows: typeof after) => rows.reduce((total, row) => total + Object.values(row.notes).reduce((n, item) => n + (item.own ?? 0), 0), 0);
  assert.equal(sumOwn(after.filter(row => !row.apart)), 0);
  assert.equal(sumOwn(after.filter(row => row.apart)), 500);

  await live.observe([seen("New.md", "fresh words after resume")]);
  const shared = (await live.pending()).rows.filter(row => !row.apart);
  assert.equal(shared.length, 1);
  assert.equal(sumOwn(shared), 4);
  assert.equal(shared[0]?.since, new Date(cutAt).toISOString());

  await live.observe([{ ...seen("Later.md", "later words here"), day: "2026-12-15" }]);
  const later = (await live.pending()).rows.find(row => !row.apart && row.day === "2026-12-15");
  assert.ok(later);
  assert.equal(later.since, undefined);
});

test("typed text wins over note origin, confirmed agents stay separate, and sync arrivals never become human writing", { tags: ["metrics.agent-writing", "metrics.outside-words", "metrics.bulk-writing"] }, async () => {
  const live = new Live(new Store(), options);
  const agent = "---\nAuthor:\n  - agent\n---\nthree words here";
  const batch = [seen("A", agent), seen("B", agent, "other"), seen("C", "one", "agent"), seen("D", "a ".repeat(200), "other"),
    seen("E", "a ".repeat(201), "other"), seen("F", "a ".repeat(205), "carrier"), seen("G", "a ".repeat(201), "orbit")];
  await live.observe(batch);
  const { rows: [row] } = await live.pending();
  const note = (name: string) => row!.notes[noteKey(name)]!;
  assert.deepEqual([note("A").own, note("B").agent, note("C").agent, note("D").outside, note("E").bulk, note("G").own], [3, 3, 1, 200, 201, 201]);
  assert.deepEqual(row?.arrived, { notes: 1, words: 205, cut: 0 });
  assert.equal(note("F"), undefined);
});

test("renaming a draft carries its day and cached lines; a late log acknowledgement cannot erase a newer change", { tags: ["metrics.pages", "metrics.personal-changes"] }, async () => {
  const store = new Store(), live = new Live(store, options), draft = seen("Draft", "first");
  await live.observe([draft]);
  const first = await live.pending();
  await live.move(draft.note, noteKey("Plan"), "Plan", day, false);
  await live.observe([seen("Plan", "first second", "other")]);
  await live.kept(first.mark);
  const restarted = new Live(store, options), pending = await restarted.pending(), row = pending.rows[0]!;
  assert.equal(row.notes[draft.note], undefined);
  assert.deepEqual(row.notes[noteKey("Plan")], { own: 1, outside: 1, is: "new" });
  assert.equal(row.changes, 1);
  await restarted.kept(pending.mark);
  assert.equal((await restarted.pending()).rows.length, 0);
  await restarted.observe([{ ...seen("Plan", "a b c", "other"), day: next }]);
  const { days } = await restarted.read(day, next);
  assert.equal(days.get(day)?.hours[15], 1);
  assert.equal(days.get(next)?.hours[15], 1);
});

test("changes count a note once per hour, even across a restart, but keep every word", async () => {
  const store = new Store(), live = new Live(store, options);
  await live.observe([seen("A", "one"), seen("A", "one two"), seen("B", "first")]);
  const next = new Live(store, options);
  await next.observe([seen("A", "one two three"), { ...seen("A", "one two three four"), hour: 16 }]);
  const { rows: [row] } = await next.pending();
  assert.deepEqual([row?.changes, row?.notes[noteKey("A")]?.own], [3, 4]);
  assert.deepEqual((await next.read(day, day)).days.get(day)?.hours.slice(15, 17), [2, 1]);
});

test("incremental history persists separate records and keeps prior days without rewriting them", async () => {
  const store = new Store(), past = new Past(store, 200);
  const commit = (id: string, date: typeof day | typeof next) => ({
    id, day: date, hour: 12, at: Date.parse(date), person: "me", author: "me", assisted: false,
    changes: [{ note: id, title: id, before: null, after: id, was: null, apart: false, typed: false, attachment: true }],
  });
  await past.cursor("rule", false);
  await past.plan([commit("b", day), commit("a", day)], true, "b", "me");
  await past.finish();
  await past.publish("b");
  const previous = [...store.memory!.values()];
  await past.cursor("rule", false);
  await past.plan([commit("c", next)], false, "c", "me");
  const result = await past.finish();
  await past.publish("c");
  assert.deepEqual(result.rows.map(row => row.attachments), [2, 1]);
  assert.equal(store.memory!.has("archive"), false);
  assert.equal([...store.memory!.values()].filter(item => previous.includes(item)).length, 2);
});

test("a stopped history import reuses complete diffs, ignores moves, copies and passing notes, and keeps other authors local", async () => {
  const store = new Store(), at = Date.parse(day + "T12:00:00");
  const file = (note: string, before: string | null, after: string | null) => ({ note, before, after, apart: false, was: null, title: note, typed: false });
  const git = (id: string, changes: ReturnType<typeof file>[], person = "me") => ({
    id, day, hour: 12, at, person, author: person, assisted: false, changes,
  } as const);
  const commits = [
    git("third", [file("other", null, "b")], "friend"),
    git("second", [file("temporary", "a", null), file("clone", null, "c")]),
    git("first", [file("temporary", null, "a"), file("draft", null, "c")]),
  ];
  const forced = new Past(store, 200);
  assert.equal(await forced.cursor("rule", false), null);
  const start = await forced.plan(commits, true, "third", "me");
  assert.deepEqual(start.ids, ["b", "a", "c"]);
  const contents = (id: string) => [id, new TextEncoder().encode("three whole words").buffer] as const;
  assert.equal(await forced.receive([contents("b")]), 1);
  const resumed = new Past(store, 200);
  assert.equal(await resumed.cursor("rule", false), null);
  const rest = await resumed.plan(commits, true, "third", "me");
  assert.deepEqual(rest.ids, ["a", "c"]);
  await resumed.receive(rest.ids.map(contents));
  const result = await resumed.finish();
  assert.deepEqual(result.rows.map(row => row.notes), [{ draft: { own: 3, is: "new" }, clone: { is: "new" } }]);
  await resumed.publish("third");
  assert.equal(await resumed.cursor("rule", false), "third");
  assert.equal(await resumed.cursor("another", false), null);
  const data = await new Live(store, options).read(day, day);
  assert.equal(data.past[0]?.person, "friend");
  assert.equal(data.days.get(day)?.hours[12], 2);
});
