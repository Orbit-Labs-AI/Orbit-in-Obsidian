import assert from "node:assert/strict";
import { test } from "node:test";
import { agents, comments, edits, limits, reviews, type Matter } from "../../../src/contracts/notify.ts";
import { pace, restUntil } from "../../../src/modules/notify/pace.ts";
import { seeded } from "../../kit/world/world.ts";

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 29, 12) + seconds * 1000).toISOString();
const one = (n: number, fields: Partial<Matter> = {}): Matter => ({
  matter: `matter:${n}`, source: "activity.notes", kind: edits, group: "book", single: false, item: null,
  title: "Book", says: "Changed", words: null, private: false, from: at(0), ...fields,
});
const decide = (all: Matter[], now: number, prior?: number, rest: string | null = null) =>
  pace(all, () => prior === undefined ? undefined : at(prior), at(now), { minutes: 30, rest });

test("gather for three seconds, fold the same note, keep mentions and assignments separate", { tags: ["notify.folding"] }, () => {
  const pile = Array.from({ length: 40 }, (_, n) => one(n));
  assert.equal(decide([one(0)], 0).next, at(3));
  assert.deepEqual(decide(pile, 3).banners, [pile]);
  const direct = [one(41, { single: true }), one(42, { single: true })];
  assert.deepEqual(decide(direct, 4, 2).banners, direct.map(item => [item]));
  assert.equal(decide([one(43)], 100, 2).quiet.length, 1);
  assert.equal(decide([one(43, { kind: comments })], 302, 2).banners.length, 1);
  assert.equal(decide([one(43)], 100, 200).banners.length, 1);
});

test("an agent’s review waits at most two minutes for the report; the report leads", { tags: ["notify.review-delay"] }, () => {
  const page = one(1, { kind: reviews, agent: "alpha" }), second = one(2, { kind: reviews, agent: "alpha" });
  const report = one(3, { kind: agents, agent: "alpha", from: at(36) });
  assert.equal(decide([page], 4).next, at(120));
  assert.deepEqual(decide([page], 120).banners, [[page]]);
  assert.deepEqual(decide([page, second, report], 40).banners, [[report, page, second]]);
});

test("after quiet hours or a night asleep one banner leads to the Inbox; no batch exceeds the receipt limit", { tags: ["notify.quiet-hours"] }, () => {
  const pile = Array.from({ length: 50 }, (_, n) => one(n, { single: true }));
  assert.equal(decide(pile, 1, undefined, at(3600)).next, at(3600));
  assert.deepEqual(decide(pile, 3600, undefined, at(3600)).banners, [pile]);
  assert.equal(decide(pile, 3600).banners.length, 1);
  const many = Array.from({ length: limits.atOnce + 1 }, (_, n) => one(n));
  assert.deepEqual(decide(many, 3600).banners.map(group => group.length), [limits.atOnce, 1]);
  const friday = new Date(2027, 0, 1, 19);
  assert.equal(restUntil("free", friday), new Date(2027, 0, 4, 9).toISOString());
  assert.equal(restUntil("night", new Date(2027, 0, 2, 2)), new Date(2027, 0, 2, 8).toISOString());
  assert.equal(restUntil("night", friday), null);
  assert.equal(restUntil("none", friday), null);
});

test("every matter in 2,000 schedules ends exactly once, including things dated in the future", () => {
  const random = seeded(39);
  for (let round = 0; round < 2000; round++) {
    const all = Array.from({ length: 1 + Math.floor(random() * 24) }, (_, n) => one(n, {
      from: at(Math.floor(random() * 9) - 4), single: random() < 0.1, group: String(n % 4),
      kind: random() < 0.3 ? reviews : comments, agent: "alpha",
    }));
    let remaining = all, now = at(0);
    const done = new Set<Matter>();
    for (let i = 0; remaining.length && i <= all.length * 2; i++) {
      const result = pace(remaining, group => group === "2" ? at(-3) : undefined, now, { minutes: 30, rest: null });
      for (const item of [...result.banners.flat(), ...result.quiet]) {
        assert.ok(!done.has(item) && now >= item.from!);
        done.add(item);
      }
      remaining = remaining.filter(item => !done.has(item));
      assert.equal(result.next === null, !remaining.length);
      if (result.next) { assert.ok(result.next > now); now = result.next; }
    }
    assert.equal(done.size, all.length);
  }
});
