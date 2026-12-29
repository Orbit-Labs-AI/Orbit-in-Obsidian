import type { KindCode, Shown, ValueType } from "../../contracts/component.ts";
import { bare } from "../../shared/block/values.ts";
import { words } from "../../shared/block/words.ts";

export const doesValue: ValueType<unknown> = {
  name: "operation",
  says: words("the exact name of one operation, such as `task.create`", "一个操作的准确名称，例如 `task.create`"),
  schema: { type: "string", pattern: "^[a-z][a-z-]*\\.[a-z][a-z-]*$" },
  read: raw => {
    const id = bare(raw);
    return /^[a-z][a-z-]{0,40}\.[a-z][a-z-]{0,60}$/.test(id)
      ? { value: id }
      : { wrong: words(`“${id.slice(0, 40)}” is not a valid operation. Enter its exact name, such as task.create.`, `“${id.slice(0, 40)}” 不是有效的操作。请填写准确的名称，例如 task.create。`) };
  },
  write: String,
};

export const buttonCode: KindCode = {
  inputs: {},
  lines: {
    does: {
      words: words("Does", "做什么"),
      also: ["action", "operation", "op", "command", "执行", "操作"],
      needed: true,
      takes: doesValue,
    },
  },
  wants: () => ({}),
  shows(_values, { bound }, here, title): Shown {
    const label = title || bound!.name[here.language];
    return {
      title: "",
      says: `${label}: ${bound!.says}`,
      parts: [{ part: "button", label, act: bound!.act, says: bound!.says }],
    };
  },
};
