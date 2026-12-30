import type { Project } from "../../contracts/project.ts";
import { Refusal, type Stay } from "../../kernel/index.ts";
import { endOfDay, isDay, localDay } from "../../shared/day.ts";
import { AlertBar, DateField, h, pair, state, type Ground, type Words } from "../../ui/index.ts";

export const manages = (stay: Stay, project?: Project) =>
  !stay.by.agent && (stay.workspace.kind === "solo" || stay.role() === "maintainer" || project?.lead === stay.me);

export function submission(ground: Ground) {
  const trouble = state<Words | null>(null);
  let busy = false;
  return {
    async run(call: () => PromiseLike<unknown>, done?: () => void) {
      if (busy) return;
      busy = true;
      trouble.value = null;
      try {
        await call();
        done?.();
      } catch (error) {
        if (error instanceof Refusal && error.says) trouble.value = pair(error.says);
        else {
          ground.report(error);
          trouble.value = ["没有完成，请重试。", "That didn’t work. Try again."];
        }
      } finally { busy = false; }
    },
    alert: () => trouble.value && h(AlertBar, { tone: "crit", text: trouble.value }),
  };
}

export function dateAndTime(stay: Stay, label: Words) {
  const day = state(""), time = state("");
  return {
    draw: () => h(DateField, { label, value: day, time, today: localDay(stay.now()),
      note: ["未指定时间时，按当天结束时计算。", "Without a time, this means the end of the day."] }),
    value() {
      const date = day.value;
      if (!isDay(date)) return null;
      return time.value ? new Date(date + "T" + time.value).toISOString() : endOfDay(date);
    },
    clear() { day.value = time.value = ""; },
  };
}
