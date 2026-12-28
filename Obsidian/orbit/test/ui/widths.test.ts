import assert from "node:assert/strict";
import { test } from "node:test";
import { shares } from "../../src/ui/parts/table/widths.ts";
import type { Part } from "../../src/ui/widths.ts";

const note: Part = { need: 13, least: 6.5 }, state: Part = { need: 5, least: 5 }, who: Part = { need: 8, least: 6.5 }, due: Part = { need: 10, least: 10 }, all = [note, state, who, due];
const whole = (room: number, ...more: [{ fixed?: boolean; title?: number }?]) => { const { title, facts } = shares(all, room, ...more); return { title: Math.round(title * 10) / 10, facts: facts.map(width => Math.round(width * 10) / 10), over: Math.round((title + facts.reduce((sum, width) => sum + width, 0) - room) * 10) / 10 }; };

test("with room enough each column has what it needs and the title has the rest", () => {
  assert.deepEqual(whole(80), { title: 44, facts: [13, 5, 8, 10], over: 0 });
});

test("with less room all give way alike, dates never, and nothing scrolls", () => {
  for (const room of [58, 52, 47, 44]) {
    const { title, facts, over } = whole(room);
    assert.ok(title >= 16 && over === 0, `${room}: title ${title}, over by ${over}`);
    assert.deepEqual([facts[1], facts[3]], [5, 10]);
    assert.ok(facts[0]! >= 6.5 && facts[2]! >= 6.5);
  }
});

test("when even the least widths have no room it scrolls, and then nothing is narrow", () => {
  const { title, facts, over } = whole(40);
  assert.deepEqual([facts, title >= 16, over > 0], [[13, 5, 8, 10], true, true]);
});

test("what a person has set is never touched: the title keeps the width that he left it, or takes the rest", () => {
  const fixed = all.map(part => ({ need: part.need, least: part.need }));
  assert.deepEqual(shares(fixed, 50, { fixed: true, title: 18 }), { title: 18, facts: [13, 5, 8, 10] });
  assert.equal(shares(fixed, 90, { fixed: true, title: 18 }).title, 54);
});

test("a title made wide in a wider place is capped when room shrinks so facts stay readable, and comes back when widened", () => {
  const eight = Array.from({ length: 8 }, () => ({ need: 11.25, least: 11.25 }));
  const narrow = shares(eight, 46, { fixed: true, title: 63.5 });
  assert.ok(narrow.title <= 46 - 16 && narrow.title >= 16, `46 em: title ${narrow.title}`);
  assert.equal(shares(eight, 70, { fixed: true, title: 50 }).title, 50);
  const single = shares([{ need: 5, least: 5 }], 46, { fixed: true, title: 60 });
  assert.equal(single.title, 41);
});
