import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ask, Found, HappenedSource, Listed } from "../../../src/contracts/activity.ts";
import type { Eye } from "../../../src/kernel/index.ts";
import { folderOf, gathered, inOrder, read, Reel, spotOf, written, type Answer, type Source, type Spot } from "../../../src/modules/activity/merge.ts";
import { seeded } from "../../kit/world/world.ts";

const look = { signal: new AbortController().signal } as Eye, never = new Promise<void>(() => {});
const moment = (minute: number) => new Date(Date.UTC(2026, 11, 29, 8, 0) + minute * 60_000).toISOString();
const line = (minute: number, key: string, more: Partial<Listed> = {}): Listed => ({
  line: key, at: moment(minute), by: { person: "ada", agent: null }, from: "here", event: "task.updated", says: { zh: "任务已修改", en: "Task changed" }, item: `task:${key}`, part: null, path: null, title: key, under: null, place: null,
  times: 1, first: null, concerns: false, fresh: false, private: false, source: "a", ...more,
});
const older = (spot: Spot | null, all: readonly Listed[]) => all.filter(one => !spot || inOrder(spot, one) < 0).sort(inOrder);
const source = (id: string, lines: readonly Listed[], size = 100): Source => {
  const code: HappenedSource = { read: (_: Eye, { before, most }: Ask): Found => { const rest = older(before, lines), some = rest.slice(0, Math.min(size, most)); return { lines: some.map(({ source: _, ...one }) => one), end: some.length === rest.length, since: null }; } };
  return { id, code, load: async () => code };
};
const pages = async (sources: readonly Source[], limit: number, fits: (one: Listed) => boolean = () => true) => {
  const found: Listed[] = [];
  for (let before: string | null = null, turn = 0; turn < 500; turn++) {
    const { lines, next } = await read(sources, look, { before: before ? spotOf(before) : null, ask: { until: null, record: null, visit: null, git: false }, limit, fits, met: () => {}, spent: () => true, late: never, slow: "", why: String });
    found.push(...lines);
    if (!next) return found;
    before = next;
  }
  throw new Error("the pages never end");
};
const keys = (lines: readonly Listed[]) => lines.map(one => one.line);

test("however the sources are cut into pages, every line stands once and in one order", { tags: ["activity.timeline"] }, async () => {
  const random = seeded(7), below = (n: number) => Math.floor(random() * n);
  for (let round = 0; round < 60; round++) {
    const all = Array.from({ length: below(90) }, (_, n) => line(below(20), `${below(4)}.${n}`)), names = ["a", "b", "c"], sorted = all.toSorted(inOrder);
    const parts = names.map((id, at) => source(id, all.filter((_, n) => n % names.length === at), 1 + below(9)));
    assert.deepEqual(keys(await pages(parts, 1 + below(12))), keys(sorted));
    const odd = (one: Listed) => Number(one.line.split(".")[1]) % 2 === 1;
    assert.deepEqual(keys(await pages(parts, 1 + below(12), odd)), keys(sorted.filter(odd)), "nor is one lost where a filter leaves little");
  }
});

test("what two sources tell of under one key stands once", { tags: ["activity.timeline"] }, async () => {
  assert.deepEqual(keys(await pages([source("a", [line(3, "x"), line(1, "y")]), source("b", [line(3, "x"), line(2, "z")])], 2)), ["x", "z", "y"]);
});

test("a source that knows of nothing for a while says how far it has read, and nobody’s older line passes it", { tags: ["activity.partial-history"] }, async () => {
  let asked = 0;
  const far: HappenedSource = { read: (_look, { before }) => ++asked === 1 ? { lines: [], end: false, since: null, reached: { at: moment(5), line: "m" } } : { lines: older(before, [line(4, "late")]).map(({ source: _, ...one }) => one), end: true, since: null } };
  assert.deepEqual(keys(await pages([source("a", [line(9, "new"), line(3, "old")]), { id: "far", code: far, load: async () => far }], 5)), ["new", "late", "old"]);
});

test("only the next of an answer is taken as a place", { tags: ["activity.partial-history"] }, () => {
  assert.deepEqual(spotOf(written(line(1, "a b"))), { at: moment(1), line: "a b" });
  for (const wrong of ["", "yesterday", `${moment(1)}`, "2026-12-29T08:00:00Z x"]) assert.throws(() => spotOf(wrong), { code: "wrong-place" });
});

test("while somebody reads on, late work and new work come in where they belong: nothing twice, nothing lost", { tags: ["activity.partial-history"] }, async () => {
  const random = seeded(23), below = (n: number) => Math.floor(random() * n);
  for (let round = 0; round < 40; round++) {
    const all = Array.from({ length: 40 + below(60) }, (_, n) => line(below(300), `d.${n}`)), answer = (before: Spot | null): Answer => {
      const rest = older(before, all), some = rest.slice(0, 10);
      return { lines: some, next: some.length < rest.length ? written(some.at(-1)!) : null, who: [], what: [], since: null, partial: false, arrived: "", missing: [] };
    };
    const wait = async () => { for (let left = below(5); left > 0; left--) await null; };
    const reel = new Reel(async before => { await wait(); const found = answer(spotOf(before)); await wait(); return found; }, () => {}, wait);
    reel.top(answer(null));
    for (let step = 0; step < 25; step++) {
      if (below(3)) reel.older();
      else { for (let more = 1 + below(14); more > 0; more--) all.push(line(below(330), `n.${round}.${step}.${more}`)); reel.top(answer(null)); }
      await wait();
    }
    for (let turn = 0; turn < 400; turn++) await null;
    const shown = keys(reel.lines), deepest = reel.lines.at(-1)!;
    assert.equal(new Set(shown).size, shown.length);
    assert.deepEqual(shown, keys(reel.more ? all.filter(one => inOrder(one, deepest) <= 0).sort(inOrder) : all.toSorted(inOrder)));
  }
});

test("what a source has given stays while it can’t be read, and what it no longer tells of goes once it can", { tags: ["activity.delivery-retry"] }, () => {
  const answer = (lines: readonly Listed[], missing: readonly string[] = []): Answer => ({ lines, next: null, who: [], what: [], since: null, partial: false, arrived: "", missing: missing.map(source => ({ source, why: "", late: false })) });
  const reel = new Reel(async () => answer([]), () => {}, async () => {}), git = line(2, "commit", { source: "git" });
  reel.top(answer([line(3, "a"), git]));
  reel.top(answer([line(4, "b"), line(3, "a")], ["git"]));
  assert.deepEqual(keys(reel.lines), ["b", "a", "commit"]);
  reel.top(answer([line(4, "b")]));
  assert.deepEqual(keys(reel.lines), ["b"]);
});

test("many notes that were moved in one go are one line under the folder that they share, and it stays the same line while more come", { tags: ["activity.aggregate"] }, () => {
  const moved = (n: number) => line(n, `m${n}`, { item: null, path: `Projects/Delta/${n % 2 ? "Notes" : "Drafts"}/${n}.md`, place: `Projects/Delta/${n % 2 ? "Notes" : "Drafts"}`, event: "document.moved" });
  const five = gathered([1, 2, 3, 4, 5].map(moved).sort(inOrder)), six = gathered([1, 2, 3, 4, 5, 6].map(moved).sort(inOrder));
  assert.deepEqual([five.length, five[0]!.times, five[0]!.path, five[0]!.item, five[0]!.parts.length], [1, 5, "Projects/Delta", null, 5]);
  assert.deepEqual([six.length, six[0]!.times, six[0]!.key === five[0]!.key], [1, 6, true]);
  assert.equal(gathered([1, 2, 3, 4].map(moved)).length, 4);
  assert.equal(gathered([0, 1, 2, 30, 31, 32].map(moved).sort(inOrder)).length, 6, "a pause of more than ten minutes ends the go");
  assert.equal(folderOf(["a/b/c.md", "a/bb/d.md"]), "a");
});
