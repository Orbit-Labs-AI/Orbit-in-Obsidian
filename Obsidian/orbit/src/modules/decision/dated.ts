import type { Dated, DatedSource } from "../../contracts/calendar.ts";
import { decisions, standing, updateDecision, type DecisionKey } from "../../contracts/decision.ts";
import { act } from "../../contracts/detail.ts";
import type { Context, Day } from "../../kernel/index.ts";
import { samePerson } from "../../shared/author.ts";
import { endOfDay, localDay } from "../../shared/day.ts";
import { links } from "./read.ts";

const pad = (n: number) => String(n).padStart(2, "0");
/** A deadline that is a day ends with it and has no hour of its own. */
const hourOf = (at: string, day: Day) => { const time = new Date(at); return time.toISOString() === endOfDay(day) ? null : pad(time.getHours()) + ":" + pad(time.getMinutes()); };

export const datedDecisions = (context: Context): DatedSource => ({
  read(look, { from, to, today, late }) {
    const solo = context.workspace.kind === "solo", rows = [...look.all(decisions)], replaced = links(rows), found: Dated[] = [];
    for (const row of rows) {
      const isDecided = standing(row) !== null, day = isDecided ? row.again : row.closes && localDay(row.closes) as Day;
      if (!day || row.archived || replaced.has(row.key) || (day < from || day > to) && !(late && day < today)) continue;
      found.push({
        item: row.key, sort: isDecided ? "again" : "closes", day, time: isDecided ? null : hourOf(row.closes!, day), title: row.question, under: null, project: null,
        mark: null, over: false, private: row.$.private, mine: solo || samePerson(row.$.made, context.me), revision: row.$.revision,
      });
    }
    return found;
  },
  move({ item, sort, revision }, to, stay) {
    const row = stay.get(decisions, item as DecisionKey);
    if (!row || !revision) return { zh: "决策已改变，请重新查看", en: "The decision changed. Review it again." };
    if (sort === "closes" && stay.workspace.kind === "team") return { zh: "请在决策里修改截止时间", en: "Change the deadline in the decision itself" };
    return act(updateDecision, sort === "closes" ? { decision: row.key, closes: to } : { decision: row.key, set: { again: to } }, [revision]);
  },
});
