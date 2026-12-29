import type { Found, WaitingSource } from "../../contracts/inbox.ts";
import type { ItemCode } from "../../contracts/detail.ts";
import { nameOfAssignee, tasks, updateTask, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Day as KernelDay, Eye, Stamp } from "../../kernel/index.ts";
import { authorOf, samePerson, writtenAt } from "../../shared/author.ts";
import type { Day } from "../../shared/day.ts";
import { beginningOf, nextStage, stageOf } from "../../shared/due.ts";
import { accepted, acceptorOf, address, identities, type Who } from "../../shared/held.ts";
import { closed } from "../../shared/tasks.ts";
import { rights } from "./rights.ts";
import type { Work } from "./work.ts";

const offered = ["accept", "accept-again", "finish"];
const versionedFields = ["title", "description", "due"] as const;

const contentRound = (look: Eye, key: TaskKey, base: string): string => {
  const edits = versionedFields.map(field => look.wrote(tasks, key, field)?.act ?? "").filter(Boolean);
  return edits.length ? `${base}|${edits.join("|")}` : base;
};

const assignedStamp = (look: Eye, row: Task, who: Who, me: string): Stamp | null => {
  for (const raw of row.assignees) {
    const wrote = look.wrote(tasks, row.key, "assignees", nameOfAssignee(raw));
    const resolved = address(raw, who, wrote);
    if (resolved?.to === "person" && resolved.person === me) return wrote;
  }
  return null;
};

export const waitingTasks = (work: Work, page: ItemCode): WaitingSource => ({
  read(look: Eye) {
    const { context, today } = work, { me } = context, solo = context.workspace.kind === "solo", who = identities(context.workspace.kind, me, context.device);
    const index = work.index(look, [], look.by.person !== me ? "shared" : undefined), found: Found[] = [];
    let next: Day | null = null;
    const changes = (day: Day | null) => { if (day && (!next || day < next)) next = day; };
    for (const row of index.rows.values()) {
      if (row.archived || row.status === "canceled") continue;
      const stage = row.due && !closed(row) ? stageOf(row.due, today) : null;
      if (row.due && !closed(row)) changes(nextStage(row.due, today));
      const asked = accepted(row, index.openBelow(row.key)), calls = asked === "asked" || asked === "again";
      if (!calls && (closed(row) || solo && stage === null)) continue;
      const { held } = rights(context, look, look.by, row), accepts = acceptorOf(held) === me;
      const own = held.assignees.some(one => one.to === "person" && one.person === me), nobody = !held.assignees.length && accepts;
      const near = stage !== null && (own || nobody || solo);
      const stamp = (calls ? look.wrote(tasks, row.key, "status") : own && !near ? assignedStamp(look, row, who, me) : look.wrote(tasks, row.key, "due")) ?? row.$.last;
      const author = authorOf(stamp), agent = author?.agent?.id ?? null;
      const kind = calls && accepts ? "accept" : closed(row) || row.status === "in-review" ? null : near ? "due" : own && !solo && row.status !== "in-progress" && author && !samePerson(stamp, me) ? "assigned" : null;
      if (!kind) continue;
      found.push({
        entry: `${kind}/${row.key}`, round: kind === "due" ? `${row.due} ${stage}` : contentRound(look, row.key, stamp.act), kind,
        item: row.key, title: row.title, line: null, where: row.parent ? look.nameOf(row.parent) : row.project ? look.nameOf(row.project) : null,
        since: kind === "due" ? null : writtenAt(stamp), due: row.due,
        from: kind !== "due" && author && (agent || !solo) ? { person: author.person, agent } : null, revision: row.$.revision,
        private: Boolean(row.$.private),
      });
    }
    return { entries: found, next: next ? beginningOf(next) : null };
  },
  steps({ item }, stay) {
    const now = page.now!(item, stay);
    return now.fate === "here" ? now.steps.filter(step => offered.includes(step.id) && !step.along) : [];
  },
  deadline({ item }, stay) {
    const key = item as TaskKey, row = stay.get(tasks, key);
    if (!row || row.archived || closed(row)) return null;
    if (!rights(work.context, stay, stay.by, row).may("update")) return null;
    return {
      value: row.due ?? "",
      today: work.today,
      clearable: true,
      set: due => {
        const next = (due || null) as KernelDay | null;
        if (next === row.due) return Promise.resolve();
        return stay.call(updateTask, { tasks: [key], set: { due: next } }, { expect: row.$.revision });
      },
    };
  },
});
