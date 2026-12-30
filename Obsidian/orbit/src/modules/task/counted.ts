import { statusStamp } from "./old/finished.ts";
import { did, type Counted, type CountedSource, type MetricId } from "../../contracts/metrics.ts";
import { nameOfAssignee, statuses, tasks, type Status } from "../../contracts/task.ts";
import type { About, Stamp } from "../../kernel/index.ts";
import { creditedPerson } from "../../shared/record-credit.ts";
import { closed } from "../../shared/tasks.ts";
import type { Work } from "./work.ts";

export const countedTasks = (work: Work): CountedSource => ({
  read(look) {
    const found: (Counted | null)[] = [];
    const workspace = work.context.workspace.kind;
    const activity = (metric: MetricId, stamp: Stamp | null | undefined, about: About) => {
      const event = did(metric, stamp, about);
      if (workspace === "solo" || event?.by?.person !== "me" || event.old || event.private) return event;
      const person = creditedPerson(stamp, { workspace, identity: work.identity });
      return person ? { ...event, by: { ...event.by, person } } : event;
    };
    for (const row of look.all(tasks)) {
      found.push(activity("task.created", row.$.made, row.$));
      if (row.status === "done") found.push(activity("task.done", statusStamp(row, look.wrote(tasks, row.key, "status")), row.$));
      for (const one of row.assignees) {
        const given = did("task.assigned", look.wrote(tasks, row.key, "assignees", nameOfAssignee(one)), row.$);
        if (one.to === "agent") found.push(given);
        else if (given && (given.by?.agent || given.by?.person !== one.person)) found.push({ ...given, to: [one.person], bond: "assign" });
      }
    }
    return found.filter(one => one !== null);
  },
  now(look, today) {
    const by = Object.fromEntries(Object.keys(statuses).map(id => [id, 0])) as Record<Status, number>;
    let open = 0, overdue = 0;
    for (const row of look.all(tasks)) {
      if (row.archived) continue;
      by[row.status] += 1;
      if (closed(row)) continue;
      open += 1;
      if (row.due && row.due < today) overdue += 1;
    }
    return [
      { metric: "task.open", n: open, parts: (Object.keys(statuses) as Status[]).map(id => ({ id, name: statuses[id], n: by[id] })) },
      { metric: "task.overdue", n: overdue },
    ];
  },
});
