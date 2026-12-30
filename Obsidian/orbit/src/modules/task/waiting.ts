import { statusStamp } from "./old/finished.ts";
import { classifyHold, holdLine, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import type { ItemCode } from "../../contracts/detail.ts";
import { nameOfAssignee, priorities, tasks, updateTask, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Day as KernelDay, Eye, Stamp } from "../../kernel/index.ts";
import { authorOf, samePerson, writtenAt } from "../../shared/author.ts";
import type { Day } from "../../shared/day.ts";
import { beginningOf, nextStage, stageOf } from "../../shared/due.ts";
import { accepted, acceptorOf, address, type Who } from "../../shared/held.ts";
import { closed } from "../../shared/tasks.ts";
import { proofWho, stampProof } from "./proof.ts";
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

const fromAuthor = (stamp: Stamp | null, solo: boolean) => {
  const author = authorOf(stamp);
  if (!author) return null;
  const agent = author.agent?.id ?? null;
  if (!agent && solo) return null;
  return { person: author.person, agent, ...(author.agent?.model ? { model: author.agent.model } : {}) };
};

const provenFrom = (work: Work, stamp: Stamp | null, solo: boolean, secret: boolean) => {
  if (!stamp) return null;
  if (!solo && !secret && stampProof(stamp, { workspace: work.context.workspace.kind, private: secret, identity: work.identity }).state !== "proven") return null;
  return fromAuthor(stamp, solo);
};

export const waitingTasks = (work: Work, page: ItemCode): WaitingSource => ({
  read(look: Eye) {
    const { context, today } = work, { me } = context, solo = context.workspace.kind === "solo";
    const index = work.index(look, [], look.by.person !== me ? "shared" : undefined), found: Found[] = [];
    let next: Day | null = null;
    const changes = (day: Day | null) => { if (day && (!next || day < next)) next = day; };
    for (const row of index.rows.values()) {
      if (row.archived || row.status === "canceled") continue;
      const hold = classifyHold(row.$.open);
      if (hold) {
        found.push({
          entry: `held/${row.key}`,
          round: `${hold}:${row.$.revision}`,
          kind: "settle",
          item: row.key,
          title: row.title || context.say({ zh: "暂不可读的任务", en: "Unavailable task" }),
          line: context.say(holdLine(hold, solo)),
          where: row.parent ? look.nameOf(row.parent) : row.project ? look.nameOf(row.project) : null,
          since: writtenAt(row.$.last),
          due: row.due,
          from: provenFrom(work, row.$.last, solo, Boolean(row.$.private)),
          revision: row.$.revision,
          private: Boolean(row.$.private),
          hold,
        });
        continue;
      }
      const stage = row.due && !closed(row) ? stageOf(row.due, today) : null;
      if (row.due && !closed(row)) changes(nextStage(row.due, today));
      const asked = accepted(row, index.openBelow(row.key)), calls = asked === "asked" || asked === "again";
      if (!calls && (closed(row) || solo && stage === null)) continue;
      const { held } = rights(context, look, look.by, row, false, work.identity), accepts = acceptorOf(held) === me;
      const who = proofWho(context.workspace.kind, me, context.device, work.identity, { old: true, private: Boolean(row.$.private) });
      const own = held.assignees.some(one => one.to === "person" && one.person === me), nobody = !held.assignees.length && accepts;
      const near = stage !== null && (own || nobody || solo);
      const stamp = (calls ? look.wrote(tasks, row.key, "status") : own && !near ? assignedStamp(look, row, who, me) : look.wrote(tasks, row.key, "due")) ?? row.$.last;
      const author = authorOf(stamp), agent = author?.agent?.id ?? null;
      const kind = calls && accepts ? "accept" : closed(row) || row.status === "in-review" ? null : near ? "due" : own && !solo && row.status !== "in-progress" && author && !samePerson(stamp, me) ? "assigned" : null;
      if (!kind) continue;
      const priorityLine = row.priority && row.priority !== "none" ? context.say(priorities[row.priority]) : null;
      found.push({
        entry: `${kind}/${row.key}`, round: kind === "due" ? `${row.due} ${stage}` : contentRound(look, row.key, stamp.act), kind,
        item: row.key, title: row.title, line: priorityLine, where: row.parent ? look.nameOf(row.parent) : row.project ? look.nameOf(row.project) : null,
        since: kind === "due" ? null : writtenAt(stamp), due: row.due,
        from: kind !== "due" ? provenFrom(work, stamp, solo, Boolean(row.$.private)) : null,
        revision: row.$.revision,
        private: Boolean(row.$.private),
      });
    }
    return { entries: found, next: next ? beginningOf(next) : null };
  },
  steps({ item, hold }, stay) {
    if (hold) return [];
    const now = page.now!(item, stay);
    return now.fate === "here" ? now.steps.filter(step => offered.includes(step.id) && !step.along) : [];
  },
  deadline({ item, hold }, stay) {
    if (hold) return null;
    const key = item as TaskKey, row = stay.get(tasks, key);
    if (!row || row.archived || closed(row)) return null;
    if (!rights(work.context, stay, stay.by, row, false, work.identity).may("update")) return null;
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

export const progressTasks = (work: Work): WaitingSource => ({
  read(look: Eye) {
    const { context } = work, { me } = context, solo = context.workspace.kind === "solo";
    const index = work.index(look, [], look.by.person !== me ? "shared" : undefined), found: Found[] = [];
    for (const row of index.rows.values()) {
      if (row.archived || row.status === "canceled") continue;
      const { held } = rights(context, look, look.by, row, false, work.identity);
      const who = proofWho(context.workspace.kind, me, context.device, work.identity, { old: true, private: Boolean(row.$.private) });
      const where = row.parent ? look.nameOf(row.parent) : row.project ? look.nameOf(row.project) : null;
      if (row.status === "done") {
        const stamp = statusStamp(row, look.wrote(tasks, row.key, "status") ?? row.$.last);
        if (!stamp) continue;
        const author = authorOf(stamp), agent = author?.agent?.id ?? null;
        const mine = samePerson(row.$.made, me) || acceptorOf(held) === me || held.assignees.some(one => one.to === "person" && one.person === me);
        if (!solo && !mine) continue;
        if (solo && !agent && !samePerson(stamp, me)) continue;
        found.push({
          entry: `progress/done/${row.key}`,
          round: stamp.act,
          kind: "accept",
          item: row.key,
          title: row.title,
          line: context.say(agent ? { zh: "Agent 已完成任务", en: "Task completed by agent" } : { zh: "任务已完成", en: "Task completed" }),
          where,
          since: writtenAt(stamp),
          due: row.due,
          from: provenFrom(work, stamp, solo, Boolean(row.$.private)),
          revision: row.$.revision,
          private: Boolean(row.$.private),
        });
        continue;
      }
      if (!solo) {
        const assigned = assignedStamp(look, row, who, me);
        if (assigned && !samePerson(assigned, me)) {
          found.push({
            entry: `progress/assigned/${row.key}`,
            round: assigned.act,
            kind: "assigned",
            item: row.key,
            title: row.title,
            line: context.say({ zh: "已转交给你处理", en: "Assigned to you" }),
            where,
            since: writtenAt(assigned),
            due: row.due,
            from: provenFrom(work, assigned, false, Boolean(row.$.private)),
            revision: row.$.revision,
            private: Boolean(row.$.private),
          });
        }
      } else {
        const agentAssigned = row.assignees.find(one => one.to === "agent");
        if (agentAssigned) {
          const stamp = look.wrote(tasks, row.key, "assignees", nameOfAssignee(agentAssigned)) ?? row.$.last;
          found.push({
            entry: `progress/agent/${row.key}`,
            round: stamp.act,
            kind: "assigned",
            item: row.key,
            title: row.title,
            line: context.say({ zh: "已交给 Agent 处理", en: "Delegated to agent" }),
            where,
            since: writtenAt(stamp),
            due: row.due,
            from: { person: me, agent: agentAssigned.agent },
            revision: row.$.revision,
            private: Boolean(row.$.private),
          });
        }
      }
    }
    return { entries: found };
  },
});
