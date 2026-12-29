import type { NamedChoice, TableSource, Taken, ValueType, Words } from "../../contracts/component.ts";
import { dayIn } from "./days.ts";
import { limits } from "./limits.ts";
import { bare, EMPTY, items, plainName, quoted, UNCLOSED, unquote } from "./values.ts";
import { same, words } from "./words.ts";

const TABLES = {
  above: ["tableabove", "above", "上面表", "上面表格", "上表", "上面"],
  below: ["tablebelow", "below", "下面表", "下面表格", "下表", "下面"],
} as const;
/** `statistics`: this kind can also show what Orbit counts itself. */
export const source = (statistics = false): ValueType<TableSource> => ({
  name: "source",
  says: words(
    `\`table above\`, \`table below\`${statistics ? ", `statistics`" : ""} or a link to a table such as \`"[[#^counts]]"\``,
    `\`table above\`（上面的表）、\`table below\`（下面的表）${statistics ? "、`statistics`（统计）" : ""}，或指向表格的链接如 \`"[[#^counts]]"\``,
  ),
  schema: { type: "string", examples: ["table above", "[[#^counts]]"] },
  read(raw): Taken<TableSource> {
    const plain = unquote(bare(raw)), key = same(plain.replace(/^(?:the|this)\s+/i, "").replaceAll("的", ""));
    const understood = (value: TableSource): Taken<TableSource> => written(value) === plain ? { value } : { value, loose: true };
    for (const place of ["above", "below"] as const) if ((TABLES[place] as readonly string[]).includes(key)) return understood({ table: place });
    if (statistics && ["statistics", "统计"].includes(key)) return understood({ statistics: true });
    const link = /^!?\[\[([^\]|]{1,200})(?:\|[^\]]*)?\]\]$/u.exec(plain)?.[1], id = /^#?\^([\w-]{1,60})$/.exec(plain)?.[1];
    if (link ?? id) return understood({ link: link ?? `#^${id}` });
    const short = plain.slice(0, 40);
    return {
      wrong: words(`“${short}” is not a valid data source. Write \`table above\`, \`table below\` or a link to a table.`, `“${short}” 不是有效的数据来源。可以写 \`table above\`（上面的表）、\`table below\`（下面的表）或指向表格的链接。`),
      ...(/table|表/iu.test(plain) && { propose: "table above" }),
    };
  },
  write: value => quoted(written(value)),
});
const written = (value: TableSource): string => "table" in value ? `table ${value.table}` : "link" in value ? `[[${value.link}]]` : "statistics";

export const VERBS = {
  sum: { en: "sum of", zh: ["合计", "总和", "总计", "求和"], also: "total" },
  average: { en: "average of", zh: ["平均", "均值"], also: "avg|mean" },
  highest: { en: "highest", zh: ["最高", "最大"], also: "max|maximum" },
  lowest: { en: "lowest", zh: ["最低", "最小"], also: "min|minimum" },
  latest: { en: "latest", zh: ["最新", "最近"], also: "last" },
  different: { en: "different", zh: ["不同", "几种"], also: "distinct|unique" },
} as const;
export type Verb = keyof typeof VERBS;
export type Figure = { readonly verb: Verb; readonly column: string } | { readonly rows: true } | { readonly days: string } | { readonly metric: string };
export const METRIC = /^[a-z][a-z-]{0,40}\.[a-z][a-z.-]{0,60}$/;

function counted(text: string): Figure | null {
  for (const [verb, { en, zh, also }] of Object.entries(VERBS) as [Verb, (typeof VERBS)[Verb]][]) {
    const said = new RegExp(`^(?:${en}|${verb}|${also})(?: of)?\\s+(.{1,200})$`, "iu").exec(text);
    const called = new RegExp(`^(?:${verb}|${also})\\s*\\(\\s*(.{1,200}?)\\s*\\)$`, "iu").exec(text);
    const word = zh.find(one => text.startsWith(one) && text.length > one.length);
    const column = (said ?? called)?.[1] ?? (word && text.slice(word.length).replace(/^的/u, ""));
    if (column) return { verb, column: plainName(column) };
  }
  return null;
}
function figure(text: string): Figure | null {
  if (["rows", "行数", "条数"].includes(same(text))) return { rows: true };
  const until = /^(?:days (?:to|until|since)|距离?|还有)\s*(.+?)(?:还有几天|的天数)?$/iu.exec(text)?.[1];
  if (until && /^\d{4}/.test(until)) {
    const day = dayIn(until, "2000-01-01");
    if (day) return { days: day };
  }
  return counted(text) ?? (METRIC.test(text) ? { metric: text } : null);
}
const writtenFigure = (one: Figure): string => "metric" in one ? one.metric : "rows" in one ? "rows" : "days" in one ? `days to ${one.days}` : `${VERBS[one.verb].en} ${one.column}`;

export const figures = (): ValueType<readonly Figure[]> => ({
  name: "figures",
  names: {
    in: "column",
    of: value => value.flatMap(one => "column" in one ? [one.column] : "metric" in one ? [one.metric] : []),
    with: (value, to) => value.map(one => "column" in one ? { ...one, column: to(one.column) } : "metric" in one ? { metric: to(one.metric) } : one),
  },
  says: words(
    "up to six numbers, with commas: a metric such as `task.done`; a column as `sum of …`, `average of …`, `highest …`, `lowest …`, `latest …`, `different …`; `rows`; `days to 2027-01-29`",
    "最多六个数，用逗号隔开：指标如 `task.done`；某一列的 `sum of …`（合计）、`average of …`（平均）、`highest …`（最高）、`lowest …`（最低）、`latest …`（最近一个）、`different …`（有几种）；`rows`（行数）；`days to 2027-01-29`（还有几天）",
  ),
  schema: { type: "array", items: { type: "string" }, minItems: 1, maxItems: limits.numbers },
  read(raw) {
    const parts = items(raw), value: Figure[] = [];
    if (!parts) return { wrong: UNCLOSED };
    if (!parts.length) return { wrong: EMPTY };
    if (parts.length > limits.numbers) return { wrong: words(`These are ${parts.length} numbers; six fit side by side.`, `这里有 ${parts.length} 个数，并排最多六个。`) };
    for (const part of parts) {
      const got = figure(unquote(part)), name = plainName(part), short = part.slice(0, 40), example = `sum of ${name.slice(0, 20)}`;
      if (!got) return {
        wrong: words(`“${short}” is not a valid number. Write a metric such as task.done, or for example \`${example}\`.`, `“${short}” 不是有效的数值。可以写指标如 task.done，或例如 \`${example}\`（合计）。`),
        part, propose: `sum of ${name}`,
      };
      value.push(got);
    }
    return value.every((one, i) => writtenFigure(one) === unquote(parts[i]!)) ? { value } : { value, loose: true };
  },
  write: value => value.map(writtenFigure).map(quoted).join(", "),
});

export interface Sort { readonly field: string; readonly direction?: "asc" | "desc" }
const DOWN = /\s*(?:\b(?:desc|descending|newest first|latest first|highest first)|降序|倒序|从新到旧|从高到低)$/iu;
const UP = /\s*(?:\b(?:asc|ascending|oldest first)|升序|正序)$/iu;
export const order = (fields: readonly (NamedChoice & { readonly words: Words })[], find: (name: string) => string | null): ValueType<readonly Sort[]> => {
  const [first] = fields, zh = fields.map(one => `\`${one.id}\`（${one.words.zh}）`).join("、");
  return {
    name: "order", options: fields.map(({ id, words }) => ({ id, words })), schema: { type: "array", items: { type: "string" }, maxItems: fields.length },
    says: words(
      `fields, the first counts most; \`${first!.id} desc\` is the other way round: ${fields.map(one => `\`${one.id}\``).join(", ")}`,
      `按哪些字段排，先写的先比；\`${first!.id} desc\` 是倒序：${zh}`,
    ),
    read(raw) {
      const value: Sort[] = [];
      let loose = false;
      for (const part of items(raw) ?? [""]) {
        const name = part.replace(DOWN, "").replace(UP, "").replace(/^[-+]/, "").replace(/^按/u, ""), field = find(name);
        if (!field) return {
          part, wrong: words(
            `“${name}” is no field to sort by. There are: ${fields.map(one => one.id).join(", ")}.`,
            `不能按“${name}”排。可以写：${fields.map(one => `${one.id}（${one.words.zh}）`).join("、")}。`,
          ),
        };
        const sort: Sort = DOWN.test(part) || part.startsWith("-") ? { field, direction: "desc" } : { field };
        value.push(sort);
        loose ||= part !== writtenSort(sort);
      }
      return loose ? { value, loose: true } : { value };
    },
    write: value => value.map(writtenSort).join(", "),
  };
};
const writtenSort = ({ field, direction }: Sort): string => direction === "desc" ? `${field} desc` : field;
