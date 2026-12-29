import type { Found, WaitingSource } from "../../contracts/inbox.ts";
import type { ItemCode } from "../../contracts/detail.ts";
import { tasks } from "../../contracts/task.ts";
import type { Eye } from "../../kernel/index.ts";
import { authorOf, samePerson, writtenAt } from "../../shared/author.ts";
import { addDays } from "../../shared/day.ts";
import { accepted, acceptorOf } from "../../shared/held.ts";
import { closed } from "../../shared/tasks.ts";
import { rights } from "./rights.ts";
import type { Work } from "./work.ts";

const SOON = 3;
const offered = ["accept", "accept-again", "finish"];

export const waitingTasks = (work: Work, page: ItemCode): WaitingSource => ({
  read(look: Eye) {
    const { context, today } = work, { me } = context, solo = context.workspace.kind === "solo", index = work.index(look), soon = addDays(today, SOON), found: Found[] = [];
    let next: string | null = null;
    const changes = (day: string) => { if (!next || day < next) next = day; };
    for (const row of index.rows.values()) {
      if (row.archived || row.status === "canceled") continue;
      if (row.due && !closed(row) && row.due >= today) changes(addDays(row.due, row.due > soon ? -SOON : 1));
      const asked = accepted(row, index.openBelow(row.key)), calls = asked === "asked" || asked === "again";
      if (!calls && (closed(row) || solo && !(row.due && row.due <= soon))) continue;
      const { held } = rights(context, look, look.by, row), accepts = acceptorOf(held) === me;
      const own = held.assignees.some(one => one.to === "person" && one.person === me), nobody = !held.assignees.length && accepts;
      const near = row.due !== null && row.due <= soon && (own || nobody || solo);
      const stamp = look.wrote(tasks, row.key, calls ? "status" : own && !near ? "assignees" : "due") ?? row.$.last, author = authorOf(stamp), agent = author?.agent?.id ?? null;
      const kind = calls && accepts ? "accept" : closed(row) || row.status === "in-review" ? null : near ? "due" : own && !solo && row.status !== "in-progress" && author && !samePerson(stamp, me) ? "assigned" : null;
      if (!kind) continue;
      found.push({
        entry: `${kind}/${row.key}`, round: kind === "due" ? `${row.due} ${row.due! < today}` : stamp.act, kind,
        item: row.key, title: row.title, line: null, where: row.parent ? look.nameOf(row.parent) : row.project ? look.nameOf(row.project) : null,
        since: kind === "due" ? null : writtenAt(stamp), due: row.due,
        from: kind !== "due" && author && (agent || !solo) ? { person: author.person, agent } : null, revision: row.$.revision, private: row.$.private,
      });
    }
    return { entries: found, next: next && new Date(`${next}T00:00:00`).toISOString() };
  },
  steps({ item }, stay) {
    const now = page.now!(item, stay);
    return now.fate === "here" ? now.steps.filter(step => offered.includes(step.id) && !step.along) : [];
  },
});
