import assert from "node:assert/strict";
import { test } from "node:test";
import type { Answer, Found, Place } from "../../../src/contracts/search.ts";
import { start, hasTerms } from "../../../src/modules/search/page/field.ts";
import { findRows, openAt } from "../../../src/modules/search/page/finds.ts";
import { coverage, foot, nothing } from "../../../src/modules/search/page/foot.ts";
import type { Words } from "../../../src/ui/index.ts";
import { chips } from "../../../src/modules/search/page/chips.ts";

const first: Place = { at: "/one", under: ["Quay"], in: "text", excerpt: "At the harbour", marks: [{ from: 7, to: 14 }] };
const second: Place = { ...first, at: "/two", excerpt: "旧港口", marks: [{ from: 1, to: 3 }] };
const note: Found = {
  kind: "note", file: "Port.md", item: null, where: null, title: "Port", state: null,
  version: "seen", changed: null, matches: 2, places: [first, second],
};
const empty: Answer = {
  found: [], all: { found: 0, matches: 0 }, complete: false, next: null, looked: { notes: 38, of: 200 },
  left: [{ count: 2, what: "PDF", why: "names-only" }, { count: null, what: null, why: "private" }],
};

test("a tab reopens with its own question and scroll, but an explicit search starts at the top", { tags: ["search.filters"] }, () => {
  const look = { ask: { words: "港口", path: "港湾", changed: { ref: "last-days", days: 7 } }, top: 138 };
  assert.deepEqual(start({}, look), look);
  assert.deepEqual(start({ words: "bay", with: "orbit" }, look), { ask: { words: "bay" }, top: 0 });
  assert.deepEqual(start({}, { ask: { words: 12 }, top: -80 }), { ask: { words: "" }, top: 0 });
  assert.equal(hasTerms({ words: "  ", order: "name", reverse: true, matchCase: true }), false);
  assert.equal(hasTerms({ words: "", path: "Voyages" }), true);
});

test("taking off a filter keeps the other conditions and the words, including dynamic kinds and relative dates", { tags: ["search.filters"] }, () => {
  const ask = { words: "port", kinds: ["task", "note"], path: "Notes", changed: { ref: "last-days", days: 7 }, matchCase: true, order: "name", reverse: true } as const;
  const active = chips(ask, { task: ["任务", "Tasks"] });
  assert.deepEqual(active[0]?.label, ["任务", "Tasks"]);
  assert.deepEqual(active[0]?.without, { ...ask, kinds: ["note"] });
  assert.deepEqual(active.find(one => one.label[1].includes("7"))?.without, { words: "port", kinds: ["task", "note"], path: "Notes", matchCase: true, order: "name", reverse: true });
  assert.deepEqual(chips({ words: "", kinds: ["note"] }, {})[0]?.without, { words: "" });
});

test("a find keeps its identity when results move and a second passage opens at its own mark", { tags: ["search.find"] }, () => {
  const more = { ...note, title: "A".repeat(300), file: "Elsewhere/Port.md" };
  const before = findRows([note]);
  const after = findRows([more, { ...note, state: { en: "Done", zh: "已完成" } }]);
  assert.equal(after.length, 4);
  assert.equal(new Set(after.map(row => row.id)).size, 4);
  assert.equal(after[3]!.id, before[1]!.id);
  assert.equal(after[3]!.parent, before[0]!.id);
  assert.deepEqual(openAt(after[3]!, true), { file: "Port.md", at: "/two", version: "seen", mark: "港口", beside: "tab" });
  assert.deepEqual(openAt(before[0]!, false), { file: "Port.md", at: "/one", version: "seen", mark: "harbour", beside: "here" });
  const byName = findRows([{ ...note, places: [], version: null }])[0]!;
  assert.deepEqual(openAt(byName, false), { file: "Port.md", beside: "here" });
});

const footLabel = (answer: Answer): Words => {
  const tree = foot(answer, () => {}, () => {});
  const children = tree.props.children as readonly { props: { label: Words } }[];
  return children[0]!.props.label;
};

test("a complete search with only the private item-scope notice does not claim things were left out", { tags: ["search.left-out"] }, () => {
  const scopeOnly: Answer = { ...empty, complete: true, left: [{ count: null, what: null, why: "private" }] };
  assert.deepEqual(footLabel(scopeOnly), ["已查找 38/200 篇", "38/200 notes"]);
  assert.deepEqual(footLabel({ ...scopeOnly, left: [] }), ["已查找 38/200 篇", "38/200 notes"]);
  for (const words of coverage(scopeOnly)) {
    assert.doesNotMatch(words, /有遗漏|Left out/);
  }
});

test("the popover names private items rather than private notes", { tags: ["search.left-out"] }, () => {
  const scopeOnly: Answer = { ...empty, complete: true, left: [{ count: null, what: null, why: "private" }] };
  const [zh, en] = coverage(scopeOnly);
  assert.ok(zh.includes("没有查找私密条目（任务、评论、项目和决策）"), zh);
  assert.ok(!zh.includes("没有查找私密内容"), zh);
  assert.ok(en.includes("Private items (tasks, comments, projects and decisions) were not searched"), en);
  assert.ok(!en.includes("Private things were not looked through"), en);
});

test("counts without a what name their noun in both languages, and real omissions still say Left out", { tags: ["search.left-out"] }, () => {
  const cases = [
    { why: "names-only", zhNoun: "个附件", enOne: "attachment", enMany: "attachments" },
    { why: "unread", zhNoun: "篇笔记", enOne: "note", enMany: "notes" },
    { why: "meaning-partly", zhNoun: "篇笔记", enOne: "note", enMany: "notes" },
  ] as const;
  for (const { why, zhNoun, enOne, enMany } of cases) {
    const two = coverage({ ...empty, complete: true, left: [{ count: 2, what: null, why }] });
    assert.ok(two[0].includes(`2 ${zhNoun}：`), two[0]);
    assert.ok(two[1].includes(`2 ${enMany}: `), two[1]);
    const one = coverage({ ...empty, complete: true, left: [{ count: 1, what: null, why }] });
    assert.ok(one[0].includes(`1 ${zhNoun}：`), one[0]);
    assert.ok(one[1].includes(`1 ${enOne}: `), one[1]);
    assert.ok(!one[1].includes(`1 ${enMany}:`), one[1]);
  }

  const withPrivate = (left: Answer["left"]): Answer => ({ ...empty, complete: true, left: [{ count: null, what: null, why: "private" }, ...left] });
  assert.deepEqual(footLabel(withPrivate([{ count: 2, what: "PDF", why: "names-only" }])), ["38/200 篇 · 有遗漏", "38/200 · Left out"]);
  assert.deepEqual(footLabel(withPrivate([{ count: 2, what: null, why: "unread" }])), ["38/200 篇 · 有遗漏", "38/200 · Left out"]);
});

test("no empty verdict while looking, and no hidden count is guessed in either language", { tags: ["search.left-out"] }, () => {
  assert.match(nothing(empty)[1], /yet/i);
  assert.doesNotMatch(nothing({ ...empty, complete: true })[1], /yet/i);
  for (const words of coverage(empty)) {
    assert.match(words, /38.*200/);
    assert.match(words, /2.*PDF/);
    assert.match(words, /private|私密|私有|私人/i);
    assert.doesNotMatch(words, /null|undefined/);
  }
});
