import { createAnchor, passages as anchorPassages, quoteOf, type AnchorKey, type Evidence, type FileKey, type PersonId } from "../../contracts/anchor.ts";
import {
  addTaskPassages, cancelTask, createTask, defaultDue, editDescription, finishTask, getDescription, limits, nameOfAssignee, openFromSelection, restoreTask, skipTask, solo as soloWords, splitTask, stepBetween, submitTask, taskKeyForCreation, tasks, updateTask, type NewTask, type Origin, type Passage, type PassageInput, type Task, type TaskAction, type TaskKey, type TaskPatch, type taskModule,
} from "../../contracts/task.ts";
import { getBlocks, patchNote } from "../../contracts/docmodel.ts";
import { ensureFile, fileRegister } from "../../contracts/document.ts";
import { writeLine } from "../../contracts/task-notes.ts";
import { Homes } from "../../shared/home.ts";
import { watchPoint } from "../../shared/points.ts";
import { noProject, projects } from "../../contracts/project.ts";
import { Refusal, type Day, type Eye, type Implementation, type Look, type Of, type Tx } from "../../kernel/index.ts";
import { addDays } from "../../shared/day.ts";
import { givenRank, rankAfter, ranksFrom } from "../../shared/rank.ts";
import { closed, TaskIndex } from "../../shared/tasks.ts";
import { accepted, people } from "../../shared/held.ts";
import { applyTextEdits, checkWholeRead, wholeTextRefusal } from "../../shared/whole-text.ts";
import { mentionTaskKey } from "./passages.ts";
import { proofOf, proofWho } from "../../shared/record-credit.ts";
import { assignments, denied, rights, unknownPerson, wasAccepted } from "./rights.ts";
import { checkRepeat, follow, repeating, type Repeating } from "./repeat.ts";
import { isOpenStep } from "./checkbox.ts";
import { changed, missing, need, type Work } from "./work.ts";

type Writes = Omit<Implementation<typeof taskModule>["operations"], keyof typeof import("../../contracts/task-notes.ts").noteOperations | "promoteCheckbox" | "deletedPlaces" | "followTask" | "getTask" | "getDescription" | "listDeleted" | "listTasks" | "importTeamTasks" | "importSoloTasks">;
type Draft = NewTask & Pick<Of<typeof createTask.input>, "home" | "rank">;
const refuse = (code: string): never => { throw new Refusal(code, createTask.refuses![code]!); };
const invalid = () => new Refusal("invalid", { zh: "请列出任务，每个任务只写一次", en: "Name each task once." });

const raise = (error: Refusal): never => { throw error; };

function checkRank(rank: string | null | undefined) {
  if (rank != null && !givenRank(rank)) throw new Refusal("invalid", { zh: "这个顺序值无效，请重新排序", en: "This isn't a place in the order. Move the task again." });
}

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
  const { context } = work, solo = context.workspace.kind === "solo", register = watchPoint(context, fileRegister);
  const whoFor = (secret = false) => proofWho(context.workspace.kind, context.me, context.device, work.identity, { old: true, private: secret });

  function check(tx: Tx, row: Task, action: TaskAction, repeats?: Repeating) {
    if (repeats?.has(row.key) && !work.knowsPeople(row)) throw changed();
    const { may, refusal } = rights(context, tx, tx.by, row, action === "restore", work.identity);
    if (!may(action)) throw refusal(action);
  }

  function visible(tx: Tx, key: TaskKey): Task | undefined {
    const row = tx.get(tasks, key);
    return row && (!row.$ || tx.visible.get(tasks, key)) ? row : undefined;
  }

  function needVisible(tx: Tx, key: TaskKey): Task {
    const row = visible(tx, key);
    if (!row) throw missing();
    return row;
  }

  function visibleIndex(tx: Tx, extra: readonly Task[] = [], scope?: "shared") {
    const rows = new Map<TaskKey, Task>();
    for (const row of tx.visible.all(tasks, scope)) {
      const current = tx.get(tasks, row.key);
      if (current) rows.set(row.key, current);
    }
    for (const row of extra) rows.set(row.key, row);
    return new TaskIndex<Task, Task>(rows.values(), {
      today: work.today,
      deleted: key => work.deleted(tx.visible, key),
      other: key => work.other(key, tx.visible),
    });
  }

  function named(tx: Tx, keys: readonly string[] = [], project?: Task["project"]) {
    for (const key of keys) if (key.startsWith("task:")) {
      if (!visible(tx, key as TaskKey)) throw missing();
    }
    if (project) {
      const row = tx.get(projects, project);
      if (!row || (row.$ && !tx.visible.get(projects, project))) throw new Refusal("missing", noProject);
    }
  }

  function resolved(ids: readonly string[]) {
    return (people([], whoFor(), context.device, () => null, { add: ids }) ?? raise(unknownPerson())).add;
  }

  function destination(tx: Tx, key: TaskKey) {
    const row = needVisible(tx, key);
    if (closed(row) || row.archived) refuse("closed");
    check(tx, row, "attach");
    return row;
  }

  function holding(tx: Tx, row: Task, set: TaskPatch) {
    return (set.related?.remove ?? []).flatMap(other => {
      const end = other.startsWith("task:") ? visible(tx, other as TaskKey) : undefined;
      return end && Boolean(end.$.private) === Boolean(row.$.private) && end.related.includes(row.key) ? [end] : [];
    });
  }

  function append(tx: Tx, parent: Task | undefined, project?: Task["project"]) {
    let tail: readonly Task[] | undefined;
    return (key: TaskKey) => {
      tail ??= [...tx.visible.all(tasks, tx.private ? undefined : "shared")].filter(row => row.key !== key &&
        (parent ? row.parent === parent.key : !row.parent && row.project === (project ?? null)));
      tx.change(tasks, key, { rank: rankAfter(tail, key) });
      tail = [need(tx, key)];
    };
  }

  function defaultDueDay(input: Draft, parent: Task | undefined): Day | null {
    if (input.due !== undefined) return input.due;
    if (parent || input.home?.as === "line") return null;
    const days = context.setting(defaultDue);
    return days > 0 ? addDays(work.today, days) as Day : null;
  }

  type ResolvedEntry =
    | { readonly kind: "existing"; readonly anchor: AnchorKey; readonly words: string }
    | { readonly kind: "fresh"; readonly file: FileKey; readonly read: Evidence };
  type PassagePlan = { readonly entries: readonly ResolvedEntry[]; readonly askedBy: PersonId | null };

  async function resolvePassages(given: readonly PassageInput[], isPrivate: boolean, eye: Eye, findAsker: boolean): Promise<PassagePlan> {
    const needsAnchors = given.some(item => !("anchor" in item));
    const engine = needsAnchors ? await work.anchors() : undefined;
    if (needsAnchors && !engine) refuse("anchors-off");
    const entries: ResolvedEntry[] = [];
    for (const item of given) {
      if ("anchor" in item) {
        const row = eye.get(anchorPassages, item.anchor);
        if (!row || (!isPrivate && row.$.private) || (row.file && !work.fileKnown(row.file, eye))) {
          refuse("private");
        }
        entries.push({ kind: "existing", anchor: item.anchor, words: item.words.slice(0, limits.passage) });
      } else {
        const found = await engine!.read(item.at, item.since, item.span);
        if (!work.fileKnown(found.file, eye)) refuse("private");
        entries.push({ kind: "fresh", file: found.file, read: found.read });
      }
    }
    let askedBy: PersonId | null = null;
    if (findAsker && entries.length) {
      const first = entries[0]!;
      const origin: Origin = first.kind === "existing"
        ? first.anchor
        : { file: first.file, version: first.read.version, place: first.read.place };
      const provider = await work.askers();
      askedBy = provider ? await provider.who(origin, eye) : null;
    }
    return { entries, askedBy };
  }

  function materializePassages(tx: Tx, entries: readonly ResolvedEntry[]): readonly Passage[] {
    return entries.map(entry => {
      if (entry.kind === "existing") return { anchor: entry.anchor, words: entry.words };
      const { anchor } = tx.do(createAnchor, { file: entry.file, read: entry.read });
      return { anchor, words: quoteOf(entry.read).slice(0, limits.passage) };
    });
  }

  function waitingToInherit(look: Look, parent: Task, input: Draft): boolean {
    if (!parent.$ || solo || parent.$.private) return false;
    const assignees = input.assignees === undefined && parent.assignees.length > 0;
    const editors = input.editing === undefined && input.editors === undefined && parent.editors.length > 0;
    if (!assignees && !editors) return false;
    if (!work.knowsPeople(parent)) return true;
    const loading = (field: "assignees" | "editors", id: string) =>
      proofOf(look.wrote(tasks, parent.key, field, id), { workspace: context.workspace.kind, identity: work.identity }).why === "loading";
    return assignees && parent.assignees.some(one => loading("assignees", nameOfAssignee(one)))
      || editors && parent.editors.some(id => loading("editors", id));
  }

  function make(tx: Tx, input: Draft, parent?: Task, next?: (key: TaskKey) => void, attached?: { readonly passages: readonly Passage[]; readonly askedBy: PersonId | null; readonly key?: TaskKey }, fixed?: TaskKey) {
    const { title, private: personal, editing, editors, priority, status, assignees, rank, due: _due, ...rest } = input;
    if (!title.trim()) refuse("untitled");
    const mine = !!personal || !!parent && (parent.$?.private ?? tx.private);
    checkRank(rank || null);
    named(tx, [...input.prerequisites ?? [], ...input.related ?? []], input.project);
    if (input.repeat) checkRepeat(input.repeat);
    if (status === "done" && tx.by.agent) throw new Refusal("person-only", { zh: "只有人能完成任务", en: "Only a person can finish a task." });
    if (solo && (editing || editors)) throw denied();
    if (parent && waitingToInherit(tx, parent, input)) throw changed();
    const inherited = parent?.$ ? rights(context, tx, tx.by, parent, false, work.identity).held : parent;
    const offered = assignees ?? (!solo ? (inherited?.assignees ?? []) : (inherited?.assignees.length === 1 ? inherited.assignees : []));
    const assigneesToStore = assignments([], whoFor(), () => null, solo).change(context.device, offered).add;
    const key = tx.create(tasks, {
      ...rest, due: defaultDueDay(input, parent), title: title.trim(), status: status ?? "todo", priority: priority ?? parent?.priority ?? "none",
      rank: rank ?? "", archived: false, askedBy: attached ? attached.askedBy : tx.by.person, parent: parent?.key ?? null,
      ...(attached && { passages: attached.passages }),
      editing: editing === "team" ? null : editing ?? parent?.editing ?? null,
      editors: editors ? resolved(editors) : (editing === undefined ? inherited?.editors ?? [] : []), assignees: assigneesToStore,
    }, { private: mine, ...attached?.key ? { key: attached.key } : fixed ? { key: fixed } : {} });
    if (!rank) (next ?? append(tx, parent, input.project))(key);
    return key;
  }

  function validateCreated(tx: Tx, keys: TaskKey[]) {
    const rows = keys.map(key => need(tx, key));
    const running = tx.by.agent ? rows.filter(row => row.status === "in-progress") : [];
    if (!running.length && !rows.some(row => row.parent || row.prerequisites.length)) return;
    const scope = tx.private ? undefined : "shared";
    for (const { key } of running) tx.change(tasks, key, { status: "todo" });
    if (running.length) {
      const seen = visibleIndex(tx, keys.map(key => need(tx, key)), scope);
      for (const { key } of running) {
        if (seen.waiting(key).length) refuse("waiting");
        tx.change(tasks, key, { status: "in-progress" });
      }
    }
    const index = work.index(tx, [], scope);
    checkBranch(index, keys);
    if (rows.some(row => row.prerequisites.length)) checkEdges(index, "blocks", new Map(rows.map(row => [row.key, row.prerequisites])));
  }

  function takeTitle(tx: Tx, keys: readonly TaskKey[], title: string | undefined) {
    if (title === undefined) return;
    if (keys.length !== 1) throw invalid();
    const input = { tasks: keys, set: { title } };
    tx.authorize(updateTask, input);
    tx.do(updateTask, input);
  }
  function changeLine(tx: Tx, row: Task, patch: TaskPatch) {
    if (tx.by.agent && row.home?.as === "line" && ("title" in patch || "status" in patch || "assignees" in patch || "due" in patch || "priority" in patch)) {
      tx.authorize(getBlocks, { file: row.home.file });
      tx.authorize(writeLine, { task: row.key });
      tx.authorize(patchNote);
    }
    tx.change(tasks, row.key, patch);
  }
  function apply(tx: Tx, keys: readonly TaskKey[], action: TaskAction, set: TaskPatch | ((row: Task) => TaskPatch), words?: string, repeats?: Repeating) {
    unique(keys);
    for (const key of keys) {
      const row = needVisible(tx, key);
      if ((action === "submit" || action === "cancel" || action === "repeat") && closed(row)) refuse("closed");
      check(tx, row, action, repeats);
      changeLine(tx, row, typeof set === "function" ? set(row) : set);
    }
    if (words) tx.say(words);
    return { tasks: keys };
  }

  return {
    createTask: {
      async checkUndo(act, eye) {
        for (const step of act.do) if (step.in === tasks.id && !eye.deleted(tasks, step.id as TaskKey)) need(eye, step.id as TaskKey);
      },
      direct: input => !input.passages?.length && input.mention === undefined,
      async look(input, eye) {
        if (input.parent && waitingToInherit(eye, need(eye, input.parent), input)) await work.identified();
        if (!input.passages?.length) {
          if (input.mention !== undefined) refuse("mention-missing");
          return null;
        }
        if (input.mention !== undefined && !input.passages.some(one => "anchor" in one && one.anchor === input.mention)) {
          refuse("mention-missing");
        }
        const isPrivate = !!input.private || Boolean(input.parent && eye.get(tasks, input.parent)?.$.private);
        if (input.mention !== undefined) {
          const existing = eye.get(tasks, mentionTaskKey(input.mention));
          if (existing && Boolean(existing.$.private) !== isPrivate) refuse("private");
        }
        return resolvePassages(input.passages, isPrivate, eye, true);
      },
      do(tx, { parent, subtasks = [], passages: _given, mention, ...draft }, plan: PassagePlan | null) {
        if (!plan && (_given?.length || mention !== undefined)) throw new Refusal("failed", "createTask with passages or mention requires look");
        if (draft.home?.as === "line" && tx.by.agent) {
          tx.authorize(getBlocks, { file: draft.home.file });
          tx.authorize(patchNote);
        }
        if (draft.status === "done" && subtasks.some(child => child.status !== "done")) {
          throw new Refusal("open-below", finishTask.refuses!["open-below"]!);
        }
        const targetParent = parent ? destination(tx, parent) : undefined;
        const requestedPrivate = Boolean(draft.private || targetParent?.$.private);
        if (!requestedPrivate && plan) {
          for (const entry of plan.entries) {
            if (entry.kind === "existing" && tx.get(anchorPassages, entry.anchor)?.$.private) refuse("private");
          }
        }
        const file = draft.home?.file ?? draft.files?.[0];
        if (file && !parent && !draft.project && register.now) {
          const note = register.now.about(file, tx.visible);
          if (note.is === "here" && register.now.privacy(note.path, tx.visible) === "shared") {
            const home = new Homes(tx.visible.all(projects)).of(note.path, register.now.keysOf(file, tx.visible)).home;
            if (home) draft.project = home;
          }
        }
        const derived = mention !== undefined ? mentionTaskKey(mention) : undefined;
        if (derived) {
          const existing = tx.get(tasks, derived);
          if (existing) {
            if (!tx.visible.get(tasks, derived)) refuse("taken");
            if (Boolean(existing.$.private) !== requestedPrivate) refuse("private");
            check(tx, existing, "update");
            const resolvedPassages = plan ? materializePassages(tx, plan.entries) : undefined;
            if (resolvedPassages?.length) tx.change(tasks, derived, { passages: { add: resolvedPassages } });
            return { tasks: [derived], due: existing.due };
          }
          if (tx.fate(tasks, derived) !== "unknown") refuse("taken");
        }
        const attached = plan ? { passages: materializePassages(tx, plan.entries), askedBy: plan.askedBy ?? null, ...derived && { key: derived } } : undefined;
        const key = make(tx, draft, targetParent, undefined, attached, taskKeyForCreation(tx));
        const made = need(tx, key);
        const next = append(tx, made);
        const keys = [key, ...subtasks.map(child => make(tx, child, made, next))];
        validateCreated(tx, keys);
        return { tasks: keys, due: made.due };
      },
    },
    addTaskPassages: {
      async checkUndo(act, eye) {
        for (const step of act.do) if (step.in === tasks.id && !eye.deleted(tasks, step.id as TaskKey)) {
          const row = need(eye, step.id as TaskKey);
          const { may, refusal } = rights(context, eye, eye.by, row, false, work.identity);
          if (!may("update")) throw refusal("update");
        }
      },
      async look({ task, passages: given }, eye) {
        if (!given.length) throw new Refusal("invalid", addTaskPassages.refuses!.invalid!);
        const row = need(eye, task);
        if (closed(row)) refuse("closed");
        return resolvePassages(given, row.$.private, eye, false);
      },
      do(tx, { task }, plan: PassagePlan) {
        const row = needVisible(tx, task);
        if (closed(row)) refuse("closed");
        check(tx, row, "update");
        const resolvedPassages = materializePassages(tx, plan.entries);
        tx.change(tasks, task, { passages: { add: resolvedPassages } });
        return { task, anchors: resolvedPassages.map(one => one.anchor) };
      },
    },
    openFromSelection(input, eye) {
      if (!work.hooks.openFromSelection) throw new Refusal("anchors-off", openFromSelection.refuses!["anchors-off"]!);
      return work.hooks.openFromSelection(input, eye);
    },
    splitTask: {
      async checkUndo(act, eye) { for (const { id } of act.do) if (!eye.deleted(tasks, id as TaskKey)) need(eye, id as TaskKey); },
      async look({ task, into }, eye) {
        const parent = need(eye, task);
        if (into.some(part => waitingToInherit(eye, parent, part))) await work.identified();
        if (into.every(part => part.step === undefined)) return null;
        return eye.text(tasks, task, "description");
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
            if (at < 0 || lines.lastIndexOf(step) !== at || !isOpenStep(step)) {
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
    editDescription: {
      async checkUndo(act, eye) {
        for (const { id } of act.do) {
          const row = need(eye, id as TaskKey);
          const { may, refusal } = rights(context, eye, eye.by, row, false, work.identity);
          if (!may("update")) throw refusal("update");
        }
      },
      async look({ task, edits }, eye) {
        if (!edits.length) throw new Refusal("invalid", { zh: "请至少写出一处说明修改", en: "Provide at least one description edit." });
        need(eye, task);
        return eye.text(tasks, task, "description");
      },
      do(tx, { task, edits, reason }, read: { text: string; revision: string }) {
        const row = needVisible(tx, task);
        check(tx, row, "editDescription");
        if (read.revision !== row.$.revision) throw changed();
        const edited = applyTextEdits(read.text, edits, limits.description);
        if (!edited.ok) {
          if (edited.code === "invalid") throw new Refusal("invalid", { zh: "说明修改内容无效或超出长度上限", en: "Invalid description edit or description exceeds the length limit." });
          throw new Refusal(edited.code, editDescription.refuses![edited.code]!);
        }
        tx.change(tasks, task, { description: edited.text });
        if (reason) tx.say(reason);
        return { tasks: [task] };
      },
    },
    updateTask(tx, { tasks: keys, set = {}, attachPaths, descriptionDigest, status, reason }) {
      unique(keys);
      if (set.title !== undefined && !set.title.trim()) refuse("untitled");
      const added = new Map<TaskKey, readonly string[]>();
      const start = new Set<TaskKey>();
      const ensuredFiles = attachPaths?.length ? [...new Set(attachPaths)].map(path => tx.do(ensureFile, { path }).file) : [];
      const mergedSet = ensuredFiles.length
        ? { ...set, files: { ...set.files, add: [...new Set([...(set.files?.add ?? []), ...ensuredFiles])] } }
        : set;
      for (const key of keys) {
        const row = needVisible(tx, key);
        const transition = status && status !== row.status;
        if (!transition || Object.keys(mergedSet).length) check(tx, row, "update");
        if (set.description !== undefined) {
          const checkRead = checkWholeRead(row.description.length, row.description.digest, limits.firstWords, descriptionDigest);
          if (checkRead !== "ok") throw new Refusal(checkRead, wholeTextRefusal(checkRead, row.description.length, limits.firstWords, getDescription.id, editDescription.id));
        }
        if (transition) {
          if (closed(row)) refuse("closed");
          const action = stepBetween(row.status, status)!;
          check(tx, row, action);
          if (tx.by.agent && action === "start") start.add(key);
        }
        const links = mergedSet.prerequisites?.add?.filter(link => !row.prerequisites.includes(link));
        if (links?.length) added.set(key, links);
        if (mergedSet.related?.add?.includes(key)) refuse("circle");
        named(tx, [...links ?? [], ...mergedSet.related?.add?.filter(link => !row.related.includes(link)) ?? []]);
        const filesChange = mergedSet.files && ensuredFiles.length && !mergedSet.files.order
          ? { ...mergedSet.files, order: [...row.files.filter(k => !mergedSet.files!.remove?.includes(k)), ...ensuredFiles.filter(k => !row.files.includes(k))] }
          : mergedSet.files;
        changeLine(tx, row, { ...mergedSet, ...(filesChange && { files: filesChange }), ...(mergedSet.title && { title: mergedSet.title.trim() }), ...(transition && !start.has(key) && { status }) });
        if (!tx.by.agent) for (const end of holding(tx, row, mergedSet)) {
          if (rights(context, tx, tx.by, end, false, work.identity).may("update")) tx.change(tasks, end.key, { related: { remove: [key] } });
        }
      }
      const scope = tx.private ? undefined : "shared";
      const still = new Set(keys.flatMap(key => holding(tx, needVisible(tx, key), mergedSet).map(end => end.key)));
      if (added.size) checkEdges(work.index(tx, [], scope), "blocks", added);
      if (start.size) {
        const seen = visibleIndex(tx, [], scope);
        for (const key of start) {
          if (seen.waiting(key).length) throw new Refusal("waiting", updateTask.refuses!["waiting"]!);
          tx.change(tasks, key, { status: "in-progress" });
        }
      }
      if (reason) tx.say(reason);
      return { tasks: keys, ...(still.size && { stillRelated: [...still].sort() }) };
    },
    moveTask(tx, { tasks: keys, parent, project, rank }) {
      unique(keys);
      checkRank(rank);
      const target = parent ? destination(tx, parent) : undefined;
      const rows = keys.map(key => needVisible(tx, key));
      if (rows.some(row => Boolean(row.$.private) !== Boolean(rows[0]!.$.private))) refuse("private");
      if (target && rows.some(row => row.$.private && !target.$.private)) refuse("hidden");
      for (const row of rows) {
        check(tx, row, "move");
        if (project !== row.project) named(tx, [], project);
      }
      const beforeScope = rows.every(row => !row.$.private) ? "shared" : undefined;
      const before = parent === undefined ? undefined : visibleIndex(tx, [], beforeScope);
      const moved = new Map<TaskKey, readonly string[]>(), ranks = rank === undefined ? [] : ranksFrom(rank, keys.length);
      for (const [at, row] of rows.entries()) {
        const key = row.key;
        const inheritedProject = before?.project(key) ?? null;
        const old = inheritedProject && tx.visible.get(projects, inheritedProject) ? inheritedProject : null;
        if (parent && parent !== row.parent) moved.set(key, [parent]);
        tx.change(tasks, key, {
          ...(rank !== undefined && { rank: ranks[at]! }),
          ...(parent !== undefined && parent !== row.parent && { parent, beforeMove: parent ? old : null, project: parent ? null : old }),
          ...(project !== undefined && { project }),
        });
      }
      if (moved.size) {
        const index = work.index(tx, [], tx.private ? undefined : "shared");
        checkBranch(index, [...moved.keys()]);
        checkEdges(index, "parent", moved);
      }
      return { tasks: keys };
    },
    assignTask(tx, { tasks: keys, add, remove, reason }) {
      unique(keys);
      for (const key of keys) {
        const row = needVisible(tx, key);
        const { may, change, refusal } = rights(context, tx, tx.by, row, false, work.identity);
        if (!may("assign", remove) && (add?.length || !may("giveBack", remove))) throw refusal("assign", remove);
        changeLine(tx, row, { assignees: change(add, remove) });
      }
      if (reason) tx.say(reason);
      return { tasks: keys };
    },
    submitTask(tx, { tasks: keys, report, files, title }) {
      takeTitle(tx, keys, title);
      return apply(tx, keys, "submit", row => {
        if (report && row.status === "in-review" && !files?.some(file => !row.files.includes(file))) {
          throw new Refusal("already-submitted", submitTask.refuses!["already-submitted"]!);
        }
        return { status: "in-review", ...(files && { files: { add: files } }) };
      }, report);
    },
    finishTask: {
      async look({ tasks: keys }, eye) {
        unique(keys);
        const repeats = await repeating(work, eye, keys);
        const scope = keys.every(key => !eye.get(tasks, key)?.$.private) ? "shared" : undefined;
        const visible = work.index(eye, [], scope);
        return { repeats, visible: new Map(visible.omitted(keys).map(key => [key, visible.rows.get(key)!])) };
      },
      do(tx, { tasks: keys, reason }, { visible, repeats }: { visible: ReadonlyMap<TaskKey, Task>; repeats: Repeating }) {
        const scope = keys.every(key => !visible.get(key)?.$.private && !tx.get(tasks, key)?.$.private) ? "shared" : undefined;
        const index = work.index(tx, [], scope), omitted = index.omitted(keys);
        if (omitted.length) {
          const known = omitted.every(key => visible.get(key)?.$.revision === index.rows.get(key)!.$.revision);
          const detail = known ? { tasks: omitted.map(key => ({ key, title: visible.get(key)!.title })) } : null;
          throw new Refusal("open-below", finishTask.refuses!["open-below"]!, detail);
        }
        const made: TaskKey[] = [];
        for (const key of keys) {
          const row = needVisible(tx, key);
          if (row.status === "canceled") refuse("closed");
          check(tx, row, row.status === "in-review" ? "accept" : row.status === "done" ? "accept-again" : "finish", repeats);
          const next = row.status !== "done" && row.repeat && follow(work, tx, row, repeats);
          if (next) made.push(next);
          changeLine(tx, row, { status: "done", accepted: accepted(row, index.openBelow(key)) ? true : null });
        }
        if (reason) tx.say(reason);
        return { tasks: [...made, ...keys] };
      },
    },
    cancelTask: (tx, input) => apply(tx, input.tasks, "cancel", { status: "canceled", accepted: null, repeat: null }, input.reason),
    skipTask: {
      async look({ tasks: keys }, eye) {
        unique(keys);
        return repeating(work, eye, keys);
      },
      do(tx, input, repeats: Repeating) {
        const made: TaskKey[] = [];
        apply(tx, input.tasks, "cancel", row => {
          if (!row.repeat) throw new Refusal("not-repeating", skipTask.refuses!["not-repeating"]!);
          const next = follow(work, tx, row, repeats);
          if (next) made.push(next);
          return { status: "canceled", accepted: null };
        }, input.reason, repeats);
        return { tasks: [...made, ...input.tasks] };
      },
    },
    repeatTask(tx, { tasks: keys, repeat }) {
      const requested = repeat && checkRepeat(repeat);
      return apply(tx, keys, "repeat", row => ({ repeat: row.repeat && checkRepeat(row.repeat) === requested ? row.repeat : repeat }));
    },
    reopenTask(tx, input) {
      const result = apply(tx, input.tasks, "reopen", row => {
        if (tx.by.agent && wasAccepted(row)) throw new Refusal("person-only", { zh: "只有本人能重新打开已验收的任务。", en: "Only a person can reopen accepted work." });
        return { status: "todo", accepted: null };
      }, input.reason);
      takeTitle(tx, input.tasks, input.title);
      return result;
    },
    archiveTask: (tx, input) => apply(tx, input.tasks, "archive", { archived: true }),
    setAcceptor: (tx, input) => apply(tx, input.tasks, "acceptor", { acceptor: input.acceptor === null ? null : resolved([input.acceptor])[0]! }),
    setPermission(tx, { tasks: keys, editing, add, remove }) {
      return apply(tx, keys, "permission", row => ({
        ...(editing && { editing: editing === "team" ? null : editing }),
        editors: people(row.editors, whoFor(Boolean(row.$.private)), context.device, member => tx.wrote(tasks, row.key, "editors", member), { add, remove }) ?? raise(unknownPerson()),
      }));
    },
    deleteTask(tx, { tasks: keys, reason }) {
      unique(keys);
      for (const key of keys) {
        check(tx, needVisible(tx, key), "delete");
        tx.delete(tasks, key);
      }
      if (reason) tx.say(reason);
      return { tasks: keys };
    },
    restoreTask(tx, { tasks: keys }) {
      unique(keys);
      const restoring = keys.flatMap(key => tx.visible.deleted(tasks, key) ? (tx.deleted(tasks, key) ?? []) : []);
      const restoreScope = restoring.every(row => !row.$.private) ? "shared" : undefined;
      const placement = restoring.some(row => row.parent) ? work.index(tx, restoring, restoreScope) : null;
      for (const key of keys) {
        const row = visible(tx, key) ?? (tx.visible.deleted(tasks, key) ? tx.deleted(tasks, key) : undefined);
        if (!row) throw missing();
        const deleted = tx.visible.fate(tasks, key) === "deleted";
        check(tx, row, deleted ? "restore" : "unarchive");
        if (!deleted) {
          tx.change(tasks, key, { archived: false });
          continue;
        }
        const nearest = placement?.parents(key).at(-1);
        const parent = nearest && placement?.rows.get(nearest);
        if (!row.archived && !closed(row) && parent && !rights(context, tx, tx.by, parent, false, work.identity).may("attach")) {
          const seen = tx.visible.get(tasks, parent.key) ?? (keys.includes(parent.key) ? tx.visible.deleted(tasks, parent.key) : undefined);
          if (!seen) throw missing();
          if (!parent.archived && !closed(parent)) throw denied();
          const code = parent.archived ? "parent-archived" : "parent-closed", words = solo ? soloWords[code] : restoreTask.refuses![code]!;
          throw new Refusal(code, {
            zh: words.zh.replace("{parent}", () => seen.title),
            en: words.en.replace("{parent}", () => seen.title),
          });
        }
        tx.restore(tasks, key);
      }
      return { tasks: keys };
    },
  };
}
