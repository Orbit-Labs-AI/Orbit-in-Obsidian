import {
  boardLimits, listBoard, openBoard, type BoardAnswer, type BoardView, type Filter,
} from "../../contracts/board.ts";
import type {
  BlockLine, BlockLines, Here, KindCode, ListPart, ListRow, NamedChoice, Said, Shown, ValueType, Values, Words,
} from "../../contracts/component.ts";
import { openItem } from "../../contracts/detail.ts";
import { finishTask, priorities, reopenTask, statuses } from "../../contracts/task.ts";
import type { Json, Revision } from "../../kernel/index.ts";
import { period, saysPeriod, saysSpan, span, type Period } from "../../shared/block/days.ts";
import { both, dayOnPaper, dayText, dayWords, joined, say } from "../../shared/block/say.ts";
import { order, type Sort } from "../../shared/block/sources.ts";
import {
  ALONE, choices, names, PEOPLE, text, THIS_NOTE, whole, yes, type Options,
} from "../../shared/block/values.ts";
import { find, words } from "../../shared/block/words.ts";

interface ItemField {
  readonly words: Words;
  readonly also?: readonly string[];
  readonly boardField: string;
  readonly is: "choice" | "project" | "person" | "label" | "note" | "day" | "yes";
  readonly options?: Options;
  readonly teamOnly?: true;
  readonly onlyDone?: true;
  readonly alone?: Words;
}

interface ListedTask {
  readonly key: string;
  readonly title: string;
  readonly status: string;
  readonly priority?: string;
  readonly due?: string | null;
  readonly finished?: string | null;
  readonly project?: string | null;
  readonly assignees?: readonly string[];
  readonly tags?: readonly string[];
  readonly files?: readonly string[];
  readonly waits?: boolean;
  readonly archived?: boolean;
  readonly private?: boolean;
  readonly revision?: Revision;
}

function asStrings(raw: unknown): readonly string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.filter((one): one is string => typeof one === "string");
}

function readListedTask(raw: Json, fallbackId: string): ListedTask {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { key: fallbackId, title: fallbackId, status: "todo" };
  }
  const rec = raw as Readonly<Record<string, Json>>;
  const str = (k: string): string | undefined => typeof rec[k] === "string" ? rec[k] : undefined;
  const nullableStr = (k: string): string | null | undefined =>
    rec[k] === null ? null : typeof rec[k] === "string" ? rec[k] : undefined;
  const flag = (k: string): boolean | undefined => typeof rec[k] === "boolean" ? rec[k] : undefined;
  const priority = str("priority");
  const due = nullableStr("due");
  const finished = nullableStr("finished");
  const project = nullableStr("project");
  const assignees = asStrings(rec["assignees"]);
  const tags = asStrings(rec["tags"]);
  const files = asStrings(rec["files"]);
  const waits = flag("waits");
  const archived = flag("archived");
  const isPrivate = flag("private");
  const revision = str("revision") as Revision | undefined;
  return {
    key: str("key") ?? fallbackId,
    title: str("title") ?? fallbackId,
    status: str("status") ?? "todo",
    ...(priority !== undefined ? { priority } : {}),
    ...(due !== undefined ? { due } : {}),
    ...(finished !== undefined ? { finished } : {}),
    ...(project !== undefined ? { project } : {}),
    ...(assignees !== undefined ? { assignees } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(files !== undefined ? { files } : {}),
    ...(waits !== undefined ? { waits } : {}),
    ...(archived !== undefined ? { archived } : {}),
    ...(isPrivate !== undefined ? { private: isPrivate } : {}),
    ...(revision !== undefined ? { revision } : {}),
  };
}

const STATUS_OPTIONS: Options = [
  { id: "backlog", words: words(statuses.backlog.en, statuses.backlog.zh) },
  {
    id: "todo",
    words: words("To do", statuses.todo.zh),
    also: ["to-do", "todo", "未开始"],
    not: {
      names: ["open", "unfinished", "undone", "未完成", "没完成", "没做完"],
      says: words(
        "Without a `status` line every unfinished task is listed already: to do, in progress and in review.",
        "不写 `status`，没做完的就都会列出来：待处理、进行中、待验收。",
      ),
    },
  },
  { id: "in-progress", words: words(statuses["in-progress"].en, statuses["in-progress"].zh), also: ["doing", "wip", "started", "正在做"] },
  { id: "in-review", words: words("In review", statuses["in-review"].zh), also: ["review"] },
  { id: "done", words: words(statuses.done.en, statuses.done.zh), also: ["complete", "completed", "finished", "完成"] },
  { id: "canceled", words: words(statuses.canceled.en, statuses.canceled.zh), also: ["cancelled", "取消"] },
];

const PRIORITY_OPTIONS: Options = [
  { id: "urgent", words: words(priorities.urgent.en, priorities.urgent.zh) },
  { id: "high", words: words(priorities.high.en, priorities.high.zh) },
  { id: "medium", words: words(priorities.medium.en, priorities.medium.zh), also: ["normal"] },
  { id: "low", words: words(priorities.low.en, priorities.low.zh) },
];

const TASK_FIELDS: Readonly<Record<string, ItemField>> = {
  status: { words: words("Status", "状态"), also: ["state"], boardField: "status", is: "choice", options: STATUS_OPTIONS },
  project: { words: words("Project", "项目"), boardField: "project", is: "project" },
  due: { words: words("Due", "截止日期"), also: ["deadline", "due date", "截止", "到期"], boardField: "due", is: "day" },
  finished: { words: words("Finished", "完成日期"), also: ["done on", "finished on", "completed on", "完成于"], boardField: "finished", is: "day", onlyDone: true },
  assignee: { words: words("Assignee", "负责人"), also: ["who", "assigned to", "assignees", "谁做", "负责"], boardField: "assignees", is: "person", alone: words("Agent", "Agent") },
  priority: { words: words("Priority", "优先级"), boardField: "priority", is: "choice", options: PRIORITY_OPTIONS },
  tags: { words: words("Tags", "标签"), also: ["tag", "label", "labels"], boardField: "tags", is: "label" },
  note: { words: words("Note", "笔记"), also: ["page", "notes", "页面"], boardField: "files", is: "note" },
  blocked: { words: words("Blocked", "等待"), also: ["waiting", "受阻", "在等别的"], boardField: "waits", is: "yes" },
};

const SPACES: Readonly<Record<"project" | "person" | "label" | "note", Words>> = {
  project: words("names of projects, with commas; `not …` leaves them out, `none` is without one", "项目名，用逗号隔开；`not …` 是排除，`none` 是没有项目"),
  person: words("`me`, `my agents`, or names of people and agents, with commas; also `not …` and `none`", "`me`（我）、`my agents`（我的 Agent），或人和 Agent 的名字，用逗号隔开；也可以写 `not …` 和 `none`"),
  label: words("tags, with commas; also `not …` and `none`", "标签，用逗号隔开；也可以写 `not …` 和 `none`"),
  note: words("`this note`, or names of notes; also `not …` and `none`", "`this note`（这篇笔记），或笔记名；也可以写 `not …` 和 `none`"),
};
const AGENTS = words("`me`, `my agents`, or the name of an agent, with commas; also `not …` and `none`", "`me`（我）、`my agents`（我的 Agent），或某个 Agent 的名字，用逗号隔开；也可以写 `not …` 和 `none`");

const DEFAULT_SORTS = ["due", "priority"] as const;
const DEFAULT_FACTS_TEAM = ["assignee", "due"] as const;
const DEFAULT_FACTS_ALONE = ["project", "due"] as const;

type NamedWithWords = NamedChoice & { readonly words: Words };

function isPrivateNote(here: Here): boolean {
  if (here.workspace === "alone") return true;
  if (!here.note) return false;
  return here.note.split(/[\\/]/).slice(0, -1).some(part => {
    const name = part.trim().replace(/[. ]+$/, "").normalize("NFC").toLowerCase();
    return name === "私有" || name === "私人" || name === "private";
  });
}

function lineOf(field: ItemField, alone: boolean): BlockLine {
  const more = {
    words: field.words,
    ...(field.also ? { also: field.also } : {}),
    ...(field.teamOnly ? { teamOnly: true as const } : {}),
  };
  switch (field.is) {
    case "choice": return { ...more, takes: choices(field.options ?? []) };
    case "day": return { ...more, takes: period() };
    case "yes": return { ...more, takes: yes() };
    default: return { ...more, takes: names(field.is, alone && field.is === "person" ? AGENTS : SPACES[field.is]) };
  }
}

const ticked = (all: readonly NamedWithWords[], zh: boolean): string =>
  all.map(one => zh ? `\`${one.id}\`（${one.words.zh}）` : `\`${one.id}\``).join(zh ? "、" : ", ");

function fieldNames(all: readonly NamedWithWords[], many: boolean): ValueType<string | readonly string[]> {
  const base = choices(all);
  return {
    name: many ? "fields" : "field",
    options: all,
    schema: many
      ? { type: "array", items: { type: "string", enum: all.map(one => one.id) } }
      : { type: "string", enum: all.map(one => one.id) },
    says: many
      ? words(`which facts stand beside each entry: ${ticked(all, false)}`, `每一项旁边写哪些：${ticked(all, true)}`)
      : words(`one field: ${ticked(all, false)}`, `一个字段：${ticked(all, true)}`),
    read(raw) {
      const got = base.read(raw);
      if ("wrong" in got && got.propose) return got;
      if ("wrong" in got || !Array.isArray(got.value) || got.value.includes(null) || (!many && got.value.length !== 1)) {
        return {
          wrong: words(
            `Write ${many ? "the fields that should stand there" : "one field"}: ${all.map(one => one.id).join(", ")}.`,
            `这里写${many ? "要显示的字段" : "一个字段"}：${all.map(one => `${one.id}（${one.words.zh}）`).join("、")}。`,
          ),
        };
      }
      const picked = got.value.filter((one): one is string => typeof one === "string");
      return { value: many ? picked : picked[0]!, ...(got.loose ? { loose: true as const } : {}) };
    },
    write: value => Array.isArray(value) ? value.join(", ") : String(value),
  };
}

function teamed<T>(type: ValueType<T>, others: readonly NamedWithWords[]): ValueType<T> {
  if (!others.length) return type;
  return {
    ...type,
    read: raw => {
      const hit = raw.split(/[,，、]/).map(one => find(one.replace(/\bdesc\b/i, ""), others)).find(Boolean);
      return hit ? { wrong: ALONE(hit.hit.id) } : type.read(raw);
    },
  };
}

function linesIn(alone: boolean): BlockLines {
  const usable = Object.entries(TASK_FIELDS)
    .filter(([, field]) => !(alone && field.teamOnly))
    .map(([id, field]): [string, ItemField] => [
      id,
      alone && field.alone
        ? { ...field, words: field.alone, also: [...(field.also ?? []), field.words.en, field.words.zh] }
        : field,
    ]);
  const all: readonly NamedWithWords[] = usable.map(([id, field]) => ({
    id,
    words: field.words,
    ...(field.also ? { also: field.also } : {}),
  }));
  const byName = (written: string): string | null => find(written, all)?.hit.id ?? null;
  const others: readonly NamedWithWords[] = alone
    ? Object.entries(TASK_FIELDS)
      .filter(([, field]) => field.teamOnly)
      .map(([id, field]) => ({ id, words: field.words, ...(field.also ? { also: field.also } : {}) }))
    : [];
  const defaultFacts = alone ? DEFAULT_FACTS_ALONE : DEFAULT_FACTS_TEAM;
  const fieldEntries = alone
    ? [...usable, ...Object.entries(TASK_FIELDS).filter(([, field]) => field.teamOnly)]
    : usable;
  return {
    ...Object.fromEntries(fieldEntries.map(([id, field]) => [id, lineOf(field, alone)])),
    search: { words: words("Search", "搜索"), also: ["contains", "text", "包含"], takes: text(100) },
    done: {
      words: words("Done ones", "已完成的"),
      also: ["show done", "completed"],
      takes: whole(0, 50, true),
      without: words("done ones are hidden and counted", "已完成的不列出，只说有几项"),
    },
    group: {
      words: words("Group", "分组"),
      also: ["group by", "groupBy", "按什么分组"],
      takes: teamed(fieldNames(all, false), others),
      without: words("one list", "不分组"),
      look: true,
    },
    order: {
      words: words("Order", "排序"),
      also: ["sort", "sort by", "order by", "sortBy", "orderBy", "按什么排"],
      takes: teamed(order(all, byName), others),
      without: words(`by ${DEFAULT_SORTS.join(", ")}`, `按 ${DEFAULT_SORTS.join("、")}`),
      look: true,
    },
    fields: {
      words: words("Fields", "字段"),
      also: ["columns", "show", "列"],
      takes: teamed(fieldNames(all, true), others),
      without: words(defaultFacts.join(", "), defaultFacts.join("、")),
      look: true,
    },
    levels: {
      words: words("Levels", "层级"),
      also: ["subtasks", "tree"],
      takes: yes(),
      without: words("subtasks stand below their task", "子任务排在父任务下面"),
      look: true,
    },
    limit: {
      words: words("At most", "最多几项"),
      also: ["max", "top", "count", "rows", "数量"],
      takes: whole(1, 50),
      without: words("ten, then the way to the board", "十项，其余到看板里看"),
      look: true,
    },
  };
}

const heading = (field: ItemField, here: Here): string =>
  ((here.workspace === "alone" && field.alone) || field.words)[here.language];

const isStranger = (field: ItemField, value: unknown, here: Here): boolean =>
  here.workspace === "alone"
  && field.is === "person"
  && typeof value === "string"
  && value !== ""
  && value !== here.me
  && !here.myAgents.includes(value)
  && !value.startsWith(`${here.me}/`);

function filterOf(field: ItemField, value: unknown, here: Here): Filter {
  if (field.is === "day") {
    if (value === null) return [null];
    if (typeof value === "object" && "until" in value) {
      const d = span(value as Exclude<Period, null>, here.today);
      return d.from !== undefined && d.to !== undefined ? { from: d.from, to: d.to } : d.from !== undefined ? { from: d.from } : d.to !== undefined ? { to: d.to } : [];
    }
    return value as Filter;
  }
  if (field.is === "yes") return [Boolean(value)];
  const term = (one: unknown): readonly (string | number | boolean | null | { readonly ref: "me" | "my-agents" | "note" | "today" })[] => {
    if (field.is === "person" && one === "me") return [{ ref: "me" }, ...(here.workspace === "alone" ? [null] : [])];
    if (field.is === "person" && one === "my agents") return [{ ref: "my-agents" }];
    if (field.is === "note" && one === THIS_NOTE.id) return [{ ref: "note" }];
    return [one === null || typeof one === "string" || typeof one === "number" || typeof one === "boolean" ? one : String(one)];
  };
  if (Array.isArray(value)) return value.flatMap(term);
  if (value && typeof value === "object" && "not" in value && Array.isArray((value as { readonly not: unknown }).not)) {
    return { not: (value as { readonly not: readonly unknown[] }).not.flatMap(term) };
  }
  return [];
}

const wantsDone = (values: Values): boolean =>
  Object.entries(TASK_FIELDS).some(([id, field]) => field.onlyDone && Object.hasOwn(values, id));

function viewOf(values: Values, here: Here): BoardView {
  const filters: Record<string, Filter> = {};
  for (const [id, field] of Object.entries(TASK_FIELDS)) {
    if (!Object.hasOwn(values, id)) continue;
    filters[field.boardField] = filterOf(field, values[id], here);
  }
  const groupId = typeof values["group"] === "string" ? values["group"] : undefined;
  const groupField = groupId ? TASK_FIELDS[groupId]?.boardField ?? groupId : undefined;
  const sortList = Array.isArray(values["order"]) ? values["order"] as readonly Sort[] : DEFAULT_SORTS.map((field): Sort => ({ field }));
  const orderList = sortList.map(one => ({
    field: TASK_FIELDS[one.field]?.boardField ?? one.field,
    ...(one.direction ? { direction: one.direction } : {}),
  }));
  const statusVal = values["status"];
  const statusMentionsClosed = Array.isArray(statusVal) && (statusVal.includes("done") || statusVal.includes("canceled"));
  const rawDone = values["done"];
  const doneVal: number | "all" = rawDone === "all" || typeof rawDone === "number"
    ? rawDone
    : (wantsDone(values) || statusMentionsClosed ? "all" : 0);
  return {
    layout: "list",
    ...(typeof values["search"] === "string" && values["search"] ? { search: values["search"] } : {}),
    ...(Object.keys(filters).length ? { filters } : {}),
    ...(groupField ? { group: groupField } : {}),
    order: orderList,
    levels: values["levels"] !== false,
    done: doneVal,
    ...(Array.isArray(statusVal) && statusVal.includes("canceled") ? { showCanceled: true } : {}),
  };
}

function labelOf(field: ItemField, value: unknown, here: Here, onPaper = false): string {
  if (value === null || value === undefined || value === "") return say(here, "none", "无");
  if (value === "me" && field.is === "person") return onPaper ? here.nameOf(here.me) : PEOPLE[0].words[here.language];
  if (value === "my agents" && field.is === "person") {
    return onPaper
      ? here.myAgents.map(here.nameOf).join(say(here, " or ", "或")) || PEOPLE[1].words[here.language]
      : PEOPLE[1].words[here.language];
  }
  if (value === THIS_NOTE.id && field.is === "note") {
    return onPaper && here.note ? here.nameOf(here.note) : THIS_NOTE.words[here.language];
  }
  const option = field.options?.find(one => one.id === value)?.words;
  if (option) return option[here.language];
  if (field.is === "yes") return say(here, value ? "yes" : "no", value ? "是" : "否");
  const raw = String(value);
  const called = here.nameOf(raw);
  if (field.is === "person" && called === raw && raw.includes("/")) return raw.slice(raw.indexOf("/") + 1);
  return called;
}

function querySentence(values: Values, here: Here, onPaper: boolean): string {
  const days = (value: Period, language: "en" | "zh"): string =>
    onPaper
      ? saysSpan(value, here.today, language, day => dayOnPaper(day, here))
      : saysPeriod(value, language, day => dayWords(day, here, false));
  const parts: string[] = [];
  for (const [id, field] of Object.entries(TASK_FIELDS)) {
    if (!Object.hasOwn(values, id)) continue;
    const value = values[id];
    const head = heading(field, here);
    if (field.is === "day") {
      parts.push(say(here, `${head.toLowerCase()} ${days(value as Period, "en")}`, joined(head, days(value as Period, "zh"))));
      continue;
    }
    if (field.is === "yes") {
      parts.push(say(here, value ? head.toLowerCase() : `not ${head.toLowerCase()}`, value ? head : `不${head}`));
      continue;
    }
    const not = !Array.isArray(value);
    const asked = not ? (value as { readonly not: readonly unknown[] }).not : value as readonly unknown[];
    if (here.workspace === "alone" && field.alone && !not && asked.length === 1 && asked[0] === "me") {
      parts.push(say(here, "without an agent", "不交给 Agent 的"));
      continue;
    }
    const listed = asked.map(one => labelOf(field, one, here, onPaper)).join(say(here, " or ", "或"));
    parts.push(say(here, `${head.toLowerCase()} ${not ? "not " : ""}${listed}`, joined(`${head}${not ? "不是" : "是"}`, listed)));
  }
  if (typeof values["search"] === "string" && values["search"]) {
    parts.push(say(here, `with “${values["search"]}”`, `含“${values["search"]}”`));
  }
  const allStatuses = Object.hasOwn(values, "status") || wantsDone(values) || (values["done"] !== undefined && values["done"] !== 0);
  const what = allStatuses ? say(here, "tasks", "任务") : say(here, "open tasks", "没做完的任务");
  return parts.length
    ? say(here, `${what[0]!.toUpperCase()}${what.slice(1)}: ${parts.join(", ")}`, `${what}：${parts.join("，")}`)
    : say(here, `All ${what}`, `全部${what}`);
}

function itemFieldValue(item: ListedTask, id: string): unknown {
  switch (id) {
    case "status": return item.status;
    case "project": return item.project ?? null;
    case "due": return item.due ?? null;
    case "finished": return item.finished ? item.finished.slice(0, 10) : null;
    case "assignee": return item.assignees ?? [];
    case "priority": return item.priority === "none" ? null : (item.priority ?? null);
    case "tags": return item.tags ?? [];
    case "note": return item.files ?? [];
    case "blocked": return item.waits ?? false;
    default: return null;
  }
}

export const tasksKindCode: KindCode<Values, BoardAnswer> = {
  lines: linesIn(false),
  linesAlone: linesIn(true),
  check(values) {
    const status = values["status"];
    return (Array.isArray(status) || wantsDone(values)) && values["done"] !== undefined
      ? [{
        at: "done",
        says: words("Another line says already which ones are shown. Leave `done` out.", "别的行已经写明显示哪些，去掉 `done` 就行。"),
        to: null,
      }]
      : [];
  },
  asks: (values, here): Said => both(querySentence(values, here, false), querySentence(values, here, true)),
  wants: (values, here) => ({
    ask: {
      read: listBoard,
      with: {
        of: "task",
        view: viewOf(values, here),
        limit: boardLimits.page,
        ...(!isPrivateNote(here) ? { shared: true } : {}),
      },
    },
  }),
  shows(values, { answer: data }, here, title): Shown {
    const most = typeof values["limit"] === "number" ? values["limit"] : 10;
    const group = typeof values["group"] === "string" ? values["group"] : undefined;
    const alone = here.workspace === "alone";
    const fixed = (id: string): boolean =>
      id === group || (Array.isArray(values[id]) && (values[id] as readonly unknown[]).length === 1);
    const defaultFacts = alone ? DEFAULT_FACTS_ALONE : DEFAULT_FACTS_TEAM;
    const explicitFields = Array.isArray(values["fields"]) ? values["fields"].filter((one): one is string => typeof one === "string") : undefined;
    const facts = explicitFields
      ?? [
        ...defaultFacts,
        ...Object.keys(TASK_FIELDS).filter(id => TASK_FIELDS[id]!.onlyDone && Object.hasOwn(values, id)),
      ].filter(id => !fixed(id) && !(alone && (TASK_FIELDS[id]!.alone || TASK_FIELDS[id]!.teamOnly))).slice(0, 2);

    const strangers = new Set<string>();
    const factOf = (id: string, item: ListedTask): ListRow["facts"][number] => {
      const field = TASK_FIELDS[id]!;
      const raw = itemFieldValue(item, id);
      const known = (Array.isArray(raw) ? raw : [raw]).filter(one =>
        one !== undefined && one !== null && one !== "" && !isStranger(field, one, here));
      if (!known.length) return { text: "" };
      if (field.is !== "day") {
        return { text: known.map(one => labelOf(field, one, here)).join(say(here, ", ", "、")) };
      }
      const day = String(known[0]!).slice(0, 10);
      const open = !item.archived && item.status !== "done" && item.status !== "canceled";
      const late = open && day < here.today;
      return {
        text: both(dayText(day, here, open), dayOnPaper(day, here)),
        ...(late ? { tone: "late" as const } : {}),
      };
    };

    const rowOf = (row: Extract<BoardAnswer["rows"][number], { readonly kind: "item" }>): ListRow => {
      const item = readListedTask(row.item, row.id);
      for (const [id, field] of Object.entries(TASK_FIELDS)) {
        const val = itemFieldValue(item, id);
        const list = Array.isArray(val) ? val : [val];
        if (list.some(one => isStranger(field, one, here))) strangers.add(item.key);
      }
      const state: ListRow["state"] = item.archived || item.status === "canceled"
        ? null
        : item.status === "done" ? "done" : "open";
      const canTick = !here.archived && !item.archived && item.status !== "canceled";
      return {
        id: item.key,
        text: item.title,
        level: row.level,
        state,
        status: labelOf(TASK_FIELDS["status"]!, item.status, here),
        facts: facts.map(id => factOf(id, item)),
        ...(!here.archived ? { open: { does: openItem.id, with: { item: item.key } } } : {}),
        ...(canTick ? {
          tick: {
            does: item.status === "done" ? reopenTask.id : finishTask.id,
            with: { tasks: [item.key] },
            ...(item.revision ? { expect: item.revision } : {}),
          },
        } : {}),
      };
    };

    const groups: { name: string | null; count: number; rows: ListRow[] }[] = [];
    const groupField = group === undefined ? undefined : TASK_FIELDS[group];
    const groupName = (value: unknown, fallback: string): string => {
      if (groupField && isStranger(groupField, value, here)) return say(here, "not in this space", "不在这个空间");
      if (groupField) return labelOf(groupField, value, here);
      return fallback;
    };

    let left = most;
    let current = -1;
    let totalItems = 0;
    for (const one of data.rows) {
      if (one.kind !== "item") {
        if (one.empty) continue;
        const name = groupName(one.value, one.label);
        const same = groups.findIndex(other => other.name === name);
        if (same < 0) {
          groups.push({ name, count: one.count, rows: [] });
          current = groups.length - 1;
        } else {
          groups[same]!.count += one.count;
          current = same;
        }
        continue;
      }
      const parsed = readListedTask(one.item, one.id);
      if (parsed.private && !isPrivateNote(here)) continue;
      totalItems += 1;
      if (current < 0) {
        groups.push({ name: null, count: data.count, rows: [] });
        current = 0;
      }
      if (left > 0) {
        groups[current]!.rows.push(rowOf(one));
        left -= 1;
      }
    }

    const shownRows = groups.reduce((sum, one) => sum + one.rows.length, 0);
    const totalCount = Math.max(data.count, totalItems);
    const remaining = Math.max(0, totalCount - shownRows);
    const part: ListPart = {
      part: "list",
      head: say(here, "Tasks", "任务"),
      facts: facts.map(id => heading(TASK_FIELDS[id]!, here)),
      statusSaid: group === "status" || facts.includes("status"),
      groups: groups.filter(one => one.rows.length > 0),
      ...(remaining > 0 ? {
        more: {
          count: remaining,
          act: { does: openBoard.id, with: { of: "task", view: viewOf(values, here) } },
        },
      } : {}),
    };
    const hiddenDone = data.hidden.done;
    const notes: Said[] = [
      both(querySentence(values, here, false), querySentence(values, here, true)),
      ...(hiddenDone > 0 ? [say(here, hiddenDone === 1 ? "1 more is done" : `${hiddenDone} more are done`, `另有 ${hiddenDone} 项已完成`)] : []),
      ...(strangers.size > 0 ? [say(here, strangers.size === 1 ? "1 of these names somebody who isn't in this space" : `${strangers.size} of these name somebody who isn't in this space`, `其中 ${strangers.size} 项写着不在这个空间的人`)] : []),
    ];
    return {
      title,
      says: querySentence(values, here, false),
      parts: shownRows > 0 ? [part] : [],
      notes,
      alive: true,
      ...(shownRows > 0 ? {} : { empty: say(here, "No task fits.", "没有符合的任务。") }),
    };
  },
};
