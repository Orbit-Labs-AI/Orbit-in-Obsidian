import type { NumbersPart } from "../../../contracts/component.ts";
import { now } from "../../../shared/block/say.ts";
import { ActionRow, asWritten, h, Metric, type Child } from "../../../ui/index.ts";

export function drawNumbers({ items }: NumbersPart, title: string): Child {
  return h(ActionRow, {
    label: title ? asWritten(title) : ["数字", "Numbers"],
  }, items.map(({ label, value, means, change, goal }, index) => {
      const detail = [change, goal?.says].filter(Boolean).join(" · ");
      return h(Metric, {
        key: String(index), label: asWritten(now(label)), value: asWritten(now(value)), how: asWritten(means),
        ...(detail ? { change: asWritten(detail) } : {}),
        ...(goal ? { share: goal.share, tone: goal.met ? "ink" : "warn" } : {}),
      });
    }));
}
