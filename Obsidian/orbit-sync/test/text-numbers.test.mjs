import { test } from "node:test";
import assert from "node:assert/strict";
import { createSandbox } from "../../orbit-testkit/loader.cjs";
import { forAll } from "../../orbit-testkit/random.mjs";

const { mergeFile } = createSandbox({}).source("orbit-sync/src/merge.js");
const SEED = 20261223, TRIALS = 2500;
const [NEEDS, DRAFT, OFFERS, CONTRACT, VISIT, ROOM] = ["收集客户的需求", "写出方案的初稿", "找供应商要报价", "和法务签好合同", "约客户做访谈", "预订会议室"];
const text = list => list.map(line => `${line}\n`).join("");
const from = (start, ...items) => items.map((item, n) => `${start + n}. ${item}`);
const numbered = (...items) => from(1, ...items);
function merge(base, ours, theirs, path = "Notes/a.md") {
  const [b, o, t] = [base, ours, theirs].map(list => (list === null ? null : Buffer.from(text(list))));
  const result = mergeFile({ path, base: b, ours: o, theirs: t });
  return { rows: result.content.toString("utf8").split("\n").slice(0, -1), conflicts: result.conflicts };
}
function clean(base, ours, theirs, expected, swapped = expected) {
  for (const [left, right, rows] of [[ours, theirs, expected], [theirs, ours, swapped]]) {
    const result = merge(base, left, right);
    assert.deepEqual(result.rows, rows);
    assert.equal(result.conflicts.length, 0);
  }
}
function asks(base, ours, theirs) {
  const { rows, conflicts } = merge(base, ours, theirs);
  assert.deepEqual(rows, ours);
  assert.equal(conflicts.length, 1);
  return conflicts[0];
}

test("two members who each delete another item of a numbered list delete both, and the rest counts from the start of the list", () => {
  for (const start of [1, 5]) {
    const list = (...items) => ["# 清单", "", ...from(start, ...items)];
    clean(list(NEEDS, DRAFT, OFFERS, CONTRACT), list(DRAFT, OFFERS, CONTRACT), list(NEEDS, OFFERS, CONTRACT), list(OFFERS, CONTRACT));
  }
});

test("an item that one member rewords and that moves up on both sides stands once, in its new words", () => {
  const lowest = "找供应商要最低报价";
  clean(numbered(NEEDS, DRAFT, OFFERS, CONTRACT), numbered(DRAFT, lowest, CONTRACT), numbered(DRAFT, OFFERS, CONTRACT), numbered(DRAFT, lowest, CONTRACT));
});

test("items that both members add to a numbered list get one number each", () => {
  const base = numbered(NEEDS, DRAFT);
  clean(base, numbered(NEEDS, DRAFT, VISIT), numbered(NEEDS, DRAFT, ROOM), numbered(NEEDS, DRAFT, VISIT, ROOM), numbered(NEEDS, DRAFT, ROOM, VISIT));
  clean(base, numbered(VISIT, NEEDS, DRAFT), numbered(NEEDS, ROOM, DRAFT), numbered(VISIT, NEEDS, ROOM, DRAFT));
  clean([], numbered(VISIT, NEEDS), numbered(ROOM, DRAFT), numbered(VISIT, NEEDS, ROOM, DRAFT), numbered(ROOM, DRAFT, VISIT, NEEDS));
});

const INDENTS = ["", "\t", "    "], LEADS = ["", "> "], WORDS = [NEEDS, DRAFT, OFFERS, CONTRACT, VISIT, ROOM, "安排现场的验收", "把尾款付给对方", "准备演示文稿", "通知财务同事"];
function listOf(items, mark) {
  const counts = [];
  return items.map(({ depth, words, done }) => {
    counts.length = Math.min(counts.length, depth + 1);
    counts[depth] = (counts[depth] || 0) + 1;
    return { depth, line: `${mark(counts[depth])} ${done === undefined ? "" : `[${done ? "x" : " "}] `}${words}` };
  });
}
function twoEdits(random) {
  let serial = 0;
  const tasks = random.bool(0.3), indent = random.pick(INDENTS), lead = random.pick(LEADS), title = random.bool(), fresh = () => `${random.pick(WORDS)} ${"abcdefghijklmnopqrstuvwxyz"[serial++ % 26].repeat(3)}`;
  const item = above => ({ words: fresh(), depth: above && indent && random.bool(0.25) ? 1 : 0, ...(tasks ? { done: false } : {}) });
  const base = [];
  for (let n = random.int(1, 7); n > 0; n -= 1) base.push(item(base.length));
  const edit = () => {
    const list = base.map(entry => ({ ...entry }));
    for (let n = random.int(1, 3); n > 0; n -= 1) {
      const at = random.int(0, list.length), entry = list[at], kind = random.int(0, 3);
      if (!entry || kind === 0) list.splice(at, 0, item(at));
      else if (kind === 1 && list.length > 1) list.splice(at, 1);
      else if (kind === 2 && tasks) entry.done = !entry.done;
      else entry.words += random.pick(["，加急", "，待定", "（第二稿）"]);
    }
    if (list[0]) list[0].depth = 0;
    return list;
  };
  const versions = [base, edit(), edit()];
  return mark => versions.map(items => [...(title ? ["## 清单", ""] : []), ...listOf(items, mark).map(({ depth, line }) => lead + (depth ? indent : "") + line)]);
}
const unnumbered = line => line.replace(/^([>\s]*)\d+\./, "$1-");
function countsFromOne(rows) {
  const counts = [];
  for (const row of rows) {
    const [, , nested, number] = /^(> )?(\s*)(\d+)\. /.exec(row) || [];
    if (number === undefined) { counts.length = 0; continue; }
    const depth = nested ? 1 : 0;
    counts.length = Math.min(counts.length, depth + 1);
    counts[depth] = (counts[depth] || 0) + 1;
    if (Number(number) !== counts[depth]) return false;
  }
  return true;
}

test("a numbered list merges exactly as the same list with bullets does, also without a common version and on a retry, and every list in the result counts from one", async () => {
  await forAll({
    name: "numbers and bullets", trials: TRIALS, seed: SEED, gen: twoEdits,
    check: write => {
      for (const known of [true, false]) {
        const [byNumber, byBullet] = [n => `${n}.`, () => "-"].map(mark => {
          const [common, ours, theirs] = write(mark), base = known ? common : null, once = merge(base, ours, theirs);
          return [once, merge(base, once.rows, theirs)];
        });
        byNumber.forEach(({ rows, conflicts }, n) => {
          assert.deepEqual(rows.map(unnumbered), byBullet[n].rows);
          assert.equal(conflicts.length, byBullet[n].conflicts.length);
          assert.ok(countsFromOne(rows), rows.join("\n"));
        });
      }
    },
  });
});

test("a list that one member alone changed keeps the numbers as that member wrote them, whatever they are", async () => {
  await forAll({
    name: "own numbers", trials: TRIALS, seed: SEED + 1,
    gen: random => {
      const words = random.shuffle(WORDS), any = () => random.pick([0, 1, 1, 2, 3, 5, 10, 2026]), base = words.slice(0, random.int(1, 5)).map((item, n) => `${random.bool(0.7) ? n + 1 : any()}. ${item}`);
      const ours = [...base];
      for (let n = random.int(1, 3); n > 0; n -= 1) {
        const at = random.int(0, ours.length), kind = random.int(0, 2);
        if (at === ours.length || kind === 0) ours.splice(at, 0, `${any()}. ${words[words.length - n]}`);
        else if (kind === 1) ours.splice(at, 1);
        else ours[at] = ours[at].replace(/^\d+/, String(any()));
      }
      return { base, ours };
    },
    check: ({ base, ours }) => {
      const page = (list, title) => [`# ${title}`, "", ...list, "", "结束。"];
      clean(page(base, "旧标题"), page(ours, "旧标题"), page(base, "新标题"), page(ours, "新标题"));
    },
  });
});

test("a number that nobody changed stays, also where the list no longer counts without a gap", () => {
  const years = [2024, 2025, 2026, 2027].map((year, n) => `${year}. ${[NEEDS, DRAFT, OFFERS, CONTRACT][n]}`);
  clean(years, years.toSpliced(1, 1), years.with(3, `${years[3]}，加急`), years.with(3, `${years[3]}，加急`).toSpliced(1, 1));
  clean(years, years.toSpliced(0, 1), years.toSpliced(2, 1), years.toSpliced(2, 1).toSpliced(0, 1));
});

test("an item that one side's editor moved up is not an edit of it: where the numbers were left alone, a deletion still reaches it", () => {
  const base = numbered(NEEDS, DRAFT, OFFERS, CONTRACT);
  clean(base, base.toSpliced(0, 1), numbered(NEEDS, OFFERS, CONTRACT), from(2, OFFERS, CONTRACT));
  clean(base, base.toSpliced(1, 0, `2. ${VISIT}`), numbered(DRAFT, OFFERS, CONTRACT), numbered(VISIT, DRAFT, OFFERS, CONTRACT));
});

test("a number typed on purpose is an edit: it stays, and two different ones or one against a deletion ask", () => {
  const base = numbered(NEEDS, DRAFT, OFFERS), typed = number => [base[0], `${number}. ${DRAFT}`, `${number + 1}. ${OFFERS}`];
  clean(base, typed(7), numbered(NEEDS, DRAFT, `${OFFERS}，加急`), [...typed(7).slice(0, 2), `8. ${OFFERS}，加急`]);
  assert.equal(merge(base, typed(7), typed(9)).conflicts.length, 1);
  assert.deepEqual(merge(base, typed(7), typed(9)).rows, typed(7));
  assert.ok(merge(base, typed(7), numbered(NEEDS, OFFERS)).rows.includes(`7. ${DRAFT}`));
  assert.equal(merge(base, typed(7), numbered(NEEDS, OFFERS)).conflicts.length, 1);
  clean([`2026. ${NEEDS}`], [`2027. ${NEEDS}`], [`2026. ${NEEDS}，加急`], [`2027. ${NEEDS}，加急`]);
});

test("a conflict in a numbered list records each side as it was written and finds ours by the number it has in the note", () => {
  const [mine, other] = [`${DRAFT}，周一交`, `${DRAFT}，周五交`];
  const { rows, conflicts } = merge(["# 清单", "", ...numbered(NEEDS, DRAFT, OFFERS)], ["# 清单", "", ...numbered(NEEDS, mine, OFFERS)], ["# 清单", "", ...numbered(VISIT, NEEDS, other, OFFERS)]);
  assert.deepEqual(rows, ["# 清单", "", ...numbered(VISIT, NEEDS, mine, OFFERS)]);
  assert.equal(conflicts.length, 1);
  const [{ base, ours, theirs, quote, from: start, to }] = conflicts;
  assert.deepEqual([base, theirs], [`2. ${DRAFT}\n`, `3. ${other}\n`]);
  assert.deepEqual([ours, quote, text(rows).slice(start, to)], Array(3).fill(`3. ${mine}\n`));
});

test("numbered lines in a code block still merge by whole lines, and the number of a heading and of a line in a file of code is text", () => {
  const block = (...items) => ["~~~text", ...items, "~~~"];
  asks(block("1. a", "2. b"), block("1. b"), block("1. a", "2. c"));
  asks(block("1. a", "2. b"), block("1. a", "7. b"), block("1. a", "9. b"));
  asks(["## 1. 目标", ""], ["## 2. 目标", ""], ["## 3. 目标", ""]);
  const { conflicts } = merge(["1. a", "2. b"], ["1. b"], ["1. a", "2. c"], "Scripts/a.sh");
  assert.equal(conflicts.length, 1);
});

test("a code block that one member opens above a numbered list, finished or not, is no edit of the items below it", () => {
  const base = ["正文", "", ...numbered(NEEDS, DRAFT, OFFERS)], ours = ["正文", "", ...numbered(NEEDS, OFFERS, CONTRACT)];
  for (const fence of [["~~~"], ["~~~", "x", "~~~"]]) clean(base, ours, ["正文", ...fence, "", ...base.slice(2)], ["正文", ...fence, "", ...ours.slice(2)]);
});

test("two members who fill different empty items of a numbered template each fill the item they chose", () => {
  const slots = ["1. ", "2. ", "3. ", "4. "];
  for (let mine = 0; mine < slots.length; mine += 1) {
    for (let other = 0; other < slots.length; other += 1) if (other !== mine) clean(slots, slots.with(mine, slots[mine] + VISIT), slots.with(other, slots[other] + ROOM), slots.with(mine, slots[mine] + VISIT).with(other, slots[other] + ROOM));
  }
});

test("a finished merge that meets the same side again stays as it is, numbers included", () => {
  const base = numbered(NEEDS, DRAFT, OFFERS), theirs = [...numbered(NEEDS, OFFERS), "7. " + ROOM], once = merge(base, numbered(VISIT, NEEDS, DRAFT, OFFERS), theirs);
  assert.deepEqual(once.rows, [...numbered(VISIT, NEEDS, OFFERS), "7. " + ROOM]);
  assert.deepEqual(merge(base, once.rows, theirs).rows, once.rows);
  assert.equal(once.conflicts.length, 0);
});

test("a note that both members created with the same numbered items holds each of them once", () => {
  clean(null, numbered(NEEDS, DRAFT), numbered(VISIT, NEEDS, DRAFT), numbered(VISIT, NEEDS, DRAFT));
});
