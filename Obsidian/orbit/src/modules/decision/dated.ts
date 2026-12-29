import type { Dated, DatedSource } from "../../contracts/calendar.ts";
import { decisions, updateDecision, type DecisionKey } from "../../contracts/decision.ts";
import { act } from "../../contracts/detail.ts";
import type { Context, Day } from "../../kernel/index.ts";
import { endOfDay, localDay } from "../../shared/day.ts";
import { poll, settled, showPoll, type Who } from "./poll.ts";
import { links } from "./read.ts";

const pad = (n: number) => String(n).padStart(2, "0");
/** A deadline that is a day ends with it and has no hour of its own. */
export const hourOf = (at: string, day: Day) => { const time = new Date(at); return time.toISOString() === endOfDay(day) ? null : pad(time.getHours()) + ":" + pad(time.getMinutes()); };

export const datedDecisions = (context: Context, who?: Who): DatedSource => ({
  read(look, { from, to, today, late, visibility }) {
    const now = context.now(), team = context.workspace.kind === "team", me = look.by.person, rows = [...look.all(decisions, visibility)], replaced = links(rows), found: Dated[] = [];
    if (visibility && !look.by.agent && me === context.me) for (const row of look.all(decisions)) if (row.$.private) rows.push(row);
    for (const row of rows) {
      const current = team ? poll(row, look, now, who) : null, closes = current?.closes ?? row.closes;
      const isDecided = settled(row, look, now, team, who) !== null, day = isDecided ? row.again : closes && localDay(closes) as Day;
      if (!day || row.archived || replaced.has(row.key) || (day < from || day > to) && !(late && day < today)) continue;
      found.push({
        item: row.key, sort: isDecided ? "again" : "closes", day, time: isDecided ? null : hourOf(closes!, day), title: row.question, under: null, project: null,
        mark: null, over: false, private: row.$.private, mine: !current || (isDecided ? current.owner === me : !!showPoll(row, current, me, true).reminder), revision: row.$.revision,
      });
    }
    return found;
  },
  move({ item, sort, revision }, to, stay) {
    const row = stay.get(decisions, item as DecisionKey);
    if (!row || !revision) return { zh: "决策已改变，请重新查看", en: "The decision changed. Check it again." };
    if (sort === "closes" && stay.workspace.kind === "team") return { zh: "请在决策里修改截止时间", en: "Change the deadline in the decision itself" };
    return act(updateDecision, sort === "closes" ? { decision: row.key, closes: to } : { decision: row.key, set: { again: to } }, [revision]);
  },
});
