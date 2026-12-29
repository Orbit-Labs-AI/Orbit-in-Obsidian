import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import type { FindingCode } from "../../../src/contracts/component.ts";
import { doing, kindsFor, linesOf } from "../../../src/shared/block/read.ts";
import { repaired, write } from "../../../src/shared/block/write.ts";
import { acts, kinds, read, see, wrong } from "./bench.ts";

const checks = { tags: ["component.check"] };
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const written = (source: string): string => { const got = read(source), does = got.kind && doing(got.kind, got.values); return write(got, does ? acts[does]! : null); };

const meant: readonly (readonly [slip: string, usual: string])[] = [
  ["tasks：本周\n项目：候鸟手册\n截止日期：本周", "tasks: 本周\nproject: 候鸟手册\ndue: this week"],
  ["Tasks:x\ndue:today", "tasks: x\ndue: today"],
  ["任务: x\n负责人: 我\n笔记: 本页", "tasks: x\nassignee: me\nnote: this note"],
  ["tasks: 第三章: 鸻鹬类", 'tasks: "第三章: 鸻鹬类"'],
  ["tasks\nproject: [[手册/候鸟手册|手册]]", "tasks:\nproject: 候鸟手册"],
  ["tasks: x\ntags: #正文, #初稿", "tasks: x\ntags: 正文, 初稿"],
  ["tasks: x\nassignee: @沈以宁、@林澈", "tasks: x\nassignee: 沈以宁, 林澈"],
  ["tasks: x\nstatus:\n  - todo  # soon\n  - In progress", "tasks: x\nstatus: todo, in-progress"],
  ["tasks:\n- due: today\n- status: todo", "tasks:\ndue: today\nstatus: todo"],
  ["tasks: x\nstatus: [todo, 进行中,]", "tasks: x\nstatus: todo, in-progress"],
  ["type: tasks\ntitle: x\nstatus: todo\ndeadline: <= 2027-01-09\nGroup-By: Status\nsort: -due\nmax: 5", "tasks: x\nstatus: todo\ndue: until 2027-01-09\ngroup: status\norder: due desc\nlimit: 5"],
  ["tasks: x\nproject: 除了 环志数据库\nblocked: 是", "tasks: x\nproject: not 环志数据库\nblocked: yes"],
  ["tasks: x\nproject: 无\ndone: 全部", "tasks: x\nproject: none\ndone: all"],
  ['tasks: "引号"\nsearch: "a: b"', 'tasks: 引号\nsearch: "a: b"'],
  ['tasks: x\ntags: ["a, b", c]', 'tasks: x\ntags: ["a, b", c]'],
  ['tasks: x\ntags: ["C # 语言", "a\\", b"]  # 两种', 'tasks: x\ntags: ["C # 语言", "a\\", b"]'],
  ["tasks: x\nproject: don't # 说明\ntags: 0x1f", 'tasks: x\nproject: don\'t\ntags: "0x1f"'],
  ["# what we do\ntasks: x\n\n   due: 2027/1/9   # soon", "tasks: x\ndue: 2027-01-09"],
  ["tasks: x\n\tsearch: a\tb", 'tasks: x\nsearch: "a\tb"'],
  ["chart: x\ny: 黑腹滨鹬, 大滨鹬\nx: 月份\ntype: 折线图\nsource: 上面的表", "chart: x\nshow: 黑腹滨鹬, 大滨鹬\nby: 月份\nas: lines\nfrom: table above"],
  ["chart: x\nfrom: ^counts", 'chart: x\nfrom: "[[#^counts]]"'],
  ["numbers: x\nshow: sum(数量), 平均数量, max 数量, 几种物种, 行数", "numbers: x\nshow: sum of 数量, average of 数量, highest 数量, different 物种, rows"],
  ["button: 新任务\naction: task.create\ndeadline: 明天\nname: 打样", "button: 新任务\ndoes: task.create\ndue: tomorrow\ntitle: 打样"],
  ["form: 记一次\n地点: 东滩\n观察者: me", "form: 记一次\n地点: 东滩\n观察者: me"],
];
test("what can only mean one thing is understood, and has one usual way to be written", checks, () => {
  for (const [slip, usual] of meant) {
    const got = read(slip), again = read(usual);
    assert.deepEqual([wrong(got), written(slip)], [[], usual], slip);
    assert.deepEqual([again.findings, written(usual)], [[], usual], usual);
    assert.deepEqual(plain([again.kind?.name, again.title, again.values, again.inputs]), plain([got.kind?.name, got.title, got.values, got.inputs]), slip);
  }
});

const mistakes: readonly (readonly [source: string, line: number, code: FindingCode, zh: RegExp, repaired: string | null])[] = [
  ["", 1, "nothing", /第一行写明这是什么：tasks（任务）/, null],
  ["taks: x\ndue: today", 1, "kind", /没有叫“taks”的块，是 tasks 吗/, "tasks: x\ndue: today"],
  ["due: today\nassignee: me", 1, "kind", /缺了第一行/, "tasks:\ndue: today\nassignee: me"],
  ["due: today\ntasks: x", 1, "kind", /写在第一行/, "tasks: x\ndue: today"],
  ["weather: rain", 1, "kind", /没有叫“weather”的块。第一行可以是：tasks、/, null],
  ["tasks: x\nprojct: 候鸟手册", 2, "name", /没有“projct”，是 project 吗/, "tasks: x\nproject: 候鸟手册"],
  ["tasks: x\nweather: rain", 2, "name", /没有“weather”。可以写：project（项目）/, null],
  ["tasks: x\nstatus: todo, doen", 2, "value", /没有“doen”/, "tasks: x\nstatus: todo, done"],
  ["tasks: x\nstatus: 未完成", 2, "value", /不写 `status`/, "tasks: x"],
  ["tasks: x\nstatus: [todo, done", 2, "value", /括号或引号没有写完/, null],
  ["tasks: x\ndue: today\ndue: this week", 3, "twice", /第 2 行已经写了 due/, null],
  ["tasks: x\ndue: 9/1/2027", 2, "value", /不是有效的日期/, null],
  ["tasks: x\ndue: 2027-02-30", 2, "value", /不是有效的日期/, null],
  ["tasks: x\ndue:", 2, "value", /还没有写内容。可以写：一天或一段时间/, "tasks: x"],
  ["tasks: x\nlimit: 500", 2, "value", /1 到 50 的整数/, null],
  ["tasks: x\nproject: a, not b", 2, "value", /只写一次，放在所有项的最前面/, null],
  ["tasks: x\n\n涨潮时它们都挤在堤边。", 3, "line", /漏了结尾/, null],
  ["tasks: x\nfilter:\n  status: todo\n  due: today\nsearch: a", 2, "nested", /块里不分层/, "tasks: x\nstatus: todo\ndue: today\nsearch: a"],
  ["tasks: x\nstatus: todo\ndone: all", 3, "together", /已经写明/, "tasks: x\nstatus: todo"],
  ['{"tasks": "x"}', 1, "nested", /块不用 JSON/, null],
  ["button: x", 1, "needed", /还缺一行 `does/, null],
  ["button:\ndoes: task.create\ntitle: y", 1, "needed", /要有名字/, null],
  ["button: x\ndoes: task.creat\ntitle: y", 2, "operation", /不能写“task.creat”/, "button: x\ndoes: task.create\ntitle: y"],
  ["button: x\ndoes: component.add-row\n日期: 2026-12-29", 2, "operation", /没有写是哪一张/, null],
  ["button: x\ndoes: task.create", 2, "needed", /还需要 `title: …`（标题）/, null],
  ["button: x\ndoes: task.create\ntitle: y\ndue: this week", 4, "value", /这里写某一天/, null],
  ["button: x\ndoes: task.create\ntitle: y\nparent: T-1", 4, "name", /没有“parent”/, null],
  ["form: x\ndoes: task.create\nask: due", 3, "needed", /还需要 title（标题）/, "form: x\ndoes: task.create\nask: title, due"],
  ["form: x\ndoes: task.create\nask: titel, due", 3, "name", /没有“titel”这一项，是 title 吗/, "form: x\ndoes: task.create\nask: title, due"],
  ["form: x\ndoes: task.create\ntitle: y", 1, "together", /表单没有要问的/, null],
  ["form: x\ninto: table above\ndoes: task.create\nask: title", 2, "together", /只写一个/, null],
  ["form: x\n日期: 2026-12-29\nask: 日期", 2, "together", /已经填好/, null],
  ["form: x\n日期: a\n数量: 1\n数目: 2", 1, "together", /表单没有要问的/, null],
  ["numbers: x\nshow: 数量", 2, "value", /不是有效的数值/, "numbers: x\nshow: sum of 数量"],
  ["numbers: x\nshow:", 2, "value", /还没有写内容/, null],
  ["numbers: x\nshow: rows, days to 2027-01-29\ngoal: 3", 3, "together", /目标只能配一个数/, null],
  ["numbers: x\nshow: sum of 数", 2, "unknown-here", /没有叫“数”的列，是“数量（只）”吗/, "numbers: x\nshow: sum of 数量（只）"],
  ["decision: x\nid: ../../secret", 2, "value", /不是有效的编号/, null],
  [`tasks: x\n${"a: b\n".repeat(70)}`, 61, "size", /最多 60 行/, null],
  [`tasks: ${"x".repeat(9_000)}`, 1, "size", /最多 8192 个/, null],
];
test("every mistake is said once, at its line, in both languages, with a way out where one is near", checks, () => {
  for (const [source, line, code, zh, result] of mistakes) {
    const found = wrong(see(source)), [one] = found;
    assert.deepEqual(found.map(one => [one.line, one.code]), [[line, code]], source);
    assert.match(one!.says.zh, zh);
    assert.ok(one!.says.en.length > 10 && !/\p{Script=Han}/u.test(one!.says.en.replace(/[“`][^”`]*[”`]/gu, "")), one!.says.en);
    assert.equal(one!.repair ? repaired(source, [one!.repair]) : null, result, source);
    if (result !== null && code !== "needed") assert.deepEqual(wrong(read(result)), [], result);
  }
});

test("all mistakes are told at once, also those that need the workspace", checks, () => {
  const { findings, bound, table } = see("tasks: x\nprojct: a\nstatus: doen\nproject: 候鸟手冊\ndue: soon\nassignee: 沈以寧");
  assert.deepEqual(findings.map(one => [one.line, one.code]), [[2, "name"], [3, "value"], [4, "unknown-here"], [5, "value"], [6, "unknown-here"]]);
  assert.deepEqual([bound, table], [null, null]);
  assert.deepEqual(wrong(see("chart: x\nfrom: nowhere\nshow: 数")).map(one => one.line), [2], "columns are not judged by a table that wasn't meant");
});

test("a mistake in a line of mere look leaves the block standing without it, and any other stops it", checks, () => {
  const levels = (source: string) => { const got = see(source); return [got.findings.map(one => [one.line, one.level]), Object.keys(got.values), got.table !== null]; };
  assert.deepEqual(levels("chart: x\nas: pie\nby: 日期"), [[[2, "skipped"]], ["by"], true]);
  assert.deepEqual(levels("chart: x\nas: bars\nas: lines"), [[[3, "skipped"]], ["as"], true]);
  assert.deepEqual(levels("chart: x\nas:\nscale: at least 3"), [[[2, "skipped"], [3, "skipped"]], [], true]);
  assert.deepEqual(levels("chart: x\nas: pie\nin: soon")[0], [[2, "skipped"], [3, "wrong"]]);
});

test("half a line is never judged, a finished one at once", checks, () => {
  const whole = "tasks: 本周\nproject: not 环志数据库\nstatus:\n  - todo\ndue: until 2027-01-09";
  for (let i = 0; i <= whole.length; i++) assert.deepEqual(wrong(read(whole.slice(0, i), { growing: true })), [], whole.slice(0, i));
  assert.deepEqual(wrong(read("tasks: x\nprojct: 候鸟", { growing: true })), []);
  assert.deepEqual(wrong(read("tasks: x\nprojct: 候鸟手册\n", { growing: true })).map(one => one.line), [2]);
  assert.equal(read("tasks: x\ndue: today\nstat", { growing: true }).complete, 2);
});

test("alone, nothing that is offered, listed or proposed speaks of colleagues", { tags: ["component.check", "component.kinds"] }, () => {
  const alone = { workspace: "alone" } as const, says = (source: string) => wrong(read(source, alone)).map(one => [one.code, one.says.zh]);
  assert.deepEqual(kindsFor(kinds, "alone").map(one => one.name).includes("messages"), false);
  assert.deepEqual(says("messages: x"), [["alone", "“messages”用在几个人一起的空间。这里只有你和你的 Agent。"]]);
  for (const source of ["", "weather: x", "mesages: x", "to: x"]) assert.doesNotMatch(JSON.stringify(says(source)), /messages/, source);
  assert.deepEqual(says("button: x\ndoes: task.create\ntitle: y\nassignee: 沈以宁").map(([code]) => code), ["alone"]);
  assert.doesNotMatch(JSON.stringify(says("button: x\ndoes: task.create\ntitle: y\nweather: rain")), /assignee|负责人/);
  const solo = { ...kinds[0]!, linesAlone: { due: kinds[0]!.lines["due"]! } };
  assert.deepEqual([Object.keys(linesOf(solo, "alone")), Object.keys(linesOf(solo, "team")).length], [["due"], 12]);
});

test("names of the language reach nothing behind it", checks, () => {
  for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    assert.deepEqual(wrong(read(`tasks: x\n${name}: y`)).map(one => one.code), ["name"], name);
    assert.deepEqual(wrong(read(`button: x\ndoes: ${name}`)).map(one => one.code), ["operation"], name);
    assert.deepEqual([read(`${name}: x`).kind, ({} as Record<string, unknown>)["y"]], [null, undefined]);
    assert.deepEqual(wrong(see(`form: x\n${name}: y`)).map(one => one.code), ["unknown-here"], name);
  }
});

test("what can't be seen can't be written, and pictures and scripts that need a joiner can", checks, () => {
  for (const hidden of ["\u202e", "\u200b", "\u200d", "\u2066", "\u0007", "\u{e0041}", "\ufeff"]) {
    for (const source of [`tasks: 看${hidden}照片`, `tasks: x\nsearch: a${hidden}b`, `tasks: x\nproject: a${hidden}b`]) assert.equal(wrong(read(source)).length, 1, JSON.stringify(source));
  }
  for (const shown of ["👩‍🔬 新记录 ❤️", "🏳️‍🌈", "❤️‍🔥", "👩🏽‍🔬", "क्‍ष"]) assert.deepEqual(read(`tasks: ${shown}\nsearch: ${shown}`).findings, [], shown);
});

test("everything ends quickly, however long, deep or strange", checks, () => {
  const strange = [
    "9".repeat(200_000), `tasks: x\n${"a: b\n".repeat(100_000)}`, `tasks: x\nproject: ${"[".repeat(8_000)}`, `tasks: x\nproject: ${'"'.repeat(8_001)}`, `tasks: x\nproject: ${"a,".repeat(4_000)}`,
    `tasks: x\ndue: ${" ".repeat(8_000)}x`, `tasks: x\ndue: ${"until ".repeat(1_300)}`, `numbers: x\nshow: ${"sum of ".repeat(1_100)}`, `numbers: x\nshow: ${"(".repeat(8_000)}`, `numbers: x\nshow: days to ${"1".repeat(8_000)}`,
    `${" ".repeat(8_000)}:`, `${"a ".repeat(4_000)}: x`, `tasks: x\n${"- ".repeat(4_000)}`, "{".repeat(8_000), `chart: x\nfrom: ${"[[".repeat(4_000)}`, `tasks: ${"\\".repeat(8_000)}"`, "\u0000".repeat(8_000), `tasks: x\norder: ${"- ".repeat(4_000)}desc`,
  ];
  for (const source of strange) for (const growing of [false, true]) {
    const start = performance.now();
    read(source, { growing });
    assert.ok(performance.now() - start < 250, `${JSON.stringify(source.slice(0, 40))} took ${(performance.now() - start).toFixed(1)} ms`);
  }
});

test("20,000 random blocks are read to the end, and every remark points into its block", checks, () => {
  const bits = ["tasks", "chart", "form", "button", "due", "项目", "does", "show", "as", ": ", "：", ":", "\n", "\n  ", "- ", "[", "]", '"', "'", ",", "、", "not ", "#", "@", "this week", "本周", "none", "task.create", "sum of ", "|", "\\", "2027-01-09", "[[", "]]", "\t", "\r\n", "{", "}", "👩‍🔬"];
  let seed = 7;
  const chance = (n: number): number => (seed = seed * 16_807 % 2_147_483_647) % n;
  for (let round = 0; round < 20_000; round++) {
    const source = Array.from({ length: 1 + chance(24) }, () => bits[chance(bits.length)]).join(""), lines = source.split(/\r\n?|\n/), found = round % 3 ? see(source).findings : read(source, { growing: true }).findings;
    for (const { line, from, to } of found) assert.ok(line >= 1 && line <= lines.length && from >= 0 && from <= to && to <= lines[line - 1]!.length, JSON.stringify([source, line, from, to]));
  }
});

test("a note with many blocks costs nothing one could feel: 2,000 blocks of ten lines are read within a second", checks, () => {
  const source = "tasks: 本周要交的\nproject: 候鸟手册, 环志数据库\nassignee: me\nstatus: todo, in-progress\ndue: next 7 days\ntags: 正文\nblocked: no\nlimit: 20\ngroup: status\norder: due, priority desc", start = performance.now();
  for (let i = 0; i < 2_000; i++) assert.equal(read(source).findings.length, 0);
  assert.ok(performance.now() - start < 1_000, `${((performance.now() - start) / 2_000).toFixed(3)} ms for each`);
});
