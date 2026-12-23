import { test } from "node:test";
import assert from "node:assert/strict";
import { createSandbox } from "../../orbit-testkit/loader.cjs";
import { forAll } from "../../orbit-testkit/random.mjs";

const { mergeFile } = createSandbox({}).source("orbit-sync/src/merge.js");
const SEED = 20261223;
const FORMS = {
  paragraphs: list => list.join("\n\n"), items: list => list.map(line => `- ${line}`).join("\n"), tasks: list => list.map(line => `- [ ] ${line}`).join("\n"),
  "numbered items": list => list.map((line, n) => `${n + 1}. ${line}`).join("\n"), lines: list => list.join("\n"),
};
const noteIn = form => lines => `# 计划\n\n${FORMS[form](lines)}\n`;
function merge(base, ours, theirs, path = "Notes/a.md") {
  const { content, conflicts } = mergeFile({ path, base: Buffer.from(base), ours: Buffer.from(ours), theirs: Buffer.from(theirs), theirsLogin: "bob" });
  return { text: String(content), conflicts };
}
const withTheirs = ({ text, conflicts }) => conflicts.toReversed().reduce((note, { from, to, theirs }) => note.slice(0, from) + theirs + note.slice(to), text);
const timesIn = (text, sentence) => text.split(sentence).length - 1;
const bases = ({ conflicts }) => conflicts.map(({ base }) => base.replace(/^(?:- \[ \] |- |\d+\. )/, "").trim());

const [BUDGET, DATES, PLACE, HELPERS, SAMPLES, LAMPS] = ["预算还没有定下来。", "周五之前交稿。", "地点在三楼会议室。", "由小林准备投影仪和茶水。", "客户希望先看样品。", "展厅的灯要重新布线。"];
const ANSWER = "财务部明天给出答复。", FIGURES = "先照去年的数目来做。";

const PEOPLE = ["张三", "李四", "小周", "小林"], DAYS = ["周一", "周三", "周五", "月底"], WORK = ["提交报价", "提交合同", "检查接口文档", "写好会议记录"];
const THINGS = ["预算", "投影仪", "样品", "停车位", "门禁卡", "海报", "周报", "钥匙"], BY = ["由财务部", "请行政部", "让供应商", "等客户"], DEEDS = ["明天给出答复", "重新布线", "多备一台", "先看一遍再定", "寄回总部"];
const TALK = {
  unlike: random => `${random.pick(THINGS)}${random.pick(BY)}${random.pick(DEEDS)}。`,
  alike: random => `${random.pick(PEOPLE)}${random.pick(DAYS)}之前${random.pick(WORK)}。`,
  "with commas": random => `${random.pick(THINGS)}${random.pick(BY)}，${random.pick(DEEDS)}，${random.pick(DAYS)}之前。`,
};
function speaker(random, talk) {
  const said = new Set();
  return () => { for (;;) { const sentence = TALK[talk](random); if (!said.has(sentence)) { said.add(sentence); return sentence; } } };
}
function edited(random, base, fresh) {
  let lines = base.map(line => [...line]);
  const steps = {
    append: at => lines[at].push(fresh()),
    rewrite: at => { lines[at] = [fresh()]; },
    shorten: at => lines[at].splice(random.int(0, lines[at].length), 1),
    remove: at => lines.splice(at, 1),
    split: at => { if (lines[at].length > 1) lines.splice(at, 1, lines[at].slice(0, 1), lines[at].slice(1)); },
    join: at => { if (lines[at + 1]) lines.splice(at, 2, [...lines[at], ...lines[at + 1]]); },
    moveLine: at => { const [line] = lines.splice(at, 1); lines.splice(random.int(0, lines.length), 0, line); },
    moveSentence: at => { const to = random.int(0, lines.length - 1); if (to !== at) lines[to].splice(random.bool() ? 0 : lines[to].length, 0, ...lines[at].splice(random.int(0, lines[at].length), 1)); },
  };
  for (let n = random.int(1, 3); n > 0; n -= 1) {
    if (lines.length) steps[random.pick([...Object.keys(steps), "moveSentence", "moveSentence"])](random.int(0, lines.length - 1));
    lines = lines.filter(line => line.length);
  }
  return lines;
}

test("in random notes, every sentence that both members kept stands in the merged note, also when it is merged again", async () => {
  await forAll({
    name: "both kept", trials: 2000, seed: SEED,
    gen: random => {
      const fresh = speaker(random, random.pick(Object.keys(TALK))), base = Array.from({ length: random.int(3, 8) }, () => Array.from({ length: random.int(1, 3) }, fresh));
      return { form: random.pick(Object.keys(FORMS)), base, ours: edited(random, base, fresh), theirs: edited(random, base, fresh) };
    },
    check: ({ form, base, ours, theirs }) => {
      const [before, mine, other] = [base, ours, theirs].map(lines => noteIn(form)(lines.map(line => line.join("")))), once = merge(before, mine, other), again = merge(before, once.text, other), kept = new Set(theirs.flat());
      for (const sentence of ours.flat()) if (kept.has(sentence)) for (const { text } of [once, again]) assert.ok(text.includes(sentence), `${sentence} left the note`);
    },
  });
});

test("every copy of a sentence that a member took out counts, the last copy always stays, and none is left only where both wrote something else in its place", async () => {
  const [first, second, third] = ["## 甲", "## 乙", "## 丙"], page = (...lines) => `# 计划\n\n${lines.filter(Boolean).join("\n\n")}\n`;
  for (const [name, base, ours, theirs, left, cards] of [
    ["each deletes another copy of two", [first, DATES, second, DATES], [first, second, DATES], [first, DATES, second], 1, 1],
    ["each deletes another copy of three", [first, DATES, second, DATES, third, DATES], [first, second, DATES, third, DATES], [first, DATES, second, third, DATES], 1, 0],
    ["one deletes a copy, the other rewrites the other one", [first, DATES, second, DATES], [first, second, DATES], [first, DATES, second, FIGURES], 1, 1],
    ["one deletes a copy and adds words to the line above it, the other does the same with the other copy", [first, PLACE, DATES, second, SAMPLES, DATES], [first, PLACE + ANSWER, second, SAMPLES, DATES], [first, PLACE, DATES, second, SAMPLES + FIGURES], 1, 1],
    ["each writes something else in place of another copy", [first, DATES, second, DATES], [first, ANSWER, second, DATES], [first, DATES, second, FIGURES], 0, 0],
    ["one moves a copy into a line that both changed", [BUDGET, first, DATES, second, DATES], [BUDGET + ANSWER, first, DATES, second, DATES], [FIGURES + DATES, first, second, DATES], 2, 2],
  ]) for (const [mine, other] of [[ours, theirs], [theirs, ours]]) {
    const { text, conflicts } = merge(page(...base), page(...mine), page(...other));
    assert.ok(timesIn(text, DATES) >= left && (left || !text.includes(DATES)), `${name}: ${timesIn(text, DATES)} copies\n${text}`);
    assert.ok(conflicts.length <= cards, `${name}: ${conflicts.length} questions`);
  }
  await forAll({
    name: "copies", trials: 1500, seed: SEED + 1,
    gen: random => {
      const fresh = speaker(random, "unlike"), copy = fresh(), base = Array.from({ length: random.int(3, 6) }, () => ({ words: [fresh(), fresh()] }));
      for (let n = random.int(2, 3); n > 0; n -= 1) base.splice(random.int(0, base.length), 0, { words: [copy], isCopy: true });
      const side = () => {
        const lines = base.map(({ words, isCopy }) => ({ words: [...words], isCopy })), own = lines.filter(line => !line.isCopy);
        if (random.bool(0.8)) lines.splice(lines.indexOf(random.pick(lines.filter(line => line.isCopy))), 1);
        for (let n = random.int(1, 2); n > 0; n -= 1) { const line = random.pick(own); if (random.bool()) line.words.push(fresh()); else line.words.splice(0, 1); }
        return lines.map(({ words }) => words.join("")).filter(Boolean);
      };
      return { form: random.pick(Object.keys(FORMS)), copy, base: base.map(({ words }) => words.join("")), ours: side(), theirs: side() };
    },
    check: ({ form, copy, base, ours, theirs }) => {
      const show = noteIn(form), [before, mine, other] = [base, ours, theirs].map(lines => timesIn(show(lines), copy)), { text } = merge(show(base), show(ours), show(theirs));
      assert.ok(timesIn(text, copy) >= Math.max(1, Math.min(mine, other, mine + other - before)), `${timesIn(text, copy)} copies left of ${before}; ours has ${mine}, theirs ${other}`);
    },
  });
});

test("two members who fill in the same placeholder under different headings meet no question, and both texts are in", () => {
  for (const hold of ["待定", "结论：待补充。", "- [ ] 待定", "无"]) for (const gap of ["\n", "\n\n"]) for (const topics of [["预算", "展厅"], ["预算", "展厅", "样品"]]) {
    const page = lines => `# 会议${topics.map((topic, n) => `\n\n## ${topic}${gap}${lines[n]}`).join("")}\n`, base = topics.map(() => hold);
    const { text, conflicts } = merge(page(base), page(base.with(0, ANSWER)), page(base.with(1, FIGURES)));
    assert.deepEqual([text, conflicts.length], [page(base.with(0, ANSWER).with(1, FIGURES)), 0], hold);
  }
});

for (const form of Object.keys(FORMS)) test(`what one member moved past lines that nobody changed, into a line that both changed, stays in the note: ${form}`, () => {
  const note = noteIn(form), rest = [HELPERS, SAMPLES], block = [PLACE, LAMPS];
  for (const [name, base, own, theirs, left] of [
    ["a sentence, into the rewritten line", [BUDGET, ...rest, DATES + PLACE, LAMPS], ANSWER, [FIGURES + DATES, ...rest, PLACE, LAMPS], [DATES + PLACE]],
    ["a sentence, in place of the line", [BUDGET, ...rest, DATES + PLACE, LAMPS], BUDGET + ANSWER, [DATES, ...rest, PLACE, LAMPS], [DATES + PLACE]],
    ["a line", [BUDGET, ...rest, DATES, LAMPS], ANSWER, [FIGURES + DATES, ...rest, LAMPS], [DATES]],
    ["two lines", [BUDGET, ...rest, ...block, DATES], ANSWER, [FIGURES + block.join(""), ...rest, DATES], block],
  ]) for (const turn of [list => list, list => list.toReversed()]) {
    const show = lines => note(turn(lines)), [before, mine, other] = [base, base.with(0, own), theirs].map(show), result = merge(before, mine, other), back = merge(before, other, mine);
    assert.equal(result.text, mine, name);
    assert.deepEqual(bases(result).flatMap(text => text.split(/\n+(?:- \[ \] |- |\d+\. )?/)).sort(), [BUDGET, ...left].sort(), `${name}: the records name the disputed line and what was taken out, nothing else`);
    assert.equal(withTheirs(result).replace(/^\d+/gm, "1"), other.replace(/^\d+/gm, "1"), `${name}: all of theirs gives the other member's note`);
    assert.deepEqual([back.text, back.conflicts.length], [other, 1], `${name}: the one who moved it keeps it where he put it`);
  }
});

for (const [name, first, own, moved, left] of [
  ["two people check the same document", "张三月底之前检查接口文档。", "他周三先发一份草稿。", "小周月底之前检查接口文档。", "小周周五之前提交测试报告。"],
  ["English", "Anna checks the test report before tomorrow.", " Anna books the room before the end of May.", "Carla checks the test report before tomorrow.", " Carla sends the contract before the end of May."],
  ["one sentence with commas", "预算等客户多备一台", "，预算让供应商先看一遍再定", "投影仪等客户多备一台", "，投影仪让供应商重新布线"],
]) test(`a sentence that both members kept stays in the note where it resembles the line that one of them removed: ${name}`, () => {
  const plain = part => part.replace(/^，/, "").trim(), last = "小林周五之前提交报价。";
  for (const form of Object.keys(FORMS)) for (const between of [[], ["王五周一之前检查发布说明。"]]) {
    const note = noteIn(form), { text, conflicts } = merge(note([first, ...between, moved + left, last]), note([first + own, ...between, moved + left, last]), note([moved, ...between, plain(left), last]));
    for (const sentence of [own, moved, left, last].map(plain)) assert.ok(text.includes(sentence), `${form}: ${sentence} left the note:\n${text}\n${JSON.stringify(conflicts)}`);
  }
});

test("a sentence that changed on its way into a disputed line stays in the note, near and far", () => {
  const [bare, place] = [DATES, PLACE].map(sentence => sentence.slice(0, -1));
  for (const form of Object.keys(FORMS)) for (const between of [[], [HELPERS], [HELPERS, SAMPLES]]) for (const [name, line, now, left] of [
    ["reworded", DATES + PLACE, `${FIGURES}周五中午之前交稿。`, PLACE],
    ["joined without a full stop", DATES + PLACE, `${FIGURES.slice(0, -1)} ${DATES}`, PLACE],
    ["put in brackets", DATES + PLACE, `${FIGURES.slice(0, -1)}（${bare}）。`, PLACE],
    ["cut off in the middle of a line without a full stop", `${bare} ${place}`, bare, place],
    ["a short item joined to another", "合同", "报价、合同", ""],
  ]) {
    const note = noteIn(form), lines = list => note([...list, LAMPS].filter(Boolean)), first = name.startsWith("a short") ? "报价" : BUDGET;
    const { text, conflicts } = merge(lines([first, ...between, line]), lines([`${first}（加急）`, ...between, line]), lines([now, ...between, left]));
    assert.ok(text.includes(name.startsWith("a short") ? "合同" : bare), `${form}, ${between.length} lines between, ${name}:\n${text}\n${JSON.stringify(conflicts)}`);
  }
  for (const form of Object.keys(FORMS)) {
    const note = noteIn(form), { text } = merge(note([BUDGET, `${bare}，${place}，茶水由小林准备。`, LAMPS]), note([ANSWER, `${bare}，${place}，茶水由小林准备。`, LAMPS]), note([`先照去年的数目来做，${bare}，再等答复。`, `${place}，茶水由小林准备。`, LAMPS]));
    assert.ok(text.includes(bare), `${form}: one part of a longer sentence, into the next line:\n${text}`);
  }
});

test("beside such a sentence, what one member alone changed or deleted reaches the note, and only the line that lost the sentence goes back", () => {
  const [draft, offer, contract] = ["写出方案的初稿。", "找两家供应商要报价。", "和法务签好合同。"], changed = "找三家供应商要报价，下周二前。";
  for (const form of ["items", "tasks", "lines", "paragraphs"]) for (const between of [[], [HELPERS]]) {
    const note = noteIn(form), base = [BUDGET, ...between, draft, offer, DATES + PLACE, contract, SAMPLES, LAMPS], ours = base.with(0, ANSWER);
    const theirs = [FIGURES + DATES, ...between, "方案的初稿由小林来写。", changed, PLACE, SAMPLES, LAMPS], { text, conflicts } = merge(note(base), note(ours), note(theirs));
    assert.equal(text, note([ANSWER, ...between, "方案的初稿由小林来写。", changed, DATES + PLACE, SAMPLES, LAMPS]), form);
    assert.equal(conflicts.length, 2, form);
  }
});

test("a line that goes back brings the heading or parent item along that the other member deleted, and stands under the new name of a heading that he renamed", () => {
  const top = "## 甲", own = "## 乙", rest = [HELPERS, SAMPLES], page = (...blocks) => `${blocks.join("\n\n")}\n`, list = (...lines) => `${lines.join("\n")}\n`;
  for (const [name, show, before, after, moved] of [
    ["section deleted", page, [top], [own, DATES + PLACE, "## 丙", LAMPS], ["## 丙", LAMPS]],
    ["section renamed", page, [top], [own, DATES + PLACE], ["## 时间安排", PLACE]],
    ["parent deleted", list, [], [`- ${LAMPS}`, `    - ${DATES}${PLACE}`, "- 茶水"], ["- 茶水"]],
  ]) {
    const mark = show === list ? "- " : "", between = rest.map(line => mark + line), note = (first, last) => show(...before, mark + first, ...between, ...last);
    const [base, ours, theirs] = [note(BUDGET, after), note(BUDGET + ANSWER, after), note(FIGURES + DATES, moved)], result = merge(base, ours, theirs);
    assert.deepEqual([result.text, result.conflicts.length, withTheirs(result)], [name === "section renamed" ? ours.replace(own, moved[0]) : ours, 2, theirs], name);
  }
});

test("a sentence, or a part of one, that a member moved within a paragraph that both changed stays in the note", () => {
  const [bare, place, tea] = ["周五之前交稿", "地点在三楼会议室", "茶水由小林准备"];
  for (const [before, moved] of [[`${BUDGET}${DATES}${PLACE}`, `${PLACE}${BUDGET}${DATES}`], [`${BUDGET}${DATES}${place}，${tea}。`, `${tea}。${BUDGET}${DATES}${place}。`], [`${bare}，${place}。${BUDGET}`, `${place}。${BUDGET}${bare}。`]]) {
    for (const form of Object.keys(FORMS)) for (const own of [`${ANSWER}${before}`, `${before}${ANSWER}`]) {
      const note = noteIn(form), { text } = merge(note([before, LAMPS]), note([own, LAMPS]), note([moved, LAMPS]));
      for (const part of [BUDGET.slice(0, -1), bare, place, ...(before.includes(tea) ? [tea] : [])]) assert.ok(text.includes(part), `${form}: ${part} left the note:\n${text}`);
    }
  }
});

test("what one member alone rewrote reaches the note where the disputed line held the same words all along, or shares only a few words with it", () => {
  for (const form of Object.keys(FORMS)) for (const between of [[], [HELPERS]]) for (const [first, own, other, line, rewritten] of [
    ["张三周五之前提交报价。", "张三周五之前写好会议记录。", "张三周五之前提交报价，先发草稿。", "李四周一之前提交报价。", "李四周一之前检查合同。"],
    [BUDGET, ANSWER, "周五开始收尾。", "周五开会讨论。", "改到下周再说。"],
  ]) {
    const note = noteIn(form), { text, conflicts } = merge(note([first, ...between, line, LAMPS]), note([own, ...between, line, LAMPS]), note([other, ...between, rewritten, LAMPS]));
    assert.deepEqual([text, bases({ conflicts })], [note([own, ...between, rewritten, LAMPS]), [first]], form);
  }
  for (const form of Object.keys(FORMS)) {
    const note = noteIn(form), plan = "方案由小林整理，再交给客户确认，写进会议记录以后，放到共享文件夹。", later = "方案下周再说。", { text } = merge(note([BUDGET, HELPERS, plan]), note([ANSWER, HELPERS, plan]), note(["数目算好以后，再交给客户确认。", HELPERS, later]));
    assert.equal(text, note([ANSWER, HELPERS, later]), `${form}: a few words of a long sentence, past a line that nobody changed`);
  }
});

test("a date or a person that one member alone changed in a task reaches the note, also where the task that both changed takes over the old one", () => {
  const say = { "without commas": (who, day, what) => `${who}${day}之前${what}`, "with commas": (who, day, what) => `${what}，由${who}负责，${day}之前`, English: (who, day, what) => `${who} does ${what}, before ${day}` };
  for (const form of ["items", "tasks", "lines"]) for (const between of [[], [HELPERS]]) for (const [name, words] of Object.entries(say)) for (const [first, second, later, taken] of [
    [["张三", "周一"], ["李四", "下周三"], ["李四", "下周五"], ["张三", "下周三"]],
    [["张三", "周一"], ["李四", "十二月初"], ["李四", "下周三"], ["张三", "十二月初"]],
    [["张三", "本月底"], ["李四", "本月底"], ["王五", "本月底"], ["李四", "本月底"]],
  ]) {
    const note = noteIn(form), show = (one, other) => note([words(...one, "提交新的报价"), ...between, words(...other, "整理客户名单"), LAMPS]), mine = [first[0], "周二"];
    const { text, conflicts } = merge(show(first, second), show(mine, second), show(taken, later));
    assert.deepEqual([text, conflicts.length], [show(mine, later), 1], `${form}, ${between.length} lines between, ${name}, ${later}`);
  }
});

test("a date, a person or an amount that one member alone changed in a table row or a numbered item reaches the note, also where the row that both changed now reads like the old one", () => {
  const row = (what, who, day, sum) => `| ${what} | ${who} | ${day} | ${sum} |`, item = (what, who, day, sum) => `1. ${what}（${who}，${day}，${sum}）`;
  for (const [say, head] of [[row, ["| 事项 | 谁 | 日期 | 预算 |", "| --- | --- | --- | --- |"]], [item, []]]) for (const later of [["李四", "下周五", "3000元"], ["王五", "下周三", "3000元"], ["李四", "下周三", "4500元"]]) for (const eol of ["\n", "\r\n"]) {
    const show = (first, third) => ["# 计划", "", ...head, say("提交报价", ...first), say("预订会场", "小周", "明天", "80份"), say("整理名单", ...third), ""].join(eol).replace(/^1\.(?=.*(预订|整理))/gm, (_, what) => (what === "预订" ? "2." : "3."));
    const { text, conflicts } = merge(show(["张三", "下周三", "3000元"], ["李四", "下周三", "3000元"]), show(["小林", "下周三", "3000元"], ["李四", "下周三", "3000元"]), show(["李四", "下周三", "3000元"], later));
    assert.deepEqual([text, conflicts.length], [show(["小林", "下周三", "3000元"], later), 1], `${head.length ? "table" : "numbered items"}, ${later}`);
  }
});

test("a part of a sentence that a member moved into a line that both changed stays in the note, also when he adds words elsewhere in the line that it left", () => {
  const [part, place] = [HELPERS, PLACE].map(sentence => sentence.slice(0, -1));
  for (const form of Object.keys(FORMS)) for (const between of [[], [SAMPLES]]) {
    const note = noteIn(form), line = `${part}，${place}。`, { text } = merge(note([BUDGET, ...between, line]), note([BUDGET + ANSWER, ...between, line]), note([`${FIGURES.slice(0, -1)}，${part}。`, ...between, `${place}旁边。`]));
    assert.ok(text.includes(part), `${form}, ${between.length} lines between:\n${text}`);
  }
});

test("in code and in files of whole lines a moved line stays, but words that only occur in both places bring nothing back", () => {
  const style = (...rules) => `${rules.join("\n")}\n`, [red, green, black, blue] = ["red", "green", "black", "blue"].map((color, n) => `${n < 3 ? "a" : "b"} { color: ${color}; }`), rest = ["p { margin: 0; }", "td { padding: 0; }"];
  const moved = merge(style(red, ...rest, blue), style(green, ...rest, blue), style(black, blue, ...rest), "Styles/look.css");
  assert.deepEqual([moved.text, moved.conflicts.length], [style(green, ...rest, blue), 2]);
  const script = (first, last) => `${first}\nrun();\n${last}\n`, box = "const box = this.app.vault.adapter;";
  const code = [script("const a = 1;", box), script("const a = 2;", box), script("const path = this.app.vault.adapter.path;", "const box = null;")];
  const fenced = code.map((text, n) => `# 说明\n\n${[BUDGET, ANSWER, "按下面的命令重新安装插件。"][n]}\n\n${HELPERS}\n\n\`\`\`js\n${text}\`\`\`\n`);
  for (const [path, versions] of [["Scripts/run.js", code], ["Notes/a.md", fenced]]) {
    const { text } = merge(...versions, path);
    assert.ok(text.includes("const box = null;") && text.includes("const a = 2;"), text);
  }
});
