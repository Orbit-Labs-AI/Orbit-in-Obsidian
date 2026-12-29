import assert from "node:assert/strict";
import { test } from "node:test";
import type { ListPart, Shown } from "../../../src/contracts/component.ts";
import { still } from "../../../src/shared/block/still.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { here } from "./bench.ts";

const frozen = { tags: ["component.frozen"] };
const list = (rows: ListPart["groups"][number]["rows"], more: Partial<ListPart> = {}): ListPart => ({ part: "list", head: "任务", facts: ["截止日期"], statusSaid: false, groups: [{ name: null, count: rows.length, rows }], ...more });
const shown = (parts: Shown["parts"], more: Partial<Shown> = {}): Shown => ({ title: "本周", says: "两项任务", parts, ...more });
const row = (text: string, level = 0) => ({ id: "T-1", text, level, state: "open" as const, status: "进行中", facts: [{ text: { now: "明天", paper: "2026 年 12 月 30 日" } }] });

test("a list is a table with the state of each item, the days written out, and the day on which it was so", frozen, () => {
  const parts = [list([{ ...row("候鸟手册"), context: true }, row("校对第三章", 1)], { more: { count: 3, act: { does: "detail.open", with: {} } } })];
  assert.equal(still(shown(parts, { alive: true, notes: [{ now: "我的", paper: "林澈的" }] }), here()), [
    "**本周**", "| 任务 | 状态 | 截止日期 |\n| --- | --- | --- |\n| 候鸟手册 |  |  |\n| ↳ 校对第三章 | 进行中 | 2026 年 12 月 30 日 |", "还有 3 项", "*林澈的。2026-12-29 的状态。*",
  ].join("\n\n"));
  assert.equal(still(shown([], { empty: "没有符合的任务。" }), here()), "**本周**\n\n没有符合的任务。");
});

test("a chart is its sentence and its values, a vote its question and state, and a control is nothing", frozen, () => {
  const across = Array.from({ length: 62 }, (_, i) => `第 ${i} 周`), chart = still({ title: "", says: "从 14 到 60", parts: [{ part: "chart", as: "bars", unit: "只", across, series: [{ name: "数量", values: [14, null, 60] }] }] }, here());
  assert.match(chart, /^从 14 到 60\n\n\|  \| 数量（只） \|\n\| --- \| ---: \|\n\| 第 0 周 \| 14 \|\n\| 第 1 周 \| – \|/);
  assert.match(chart, /另有 2 行$/);
  const act = { does: "x.y", with: {} }, option = { id: "a", votes: 2, mine: false, won: true };
  assert.equal(still({ title: "", says: "", parts: [{ part: "vote", question: "印多少？", votes: true, options: [{ ...option, text: "800 册" }], state: { id: "decided", text: "已决定" }, facts: ["3 人投了票"], open: { act, label: "", first: false } }] }, here()),
    "**印多少？**\n\n| 选项 | 票数 |\n| --- | ---: |\n| 800 册（选中） | 2 |\n\n状态：**已决定**\n\n*3 人投了票。*");
  assert.equal(still(shown([{ part: "button", label: "记一次", act, says: "加一行" }, { part: "form", fields: [], label: "加一行", act, says: "加一行" }]), here()), "");
  assert.equal(still({ title: "", says: "", parts: [{ part: "outline", items: [{ id: "1", text: "1. 方法", level: 0, line: 1 }, { id: "2", text: "样线", level: 1, line: 2 }] }, { part: "numbers", items: [{ label: "行数", value: "12", means: "", goal: { says: "目标 20", share: 0.6, met: false } }] }] }, here({ language: "en" })),
    "- 1\\. 方法\n  - 样线\n\n- 行数: **12** (目标 20)");
});

test("text of others stays text: the parser of notes finds the same words and nothing that acts", frozen, () => {
  const hostile = [
    '<img src=x onerror=alert(1)>', '"><script>alert(1)</script>', "```\n\n# 假标题\n\n[点我](javascript:alert(1))", "a | b \\| c", "](obsidian://orbit?does=task.delete)", "**粗** _斜_ ~~划~~ ==亮== [[别的笔记]] ![[秘密]] #标签", "{{title}} <% tp.system.prompt() %>",
    "%% 藏起来 %%", "https://example.org/x_y_z www.example.org a@example.org mailto:b@example.org", "&lt;b&gt; &amp; &#35;", "- [x] 假的勾", "1. 第一", "> 引用", "$x^2$ ^block-id", "snake_case 50% C# a=b", "[^1]: 脚注", "\\",
  ];
  for (const text of hostile) for (const parts of [[list([row(text)])], [{ part: "outline" as const, items: [{ id: "1", text, level: 0, line: 1 }] }]]) {
    const tree = parse(still({ title: text, says: "", parts }, here())), all = [...tree.blocks()], plain = text.replace(/\s+/g, " ").trim();
    assert.deepEqual(all.filter(one => !["paragraph", "table", "row", "cell", "list", "item"].includes(one.kind)).map(one => one.kind), [], text);
    const marks = all.flatMap(one => tree.inline(one)).filter(one => !(one.kind === "emphasis" && one.style === "bold"));
    assert.deepEqual(marks.map(one => one.kind), [], `${text}\n${tree.text}`);
    const words = all.map(one => tree.plainText(one).trim());
    assert.equal(words.filter(one => one === plain).length >= 2, true, `${plain}\n${JSON.stringify(words)}`);
    assert.deepEqual([all.flatMap(one => tree.marks(one)), tree.issues, all.some(one => one.kind === "item" && one.checkbox !== null)], [[], [], false], text);
  }
});
