import {
  createTask, finishTask, limits, restoreTask, solo as soloWords, splitTask, tasks, updateTask, type NewTask, type Task, type TaskAction, type TaskKey, type TaskPatch, type taskModule,
} from "../../contracts/task.ts";
import { Refusal, type Implementation, type Of, type Tx } from "../../kernel/index.ts";
import { rankAfter } from "../../shared/rank.ts";
import { closed, type TaskIndex } from "../../shared/tasks.ts";
import { accepted, identities } from "../../shared/held.ts";
import { assignments, denied, rights } from "./rights.ts";
import { changed, missing, need, type Work } from "./work.ts";

type Writes = Omit<Implementation<typeof taskModule>["operations"], "getTask" | "getDescription" | "listTasks">;
type Draft = NewTask & Pick<Of<typeof createTask.input>, "home" | "rank">;
const refuse = (code: string): never => { throw new Refusal(code, createTask.refuses![code]!); };
const invalid = () => new Refusal("invalid", { zh: "请列出任务，每个任务只写一次", en: "Name each task once." });

function unique(keys: readonly TaskKey[]) {
  if (!keys.length || new Set(keys).size !== keys.length) throw invalid();
}

function checkBranch(index: TaskIndex<Task>, roots: readonly TaskKey[]) {
  const seen = new Set<TaskKey>(), queue = [...roots];
  for (const key of queue) {
    if (seen.has(key)) continue;
    seen.add(key);
    if (index.circles.has(key)) refuse("circle");
    if (index.parents(key).length >= limits.levels) refuse("too-deep");
    for (const child of index.children.get(key) ?? []) queue.push(child);
  }
}

function checkEdges(index: TaskIndex<Task>, kind: "parent" | "blocks", affected: ReadonlyMap<TaskKey, readonly string[]>) {
  for (const edge of index.graph.relations.edges) {
    if (edge.cycle && edge.kind === kind && affected.get(edge.to as TaskKey)?.includes(edge.from)) refuse("circle");
  }
}

export function writes(work: Work): Writes {
  const { context } = work, who = identities(context.workspace.kind, context.me, context.device);
  const solo = context.workspace.kind === "solo";

  function check(tx: Tx, row: Task, action: TaskAction) {
    if (!rights(context, tx, tx.by, row, action === "restore").may(action)) throw denied();
  }

  function destination(tx: Tx, key: TaskKey) {
    const row = need(tx, key);
    if (closed(row) || row.archived) refuse("closed");
    check(tx, row, "attach");
    return row;
  }

  function append(tx: Tx, parent: Task | undefined, project?: Task["project"]) {
    let tail: readonly Task[] | undefined;
    return (key: TaskKey) => {
      tail ??= [...tx.all(tasks)].filter(row => row.key !== key &&
        (parent ? row.parent === parent.key : !row.parent && row.project === (project ?? null)));
      tx.change(tasks, key, { rank: rankAfter(tail, key) });
      tail = [need(tx, key)];
    };
  }

  function make(tx: Tx, input: Draft, parent?: Task, next?: (key: TaskKey) => void) {
    const { title, private: personal, editing, editors, priority, status, assignees, rank, ...rest } = input;
    if (!title.trim()) refuse("untitled");
    if (personal || parent?.$?.private) refuse("off");
    if (status === "done" && tx.by.agent) throw new Refusal("person-only", { zh: "只有人能完成任务", en: "Only a person can finish a task." });
    if (solo && (editing || editors)) throw denied();
    const inherited = parent?.$ ? rights(context, tx, tx.by, parent).held : parent;
    const offered = assignees ?? (inherited?.assignees.length === 1 ? inherited.assignees : []);
    const assigneesToStore = assignments([], who, () => null, solo).change(context.device, offered).add;
    const key = tx.create(tasks, {
      ...rest, title: title.trim(), status: status ?? "todo", priority: priority ?? parent?.priority ?? "none",
      rank: rank ?? "", archived: false, askedBy: tx.by.person, parent: parent?.key ?? null,
      editing: editing === "team" ? null : editing ?? parent?.editing ?? null,
      editors: editors ?? (editing === undefined ? inherited?.editors ?? [] : []), assignees: assigneesToStore,
    });
    if (!rank) (next ?? append(tx, parent, input.project))(key);
    return key;
  }

  function validateCreated(tx: Tx, keys: TaskKey[]) {
    const rows = keys.map(key => need(tx, key));
    if (!rows.some(row => row.parent || row.prerequisites.length)) return;
    const index = work.index(tx);
    checkBranch(index, keys);
    if (rows.some(row => row.prerequisites.length)) checkEdges(index, "blocks", new Map(rows.map(row => [row.key, row.prerequisites])));
  }

  function apply(tx: Tx, keys: readonly TaskKey[], action: TaskAction, set: TaskPatch, words?: string) {
    unique(keys);
    for (const key of keys) {
      const row = need(tx, key);
      if ((action === "submit" || action === "cancel") && closed(row)) refuse("closed");
      check(tx, row, action);
      tx.change(tasks, key, set);
    }
    if (words) tx.say(words);
    return { tasks: keys };
  }

  return {
    createTask(tx, { parent, subtasks = [], ...draft }) {
      if (draft.status === "done" && subtasks.some(child => child.status !== "done")) {
        throw new Refusal("open-below", finishTask.refuses!["open-below"]!);
      }
      const key = make(tx, draft, parent ? destination(tx, parent) : undefined);
      const made = need(tx, key);
      const next = append(tx, made);
      const keys = [key, ...subtasks.map(child => make(tx, child, made, next))];
      validateCreated(tx, keys);
      return { tasks: keys };
    },
    splitTask: {
      async look({ task, into }, eye) {
        return into.some(part => part.step !== undefined) ? eye.text(tasks, task, "description") : null;
      },
      do(tx, { task, into }, read: { text: string; revision: string } | null) {
        if (!into.length) throw invalid();
        const parent = destination(tx, task);
        check(tx, parent, "split");
        if (read) {
          if (read.revision !== parent.$.revision) throw changed();
          const lines = read.text.split(/(\r?\n)/);
          for (const { step } of into) if (step !== undefined) {
            const at = lines.indexOf(step);
            if (at < 0 || lines.lastIndexOf(step) !== at || !/^\s*[-*+] +\[[ xX]\] /.test(step)) {
              throw new Refusal("step-changed", splitTask.refuses!["step-changed"]!);
            }
            lines.splice(at === lines.length - 1 && at > 0 ? at - 1 : at, 2);
          }
          tx.change(tasks, task, { description: lines.join("") });
        }
        const next = append(tx, parent);
        const keys = into.map(({ step: _, ...draft }) => make(tx, draft, parent, next));
        validateCreated(tx, keys);
        return { tasks: keys };
      },
    },
    updateTask(tx, { tasks: keys, set = {}, status, reason }) {
      unique(keys);
      if (set.title !== undefined && !set.title.trim()) refuse("untitled");
      const still = new Set<TaskKey>(), added = new Map<TaskKey, readonly string[]>();
      const start = new Set<TaskKey>();
      for (const key of keys) {
        const row = need(tx, key);
        const transition = status && status !== row.status;
        if (!transition || Object.keys(set).length) check(tx, row, "update");
        if (transition) {
          if (closed(row)) refuse("closed");
          const action = row.status === "in-review" ? "send-back" : status === "todo" ? row.status === "in-progress" ? "pause" : "plan" : status === "backlog" ? "put-off" : "start";
          check(tx, row, action);
          if (tx.by.agent && action === "start") start.add(key);
        }
        const links = set.prerequisites?.add?.filter(link => !row.prerequisites.includes(link));
        if (links?.length) added.set(key, links);
        if (set.related?.add?.includes(key)) refuse("circle");
        tx.change(tasks, key, { ...set, ...(set.title && { title: set.title.trim() }), ...(transition && !start.has(key) && { status }) });
        for (const other of set.related?.remove ?? []) {
          if (!other.startsWith("task:")) continue;
          const end = tx.get(tasks, other as TaskKey);
          if (!end?.related.includes(key) || !context.get(tasks, end.key)) continue;
          if (rights(context, tx, tx.by, end).may("update")) tx.change(tasks, end.key, { related: { remove: [key] } });
          else still.add(end.key);
        }
      }
      if (added.size) checkEdges(work.index(tx), "blocks", added);
      if (start.size) {
        const index = work.index(tx);
        for (const key of start) {
          if (index.waiting(key).length) throw new Refusal("waiting", updateTask.refuses!["waiting"]!);
          tx.change(tasks, key, { status: "in-progress" });
        }
      }
      if (reason) tx.say(reason);
      return { tasks: keys, ...(still.size && { stillRelated: [...still].sort() }) };
    },
    moveTask(tx, { tasks: keys, parent, project, rank }) {
      unique(keys);
      if (parent) destination(tx, parent);
      const before = parent === undefined ? undefined : work.index(tx);
      const moved = new Map<TaskKey, readonly string[]>();
      for (const key of keys) {
        const row = need(tx, key);
        check(tx, row, "move");
        const old = before?.project(key) ?? null;
        if (parent && parent !== row.parent) moved.set(key, [parent]);
        tx.change(tasks, key, {
          ...(rank !== undefined && { rank }),
          ...(parent !== undefined && parent !== row.parent && { parent, beforeMove: parent ? old : null, project: parent ? null : old }),
          ...(project !== undefined && { project }),
        });
      }
      if (moved.size) {
        const index = work.index(tx);
        checkBranch(index, [...moved.keys()]);
        checkEdges(index, "parent", moved);
      }
      return { tasks: keys };
    },
    assignTask(tx, { tasks: keys, add, remove, reason }) {
      unique(keys);
      for (const key of keys) {
        const { may, change } = rights(context, tx, tx.by, need(tx, key));
        if (!may("assign", remove) && (add?.length || !may("giveBack", remove))) throw denied();
        tx.change(tasks, key, { assignees: change(add, remove) });
      }
      if (reason) tx.say(reason);
      return { tasks: keys };
    },
    submitTask(tx, { tasks: keys, report, files }) {
      return apply(tx, keys, "submit", { status: "in-review", ...(files && { files: { add: files } }) }, report);
    },
    finishTask: {
      async look({ tasks: keys }, eye) {
        unique(keys);
        for (const key of keys) need(eye, key);
        const visible = work.index(eye);
        return new Map(visible.omitted(keys).map(key => [key, visible.rows.get(key)!]));
      },
      do(tx, { tasks: keys, reason }, visible: ReadonlyMap<TaskKey, Task>) {
        const index = work.index(tx), omitted = index.omitted(keys);
        if (omitted.length) {
          const known = omitted.every(key => visible.get(key)?.$.revision === index.rows.get(key)!.$.revision);
          const detail = known ? { tasks: omitted.map(key => ({ key, title: visible.get(key)!.title })) } : null;
          throw new Refusal("open-below", finishTask.refuses!["open-below"]!, detail);
        }
        for (const key of keys) {
          const row = need(tx, key);
          if (row.status === "canceled") refuse("closed");
          check(tx, row, row.status === "in-review" ? "accept" : row.status === "done" ? "accept-again" : "finish");
          tx.change(tasks, key, { status: "done", accepted: accepted(row, index.openBelow(key)) ? true : null });
        }
        if (reason) tx.say(reason);
        return { tasks: keys };
      },
    },
    cancelTask: (tx, input) => apply(tx, input.tasks, "cancel", { status: "canceled", accepted: null }, input.reason),
    reopenTask: (tx, input) => apply(tx, input.tasks, "reopen", { status: "todo", accepted: null }, input.reason),
    archiveTask: (tx, input) => apply(tx, input.tasks, "archive", { archived: true }),
    setAcceptor: (tx, input) => apply(tx, input.tasks, "acceptor", { acceptor: input.acceptor }),
    setPermission(tx, { tasks: keys, editing, add, remove }) {
      return apply(tx, keys, "permission", {
        ...(editing && { editing: editing === "team" ? null : editing }), editors: { ...(add && { add }), ...(remove && { remove }) },
      });
    },
    deleteTask(tx, { tasks: keys, reason }) {
      unique(keys);
      for (const key of keys) {
        check(tx, need(tx, key), "delete");
        tx.delete(tasks, key);
      }
      if (reason) tx.say(reason);
      return { tasks: keys };
    },
    restoreTask(tx, { tasks: keys }) {
      unique(keys);
      const restoring = keys.flatMap(key => tx.deleted(tasks, key) ?? []);
      const placement = restoring.some(row => row.parent) ? work.index(tx, restoring) : null;
      for (const key of keys) {
        const row = tx.get(tasks, key) ?? tx.deleted(tasks, key);
        if (!row) throw missing();
        const deleted = tx.fate(tasks, key) === "deleted";
        check(tx, row, deleted ? "restore" : "unarchive");
        if (!deleted) {
          tx.change(tasks, key, { archived: false });
          continue;
        }
        const nearest = placement?.parents(key).at(-1);
        const parent = nearest && placement?.rows.get(nearest);
        if (!row.archived && !closed(row) && parent && !rights(context, tx, tx.by, parent).may("attach")) {
          const words = solo ? soloWords["parent-closed"] : restoreTask.refuses!["parent-closed"]!;
          const title = context.get(tasks, parent.key)?.title;
          throw new Refusal("parent-closed", {
            zh: words.zh.replace("{parent}", () => title ?? "上级任务"),
            en: words.en.replace("{parent}", () => title ?? "Parent task"),
          });
        }
        tx.restore(tasks, key);
      }
      return { tasks: keys };
    },
  };
}
