import { addRowAct, noteAct } from "../../../src/contracts/component.ts";
import type { BlockLine, BlockWorld, CellTable, Finding, Here, Kind, NamedChoice, NameSpace, NoteAct, Placed, Reading, TableSource, TableTarget, Values, ValueType, Words } from "../../../src/contracts/component.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { period } from "../../../src/shared/block/days.ts";
import { place } from "../../../src/shared/block/place.ts";
import { read as readBlock } from "../../../src/shared/block/read.ts";
import { figures, order, source } from "../../../src/shared/block/sources.ts";
import { amount, choice, choices, id, name, nameList, names, text, whole, yes } from "../../../src/shared/block/values.ts";
import { find, words } from "../../../src/shared/block/words.ts";

const line = (en: string, zh: string, takes: ValueType<any>, more: Partial<BlockLine> = {}): BlockLine => ({ words: words(en, zh), takes, ...more });
const kind = (name: string, called: Words, lines: Kind["lines"], more: Partial<Kind> = {}): Kind =>
  ({ name, words: called, when: called, icon: "blocks", examples: [words(`${name}: x`, `${name}: x`)], lines, wants: () => ({}), shows: () => ({ title: "", says: "", parts: [] }), ...more });
const operation: ValueType<string> = { name: "operation", says: words("the exact name of an operation", "操作的准确名称"), schema: { type: "string" }, read: raw => ({ value: raw }), write: String };

const fields = [
  { id: "status", words: words("Status", "状态") }, { id: "due", words: words("Due", "截止日期") }, { id: "priority", words: words("Priority", "优先级") },
];
const status = [
  { id: "todo", words: words("Todo", "待处理") }, { id: "in-progress", words: words("In progress", "进行中") },
  { id: "done", words: words("Done", "已完成"), not: { names: ["open", "未完成"], says: words("Unfinished ones are listed without a `status` line.", "不写 `status`，没做完的就都会列出来。") } },
];
const from = (values: Values): TableSource => (values["from"] ?? values["into"] ?? { table: "above" }) as TableSource;
/** Kinds of the bench. The real ones belong to the modules that give them, with tests of their own. */
export const kinds: readonly Kind[] = [
  kind("tasks", words("Tasks", "任务"), {
    project: line("Project", "项目", names("project", words("names of projects", "项目名"))),
    assignee: line("Assignee", "负责人", names("person", words("`me`, `my agents` or names", "`me`、`my agents` 或名字"))),
    status: line("Status", "状态", choices(status)),
    due: line("Due", "截止日期", period(), { also: ["deadline"] }),
    tags: line("Tags", "标签", names("label", words("tags", "标签"))),
    note: line("Note", "笔记", names("note", words("`this note` or names", "`this note` 或笔记名"))),
    blocked: line("Blocked", "受阻", yes()),
    search: line("Search", "搜索", text(100)),
    done: line("Done ones", "已完成的", whole(0, 50, true)),
    limit: line("At most", "最多几项", whole(1, 50), { also: ["max"] }),
    group: line("Group", "分组", choice(fields), { also: ["group by"], look: true }),
    order: line("Order", "排序", order(fields, name => find(name, fields)?.hit.id ?? null), { also: ["sort"], look: true }),
  }, {
    check: values => values["status"] && values["done"] !== undefined ? [{ at: "done", says: words("Another line says already which ones are shown.", "别的行已经写明显示哪些。"), to: null }] : [],
  }),
  kind("chart", words("Chart", "统计图"), {
    show: line("Show", "显示", nameList("column", words("columns", "列名")), { also: ["y"] }),
    by: line("By", "按", name("column", words("a column", "列名")), { also: ["x"] }),
    from: line("From", "数据来源", source(true), { also: ["source"] }),
    in: line("In", "时间", period()),
    as: line("As", "画成", choice([{ id: "bars", words: words("Bars", "柱形"), also: ["柱形图"] }, { id: "lines", words: words("Lines", "折线"), also: ["折线图"] }]), { also: ["type"], look: true }),
    scale: line("Scale", "刻度", amount(), { look: true }),
  }, {
    wants: values => ({ table: from(values) }),
    check: ({ scale }) => scale && ((scale as { from?: number }).from === undefined || (scale as { to?: number }).to === undefined) ? [{ at: "scale", says: words("A scale has two ends.", "刻度要写两头。") }] : [],
  }),
  kind("numbers", words("Numbers", "数字"), {
    show: line("Show", "显示", figures(), { needed: true }), from: line("From", "数据来源", source()), in: line("In", "时间", period()), goal: line("Goal", "目标", amount()),
  }, {
    wants: values => ({ table: from(values) }),
    check: ({ show, goal }) => goal && (show as readonly unknown[]).length > 1 ? [{ at: "goal", says: words("A goal belongs to one number.", "目标只能配一个数。") }] : [],
  }),
  kind("button", words("Button", "按钮"), { does: line("Does", "做什么", operation, { also: ["action"], needed: true }) }, { inputs: {} }),
  kind("form", words("Form", "表单"), {
    into: line("Into", "写到哪里", source(), { also: ["to"] }), does: line("Does", "做什么", operation, { also: ["action"] }), ask: line("Ask", "要填什么", nameList("field", words("columns or inputs", "列或输入项"))),
  }, {
    inputs: { usual: "component.add-row" }, wants: values => values["does"] ? {} : { table: from(values) },
    check: ({ into, does }) => into && does ? [{ at: "into", says: words("Write either `into` or `does`.", "`into` 和 `does` 只写一个。") }] : [],
  }),
  kind("decision", words("Decision", "决策"), { id: line("ID", "编号", id(), { needed: true }) }),
  kind("messages", words("Messages", "消息"), { to: line("To", "发给", names("person", words("names", "名字"))) }, { teamOnly: true }),
];

const assignee = (one: string) => { const [person = "", agent] = one.split("/"); return agent ? { to: "agent" as const, person, agent } : { to: "person" as const, person }; };
export const acts: Readonly<Record<string, NoteAct>> = {
  "component.add-row": addRowAct.data,
  "task.create": noteAct({
    operation: { ...createTask, inNotes: true },
    inputs: {
      title: { words: words("Title", "标题"), also: ["name"] }, description: { words: words("Description", "说明") }, due: { words: words("Due", "截止日期"), also: ["deadline"] },
      estimate: { words: words("Estimate", "估计") }, private: { words: words("Private", "仅自己可见") }, status: { words: words("Status", "状态") },
      project: { words: words("Project", "项目"), names: "project" }, tags: { words: words("Tags", "标签"), names: "label" },
      assignees: { words: words("Assignees", "负责人"), also: ["assignee"], names: "person", teamOnly: true, as: assignee },
    },
  }),
};

const actOf = (id: string): NoteAct | null => Object.hasOwn(acts, id) ? acts[id]! : null;

const known: Partial<Record<NameSpace, readonly NamedChoice[]>> = {
  project: [{ id: "project:p1", words: words("Shorebird guide", "候鸟手册") }, { id: "project:p2", words: words("Ringing data", "环志数据库"), also: ["环志库"] }],
  person: [{ id: "lin", words: words("Lin Che", "林澈") }, { id: "shen", words: words("Shen Yining", "沈以宁") }, { id: "lin/alphaino", words: words("AlphainO", "AlphainO") }],
};
export const table = (columns: readonly string[], ...rows: readonly (readonly string[])[]): CellTable => ({ columns, rows });
export const COUNTS = table(["日期", "数量（只）", "数目"], ["2026-12-06", "14", "2"], ["2026-12-13", "60", "3"]);
export const targetOf = ({ columns }: CellTable, called = "“秋季”下面的表"): TableTarget =>
  ({ table: { file: "Birds/2026.md", since: "v1", at: "/autumn", head: { at: "/head", text: `| ${columns.join(" | ")} |` } }, columns, called });
export interface Room { readonly above?: CellTable | null; readonly below?: CellTable; readonly names?: typeof known; readonly called?: string; readonly isKnown?: boolean }
export const world = ({ above = COUNTS, below, names = known, called, isKnown = true }: Room = {}): BlockWorld => ({
  act: actOf,
  names: space => names[space] ?? null,
  table(source) {
    const found = "table" in source ? { above, below }[source.table] : null;
    return !isKnown ? null : found ? { table: found, target: targetOf(found, called) } : "none";
  },
});
export const here = (more: Partial<Here> = {}): Here => ({ note: "Birds/2026.md", archived: false, workspace: "team", me: "lin", myAgents: ["lin/alphaino"], today: "2026-12-29", language: "zh", nameOf: key => key, ...more });
export const read = (source: string, { growing = false, workspace = "team" as Here["workspace"] } = {}): Reading =>
  readBlock(source, { kinds, workspace, act: actOf, acts: () => Object.keys(acts) }, growing);
export const see = (source: string, room: Room = {}, at: Here = here()): Placed => place(read(source, at), at, world(room));
export const wrong = ({ findings }: Pick<Reading, "findings">): readonly Finding[] => findings.filter(one => one.level === "wrong");
