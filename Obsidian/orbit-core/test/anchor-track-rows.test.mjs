import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createRng } from "./helpers/model-check.mjs";
import { templateHistory } from "./helpers/template-notes.mjs";

const require = createRequire(import.meta.url);
const { createTracker, trackAnchor } = require("../collab/anchor-track.js");

const lines = (...rows) => rows.join("\n") + "\n";
const nth = (text, needle, n) => { let at = -1; for (let i = 0; i <= n; i++) at = text.indexOf(needle, at + 1); assert.ok(at >= 0, needle); return at; };
const copyNumber = (text, needle, from) => text.slice(0, from).split(needle).length;

function follow(before, needle, n, later, options = {}) {
  const from = nth(before, needle, n), result = trackAnchor({ base: { id: "v0", text: before, from, to: from + needle.length }, versions: later.map((text, i) => ({ id: "v" + (i + 1), text })), ...options });
  const now = later.at(-1);
  return result.from === null ? result.reason : now.slice(result.from, result.to) + " #" + copyNumber(now, now.slice(result.from, result.to), result.from);
}

describe("a comment on a line that the note repeats", () => {
  const people = (title, ...end) => lines(title, "", "张三", "- 状态：待定", "- 备注：无", "", "李四", "- 状态：待定", "- 备注：无", ...end);

  it("stays while something else changes: the title, a heading or its number, its own question, a line at the end", () => {
    const template = title => lines(title, "", "## 甲组", "", "- 状态：待定", "- 风险：无", "", "## 乙组", "", "- 状态：待定", "- 风险：无"), asked = own => lines("问：何时上线？", "答：待补充。", "", own, "答：待补充。");
    const cases = [
      [people("# 周会"), "备注：无", [people("# 周会记录"), people("# 周会记录 12-22"), people("# 周会记录 12-23")]],
      [people("# 周会"), "备注：无", [people("# 周会", "", "下次会议：周五")]],
      [template("# 周报"), "状态：待定", [template("# 周报（第51周）")]],
      [lines("## 1 甲组", "", "状态：待定", "", "## 2 乙组", "", "状态：待定"), "状态：待定", [lines("## 1 总则", "", "说明。", "", "## 2 甲组", "", "状态：待定", "", "## 3 乙组", "", "状态：待定")]],
      [lines("- 待定", "- 待定", "- 待定"), "待定", [lines("- 待定", "- 待定", "- 待定", "", "备注")]],
      [asked("问：谁负责？"), "答：待补充。", [asked("问：由谁负责？")]],
    ];
    for (const [before, needle, later] of cases) assert.equal(follow(before, needle, 1, later), needle + " #2");
  });

  it("goes with its section, person or item when these change places", () => {
    const entries = (label, ...names) => lines(...names.flatMap(name => [...label(name), ""]));
    const forms = [name => ["## " + name, "", "状态：待定"], name => [name, "待定"], name => [name + "：", "", "待定"], name => ["- " + name, "  - 待定"], name => ["问：" + name + "谁负责？", "答：待定"]];
    for (const form of forms) for (const order of [["乙组", "甲组"], ["丙组", "乙组", "甲组"], ["乙组", "丙组", "甲组"]]) {
      const after = entries(form, ...order), from = trackAnchor({ base: { text: entries(form, ...[...order].sort()), ...span(entries(form, ...[...order].sort()), "甲组") }, versions: [{ id: "v1", text: after }] }).from;
      assert.equal(from, span(after, "甲组").from, form("甲组").join(" / "));
    }
    function span(text, name) { const from = text.indexOf("待定", text.indexOf(name)); return { from, to: from + 2 }; }
  });

  it("stays below its own label when that is edited and an entry with the same value is added", () => {
    assert.equal(follow(lines("问：谁负责？", "答：待补充。"), "待补充", 0, [lines("问：由谁负责？", "答：待补充。", "", "问：预算多少？", "答：待补充。")]), "待补充 #1");
    assert.equal(follow(lines("12-22", "待定", "", "张三", "完成"), "待定", 0, [lines("12-23", "待定", "", "材料12-22", "待定", "", "张三", "完成")]), "待定 #2");
  });

  it("stays when a paragraph is written between the label and it", () => {
    for (const added of ["请各位确认。", "这里补充一段说明，讲的是别的事情。"]) assert.equal(follow(lines("## 模型", "", "重点如下：", "", "整理。", "", "## 确认"), "整理。", 0, [lines("## 模型", "", "重点如下：", "", added, "", "整理。", "", "## 确认")]), "整理。 #1");
  });

  it("stays in its row when the row above becomes equal to it", () => {
    assert.equal(follow(lines("甲", "- 会议改期", "- 状态：待定", "乙"), "待定", 0, [lines("甲", "- 状态：待定", "- 状态：待定", "乙")]), "待定 #2");
  });
});

describe("two places that nothing tells apart", () => {
  const section = (name, goal = "增长") => ["## " + name, "", "目标：" + goal, "状态：待定", ""];
  const pasted = [
    ["a list item", lines("- 甲：待定", "- 乙：完成"), "甲：待定", lines("- 甲：待定", "- 甲：待定", "- 乙：完成"), lines("- 甲：待定", "- 丙：待定", "- 乙：完成"), lines("- 丙：待定", "- 甲：待定", "- 乙：完成")],
    ["a section", lines(...section("甲"), "## 尾"), "状态：待定", lines(...section("甲"), ...section("甲"), "## 尾"), lines(...section("甲"), ...section("乙"), "## 尾"), lines(...section("乙"), ...section("甲"), "## 尾")],
    ["a section with other text", lines(...section("甲"), "## 尾"), "增长", lines(...section("甲"), ...section("甲"), "## 尾"), lines(...section("甲"), ...section("乙", "降本"), "## 尾"), lines(...section("乙", "降本"), ...section("甲"), "## 尾")],
    ["a table row", lines("| 事项 | 状态 |", "| --- | --- |", "| 预算 | 待定 |", "| 人员 | 完成 |"), "待定", lines("| 事项 | 状态 |", "| --- | --- |", "| 预算 | 待定 |", "| 预算 | 待定 |", "| 人员 | 完成 |"), lines("| 事项 | 状态 |", "| --- | --- |", "| 预算 | 待定 |", "| 合同 | 已签 |", "| 人员 | 完成 |"), lines("| 事项 | 状态 |", "| --- | --- |", "| 合同 | 已签 |", "| 预算 | 待定 |", "| 人员 | 完成 |")],
  ];
  for (const [what, before, needle, twice, below, above] of pasted) it("are told as uncertain after " + what + " is pasted beside itself, and the comment is back on its own words as soon as either copy is edited", () => {
    assert.equal(follow(before, needle, 0, [twice]), "ambiguous");
    assert.equal(follow(before, needle, 0, [twice, twice + "\n再加一行。\n"]), "ambiguous");
    const own = (text, label) => { const at = text.indexOf(needle, text.indexOf(label)); return needle + " #" + copyNumber(text, needle, at); }, label = needle === "甲：待定" || needle === "待定" ? needle === "待定" ? "预算" : "甲" : "## 甲";
    for (const later of [below, above]) assert.equal(follow(before, needle, 0, [twice, later]), own(later, label));
  });

  it("keep the last certain text, version and place, and a walk that stopped in between goes on from there", () => {
    const before = lines("开头。", "", "同一段文字写在这里。", "", "结尾。"), twice = lines("开头。", "", "同一段文字写在这里。", "", "同一段文字写在这里。", "", "结尾。"), later = lines("开头。", "", "另一段文字。", "", "同一段文字写在这里。", "", "结尾。");
    const from = before.indexOf("同一段"), stopped = trackAnchor({ base: { id: "v0", text: before, from, to: from + 10 }, versions: [{ id: "v1", text: twice }] });
    assert.deepEqual([stopped.state, stopped.rule, stopped.reason, stopped.last], ["ended", "E1", "ambiguous", { text: "同一段文字写在这里。", version: "v0" }]);
    const checkpoint = JSON.parse(JSON.stringify(stopped.checkpoint)), tracker = createTracker({ base: { id: "v1", text: twice }, certain: { id: "v0", text: before }, resume: checkpoint });
    tracker.take({ id: "v2", text: later });
    const found = tracker.result();
    assert.deepEqual([found.state, found.rule, found.from], ["unchanged", "R1", later.indexOf("同一段")]);
  });

  it("are one place again when one of two identical neighbours is removed: the comments of both stay there", () => {
    const twice = lines("开头。", "", "同一段文字写在这里。", "", "同一段文字写在这里。", "", "结尾。"), once = lines("开头。", "", "同一段文字写在这里。", "", "结尾。");
    for (const n of [0, 1]) assert.equal(follow(twice, "文字", n, [once]), "文字 #1");
    const three = lines("- 待定", "- 待定", "- 待定"), two = lines("- 待定", "- 待定");
    assert.deepEqual([0, 1, 2].map(n => follow(three, "待定", n, [two])), ["待定 #1", "ambiguous", "待定 #2"]);
  });
});

describe("a value under its own label", () => {
  const state = (...pairs) => lines(...pairs.flatMap(([name, value]) => [name, "- 状态：" + value, ""]));

  it("is followed when it is replaced, also by a value that already stands elsewhere", () => {
    const before = state(["张三", "待定"], ["李四", "完成"], ["王五", "待定"]), after = state(["张三", "完成"], ["李四", "完成"], ["王五", "待定"]);
    assert.equal(follow(before, "待定", 0, [after]), "完成 #1");
    assert.equal(follow(before, "状态：待定", 0, [after]), "状态：完成 #1");
  });

  it("keeps the comment when its old words now stand under another label", () => {
    assert.equal(follow(state(["张三", "待定"], ["李四", "完成"]), "待定", 0, [state(["张三", "完成"], ["李四", "待定"])]), "完成 #1");
    for (const added of [["王五", "待定"]]) assert.equal(follow(state(["张三", "周五"], ["李四", "待定"]), "待定", 0, [state(["张三", "周五"], ["李四", "先问供应商"], added)]), "先问供应商 #1");
  });

  it("goes with a list item or table row that is moved and edited in one version", () => {
    assert.equal(follow(lines("- 上线日期：待定", "- 负责人：李雷", "- 预算：待定"), "待定", 0, [lines("- 负责人：李雷", "- 预算：待定", "- 上线日期：周五")]), "周五 #1");
    const table = (...rows) => lines("| 事项 | 状态 |", "| --- | --- |", ...rows);
    assert.equal(follow(table("| 检查 | 完成 |", "| 合同 | 待定 |", "| 预算 | 周一 |"), "待定", 0, [table("| 检查 | 完成 |", "| 预算 | 周一 |", "| 合同 | 已签 |")]), "已签 #1");
  });

  it("in a table stays the comment's cell when the editor pads every row anew, sorts the rows or adds a column", () => {
    const rows = [["预算", "完成"], ["合同", "待定"], ["人员", "待定"]];
    const table = (list, width, column = "") => lines("说明。", "", ...[["事项", "状态"], ["-".repeat(width), "-".repeat(width)], ...list].map(row => "| " + row.map(cell => cell.padEnd(width)).join(" | ") + " |" + column));
    for (const value of ["待定", "已签，等盖章"]) for (const width of [2, 8, 14]) for (const list of [rows, [...rows].reverse()]) {
      const after = table(list.map(row => (row[0] === "合同" ? ["合同", value] : row)), width, width === 8 ? " 甲 |" : ""), found = follow(table(rows, 3), "待定", 0, [after]);
      assert.equal(found.split(" #")[0], value);
      assert.ok(after.split("\n").find(row => row.includes("合同")).includes(value));
    }
  });
});

it("a comment on an item keeps its words when the list is joined into one sentence", () => {
  assert.equal(follow(lines("- 需要确认预算", "- 联系供应商", "- 安排会议"), "联系供应商", 0, [lines("需要确认预算，联系供应商，安排会议。")]), "联系供应商 #1");
});

it("in notes made of equal entries a comment is almost always on its own line, and hardly ever on another one without saying so", () => {
  for (const [versions, wrong, uncertain] of [[1, 0.003, 0.006], [4, 0.012, 0.02]]) {
    const counts = { right: 0, uncertain: 0, wrong: 0 }, trials = 2500, rng = createRng(20261223 + versions);
    for (let trial = 0; trial < trials; trial++) {
      const { before, passage, later, verdict } = templateHistory(rng, versions);
      counts[verdict(trackAnchor({ base: { id: "v0", text: before, ...passage }, versions: later.map((text, i) => ({ id: "v" + (i + 1), text })) }))]++;
    }
    assert.ok(counts.wrong <= wrong * trials && counts.uncertain <= uncertain * trials, versions + " versions: " + JSON.stringify(counts));
  }
});
