import assert from "node:assert/strict";
import test from "node:test";
import {
  acts, addRow, addRowAct, checkBlocks, componentModule, getBlock, kinds, listKinds, nameSources,
  type KindCode, type KindData, type Shown,
} from "../../../src/contracts/component.ts";
import { docmodelModule, getBlocks } from "../../../src/contracts/docmodel.ts";
import { contract, give, implement, list as listType, operation, Refusal, shape, switchModule, text } from "../../../src/kernel/index.ts";
import type { Module } from "../../../src/kernel/index.ts";
import { choice, text as textVal } from "../../../src/shared/block/values.ts";
import { source } from "../../../src/shared/block/sources.ts";
import { words } from "../../../src/shared/block/words.ts";
import { desk, deskWithRuns } from "../docmodel/desk.ts";

const readItems = operation({
  id: "demo.list",
  feature: "demo.items",
  does: "read",
  agent: "may",
  name: words("List demo items", "列出示例条目"),
  what: words("Returns synthetic rows for interactive block tests.", "返回交互块测试用条目。"),
  input: shape({ tag: text(80) }),
  output: shape({ items: listType(shape({ id: text(40), title: text(200), status: text(40) }), 50) }),
});

const demoKindData: KindData = {
  name: "items",
  words: words("Items", "条目列表"),
  when: words("Shows a list of synthetic items.", "显示示例条目列表。"),
  icon: "list",
  examples: [words("items: Demo\nfilter: open", "items: 示例\nfilter: open")],
};

const demoKindCode: KindCode = {
  lines: {
    filter: { words: words("Filter", "筛选"), takes: choice([{ id: "open", words: words("Open", "未完成") }, { id: "done", words: words("Done", "已完成") }]) },
    project: { words: words("Project", "项目"), takes: { name: "project", says: words("a project", "一个项目"), schema: { type: "string" }, names: { in: "project", of: v => [String(v)], with: (v, to) => to(String(v)) }, read: raw => ({ value: raw }), write: v => String(v) } },
    order: { words: words("Order", "排序"), look: true, takes: choice([{ id: "name", words: words("Name", "名称") }]) },
  },
  wants: values => ({ ask: { read: readItems, with: { tag: String(values["project"] ?? values["filter"] ?? "all") } } }),
  shows(_values, { answer }, here, title): Shown {
    const rows = ((answer as { items: readonly { id: string; title: string; status: string }[] })?.items ?? []).map(item => ({
      id: item.id,
      text: item.title,
      level: 0,
      state: item.status === "done" ? "done" as const : "open" as const,
      status: item.status,
      facts: [],
      open: { does: "detail.open", with: { item: item.id } },
    }));
    return {
      title,
      says: here.language === "zh" ? `共 ${rows.length} 条` : `${rows.length} items`,
      parts: [{ part: "list", head: here.language === "zh" ? "条目" : "Item", facts: [], statusSaid: false, groups: [{ name: null, count: rows.length, rows }] }],
      alive: true,
    };
  },
};

const formKindData: KindData = {
  name: "form",
  words: words("Form", "表单"),
  when: words("Adds a row to a table.", "向表格添加一行。"),
  icon: "form-input",
  examples: [words("form: Log\ninto: table above", "form: 记录\ninto: table above")],
};

const formKindCode: KindCode = {
  lines: {
    into: { words: words("Into", "写到哪里"), takes: source() },
    does: { words: words("Does", "做什么"), takes: textVal(100) },
  },
  inputs: { usual: "component.add-row" },
  wants: values => ({ table: (values["into"] as { table: "above" | "below" } | undefined) ?? { table: "above" } }),
  shows(_values, { bound }, _here, title): Shown {
    return {
      title,
      says: bound?.says ?? "",
      parts: bound ? [{ part: "form", fields: bound.asked, label: title || "Add", act: bound.act, says: bound.says }] : [],
    };
  },
};

const teamOnlyKindData: KindData = {
  name: "messages",
  words: words("Messages", "消息"),
  when: words("Team messages.", "团队消息。"),
  icon: "message-square",
  examples: [words("messages: Updates", "messages: 动态")],
  teamOnly: true,
};

const teamOnlyKindCode: KindCode = {
  lines: {},
  wants: () => ({}),
  shows: (_v, _g, _h, title) => ({ title, says: title, parts: [] }),
};

const optionalKindData: KindData = {
  name: "report",
  words: words("Report", "报告"),
  when: words("Optional report block.", "可选报告块。"),
  icon: "file-text",
  examples: [words("report: Summary", "report: 摘要")],
};

const optionalModuleContract = contract({
  id: "demo-optional",
  name: words("Optional report", "可选报告"),
  what: words("Provides an optional block kind.", "提供可选块种类。"),
  gives: [give(kinds, { id: "demo-optional.report", feature: "demo.report", data: optionalKindData })],
});

const demoContract = contract({
  id: "demo-blocks",
  name: words("Demo blocks", "示例块"),
  what: words("Synthetic kinds for testing component frame.", "测试组件框架用的示例种类。"),
  operations: { readItems, addRow },
  gives: [
    give(kinds, { id: "demo.items", feature: "demo.items", data: demoKindData }),
    give(kinds, { id: "demo.form", feature: "demo.form", data: formKindData }),
    give(kinds, { id: "demo.messages", feature: "demo.messages", data: teamOnlyKindData }),
    addRowAct,
    give(nameSources, { id: "demo.projects", feature: "demo.projects", data: { space: "project" } }),
  ],
});

function demoModules(): readonly Module[] {
  return [
    { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
    {
      of: demoContract,
      load: async () => ({
        default: implement(demoContract, () => ({
          operations: {
            readItems: ({ tag }) => ({ items: [{ id: "task:1", title: `Check ${tag}`, status: "open" }] }),
            addRow: { async run() { return { path: "Notes/A.md", since: "v1", back: [] }; } },
          },
          gives: {
            "demo.items": demoKindCode,
            "demo.form": formKindCode,
            "demo.messages": teamOnlyKindCode,
            "demo.projects": (_stay, show) => {
              show([{ id: "project:p1", words: words("Shorebird guide", "候鸟手册") }]);
              return () => {};
            },
          },
        })),
      }),
    },
    {
      of: optionalModuleContract,
      load: async () => ({
        default: implement(optionalModuleContract, () => ({
          gives: {
            "demo-optional.report": { lines: {}, wants: () => ({}), shows: (_v, _g, _h, title) => ({ title, says: title, parts: [] }) },
          },
        })),
      }),
    },
  ];
}

test("component.list-kinds lists available kinds and acts, hiding team-only kinds when solo", { tags: ["component.kinds"] }, async () => {
  const one = await desk({}, true, demoModules());
  await one.world.finish(one.orbit.part("component").start());
  await one.world.finish(one.orbit.part("demo-blocks").start());
  const { out } = await one.world.finish(one.orbit.me.call(listKinds, {}));
  assert.ok(out.kinds.some(k => k.name === "items"));
  assert.equal(out.kinds.some(k => k.name === "messages"), false, "solo workspace hides team-only kinds");
  assert.ok(out.acts.some(a => a.does === "component.add-row"));
  const only = await one.world.finish(one.orbit.me.call(listKinds, { kind: "items" }));
  assert.deepEqual(only.out.kinds.map(k => k.name), ["items"]);
  await one.close();
});

test("component.check checks standalone text and whole notes with matching docmodel places and off-module hints", { tags: ["component.check"] }, async () => {
  const note = [
    "# Field",
    "",
    "| 物种 | 数量 |",
    "| --- | ---: |",
    "| 黑腹滨鹬 | 14 |",
    "",
    "```orbit",
    "items: 候鸟检查",
    "project: 候鸟手册",
    "order: wrong-order",
    "```",
    "",
    "```orbit",
    "form: 加一条",
    "```",
    "",
    "```orbit",
    "report: 月报",
    "```",
  ].join("\n") + "\n";

  const one = await desk({ "Field.md": note }, true, demoModules());
  await one.world.finish(one.orbit.part("component").start());
  await one.world.finish(one.orbit.part("demo-blocks").start());
  await one.world.finish(one.orbit.me.call(switchModule, { module: "demo-optional", on: false, for: "device" }, { press: one.orbit.press() }));
  await one.world.run();

  const checked = await one.world.finish(one.orbit.me.call(checkBlocks, { file: "Field.md" }));
  assert.ok(checked.out.since);
  assert.equal(checked.out.blocks.length, 3);
  assert.equal(checked.out.blocks[0]!.kind, "items");
  assert.equal(checked.out.blocks[0]!.findings.some(f => f.level === "skipped" && f.line === 3), true);
  assert.equal(checked.out.blocks[1]!.kind, "form");
  assert.deepEqual(checked.out.blocks[1]!.findings, []);
  assert.equal(checked.out.blocks[2]!.kind, null);
  assert.match(checked.out.blocks[2]!.findings[0]!.says, /可选报告|Optional report|关着|switched off/);

  const doc = await one.read({ file: "Field.md" });
  const docCodePlaces = doc.blocks.filter(b => b.kind === "code").map(b => b.at);
  assert.deepEqual(checked.out.blocks.map(b => b.at), docCodePlaces, "places match docmodel.get");

  const standalone = await one.world.finish(one.orbit.me.call(checkBlocks, { text: "items: Check\nprojct: 候鸟手册" }));
  assert.equal(standalone.out.blocks.length, 1);
  assert.equal(standalone.out.blocks[0]!.findings[0]!.code, "name");
  assert.deepEqual(standalone.out.blocks[0]!.findings[0]!.repair, { lines: [{ line: 2, to: "project: 候鸟手册" }] });

  const missing = await one.world.finish(one.orbit.me.call(checkBlocks, { file: "Missing.md" }).then(() => null, e => e));
  assert.ok(missing instanceof Refusal && missing.code === "no-note");
  await one.close();
});

test("component.get returns frozen Markdown with its day and respects caller read permissions", { tags: ["component.frozen"] }, async () => {
  const note = [
    "# Notes",
    "",
    "Just text.",
    "",
    "```orbit",
    "items: 本周任务",
    "project: 候鸟手册",
    "```",
  ].join("\n") + "\n";

  const { one, run } = await deskWithRuns({ "Notes.md": note }, demoModules());
  await one.world.finish(one.orbit.part("component").start());
  await one.world.finish(one.orbit.part("demo-blocks").start());
  const doc = await one.read({ file: "Notes.md" });
  const paraAt = doc.blocks.find(b => b.kind === "paragraph")!.at;
  const blockAt = doc.blocks.find(b => b.kind === "code")!.at;

  const got = await one.world.finish(one.orbit.me.call(getBlock, { file: "Notes.md", at: blockAt }));
  assert.equal(got.out.kind, "items");
  assert.equal(got.out.title, "本周任务");
  assert.match(got.out.markdown, /Check project:p1/);
  assert.match(got.out.markdown, /的状态|As of/);

  const notABlock = await one.world.finish(one.orbit.me.call(getBlock, { file: "Notes.md", at: paraAt }).then(() => null, e => e));
  assert.ok(notABlock instanceof Refusal && notABlock.code === "no-block");

  const gone = await one.world.finish(one.orbit.me.call(getBlock, { file: "Notes.md", at: "/zzzzzzzz" }).then(() => null, e => e));
  assert.ok(gone instanceof Refusal && gone.code === "gone");

  const blockedAgent = run("no-read", [getBlock, checkBlocks]);
  const refusedCheck = await one.world.finish(blockedAgent.speaker.call(checkBlocks, { file: "Notes.md" }).then(() => null, e => e));
  assert.ok(refusedCheck instanceof Refusal && refusedCheck.code === "not-allowed", "agent without docmodel.get cannot check a note");

  const noteOnlyAgent = run("note-only", [getBlock, getBlocks]);
  const refusedGet = await one.world.finish(noteOnlyAgent.speaker.call(getBlock, { file: "Notes.md", at: blockAt }).then(() => null, e => e));
  assert.ok(refusedGet instanceof Refusal && refusedGet.code === "not-allowed", "agent without demo.list cannot read its data through component.get");

  const fullAgent = run("full", [getBlock, getBlocks, readItems]);
  const allowedGet = await one.world.finish(fullAgent.speaker.call(getBlock, { file: "Notes.md", at: blockAt }));
  assert.match(allowedGet.out.markdown, /Check project:p1/);
  await one.close();
});

test("component.check and component.get handle twin blocks and reject prototype keys like does: constructor safely", { tags: ["component.check", "component.frozen"] }, async () => {
  const note = [
    "# Twins",
    "",
    "| Species | Count |",
    "| --- | ---: |",
    "| Dunlin | 14 |",
    "",
    "```orbit",
    "form: Log",
    "```",
    "",
    "| Day | Note |",
    "| --- | --- |",
    "| Mon | Sunny |",
    "",
    "```orbit",
    "form: Log",
    "```",
  ].join("\n") + "\n";

  const one = await desk({ "Twins.md": note }, true, demoModules());
  await one.world.finish(one.orbit.part("component").start());
  await one.world.finish(one.orbit.part("demo-blocks").start());

  const checked = await one.world.finish(one.orbit.me.call(checkBlocks, { file: "Twins.md" }));
  assert.equal(checked.out.blocks.length, 2);
  assert.notEqual(checked.out.blocks[0]!.at, checked.out.blocks[1]!.at);

  const sinceOpt = checked.out.since ? { since: checked.out.since } : {};
  const first = await one.world.finish(one.orbit.me.call(getBlock, { file: "Twins.md", at: checked.out.blocks[0]!.at!, ...sinceOpt }));
  const second = await one.world.finish(one.orbit.me.call(getBlock, { file: "Twins.md", at: checked.out.blocks[1]!.at!, ...sinceOpt }));
  assert.match(first.out.says, /Twins|表|table/);
  assert.notEqual(first.out.says, second.out.says, "two twin forms below two tables name different tables");

  const protoCheck = await one.world.finish(one.orbit.me.call(checkBlocks, { text: "form: Safe\ndoes: constructor" }));
  assert.equal(protoCheck.out.blocks.length, 1);
  assert.equal(protoCheck.out.blocks[0]!.findings.some(f => f.level === "wrong" && f.code === "operation"), true);
  await one.close();
});
