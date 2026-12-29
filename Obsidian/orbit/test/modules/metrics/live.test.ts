import assert from "node:assert/strict";
import { test } from "node:test";
import { limits, noteKey, type Observation } from "../../../src/contracts/metrics.ts";
import { Live } from "../../../src/workers/metrics/live.ts";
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
  assert.equal(rows[0]?.changes, 2);
  assert.deepEqual((await cold.read(day, day)).vault, { notes: 1, words: 3 });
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
  assert.equal(row.changes, 2);
  await restarted.kept(pending.mark);
  assert.equal((await restarted.pending()).rows.length, 0);
  await restarted.observe([{ ...seen("Plan", "a b c", "other"), day: next }]);
  const { days } = await restarted.read(day, next);
  assert.equal(days.get(day)?.hours[15], 2);
  assert.equal(days.get(next)?.hours[15], 1);
});
