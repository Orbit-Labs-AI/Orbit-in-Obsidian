import { test } from "node:test";
import assert from "node:assert/strict";
import { createSandbox } from "../../orbit-testkit/loader.cjs";
import { forAll } from "../../orbit-testkit/random.mjs";

const { mergeFile, mergeText } = createSandbox({}).source("orbit-sync/src/merge.js");
const SEED = 20261223, TRIALS = 1500;
const text = list => list.map(line => `${line}\n`).join("");
const rows = value => value.split("\n").slice(0, -1);
const filled = list => list.filter(line => line.trim());
const sorted = list => filled(list).sort().join("\n");
function merge(base, ours, theirs, path = "Notes/a.md") {
  const result = mergeFile({ path, base: Buffer.from(base), ours: Buffer.from(ours), theirs: Buffer.from(theirs) });
  return { text: result.content.toString("utf8"), conflicts: result.conflicts };
}
const clean = (base, ours, theirs, expected) => {
  const result = merge(text(base), text(ours), text(theirs));
  assert.equal(result.text, text(expected));
  assert.equal(result.conflicts.length, 0);
};
const asks = (base, ours, theirs) => {
  const result = merge(text(base), text(ours), text(theirs));
  assert.equal(result.text, text(ours));
  assert.equal(result.conflicts.length, 1);
  return result.conflicts[0];
};

const PEOPLE = ["张三", "李四", "王五", "赵六"], THINGS = ["报价", "合同", "海报", "周报", "官网"], DAYS = ["周一", "周二", "周三", "周四", "周五"], WORDS = ["已确认", "待定", "加急", "review", "budget"];
const KINDS = {
  list: random => `- ${random.pick(PEOPLE)}负责${random.pick(THINGS)}，${random.pick(DAYS)}前完成`,
  task: random => `- [ ] ${random.pick(PEOPLE)}：${random.pick(THINGS)}，${random.pick(DAYS)}`,
  english: random => `- ${random.pick(["Alice", "Bob", "Carol"])} writes the ${random.pick(["offer", "contract", "poster"])} for ${random.pick(["Acme", "Umbrella", "Globex"])} by ${random.pick(["Monday", "Friday", "Sunday"])}`,
  prose: random => `${random.pick(PEOPLE)}说${random.pick(DAYS)}开会讨论${random.pick(THINGS)}，请大家准备材料。${random.pick(THINGS)}由${random.pick(PEOPLE)}整理。`,
};
function trial(random) {
  const kind = random.pick(Object.keys(KINDS)), make = KINDS[kind];
  let serial = 0;
  const line = depth => ({ id: `k${serial += 1}`, depth, words: make(random) });
  const base = Array.from({ length: random.int(1, 6) }, (_, i) => line(kind !== "prose" && i ? random.int(0, 1) : 0));
  const taken = new Set();
  const edit = () => {
    const list = base.map(item => ({ ...item })), added = [], gone = [];
    for (let n = random.int(1, 3); n > 0; n -= 1) {
      const at = random.int(0, list.length), item = list[Math.min(at, list.length - 1)];
      if (!item || random.bool(0.55)) { const fresh = line(kind !== "prose" && at ? random.int(0, 1) : 0); list.splice(at, 0, fresh); added.push(fresh.id); continue; }
      if (taken.has(item.id) || added.includes(item.id)) continue;
      taken.add(item.id);
      if (random.bool(0.3)) { list.splice(list.indexOf(item), 1); gone.push(item.id); } else item.words += `，${random.pick(WORDS)}`;
    }
    return { list, added, gone };
  };
  return { base, ours: edit(), theirs: edit() };
}
const show = item => `${"  ".repeat(item.depth)}${item.words} ${item.id}`;
const shown = list => text(list.map(show));
const idOf = line => /k\d+$/.exec(line)?.[0];

test("a new item stays as its author wrote it and the other member's edit lands in the line it was made in, on both devices", () => {
  const cases = [
    [["# 分工", "- 张三负责报价，周五前交给客户"], ["# 分工", "- 张三负责合同，周一前交给法务", "- 张三负责报价，周五前交给客户"], ["# 分工", "- 李四负责报价，周四前交给客户"], ["# 分工", "- 张三负责合同，周一前交给法务", "- 李四负责报价，周四前交给客户"]],
    [["- Alice writes the offer for Acme by Friday"], ["- Alice writes the contract for Umbrella by Monday", "- Alice writes the offer for Acme by Friday"], ["- Bob writes the offer for Acme by Thursday"], ["- Alice writes the contract for Umbrella by Monday", "- Bob writes the offer for Acme by Thursday"]],
    [["| 官网 | 张三 | 1200 |"], ["| 官网 | 王五 | 300 |", "| 官网 | 张三 | 1200 |"], ["| 商城 | 张三 | 1450 |"], ["| 官网 | 王五 | 300 |", "| 商城 | 张三 | 1450 |"]],
  ];
  for (const [base, ours, theirs, expected] of cases) {
    clean(base, ours, theirs, expected);
    clean(base, theirs, ours, expected);
  }
});

test("lines that only one side touched come out as that side wrote them, once each, in place, and the same on both devices", async () => {
  await forAll({
    name: "separate lines", trials: TRIALS, seed: SEED, gen: trial,
    check: ({ base, ours, theirs }) => {
      const [b, o, t] = [base, ours.list, theirs.list].map(shown), result = merge(b, o, t), other = merge(b, t, o);
      const written = new Set([...rows(o), ...rows(t)]), ids = rows(result.text).map(idOf), recorded = result.conflicts.map(record => record.theirs).join("");
      for (const line of rows(result.text)) assert.ok(written.has(line), `nobody wrote ${line}`);
      assert.equal(new Set(ids).size, ids.length, "a line stands twice");
      for (const line of rows(o)) if (!theirs.gone.includes(idOf(line)) && !rows(result.text).includes(line)) assert.ok(rows(b).includes(line), `ours lost ${line}`);
      for (const line of rows(t)) if (!rows(b).includes(line)) assert.ok(rows(result.text).includes(line) || recorded.includes(line), `theirs lost ${line} without a record`);
      assert.equal(Boolean(result.conflicts.length), Boolean(other.conflicts.length), "only one device asks");
      if (result.conflicts.length) return;
      assert.equal(sorted(rows(result.text)), sorted(rows(other.text)), "the devices differ");
      for (const id of [...ours.gone, ...theirs.gone]) assert.ok(!ids.includes(id), "a deleted line is back without a record");
    },
  });
});

test("merging a finished merge with the same side again changes nothing", async () => {
  await forAll({
    name: "merged again", trials: TRIALS, seed: SEED + 1, gen: trial,
    check: ({ base, ours, theirs }) => {
      const [b, o, t] = [base, ours.list, theirs.list].map(shown), once = merge(b, o, t), again = merge(b, once.text, t);
      assert.equal(again.text, once.text);
      for (const record of once.conflicts) for (const line of rows(record.theirs)) if (!b.includes(line)) assert.ok(again.conflicts.some(entry => entry.theirs.includes(line)) || again.text.includes(line), "the second merge forgets a record");
    },
  });
});

test("a new copy never takes the deadline of the item it came from, with or without a block ID", async () => {
  await forAll({
    name: "copied item", trials: 320, seed: SEED + 2,
    gen: random => ({
      shape: random.pick(["- ", "- [ ] ", "| ", ""]), ids: random.bool(), before: random.bool(), crlf: random.bool(),
      who: random.pick(PEOPLE), date: random.pick(DAYS.slice(0, 4)), copy: random.pick(THINGS),
    }),
    check: ({ shape, ids, before, crlf, who, date, copy }) => {
      const item = (name, group, due, destination, id) => shape + name + "负责" + group + "组，" + due + "前" + destination + (shape === "| " ? " |" : "") + (ids ? " ^" + id : "");
      const original = item("张三", "B", "周五", "交给客户", "b"), first = item("张三", copy, "周五", "交给客户", "a");
      const reassigned = item(who, "B", "周五", "发给设计部", "b"), updated = item("张三", "B", date, "交给客户", "b");
      const header = ["---", "status: open", "---", "# 交付", ...(shape === "| " ? ["| 工作 |", "| ---- |"] : [])];
      const note = list => text([...header, ...list]).replaceAll("\n", crlf ? "\r\n" : "\n");
      const withCopy = line => before ? [first, line] : [line, first];
      const base = note([original]), ours = withCopy(reassigned), theirs = [updated], combined = note(withCopy(item(who, "B", date, "发给设计部", "b")));
      const results = [[ours, theirs], [theirs, ours]].map(([left, right]) => {
        const result = merge(base, note(left), note(right));
        if (!result.conflicts.length) assert.equal(result.text, combined);
        else {
          assert.equal(result.conflicts.length, 1);
          const [record] = result.conflicts, isWhole = (record.ours + record.theirs).includes(first), told = isWhole ? [left, right] : [left, right].map(list => list.filter(line => line !== first));
          assert.deepEqual([record.base, record.ours, record.theirs], [text([original]), ...told.map(text)]);
          assert.equal(result.text, note(isWhole ? left : withCopy(told[0][0])));
        }
        assert.equal(merge(base, note(left), base).text, note(left));
        assert.equal(merge(base, base, note(right)).text, note(right));
        assert.equal(merge(base, note(left), note(left)).text, note(left));
        return result.conflicts.length;
      });
      assert.equal(results[0], results[1]);
      const assigned = item("李四", "B", "周五", "交给客户", "b"), expected = item("李四", "B", date, "交给客户", "b");
      for (const [left, right] of [[assigned, updated], [updated, assigned]]) {
        const result = merge(base, note([left]), note([right]));
        assert.equal(result.text, note([expected]));
        assert.equal(result.conflicts.length, 0);
      }
    },
  });
});

test("moving and reassigning the original past a neighbouring item never gives the new copy its deadline", () => {
  const base = "- 张三负责B组，周五前交给客户", fixed = "- 固定条目";
  const ours = ["- 张三负责A组，周五前交给客户", fixed, "- 李四负责B组，周五前发给设计部"], theirs = [base.replace("五", "四"), fixed];
  const record = asks([base, fixed], ours, theirs);
  assert.equal(record.theirs, text([theirs[0]]));
});

test("a repeated anchor or a shared line that could be a replacement never erases an edit or replays the passage", () => {
  const item = "- 报价", added = "- 跟进", changed = "- 合同";
  for (const [base, ours, theirs] of [
    [[item], [changed, added, item], [item, added, item]],
    [[item, item], [item], [changed, item]],
    [[item], [changed, added], [added, item]],
    [[item, added], [item, changed], [changed, added]],
  ]) for (const [left, right] of [[ours, theirs], [theirs, ours]]) {
    const record = asks(base, left, right);
    assert.equal(record.theirs, text(right));
  }
});

test("a minus sign, a checkbox state and punctuation are edits, not table padding", () => {
  for (const [base, ours, theirs] of [
    ["本周净利润为 1000 元。", "本周净利润为 -1000 元。", "本周净利润为 2000 元。"],
    ["| 净利润 | 1000 |", "| 净利润 | -1000 |", "| 净利润 | 2000 |"],
    ["- [ ]", "- [-]", "- [x]"],
    ["- [ ] 完成阶段一报告", "- [-] 完成阶段一报告", "- [x] 完成阶段一报告"],
    ["The ratio is 1:2 now.", "The ratio is 1:3 now.", "The ratio is 2:2 now."],
  ]) for (const [left, right] of [[ours, theirs], [theirs, ours]]) {
    const record = asks([base], [left], [right]);
    assert.equal(record.theirs, text([right]));
  }
});

test("deleting an item and rewriting it in the same gap keeps ours and records the other side, however different the words", () => {
  const old = "- 待定", replacement = "- 客户取消了订单";
  for (const [left, right] of [[[], [replacement]], [[replacement], []]]) {
    const record = asks(["# 交付", old, "# 其他"], ["# 交付", ...left, "# 其他"], ["# 交付", ...right, "# 其他"]);
    assert.deepEqual([record.base, record.ours, record.theirs], [text([old]), text(left), text(right)]);
  }
});

test("a paragraph that one member rewrites and the other removes with its blank line stays apart from its neighbours, and the record gives exactly what the other member wrote", () => {
  const places = [[[], ["", "第二段。"]], [["第一段。", ""], ["", "第二段。"]], [["第一段。", ""], []], [["# 分工", ""], ["", "# 其他"]], [["- 报价", "- 合同", ""], []], [["- 报价", ""], ["", "", "- 合同"]]];
  for (const [before, after] of places) for (const [old, fresh] of [["初稿。", "张三改写了这一段。"], ["Draft one of the plan.", "Draft one of the new plan."]]) {
    const note = line => [...before, line, ...after], without = after.length ? [...before, ...after.slice(1)] : before.slice(0, -1);
    for (const [ours, theirs] of [[note(fresh), without], [without, note(fresh)]]) {
      const record = asks(note(old), ours, theirs), merged = text(ours);
      assert.equal(merged.slice(0, record.from) + record.theirs + merged.slice(record.to), text(theirs));
    }
  }
});

test("fenced code inside quotes and indented lists merges by line even when the changed words are far apart", () => {
  const base = "const budget = (1000 + overhead) * 1.2;";
  const ours = base.replace("1000", "1200"), theirs = base.replace("1.2", "1.6");
  for (const prefix of ["> ", "    ", "> > ", "\t", ">     "]) {
    const block = line => ["- 参考", prefix + "~~~js", prefix + line, prefix + "~~~"];
    const record = asks(block(base), block(ours), block(theirs));
    assert.equal(record.theirs, text([prefix + theirs]));
  }
});

test("the same opening and closing fences on two added blocks are not evidence that the code belongs together", () => {
  for (const prefix of ["", "> ", "    "]) {
    const block = line => [prefix + "~~~js", prefix + line, prefix + "~~~"];
    const other = block("const budget = 2000;");
    const record = asks([], block("const budget = 1000;"), other);
    assert.equal(record.theirs, text(other));
  }
});

test("leaving a quoted fence ends its protection before the first line of prose", () => {
  const body = line => ["> ~~~js", "> let n = 1;", line];
  clean(body("今年预算净利润为 1000 元。"), body("去年预算净利润为 1000 元。"), body("今年预算净利润为 2000 元。"), body("去年预算净利润为 2000 元。"));
});

test("the same new lines in the middle or at either end of two additions stand once, and a retry adds nothing", () => {
  const base = ["# 报价"], first = "- [ ] 初稿", second = "- [ ] 复核", third = "- [ ] 签字", mine = "- [ ] 合同", other = "- [ ] 跟进";
  for (const at of [0, 1, 3]) {
    const note = (...extra) => [...base, ...[first, second, third].toSpliced(at, 0, ...extra)];
    for (const [left, right] of [[mine, other], [other, mine]]) {
      const expected = note(left, right);
      clean(base, note(left), note(right), expected);
      clean(base, expected, note(right), expected);
      clean(base, note(left), expected, expected);
    }
  }
});

test("equal lines under different new headings or list items are separate additions, including nested ones", () => {
  for (const parents of [["## 甲", "## 乙"], ["- 甲", "- 乙"]]) {
    const [left, right] = parents.map(parent => [parent, "  - 待定", "    - 请确认"]);
    clean([], left, right, [...left, ...right]);
    clean([], right, left, [...right, ...left]);
  }
});

test("replaying a pull that replaced adjacent lines keeps the member's new sentence without a deletion conflict", () => {
  const base = ["Plan version 1", "The budget is 1200 yuan."], pulled = ["Plan version 2", "The budget is 1800 yuan."];
  for (const at of [0, base.length]) {
    const insert = lines => lines.toSpliced(at, 0, "Please confirm by Friday.");
    clean(base, insert(base), pulled, insert(pulled));
    clean(base, insert(pulled), pulled, insert(pulled));
    clean(base, pulled, insert(pulled), insert(pulled));
  }
});

test("replaying queued saves beside a rewritten line keeps the team's rewrite and the newest paragraph once", () => {
  const base = ["a"], pulled = ["a, by the team"], first = ["", "typed by bob"], last = ["", "the next paragraph"];
  const latest = [...first, ...last], expected = [...pulled, ...latest];
  for (const [local, incoming] of [[first, latest], [latest, first], [latest, latest]]) {
    const saved = [...base, ...local], merged = [...pulled, ...incoming];
    clean(base, saved, merged, expected);
    clean(base, merged, saved, expected);
    clean(base, saved.toReversed(), merged.toReversed(), expected.toReversed());
  }
  clean(base, expected, pulled, expected);
});

test("a shared addition does not hide a deletion against a rewrite or a competing replacement", () => {
  for (const [base, shared, extra] of [
    [["- 待定"], ["- 新增预算"], "- 客户取消了订单"],
    [["Plan version 1", "The budget is 1200 yuan."], ["Plan version 2", "The budget is 1800 yuan."], "The budget is 1400 yuan."],
  ]) {
    asks(base, shared, [...shared, extra]);
    asks(base, [...shared, extra], shared);
  }
});

test("beside a line that both sides changed alike, two versions of one line never both stay without a question", () => {
  const old = "- 找供应商要报价", mine = "- 找供应商要最低报价", other = "- 找两家供应商要报价", unlike = ["- 客户取消了订单", "- 会议改到周三"];
  for (const place of [list => list, list => list.toReversed()]) {
    const note = (...lines) => place(lines.filter(Boolean)), reworded = ["- 和法务签好合同", "- 和法务签好采购合同"], replaced = ["- 场地待定", "- 周五全天验收"];
    for (const [before, after] of [reworded, replaced]) {
      for (const [first, second] of [unlike, [mine, null], ...(after === replaced[1] ? [[mine, other]] : [])]) {
        for (const [left, right] of [[first, second], [second, first]]) {
          const record = asks(note(old, before), note(left, after), note(right, after));
          assert.ok(!right || record.theirs.includes(right));
        }
      }
    }
    clean(note(old, reworded[0]), note(mine, reworded[1]), note(other, reworded[1]), note("- 找两家供应商要最低报价", reworded[1]));
  }
});

test("a task that one member rewords and the other ticks stays one task where both tick the task beside it", () => {
  const list = (...items) => items.map(([done, words]) => `- [${done ? "x" : " "}] ${words}`), [first, next, last] = ["写出方案的初稿", "找供应商要报价", "和法务签好合同"], reworded = "找供应商要最低报价";
  clean(list([0, first], [0, next], [0, last]), list([0, first], [0, reworded], [1, last]), list([0, first], [1, next], [1, last]), list([0, first], [1, reworded], [1, last]));
  clean(list([0, first], [0, next], [0, last]), list([1, first], [0, reworded], [0, last]), list([1, first], [1, next], [0, last]), list([1, first], [1, reworded], [0, last]));
});

test("a deletion beside a line that both sides changed alike asks or holds, with blank lines between the items as without", () => {
  const items = ["张三负责报价，周五前交给客户", "李四负责合同，周五前交给客户", "小周负责海报，周五前交给客户", "小林负责周报，周五前交给客户", "王五负责官网，周五前交给客户"], task = (done, words) => `- [${done ? "x" : " "}] ${words}`;
  for (const gap of [[], [""]]) {
    const note = (...lines) => lines.flatMap(line => [line, ...gap]), open = items.map(words => task(false, words)), [first, second, third] = open, done = open.map(line => line.replace("[ ]", "[x]"));
    for (const [base, ours, theirs] of [
      [note(first, second, third), note(done[0], done[1], third), note(done[0], third)],
      [note(first, second, third), note(done[0], third), note(done[0], done[1], third)],
      [note(first, second, third, open[3]), note(first, third, done[3]), note(done[1], third, done[3])],
      [note(first, second, third, open[3]), note(done[1], third, done[3]), note(first, third, done[3])],
    ]) {
      const { text: merged, conflicts } = merge(text(base), text(ours), text(theirs));
      assert.equal(merged, text(ours));
      assert.equal(conflicts.length, 1);
    }
    const [head, draft, offer, contract, tail] = ["收集客户的需求", "写出方案的初稿", "找供应商要报价", "和法务签好合同", "安排现场的验收"], redraft = "写出方案的完整初稿";
    const { text: merged, conflicts } = merge(text(note(head, draft, offer, contract, tail)), text(note(`${head}，周五前`, redraft, offer, tail)), text(note(head, redraft, contract, tail)));
    assert.deepEqual([filled(rows(merged)), conflicts.length], [[`${head}，周五前`, redraft, tail], 0]);
  }
});

test("where both sides changed one line alike, their other changes meet no question, however much the lines resemble each other", () => {
  const items = ["张三负责报价，周五前交给客户", "李四负责合同，周五前交给客户", "小周负责海报，周五前交给客户", "小林负责周报，周五前交给客户"];
  for (const gap of [[], [""]]) {
    const note = (...lines) => lines.flatMap(line => [`- ${line}`, ...gap]), [first, second, third, fourth] = items;
    for (const alike of [`${second}，加急`, "合同已经签好"]) {
      clean(note(...items), note(`${first}确认`, alike, third, fourth), note(first, alike, `${third}确认`, fourth), note(`${first}确认`, alike, `${third}确认`, fourth));
      clean(note(...items), note(first, alike, third, "周报先不做"), note(`${first}确认`, alike, third, fourth), note(`${first}确认`, alike, third, "周报先不做"));
    }
  }
});

test("a shared paragraph takes its blank lines with it on a retry after a deletion", () => {
  const base = ["正文", ""], theirs = ["报价", "合同", "", ...base], once = ["报价", "合同", ""];
  clean(base, [""], theirs, once);
  clean(base, once, theirs, once);
});

test("paragraphs that stood apart stay apart when a neighbour goes, and no blank line is left over", () => {
  const [needs, draft, offer, contract] = ["收集客户的需求", "写出方案的初稿", "找供应商要报价", "和法务签好合同"], news = "约客户做一次访谈", later = "找供应商要最低报价";
  const note = (...list) => list.flatMap((line, n) => (n ? ["", line] : [line])), changed = `${needs}，周五前`;
  clean(note(needs, draft, offer), note(changed, draft, news, offer), note(changed, draft), note(changed, draft, news));
  clean(note(needs, draft, offer, contract), note(changed, offer, news, contract), note(changed, later, contract), note(changed, later, news, contract));
  const kept = merge(text(note(needs, draft, offer, contract)), text(note(`${draft}，加急`, offer, contract)), text(note(needs, offer, contract)));
  assert.deepEqual([kept.text, kept.conflicts.map(({ base }) => base.trim())], [text(note(`${draft}，加急`, offer, contract)), [draft]]);
  clean(note(needs, draft), note(needs, `${draft}，加急`, news), note(needs, `${draft}，加急`, later), note(needs, `${draft}，加急`, news, later));
});

test("a retry keeps the spacing around a shared addition even after a clash in an earlier section", () => {
  const base = ["# 官网", "", "正文", ""];
  const ours = ["# 官网", "", "摘要", "", "正文", "报价", "合同", "", "", "说明", "进度", ""];
  const theirs = ["# 品牌", "", "目标", "范围", "", "正文", "", "说明", "进度", ""];
  const result = merge(text(base), text(ours), text(theirs));
  assert.equal(result.text, text(ours));
  assert.equal(result.conflicts.length, 1);
  assert.match(result.conflicts[0].theirs, /目标/);
});

test("replaying a pull against an old base cannot add both states of a newly checked item", () => {
  const base = ["# 交付"], pulled = ["- [ ] 报价", "- [ ] 合同"];
  for (const at of [0, 1]) {
    const checked = pulled.with(at, pulled[at].replace("[ ]", "[x]"));
    clean([...base, ...pulled], [...base, ...checked], [...base, ...pulled], [...base, ...checked]);
    for (const [left, right] of [[checked, pulled], [pulled, checked]]) {
      const record = asks(base, [...base, ...left], [...base, ...right]);
      assert.equal(record.theirs, text([right[at]]));
    }
  }
});

test("an added line stands below the line it was written under; where that line is gone, the merge asks", () => {
  clean(["- 张三", "- 李四"], ["- 张三", "- 王五", "- 李四"], ["- 张三", "  - 备注：周五前", "- 李四"], ["- 张三", "  - 备注：周五前", "- 王五", "- 李四"]);
  clean(["## 待办", "- 报价"], ["## 待办", "- 报价", "", "## 已完成", "- 海报"], ["## 待办", "- 报价", "- 合同"], ["## 待办", "- 报价", "- 合同", "", "## 已完成", "- 海报"]);
  const record = asks(["## 待办", "", "- 报价", "", "## 其他", "", "文字"], ["## 其他", "", "文字"], ["## 待办", "", "- 报价", "- 合同", "", "## 其他", "", "文字"]);
  assert.match(record.theirs, /- 合同\n/);
});

test("a sub-item never hangs under an item that is not its own when the other member deleted its parent and moved it one level up: the parent comes back with it", () => {
  const [other, parent, last] = ["- 客户希望先看样品。", "- 展厅的灯要重新布线。", "- 茶水"], place = "地点在三楼会议室。", own = `    - 周四之前交稿。${place}`;
  const { text: kept, conflicts } = merge(text([other, parent, `    - 周五之前交稿。${place}`, last]), text([other, parent, own, last]), text([other, `- 周一之前交稿。${place}`, last]));
  assert.deepEqual([kept, conflicts.map(({ ours, theirs }) => [ours, theirs])], [text([other, parent, own, last]), [[text([parent, own]), text([`- 周一之前交稿。${place}`])]]]);
  const [first, changed, taken] = ["- 预算还没有定下来。", "- 预算还没有定下来。财务部明天给出答复。", "- 先照去年的数目来做。周五之前交稿。"], item = `    - 周五之前交稿。${place}`;
  assert.equal(merge(text([first, other, parent, item, last]), text([changed, other, parent, item, last]), text([taken, other, `- ${place}`, last])).text, text([changed, other, parent, item, last]));
});

test("where a line cannot be told for certain, ours stays whole and the record keeps theirs whole", () => {
  const record = asks(["- 张三负责报价，周五前"], ["- 会议改到周三下午两点"], ["- 客户取消了订单"]);
  assert.deepEqual([record.base, record.ours, record.theirs], ["- 张三负责报价，周五前\n", "- 会议改到周三下午两点\n", "- 客户取消了订单\n"]);
  asks(["- 张三负责报价，周五前", "- 李四负责合同，周一前"], ["- 张三负责预算，周五前", "- 李四负责合同，周一前", "- 张三负责报价，周五前"], ["- 张三负责报价，周五前交给客户", "- 李四负责合同，周一前"]);
  const { text: kept, conflicts } = merge(text(["# 周报", "", "| 合同 | 张三 | 370 |"]), text(["# 周报", ""]), text(["# 周报合同", "", "|  | 张三 | 370 |"]));
  assert.deepEqual([kept, conflicts.map(({ base, ours, theirs }) => [base, ours, theirs])], [text(["# 周报合同", ""]), [["| 合同 | 张三 | 370 |\n", "", "|  | 张三 | 370 |\n"]]]);
});

test("beside a line that both sides rewrote, what one side alone changed stays in the note, and the record names the disputed line only", () => {
  const [first, budget, dates, last] = ["第一段说的是背景。", "预算还没有定下来。", "周五之前交稿。", "第四段是结尾。"], mine = "财务部下周给出答复。", other = "先照去年的数目来做。";
  const forms = [list => list.flatMap(line => [line, ""]), list => list.map(line => `- ${line}`), list => list.map(line => `- [ ] ${line}`), list => ["# 计划", "", ...list.flatMap(line => [`- ${line}`, "  - 备注待补"])]];
  for (const [n, form] of forms.entries()) {
    for (const next of [`${dates}地点在三楼会议室。`, "日程改到下个月再定。"]) {
      for (const [before, after] of [[[budget, dates], [other, next]], [[dates, budget], [next, other]]]) {
        const own = before.map(line => (line === budget ? mine : line)), note = lines => form([first, ...lines, last]);
        const here = merge(text(note(before)), text(note(own)), text(note(after))), there = merge(text(note(before)), text(note(after)), text(note(own)));
        assert.equal(here.text, text(note(own.map(line => (line === dates ? next : line)))), `form ${n}`);
        assert.equal(there.text, text(note(after)), `form ${n}`);
        for (const { conflicts } of [here, there]) assert.deepEqual(conflicts.map(({ base }) => rows(base).filter(line => line.includes("。"))), [note([budget]).filter(line => line.includes(budget))], `form ${n}`);
      }
    }
  }
});

test("a line that one side alone changed is found among other new lines, but takes no words from a line that both changed there", () => {
  const [first, draft, offer, last] = ["- 收集客户的需求", "- 写出方案的初稿", "- 找供应商要报价", "- 和法务签好合同"], news = "- 预订三楼的会议室", next = "- 找供应商要报价，周五前";
  const result = merge(text([first, draft, offer, last]), text([first, "- 方案先放一放", offer, last]), text([first, "- 由小林起草", news, next, last]));
  assert.equal(result.text, text([first, "- 方案先放一放", next, last]));
  assert.deepEqual(result.conflicts.map(({ base, theirs }) => [base, theirs]), [[text([draft]), text(["- 由小林起草", news])]]);
  const both = merge(text([first, offer, last]), text([first, "- 找供应商要最低报价", last]), text([first, news, next, last]));
  assert.equal(both.text, text([first, news, "- 找供应商要最低报价", last]));
  assert.deepEqual(both.conflicts.map(({ base, theirs }) => [base, theirs]), [[text([offer]), text([next])]]);
});

const [BUDGET, DATES, PLACE, HELPERS, LAMPS] = ["预算还没有定下来。", "周五之前交稿。", "地点在三楼会议室。", "由小林准备投影仪和茶水，另外再带两块白板。", "展厅的灯要重新布线。"], ANSWER = "财务部明天给出答复。", FIGURES = "先照去年的数目来做。";
const FORMS = { paragraphs: list => list.join("\n\n"), items: list => list.map(line => `- ${line}`).join("\n"), tasks: list => list.map(line => `- [ ] ${line}`).join("\n") };
for (const [name, base, ours, theirs, stays, records = 1] of [
  ["one removed the line above and split the next", [BUDGET, DATES + PLACE], [BUDGET + ANSWER, DATES + PLACE], [DATES, PLACE], [DATES, PLACE]],
  ["one rewrote the line above and moved a sentence up into it", [BUDGET, DATES + PLACE], [ANSWER, DATES + PLACE], [FIGURES + DATES, PLACE], [DATES, PLACE]],
  ["one rewrote the line below and moved a sentence down into it", [PLACE + DATES, BUDGET], [PLACE + DATES, ANSWER], [PLACE, DATES + FIGURES], [DATES, PLACE]],
  ["one moved a short sentence and deleted a longer one from the same line", [BUDGET, DATES + PLACE + HELPERS], [ANSWER, DATES + PLACE + HELPERS], [FIGURES + DATES, PLACE], [DATES, PLACE]],
  ["one moved a sentence past a line that the other changed", [BUDGET, HELPERS, DATES + PLACE], [ANSWER, HELPERS + ANSWER, DATES + PLACE], [FIGURES + DATES, HELPERS, PLACE], [DATES, PLACE, HELPERS + ANSWER], 2],
  ["one moved a sentence into a line whose own sentence went into the disputed one", [BUDGET, DATES + HELPERS, PLACE + LAMPS], [ANSWER, DATES + HELPERS, PLACE + LAMPS], [FIGURES + DATES, HELPERS + PLACE, LAMPS], [DATES, HELPERS, PLACE, LAMPS]],
]) for (const [form, show] of Object.entries(FORMS)) test(`a sentence that both members kept stays in the note beside a disputed line: ${form}, ${name}`, () => {
  const note = lines => `# 计划\n\n${show([...lines, "下个月再开一次碰头会。"])}\n`, result = merge(note(base), note(ours), note(theirs));
  assert.equal(result.conflicts.length, records);
  assert.ok(!result.conflicts.some(({ ours: own }) => own.includes(HELPERS + ANSWER)), "a line that only one member changed is on no record");
  for (const sentence of [...stays, "下个月再开一次碰头会。"]) assert.ok(result.text.includes(sentence), `${sentence} left the note:\n${result.text}`);
  assert.ok(result.conflicts.some(({ theirs: other }) => other.includes(DATES)), "a record shows where the other member put the sentence");
});

test("a sentence that one member deleted beside a disputed line goes without a question when it does not stand in the other version", () => {
  const result = merge(text(["# 计划", "", BUDGET, "", DATES + PLACE]), text(["# 计划", "", ANSWER, "", DATES + PLACE]), text(["# 计划", "", FIGURES, "", PLACE]));
  assert.equal(result.text, text(["# 计划", "", ANSWER, "", PLACE]));
  assert.deepEqual(result.conflicts.map(({ base, theirs }) => [base, theirs]), [[`${BUDGET}\n`, `${FIGURES}\n`]]);
});

test("lines that only look as if they stood in step keep the passage together: a moved-up line is not taken for the one it replaces", () => {
  const [budget, dates, news] = ["预算由财务部在周五之前确认。", "日程由小林在月底之前排好。", "会议室改到三楼东侧。"];
  for (const gap of [[], [""]]) {
    const note = (...lines) => ["# 计划", "", ...lines.flatMap(line => [line, ...gap]), "结尾"], moved = `${dates}先发给大家看。`;
    const result = merge(text(note(budget, dates)), text(note("预算这次不列。", dates)), text(note(moved, news)));
    assert.equal(result.text.includes(moved) && result.text.includes(news), true);
    assert.equal(result.text.includes(`${dates}\n`), false);
    assert.deepEqual(result.conflicts.map(({ base, theirs }) => [base.trim(), theirs.trim()]), [[budget, ""]]);
  }
});

test("two edits of one line merge word by word, but never into a date that neither side wrote", () => {
  clean(["- [ ] 周报", "- [ ] 日报"], ["- [x] 周报", "- [ ] 日报"], ["- [ ] 周报（张三）", "- [ ] 日报"], ["- [x] 周报（张三）", "- [ ] 日报"]);
  for (const [base, ours, theirs] of [["2026-11-10", "2027-11-10", "2026-11-12"], ["2026年11月10日", "2027年11月10日", "2026年11月12日"], ["10:30-11:30", "09:30-11:30", "10:30-12:00"]]) asks([`截止 ${base} 交稿`], [`截止 ${ours} 交稿`], [`截止 ${theirs} 交稿`]);
});

test("a clash in one sentence leaves the other sentences of the paragraph merged", () => {
  for (const [base, ours, theirs, expected] of [
    ["周一开会。预算待定。地点在三楼。", "周二开会。预算待定。地点在三楼。", "周五开会。预算待定。地点在一楼。", "周二开会。预算待定。地点在一楼。"],
    ["周一在三楼开会。预算上限是500元。", "周二在三楼开会。预算上限是500元。", "周一在五楼开会。预算上限是700元。", "周二在三楼开会。预算上限是700元。"],
  ]) {
    const result = merge(text([base]), text([ours]), text([theirs]));
    assert.equal(result.text, text([expected]));
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.conflicts[0].theirs, text([theirs]));
  }
});

test("a table whose columns both sides padded anew keeps both cells", () => {
  const table = (width, cells) => ["| 项目 | 金额 |", `| ${"-".repeat(width)} | ---- |`, ...cells.map(([name, sum]) => `| ${name.padEnd(width)} | ${sum} |`)];
  const result = merge(text(table(8, [["官网改版", "1200"], ["发布会", "300"]])), text(table(12, [["官网改版", "1450"], ["发布会", "300"]])), text(table(16, [["官网改版", "1200"], ["发布会", "500"]])));
  assert.equal(result.conflicts.length, 0);
  assert.match(result.text, /\| 官网改版 +\| 1450 \|\n\| 发布会 +\| 500 \|\n/);
});

test("a code block added below an edited line stays whole, and lines inside a code block never merge word by word", () => {
  const block = ["~~~mermaid", "graph LR", "~~~"];
  for (const gap of [[], [""]]) {
    clean(["流程如下。", "", "结束。"], ["流程如下。", ...gap, ...block, "", "结束。"], ["审批流程如下。", "", "结束。"], ["审批流程如下。", ...gap, ...block, "", "结束。"]);
  }
  asks(["~~~js", "timeout = 10 * 60", "~~~"], ["~~~js", "timeout = 20 * 60", "~~~"], ["~~~js", "timeout = 10 * 90", "~~~"]);
});

test("a file of more lines than a call takes arguments merges like any other", () => {
  const base = Array.from({ length: 130000 }, (_, n) => `${n},1200`), last = base.length - 1, ours = base.with(0, "张三,1200"), theirs = base.with(last, "李四,1200");
  const result = merge(text(base), text(ours), text(theirs), "Data/list.csv");
  assert.equal(result.conflicts.length, 0);
  assert.ok(result.text === text(ours.with(last, theirs[last])), "both changes are in, and nothing else changed");
});

test("the text of a conflict is what each side wrote: a last line without a line end gets none, and a line inside keeps its own", () => {
  const passage = (...sides) => { const { text: own, conflicts } = mergeText(...sides); return [own, ...conflicts.map(({ from, to, ours, theirs }) => [own.slice(from, to), ours, theirs])]; };
  const [old, today, tomorrow] = ["Call the printer", "Call the printer today", "Call the printer tomorrow"];
  assert.deepEqual(passage(old, today, tomorrow), [today, [today, today, tomorrow]]);
  assert.deepEqual(passage(`Plan\n\n${old}`, `Plan\n\n${today}`, `Plan\n\n${tomorrow}\n`), [`Plan\n\n${today}`, [today, today, `${tomorrow}\n`]]);
  assert.deepEqual(passage(`${old}\n\nEnd`, `${today}\n\nEnd`, `${tomorrow}\n\nEnd`), [`${today}\n\nEnd`, [`${today}\n`, `${today}\n`, `${tomorrow}\n`]]);
});

test("the only line of a text takes the words of both sides, however short it is, as long as each side kept its old words", () => {
  for (const [old, mine, other, both] of [["Task 1", "急：Task 1", "Task 1，周五前", "急：Task 1，周五前"], ["买菜", "买菜做饭", "明天买菜", "明天买菜做饭"], ["Buy milk\n", "Buy milk today\n", "Please buy milk\n", null]]) {
    for (const [ours, theirs] of [[mine, other], [other, mine]]) {
      const { text: own, conflicts } = mergeText(old, ours, theirs);
      assert.deepEqual([own, conflicts.length], both ? [both, 0] : [ours, 1]);
    }
  }
  assert.deepEqual([mergeText("Task 1", "Buy milk", "Task 1，周五前")].map(({ text: own, conflicts }) => [own, conflicts.length]), [["Buy milk", 1]], "a line that was replaced takes nothing in");
});

test("both fill one empty item: both texts stay; line ends follow ours", () => {
  clean(["- 报价", "- ", "- 海报"], ["- 报价", "- 张三写合同", "- 海报"], ["- 报价", "- 李四订会议室", "- 海报"], ["- 报价", "- 张三写合同", "- 李四订会议室", "- 海报"]);
  assert.equal(merge("- 甲\n- 乙\n", "- 甲\r\n- 丙\r\n- 乙\r\n", "- 甲\n- 乙，加急\n").text, "- 甲\r\n- 丙\r\n- 乙，加急\r\n");
});
