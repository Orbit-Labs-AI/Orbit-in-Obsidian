import type { KindCode, Shown, TableSource } from "../../contracts/component.ts";
import { say } from "../../shared/block/say.ts";
import { source } from "../../shared/block/sources.ts";
import { nameList } from "../../shared/block/values.ts";
import { words } from "../../shared/block/words.ts";
import { doesValue } from "./button.ts";

export const ADD_ROW = "component.add-row";

export const formCode: KindCode = {
  inputs: { usual: ADD_ROW },
  lines: {
    into: {
      words: words("Into", "写到哪里"),
      also: ["to", "target", "table", "写到", "写入"],
      takes: source(false),
      without: words("the table above, when no `does` is there", "没有 `does` 时写到上面的表"),
    },
    does: {
      words: words("Does", "做什么"),
      also: ["action", "operation", "op", "执行", "操作"],
      takes: doesValue,
    },
    ask: {
      words: words("Ask", "要填什么"),
      also: ["fields", "inputs", "questions", "字段", "填写"],
      takes: nameList("field", words("columns or inputs to fill in, with commas", "要填的列或输入项，用逗号隔开")),
      without: words("every column that isn't filled in, or what the operation needs", "没填好的每一列，或操作必需的项"),
    },
  },
  check: values => values["into"] !== undefined && values["does"] !== undefined
    ? [{ at: "into", says: words("Write either `into` (a table) or `does` (an operation), not both.", "`into`（表格）和 `does`（操作）只写一个。") }]
    : [],
  wants: values => values["does"] === undefined ? { table: (values["into"] as TableSource | undefined) ?? { table: "above" } } : {},
  shows(_values, { bound }, here, title): Shown {
    if (!bound) {
      const waiting = say(here, "Waiting for the form’s destination.", "正在等待表单的写入位置。");
      return { title, says: waiting, parts: [], empty: waiting };
    }
    const { act, asked, name, says } = bound;
    const fields = asked.map(one => one.label);
    return {
      title,
      says: `${say(here, `Form: ${fields.join(", ")}`, `表单：${fields.join("、")}`)}. ${says}`,
      parts: [{ part: "form", fields: asked, label: name[here.language], act, says }],
    };
  },
};
