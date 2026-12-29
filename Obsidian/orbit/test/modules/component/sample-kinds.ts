import {
  addRow, addRowAct, kinds, nameSources,
  type KindCode, type KindData, type Shown,
} from "../../../src/contracts/component.ts";
import {
  contract, give, implement, list as listType, operation, shape, text,
  type Module,
} from "../../../src/kernel/index.ts";
import { choice } from "../../../src/shared/block/values.ts";
import { source } from "../../../src/shared/block/sources.ts";
import { words } from "../../../src/shared/block/words.ts";

const readItems = operation({
  id: "demo.list",
  feature: "demo.items",
  does: "read",
  agent: "may",
  name: words("List demo items", "列出示例条目"),
  what: words("Returns sample rows for Obsidian frame verification.", "返回用于实机验证的示例条目。"),
  input: shape({ tag: text(80) }),
  output: shape({ items: listType(shape({ id: text(40), title: text(200), status: text(40) }), 50) }),
});

const itemsKindData: KindData = {
  name: "items",
  words: words("Items", "条目列表"),
  when: words("Shows a live list of sample items.", "显示示例实时条目列表。"),
  icon: "list",
  examples: [words("items: Demo\nproject: Shorebird guide", "items: 示例\nproject: 候鸟手册")],
};

const itemsKindCode: KindCode = {
  lines: {
    project: {
      words: words("Project", "项目"),
      takes: {
        name: "project",
        says: words("a project", "一个项目"),
        schema: { type: "string" },
        names: { in: "project", of: v => [String(v)], with: (v, to) => to(String(v)) },
        read: raw => ({ value: raw }),
        write: v => String(v),
      },
    },
    order: { words: words("Order", "排序"), look: true, takes: choice([{ id: "name", words: words("Name", "名称") }]) },
  },
  wants: values => ({ ask: { read: readItems, with: { tag: String(values["project"] ?? "all") } } }),
  shows(_values, { answer }, here, title): Shown {
    const counts = ((globalThis as unknown as { __orbitComponentDraws?: Record<string, number> }).__orbitComponentDraws ??= {});
    counts[title] = (counts[title] ?? 0) + 1;
    const raw = (answer as { items: readonly { id: string; title: string; status: string }[] } | undefined)?.items ?? [];
    return {
      title,
      says: here.language === "zh" ? `共 ${raw.length} 条` : `${raw.length} items`,
      parts: [{
        part: "list",
        head: here.language === "zh" ? "条目" : "Item",
        facts: [here.language === "zh" ? "状态" : "Status"],
        statusSaid: false,
        groups: [{
          name: null,
          count: raw.length + 1,
          rows: [
            { id: "ctx", text: here.language === "zh" ? "候鸟手册（上下文）" : "Shorebird guide (context)", level: 0, state: null, status: "", facts: [], context: true },
            ...raw.map(item => ({
              id: item.id,
              text: item.title,
              level: 1,
              state: item.status === "done" ? "done" as const : "open" as const,
              status: item.status,
              facts: [{ text: item.status === "done" ? (here.language === "zh" ? "已完成" : "Done") : (here.language === "zh" ? "待处理" : "Open") }],
              open: { does: "demo.list", with: { tag: item.id } },
            })),
          ],
        }],
      }],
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
  },
  inputs: { usual: "component.add-row" },
  wants: values => ({ table: (values["into"] as { table: "above" | "below" } | undefined) ?? { table: "above" } }),
  shows(_values, { bound }, _here, title): Shown {
    const says = bound?.says ?? "";
    return { title, says, empty: says, parts: [] };
  },
};

const optionalKindData: KindData = {
  name: "report",
  words: words("Report", "报告"),
  when: words("Optional report block.", "可选报告块。"),
  icon: "file-text",
  examples: [words("report: Monthly", "report: 月报")],
};

const demoContract = contract({
  id: "demo-blocks",
  name: words("Demo blocks", "示例块"),
  what: words("Sample kinds for Obsidian verification.", "实机验证用示例块。"),
  operations: { readItems, addRow },
  gives: [
    give(kinds, { id: "demo.items", feature: "demo.items", data: itemsKindData }),
    give(kinds, { id: "demo.form", feature: "demo.form", data: formKindData }),
    addRowAct,
    give(nameSources, { id: "demo.projects", feature: "demo.projects", data: { space: "project" } }),
  ],
});

const optionalContract = contract({
  id: "demo-optional",
  name: words("Optional report", "可选报告"),
  what: words("Optional block kind that can be switched off.", "可关闭的可选块种类。"),
  gives: [give(kinds, { id: "demo-optional.report", feature: "demo.report", data: optionalKindData })],
});

export const sampleKinds: readonly Module[] = [
  {
    of: demoContract,
    load: async () => ({
      default: implement(demoContract, () => ({
        operations: {
          readItems: ({ tag }) => ({
            items: [
              { id: "i1", title: `核对东滩数据 (${tag})`, status: "open" },
              { id: "i2", title: "整理观测表", status: "done" },
            ],
          }),
          addRow: { async run() { return { path: "Showcase.md", since: "v1", back: [] }; } },
        },
        gives: {
          "demo.items": itemsKindCode,
          "demo.form": formKindCode,
          "demo.projects": (_stay, show) => {
            show([{ id: "project:shorebird", words: words("Shorebird guide", "候鸟手册") }]);
            return () => {};
          },
        },
      })),
    }),
  },
  {
    of: optionalContract,
    load: async () => ({
      default: implement(optionalContract, () => ({
        gives: {
          "demo-optional.report": {
            lines: {},
            wants: () => ({}),
            shows: (_v, _g, _h, title) => ({ title, says: title, empty: title, parts: [] }),
          },
        },
      })),
    }),
  },
];
