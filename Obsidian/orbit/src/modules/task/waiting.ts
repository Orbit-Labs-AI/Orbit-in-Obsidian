import type { Found, WaitingSource } from "../../contracts/inbox.ts";
import type { ItemCode } from "../../contracts/detail.ts";
import { tasks } from "../../contracts/task.ts";
import type { Eye } from "../../kernel/index.ts";
import { authorOf, samePerson, writtenAt } from "../../shared/author.ts";
import type { Day } from "../../shared/day.ts";
import { beginningOf, nextStage, stageOf } from "../../shared/due.ts";
import { accepted, acceptorOf } from "../../shared/held.ts";
import { closed } from "../../shared/tasks.ts";
import { rights } from "./rights.ts";
import type { Work } from "./work.ts";

const offered = ["accept", "accept-again", "finish"];

export const waitingTasks = (work: Work, page: ItemCode): WaitingSource => ({
  read(look: Eye) {
    const { context, today } = work, { me } = context, solo = context.workspace.kind === "solo", index = work.index(look), found: Found[] = [];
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
      const stamp = look.wrote(tasks, row.key, calls ? "status" : own && !near ? "assignees" : "due") ?? row.$.last, author = authorOf(stamp), agent = author?.agent?.id ?? null;
      const kind = calls && accepts ? "accept" : closed(row) || row.status === "in-review" ? null : near ? "due" : own && !solo && row.status !== "in-progress" && author && !samePerson(stamp, me) ? "assigned" : null;
      if (!kind) continue;
      found.push({
        entry: `${kind}/${row.key}`, round: kind === "due" ? `${row.due} ${stage}` : stamp.act, kind,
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
});
