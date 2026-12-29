import { statusStamp } from "./old/finished.ts";
import { did, type Counted, type CountedSource } from "../../contracts/metrics.ts";
import { nameOfAssignee, statuses, tasks, type Status } from "../../contracts/task.ts";
import { closed } from "../../shared/tasks.ts";

export const countedTasks: CountedSource = {
  read(look) {
    const found: (Counted | null)[] = [];
    for (const row of look.all(tasks)) {
      found.push(did("task.created", row.$.made, row.$));
      if (row.status === "done") found.push(did("task.done", statusStamp(row, look.wrote(tasks, row.key, "status")), row.$));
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
};
