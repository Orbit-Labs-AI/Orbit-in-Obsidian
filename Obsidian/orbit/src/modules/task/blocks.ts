import type { Here, KindCode, ListRow, NamedChoice, Shown, ValueType, Values } from "../../contracts/component.ts";
import { openItem } from "../../contracts/detail.ts";
import { finishTask, getTask, reopenTask, statuses, tasks, type Assignee, type TaskKey, type TaskProfile } from "../../contracts/task.ts";
import type { Context, Stop, Watch } from "../../kernel/index.ts";
import { both, dayOnPaper, dayText, now, say } from "../../shared/block/say.ts";
import { bare, unquote } from "../../shared/block/values.ts";
import { words } from "../../shared/block/words.ts";

const TASK_KEY = /^task:[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;
const PLAIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const taskIdValue: ValueType<TaskKey> = {
  name: "task-id",
  says: words("the ID of a task", "任务的编号"),
  schema: { type: "string", pattern: TASK_KEY.source },
  read(raw) {
    const value = unquote(bare(raw));
    if (TASK_KEY.test(value)) return { value: value as TaskKey };
    if (PLAIN_ID.test(value)) return { value: `task:${value}` as TaskKey };
    return { wrong: words("This is no task ID. Copy it from the task.", "这不是任务编号，可以从任务里复制。") };
  },
  write: value => value,
};

function isPrivateNote(here: Here): boolean {
  if (here.workspace === "alone") return true;
  if (!here.note) return false;
  return here.note.split(/[\\/]/).slice(0, -1).some(part => {
    const name = part.trim().replace(/[. ]+$/, "").normalize("NFC").toLowerCase();
    return name === "私有" || name === "私人" || name === "private";
  });
}

function visibleAssignees(rows: readonly Assignee[], here: Here): readonly string[] {
  const names: string[] = [];
  for (const one of rows) {
    if (here.workspace === "alone") {
      if (one.to !== "agent") continue;
      const key = `${one.person}/${one.agent}`;
      if (one.person !== here.me && !here.myAgents.includes(key)) continue;
      const called = here.nameOf(key);
      names.push(called === key ? one.agent : called);
      continue;
    }
    if (one.to === "agent") {
      const key = `${one.person}/${one.agent}`;
      const called = here.nameOf(key);
      names.push(called === key ? one.agent : called);
    } else {
      names.push(here.nameOf(one.person));
    }
  }
  return names;
}

export const taskKindCode: KindCode<Values, TaskProfile> = {
  lines: {
    id: { words: words("ID", "编号"), needed: true, takes: taskIdValue },
  },
  wants: values => ({
    ask: {
      read: getTask,
      with: { task: values["id"] as TaskKey },
    },
  }),
  shows(_values, { answer }, here, title): Shown {
    const fields = answer.fields;
    if (!fields) {
      return {
        title: "",
        says: title || answer.task,
        parts: [],
        empty: say(here, "Task could not be read.", "无法读取这项任务。"),
        alive: true,
      };
    }
    if (fields.private && !isPrivateNote(here)) {
      const hidden = say(here, "Private task hidden in shared note.", "共享笔记中不显示私密任务。");
      return {
        title: "",
        says: hidden,
        parts: [],
        empty: hidden,
        alive: true,
      };
    }
    const archived = fields.archived;
    const statusText = archived ? say(here, "Archived", "已归档") : statuses[fields.status][here.language];
    const open = !archived && fields.status !== "done" && fields.status !== "canceled";
    const facts: ListRow["facts"][number][] = [{ text: statusText }];
    const people = visibleAssignees(answer.assignees.rows, here);
    if (people.length) facts.push({ text: people.join(say(here, ", ", "、")) });
    if (fields.due) {
      const late = open && fields.due < here.today;
      facts.push({
        text: both(dayText(fields.due, here, open), dayOnPaper(fields.due, here)),
        ...(late ? { tone: "late" as const } : {}),
      });
    }
    const state: ListRow["state"] = archived || fields.status === "canceled"
      ? null
      : fields.status === "done" ? "done" : "open";
    const canTick = !here.archived && !archived && fields.status !== "canceled";
    const row: ListRow = {
      id: answer.task,
      text: fields.title,
      level: 0,
      state,
      status: statusText,
      facts,
      ...(!here.archived ? { open: { does: openItem.id, with: { item: answer.task } } } : {}),
      ...(canTick ? {
        tick: {
          does: fields.status === "done" ? reopenTask.id : finishTask.id,
          with: { tasks: [answer.task] },
          expect: answer.revision,
        },
      } : {}),
    };
    const says = `${fields.title}, ${facts.map(one => now(one.text)).join(say(here, ", ", "，"))}`;
    return {
      title: "",
      says,
      parts: [{
        part: "list",
        head: say(here, "Task", "任务"),
        facts: facts.map(() => ""),
        statusSaid: true,
        groups: [{ name: null, count: 1, rows: [row] }],
      }],
      alive: true,
    };
  },
};

export function taskTagNamesSource(context: Context): (stay: Watch, show: (names: readonly NamedChoice[]) => void) => Stop {
  return (_stay, show) => context.live(tasks, {}, rows => {
    const tags = new Set<string>();
    for (const row of rows) {
      if (row.$.private) continue;
      for (const tag of row.tags) if (tag) tags.add(tag);
    }
    const sorted = [...tags].sort((a, b) => a.localeCompare(b));
    show(sorted.map(tag => ({ id: tag, words: { zh: tag, en: tag } })));
  });
}
