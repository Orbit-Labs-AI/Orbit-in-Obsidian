import assert from "node:assert/strict";
import { test } from "node:test";
import { addRow, blockLimits, keepDraft } from "../../../src/contracts/component.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { fill } from "../../../src/shared/block/bind.ts";
import { repaired } from "../../../src/shared/block/write.ts";
import { acts, COUNTS, here, see, table, targetOf, wrong, type Room } from "./bench.ts";

const checks = { tags: ["component.check"] }, opens = { tags: ["component.kinds"] };
const said = (source: string, room?: Room, at = here()) => see(source, room, at).findings.map(({ line, level, says, repair }) => [line, level, says.zh, repair ? repaired(source, [repair]) : null]);

test("a name stands for its key, and what is proposed is written as people know it", checks, () => {
  const { values, findings } = see("tasks: x\nproject: not 候鸟手册\nassignee: me, my agents, 沈以宁, AlphainO\ntags: 正文");
  assert.deepEqual([values["project"], values["tags"], findings], [{ not: ["project:p1"] }, ["正文"], []], "nobody claims anything about tags");
  assert.deepEqual(values["assignee"], ["me", "my agents", "shen", "lin/alphaino"], "me and my agents stay what they are: each reader is another one");
  assert.deepEqual(see("tasks: x\nproject: 候鸟手册, not-here").findings.map(({ line, from, to }) => [line, from, to]), [[2, 15, 23]], "the mark lies under the very word");
  assert.deepEqual(said("tasks: x\nproject: Ringing data"), [], "the name in the other language is a name");
  assert.deepEqual(said("tasks: x\nproject: 环志库"), [[2, "loose", "“环志库”就是“环志数据库”。", "tasks: x\nproject: 环志数据库"]]);
  assert.deepEqual(said("tasks: x\nproject: not 候鸟手冊, 环志数据库"), [[2, "wrong", "没有叫“候鸟手冊”的项目，是“候鸟手册”吗？", "tasks: x\nproject: not 候鸟手册, 环志数据库"]]);
  assert.deepEqual(said("tasks: x\nassignee: 周牧远", {}, here({ workspace: "alone" })), [[2, "wrong", "“周牧远”不在这个空间里。这里只有你和你的 Agent。", null]]);
});

test("a column is found exactly, then by one clear likeness, otherwise not at all", checks, () => {
  const twins = table(["Item", "A-B", "AB"], ["X", "115", "2"]), show = (source: string, above = twins) => [see(source, { above }).values["show"], ...said(source, { above }).map(one => one[2])];
  assert.deepEqual(show("numbers: x\nshow: sum of AB"), [[{ verb: "sum", column: "AB" }]]);
  assert.deepEqual(show("numbers: x\nshow: sum of a b"), [[{ verb: "sum", column: "a b" }], "“a b”可能是“A-B”或“AB”，请照原样写出是哪一个。"]);
  assert.deepEqual(show("chart: x\nshow: 数量", COUNTS), [["数量（只）"]]);
  assert.deepEqual(show("numbers: x\nshow: task.done"), [[{ metric: "task.done" }], "这里还没有统计。"]);
});

test("a table that isn't there is said at its line, and nothing is claimed where nobody can know", checks, () => {
  const none = { above: null }, below = { above: null, below: COUNTS };
  assert.deepEqual(said("chart: x", none), [[1, "wrong", "这一块上面没有表格。", null]]);
  assert.deepEqual(said("form: 记一次: 潮间带", below), [[1, "wrong", "这一块上面没有表格。", 'form: "记一次: 潮间带"\ninto: table below']]);
  assert.deepEqual(said("chart: x\nas: bars\nfrom: table above", below), [[3, "wrong", "这一块上面没有表格。", "chart: x\nas: bars\nfrom: table below"]]);
  assert.deepEqual(said("chart: x\nfrom: \"[[#^counts]]\""), [[2, "wrong", "这个链接没有指向表格。", null]]);
  const unknown = see("form: x\nask: 数", { isKnown: false });
  assert.deepEqual([unknown.findings, unknown.bound, unknown.table], [[], null, null]);
});

test("a form without a further word asks for every column of the table above, and its sentence names that table", opens, () => {
  const bound = (source: string, at = here(), called?: string) => see(source, { ...(called && { called }) }, at).bound!;
  const { act, asked, says } = bound("form: 记一次"), zh = asked.map(({ name, as, label, start }) => [name, as, label, start]);
  assert.deepEqual(zh, [["日期", "day", "日期", "2026-12-29"], ["数量（只）", "number", "数量（只）", undefined], ["数目", "number", "数目", undefined]]);
  assert.deepEqual([act, says], [{ does: "component.add-row", with: { table: targetOf(COUNTS).table, row: {} } }, "在“秋季”下面的表末尾加一行"]);
  assert.equal(bound("form: x\n数目: 3", here({ language: "en" }), "the table under “Autumn”").says, "Add a row to the table under “Autumn” (数目: 3)");
  assert.deepEqual(bound("form: x\n数量: 3\nask: 日期, 日期").asked.map(one => one.name), ["日期"]);
  const full = fill(acts["component.add-row"]!, bound("form: x\n数目: 3"), { 日期: "明天", "数量（只）": " 12 " }, here());
  assert.ok(!("wrong" in full));
  assert.deepEqual(full.with["row"], { 日期: "2026-12-30", "数量（只）": "12", 数目: "3" });
  assert.equal(addRow.input.check(full.with).ok, true);
});

test("a table that could be typed into and not sent, or whose columns can't be told apart, gets no form", opens, () => {
  const columns = (count: number) => Array.from({ length: count }, (_, i) => `列 ${i}`), { fields, typed } = blockLimits;
  const { bound } = see("form: x", { above: table(columns(fields)) }), values = Object.fromEntries(bound!.asked.map(one => [one.name, "字".repeat(one.most)]));
  assert.deepEqual([bound!.asked.length, bound!.asked[0]!.most], [fields, typed]);
  assert.equal(keepDraft.input.check({ note: "Birds.md", asks: "a", block: null, table: null, values, sent: null }).ok, true);
  assert.equal(addRow.input.check((fill(acts["component.add-row"]!, bound!, values, here()) as { with: unknown }).with).ok, true);
  assert.deepEqual(said("form: x", { above: table(columns(fields + 1)) }), [[1, "wrong", "这张表有 101 列，最多能填 100 列。", null]]);
  assert.deepEqual(said("form: x\ninto: table above", { above: table(["日期", "数", "数"]) }), [[2, "wrong", "这张表有两列都叫“数”，给其中一列改个名字。", null]]);
});

test("what a column asks for follows from what stands in it", opens, () => {
  const as = (...cells: string[]) => { const { asked } = see("form: x", { above: table(["A"], ...cells.map(cell => [cell])) }).bound!; return [asked[0]!.as, asked[0]!.choices?.map(one => one.id)]; };
  assert.deepEqual(as("2026-12-06", "2026/12/13"), ["day", undefined]);
  assert.deepEqual(as("2026-11", "2026-12"), ["text", undefined], "a month isn't a day");
  assert.deepEqual(as("1,400", "60"), ["number", undefined]);
  assert.deepEqual(as("东滩", "南汇", "东滩"), ["choice", ["东滩", "南汇"]]);
  assert.deepEqual(as("a".repeat(61)), ["long", undefined]);
  assert.deepEqual(as(), ["text", undefined]);
});

test("an operation gets exactly what it takes, from the lines and from what was typed", opens, () => {
  const create = acts["task.create"]!, source = "form: 新任务\ndoes: task.create\nask: title, due, assignees, status, description, private, estimate\nproject: 候鸟手册\ntags: 正文, 初稿";
  const bound = see(source).bound!, typed = { title: "“校对”第三章", due: "2027-01-09", assignees: "shen", status: "todo", description: "一\n二", private: "yes", estimate: "3" };
  assert.deepEqual(bound.asked.map(({ name, as, needed, most }) => [name, as, needed, most]), [
    ["title", "text", true, 300], ["due", "day", false, 5_000], ["assignees", "choice", false, 5_000], ["status", "choice", false, 5_000], ["description", "long", false, 5_000], ["private", "yes", false, 5_000], ["estimate", "number", false, 5_000],
  ]);
  assert.deepEqual(bound.asked[2]!.choices, [{ id: "lin", text: "林澈" }, { id: "shen", text: "沈以宁" }, { id: "lin/alphaino", text: "AlphainO" }]);
  assert.match(bound.says, /‹标题›.*project:p1.*正文/u);
  const act = fill(create, bound, typed, here());
  assert.ok(!("wrong" in act));
  assert.deepEqual([act.agent, act.with], [undefined, { ...typed, assignees: [{ to: "person", person: "shen" }], private: true, estimate: 3, project: "project:p1", tags: ["正文", "初稿"] }]);
  assert.deepEqual(createTask.input.check(act.with), { ok: true, value: act.with });
  const wrongs = (typed: Record<string, string>) => (fill(create, bound, typed, here()) as { wrong: string }).wrong;
  assert.deepEqual([wrongs({ due: "" }), wrongs({ title: "x", due: "下周" }), wrongs({ title: "x", estimate: "many" }), wrongs({ title: "x", project: "project:p2" })],
    ["先填“标题”。", "“截止日期”要写某一天，例如 2026-12-29。", "估计：这里写 0 到 1000 的数。", "表单刚刚改过，请再看一眼。"]);
});

test("only somebody else's agent, given or picked, is a reason to ask first", opens, () => {
  const agent = (source: string, typed: Record<string, string> = {}, me = "shen") => { const { act, ...rest } = see(source, {}, here({ me })).bound!; return [act.agent, (fill(acts["task.create"]!, { act, ...rest }, typed, here({ me })) as { agent?: true }).agent]; };
  assert.deepEqual(agent("button: x\ndoes: task.create\ntitle: y\nassignee: me, AlphainO"), [true, true]);
  assert.deepEqual(agent("button: x\ndoes: task.create\ntitle: y\nassignee: me, AlphainO", {}, "lin"), [undefined, undefined]);
  assert.deepEqual(agent("button: x\ndoes: task.create\ntitle: 和/或\nassignee: me"), [undefined, undefined]);
  assert.deepEqual(agent("form: x\ndoes: task.create\nask: title, assignees", { title: "y", assignees: "lin/alphaino" }), [undefined, true]);
});

test("an input that no line can say fails loudly, and never vanishes", opens, () => {
  const { operation, inputs } = acts["task.create"]!, bad = { operation, inputs: { ...inputs, parent: { words: { en: "Parent", zh: "父任务" } } } };
  assert.throws(() => fill(bad, see("button: x\ndoes: task.create\ntitle: y").bound!, {}, here()), /task\.create: no line can say parent/);
  assert.deepEqual(wrong(see("button: x\ndoes: task.create\ntitle: y\nstatus: doen")).map(one => one.says.zh), ["没有“doen”，可以写：`todo`、`backlog`、`in-progress`、`done`。"], "a choice without words of its own is still a choice");
});
