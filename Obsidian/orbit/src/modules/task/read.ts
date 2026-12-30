import { statusStamp } from "./old/finished.ts";
import type { Line } from "../../contracts/detail.ts";
import { projects, type ProjectKey } from "../../contracts/project.ts";
import {
  getTask, limits, nameOfAssignee, parts, solo, submitTask, taskRights, tasks, updateTask,
  type Assignee, type Task, type TaskAction, type TaskKey, type TaskLine, type TaskProfile, type taskModule,
} from "../../contracts/task.ts";
import { digest, Refusal, type Eye, type Implementation, type Key, type Look, type Archive, type Of, type Stamp, type Stay } from "../../kernel/index.ts";
import { authorLabel, authorOf, nameAuthor, writtenAt } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import { compileFilter, isFilter, type FieldValue } from "../../shared/filter.ts";
import { closed, taskPeopleForDisplay, type TaskIndex } from "../../shared/tasks.ts";
import { accepted, acceptorOf, concerns, heldOf } from "../../shared/held.ts";
import { previewText, stripPreview } from "../../shared/whole-text.ts";
import { taskPassageFiles, visiblePassages } from "./passages.ts";
import { isCredited } from "../../shared/record-credit.ts";
import { ownAssignees, rights } from "./rights.ts";
import { Trash } from "./trash.ts";
import { changed, missing as missingTask, need, type Work } from "./work.ts";

type Reads = Pick<Implementation<typeof taskModule>["operations"], "deletedPlaces" | "getTask" | "getDescription" | "listDeleted" | "listTasks">;
type Request = Of<typeof getTask.input>;
type Part = typeof parts[number];
type Run = TaskProfile["runs"]["rows"][number];
type Item<T> = { place: string; row: T };
const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const ordered = <T>(a: Item<T>, b: Item<T>) => compare(a.place, b.place);
const fold = (text: string) => text.normalize("NFKC").toLowerCase();
const position = ({ n, act }: Stamp, key: TaskKey) => JSON.stringify([String(n).padStart(16, "0"), act, key]);

function page<T>({ part, after }: Request, name: Part, make: () => Item<T>[], sorted = false) {
  const rows: T[] = [];
  if (part && part !== name) return { rows, more: null };
  const items = make();
  let start = 0;
  if (part && after && after !== "*") {
    if (sorted) {
      const next = items.findIndex(item => item.place > after);
      start = next < 0 ? items.length : next;
    } else {
      start = items.findIndex(item => item.place === after) + 1;
      if (!start) throw changed();
    }
  }
  let size = 2;
  for (; start < items.length && rows.length < limits.page; start++) {
    const row = items[start]!.row;
    size += bytes(row) + (rows.length ? 1 : 0);
    if (rows.length && size > limits.pageBytes) break;
    rows.push(row);
  }
  return { rows, more: start < items.length ? items[start - 1]!.place : null };
}

function bounded(profile: TaskProfile) {
  if (bytes(profile) < limits.profileBytes) return profile;
  const result = { ...profile };
  for (const part of [...parts].reverse()) if (result[part].rows.length) {
    result[part] = { rows: [], more: "*" };
    if (bytes(result) < limits.profileBytes) return result;
  }
  if (result.fields) {
    const stripped = stripPreview(result.fields.descriptionPreview?.length ?? result.fields.description?.length ?? 0);
    result.fields = { ...result.fields, description: stripped.whole, descriptionPreview: stripped.preview };
  }
  if (result.said && bytes(result) >= limits.profileBytes) {
    const { words } = result.said;
    result.partial = true;
    let low = 0, high = words.length;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      result.said = { ...result.said, words: words.slice(0, middle).toWellFormed() };
      if (bytes(result) < limits.profileBytes) low = middle;
      else high = middle;
    }
    result.said = { ...result.said, words: words.slice(0, low).toWellFormed() };
  }
  return result;
}

function guidance(row: Task, waits: boolean, may: (action: TaskAction, remove?: readonly Assignee[]) => boolean, own: readonly Assignee[], work: Work) {
  const denied = work.context.say(work.context.workspace.kind === "solo" ? solo.unavailable : { zh: "当前状态下无法执行这项操作", en: "Not available in this state or role" });
  const allowed = new Set<string>(), mayNot: Record<string, string> = {};
  for (const action of Object.keys(taskRights) as (keyof typeof taskRights)[]) {
    if (action === "policy" || action === "create" || action === "attach") continue;
    const { id } = taskRights[action];
    if (work.context.workspace.kind === "solo" && (action === "permission" || action === "acceptor")) continue;
    if (action === "giveBack" ? may(action, own) : may(action)) allowed.add(id);
    else mayNot[id] = denied;
  }
  for (const id of allowed) delete mayNot[id];
  const step: TaskProfile["step"] = row.status === "in-review" ? may("accept") ? "accept" : may("send-back") ? "send-back" : null
    : !waits && may("start") ? "start" : row.status === "in-progress" && may("submit") ? "submit" : null;
  return { step, mayNot };
}

function runsFor(work: Work, keys: readonly TaskKey[], eye: Eye) {
  const runs = new Map<TaskKey, Run[]>();
  for (const source of work.beside) for (const [key, values] of source.runs?.(keys, eye) ?? []) {
    runs.set(key, [...runs.get(key) ?? [], ...values]);
  }
  return runs;
}

function facts(row: Task, index: TaskIndex<Task>, today: string) {
  return {
    ready: index.ready.has(row.key), next: index.next.has(row.key),
    overdue: !closed(row) && !!row.due && row.due < today, acceptance: accepted(row, index.openBelow(row.key)),
  };
}

export function belongs(row: Task, index: TaskIndex<Task>, eye: Pick<Eye, "get" | "nameOf">) {
  const key = index.project(row.key);
  const project = key ? eye.get(projects, key) : undefined;
  const note = project?.note;
  return project ? { key: project.key, name: project.name, note: note && eye.nameOf(note) !== note ? note : null } : null;
}

function handoff(eye: Look & Archive, row: Task) {
  const set = eye.wrote(tasks, row.key, "status");
  return !set || set.old || set.act === row.$.made.act ? null : eye.said(tasks, row.key, "status");
}

export async function report(work: Work, key: Key, stay: Stay): Promise<Line | null> {
  const row = stay.get(tasks, key as TaskKey);
  const said = row && await handoff(stay, row);
  if (!said || said.did !== submitTask.id && said.did !== updateTask.id) return null;
  const solo = stay.workspace.kind === "solo", stamp = stay.wrote(tasks, key as TaskKey, "status");
  const credited = isCredited(stamp, { workspace: stay.workspace.kind, private: row.$.private, identity: work.identity });
  const named = (input: Parameters<typeof nameAuthor>[0]): { zh: string; en: string } => {
    const [zh, en] = authorLabel(nameAuthor(input, { me: stay.me, workspace: stay.workspace.kind, device: work.context.device, identity: work.identity, nameOf: id => stay.nameOf(id) }));
    return { zh, en };
  };
  const who = !credited ? { zh: "未知作者", en: "Unknown author" }
    : said.by.agent || !solo ? named(stamp ?? { person: said.by.person, ...said.by.agent && { agent: said.by.agent.id } })
    : stay.say(work.context.device === said.device ? { zh: "这台设备", en: "This device" } : { zh: "你的另一台设备", en: "Your other device" });
  const signs = Array.from(said.words);
  return {
    read: said.act, with: { who, when: { at: said.at }, words: signs.length > 280 ? signs.slice(0, 280).join("") + "…" : said.words },
    words: said.did === submitTask.id
      ? { zh: "{who} 在{when}提交验收：{words}", en: "{when}: {who} submitted the work. {words}" }
      : { zh: "{who} 在{when}说明了原因：{words}", en: "{when}: {who} gave this reason. {words}" },
  };
}

export function shownPeople(work: Work, eye: Pick<Eye, "by" | "wrote">, row: Task, identity = work.identity) {
  const who = taskPeopleForDisplay(eye.by.person, work.context.device, { workspace: work.context.workspace.kind, private: row.$.private, identity });
  return heldOf(row, who, (field, member) => eye.wrote(tasks, row.key, field, member), nameOfAssignee);
}

async function profile(work: Work, input: Request, eye: Eye): Promise<TaskProfile> {
  const { task: key, part } = input;
  const row = need(eye, key);
  if (!work.here(row, eye)) throw missingTask();
  const { context } = work;
  const [words, said, threads] = await Promise.all([
    part ? null : eye.text(tasks, key, "description"),
    part ? null : handoff(eye, row),
    !part || part === "threads" ? Promise.all(work.beside.map(source => source.threads?.(key, eye) ?? [])) : [],
  ]);
  if (need(eye, key).$.revision !== row.$.revision || words && words.revision !== row.$.revision) throw changed();
  const index = work.index(eye, [], eye.by.person !== context.me ? "shared" : undefined);
  const { held, may } = rights(context, eye, eye.by, row, false, work.identity);
  const people = shownPeople(work, eye, row), acceptor = acceptorOf(people);
  const path = index.parents(key);
  const missing = (task: Task) => index.missing.has(task.key) || !!index.project(task.key) && !belongs(task, index, eye)
    || task.prerequisites.some(link => link.startsWith("task:") ? !index.rows.has(link as TaskKey) && eye.fate(tasks, link as TaskKey) !== "deleted" : !work.other(link, eye))
    || task.related.some(link => link.startsWith("task:") ? !index.rows.has(link as TaskKey) : !work.other(link, eye))
    || task.files.some(file => !work.fileName(eye, file));
  const lines = (keys: readonly TaskKey[] = []): Item<TaskLine>[] => keys.map(key => {
    const { title, rank, status, due } = index.rows.get(key)!;
    return { place: JSON.stringify([rank, key]), row: { key, title, status, due, ready: index.ready.has(key) } };
  }).sort(ordered);
  const text = words?.text ?? "", shown = previewText(text, limits.firstWords);
  const { title, status, priority, start, due, estimate, archived } = row;
  const waiting = !part || part === "waiting" ? index.waiting(key) : [];
  const saidStamp = said ? eye.wrote(tasks, key, "status") : null;
  const saidCredited = !said || isCredited(saidStamp, { workspace: context.workspace.kind, private: row.$.private, identity: work.identity });
  const result: TaskProfile = {
    task: key, revision: row.$.revision,
    said: said && { did: said.did, at: said.at, words: said.words, by: !saidCredited || context.workspace.kind === "solo" && !said.by.agent ? null : { person: said.by.person, agent: said.by.agent?.id ?? null } },
    fields: part ? null : {
      title, status, priority, start, due, estimate, repeat: row.repeat ? { rule: row.repeat.rule, from: row.repeat.from } : null, archived, created: writtenAt(row.$.made), private: row.$.private,
      description: shown.whole, descriptionPreview: shown.preview,
    },
    project: part ? null : belongs(row, index, eye),
    parents: part ? [] : path.slice(-limits.levels).map(key => ({ key, title: index.rows.get(key)!.title })),
    facts: part ? null : facts(row, index, work.today),
    people: part || context.workspace.kind === "solo" || !acceptor ? null : { askedBy: people.askedBy, acceptor, editing: row.editing ?? "team" },
    ...(part ? { step: null, mayNot: {} } : guidance(row, !!waiting.length, may, ownAssignees(held.assignees, eye.by), work)),
    tags: page(input, "tags", () => row.tags.map(row => ({ row, place: JSON.stringify(row) }))),
    assignees: page(input, "assignees", () => people.assignees.map(row => ({ row, place: nameOfAssignee(row) }))),
    subtasks: page(input, "subtasks", () => lines(index.children.get(key)), true),
    dependents: page(input, "dependents", () => lines(index.dependents.get(key)), true),
    waiting: page(input, "waiting", () => {
      const seen = new Map<string, number>();
      return waiting.map(row => {
        const origin = row.on === "circle" ? [row.on, row.tasks[0]] :
          [row.through, row.on, row.on === "prerequisite" ? row.key : row.on === "start" ? row.day : null];
        const name = JSON.stringify(origin), occurrence = (seen.get(name) ?? 0) + 1;
        seen.set(name, occurrence);
        return { row, place: JSON.stringify([...origin, String(occurrence).padStart(8, "0")]) };
      }).sort(ordered);
    }, true),
    related: page(input, "related", () => work.sources.related(key, eye, index.related.get(key)).flatMap(at => {
      const task = index.rows.get(at as TaskKey);
      const other = task ? { title: task.title, state: task.status === "done" ? "finished" as const : task.status === "canceled" ? "canceled" as const : "open" as const } : work.other(at, eye);
      return other ? [{ place: at, row: { key: at, ...other } }] : [];
    }).sort(ordered), true),
    files: page(input, "files", () => row.files.flatMap(key => {
      const name = work.fileName(eye, key);
      return !name ? [] : [{ place: key, row: { key, name } }];
    })),
    passages: (() => {
      const shown = visiblePassages(eye, row.passages, file => work.fileKnown(file, eye));
      return page(input, "passages", () => shown.shown.map(one => ({ place: one.anchor, row: one })));
    })(),
    threads: page(input, "threads", () => threads.flat().map(row => ({ row, place: row.key }))),
    runs: page(input, "runs", () => (runsFor(work, [key], eye).get(key) ?? []).map(row => ({ row, place: row.key }))),
    partial: missing(row) || visiblePassages(eye, row.passages, file => work.fileKnown(file, eye)).partial || path.some(key => missing(index.rows.get(key)!)),
  };
  return bounded(result);
}

export function reads(work: Work): Reads {
  const { context } = work;
  return {
    getTask: (input, eye) => profile(work, input, eye),
    async getDescription({ task }, eye) {
      if (!work.here(need(eye, task), eye)) throw missingTask();
      const { text, revision, clashes } = await eye.text(tasks, task, "description");
      if (need(eye, task).$.revision !== revision) throw changed();
      return { text, digest: digest(text), revision, clashes: clashes.map(({ mine, theirs }) => ({ mine, theirs })) };
    },
    deletedPlaces(_, eye) {
      const other = eye.by.person !== context.me;
      let all = 0;
      for (const row of eye.deletedOf(tasks)) if (!other || !row.$.private) all++;
      const rows = work.rows(eye, other ? "shared" : undefined);
      if (!all) {
        for (const _row of rows) break;
        return { all, places: [] };
      }
      const live = new Set<TaskKey>(), named = new Set<TaskKey>(), gone: Task[] = [];
      for (const row of rows) {
        live.add(row.key);
        if (row.parent) named.add(row.parent);
        for (const key of row.prerequisites) if (key.startsWith("task:")) named.add(key as TaskKey);
      }
      for (const key of named) {
        const row = live.has(key) ? undefined : work.deleted(eye, key);
        if (!row || other && row.$.private) continue;
        gone.push(row);
        if (row.parent) named.add(row.parent);
      }
      const seesTask = (key: TaskKey | null) => {
        if (!key) return null;
        if (live.has(key)) return key;
        const row = work.deleted(eye, key);
        return row && (!other || !row.$.private) ? key : null;
      };
      const seesProject = (key: ProjectKey | null) => key && eye.get(projects, key) ? key : null;
      return {
        all,
        places: gone.slice(0, limits.places).map(({ key, title, parent, project, beforeMove }) => ({
          key, title, parent: seesTask(parent), project: seesProject(project), beforeMove: seesProject(beforeMove),
        })),
      };
    },
    listDeleted({ limit = 100, after }, eye) {
      const trash = new Trash(work, eye), solo = context.workspace.kind === "solo";
      const families = trash.families().map(rows => ({ rows, place: position(rows[0].$.last, rows[0].key) })).sort((a, b) => compare(b.place, a.place)).filter(({ place }) => !after || place < after);
      const found: Task[] = [];
      let at = 0;
      for (; at < families.length && (!at || found.length + families[at]!.rows.length <= limit); at++) found.push(...families[at]!.rows);
      return {
        tasks: found.map(row => {
          const { key, title, status, $: { revision, last } } = row, by = authorOf(last), at = writtenAt(last), { along, stays } = trash.plan(row);
          const credited = isCredited(last, { workspace: context.workspace.kind, private: row.$.private, identity: work.identity });
          return {
            key, title, status, revision, at, by: !credited || !by || solo && !by.agent ? null : { person: by.person, agent: by.agent?.id ?? null }, may: trash.may(row), parent: trash.parent(row),
            along: along.map(({ key, $: { revision } }) => ({ key, revision })),
            stays: stays.slice(0, limits.atOnce).map(({ key, title }) => ({ key, title })),
          };
        }),
        more: at < families.length ? families[at - 1]!.place : null,
      };
    },
    async listTasks({ in: scope = "open", search, filters, limit = 100, after }, eye) {
      const index = work.index(eye, [], eye.by.person !== context.me ? "shared" : undefined), today = work.today;
      const tests = Object.entries(filters ?? {}).map(([field, filter]) => {
        if (!isFilter(filter)) throw new Refusal("invalid", { zh: "筛选条件有误", en: "Invalid filter." });
        return { field, test: compileFilter(filter) };
      });
      const query = fold(search ?? "");
      const candidates = [...index.rows.values()].filter(row => scope === "all" || (scope === "archive" ? row.archived : !row.archived && closed(row) === (scope === "closed")));
      const keys = candidates.map(row => row.key);
      const runs = runsFor(work, keys, eye);
      const descriptions = query ? await eye.texts(tasks, keys, "description") : null;
      const ordered = candidates.map(row => ({ row, place: position(row.$.made, row.key) })).sort((a, b) => compare(b.place, a.place));
      const found = [];
      const visible = (link: string) => link.startsWith("task:") ? index.rows.has(link as TaskKey) : !!work.other(link, eye);
      const waits = tests.some(({ field }) => field === "waits") ? new Set(index.graph.waiting) : null;
      let more = null, last = "";
      for (const { row, place } of ordered) {
        if (after && place >= after) continue;
        const { title, key, status, priority, due } = row;
        if (query && ![title, ...row.tags, descriptions?.get(key) ?? ""].some(value => fold(value).includes(query))) continue;
        const project = belongs(row, index, eye);
        const path = index.parents(key);
        const held = shownPeople(work, eye, row);
        const details = facts(row, index, today);
        const run = runs.get(key)?.map(item => item.state).find(state => state !== "ended") ?? null;
        if (tests.length) {
          const files = row.files.filter(file => work.fileName(eye, file));
          const finished = status === "done" ? statusStamp(row, eye.wrote(tasks, key, "status")) : null;
          const fields: Record<string, FieldValue> = {
            title, status, priority, tags: row.tags, parent: path.at(-1) ?? null, parents: path, project: project?.key ?? null,
            prerequisites: row.prerequisites.filter(visible), related: work.sources.related(key, eye, index.related.get(key)).filter(visible), files,
            file: [...new Set([
              ...row.home && work.fileName(eye, row.home.file) ? [row.home.file] : [],
              ...files,
              ...taskPassageFiles(eye, row.passages).filter(file => work.fileKnown(file, eye)),
            ])], start: row.start, due, estimate: row.estimate, repeat: !!row.repeat,
            assignees: held.assignees.map(one => one.to === "agent" ? one.agent : one.person),
            askedBy: held.askedBy, acceptor: acceptorOf(held), archived: row.archived,
            created: ((at: string | null) => at ? localDay(at) : null)(writtenAt(row.$.made)),
            finished: ((at: string | null) => at ? localDay(at) : null)(writtenAt(finished)),
            ...details, waits: waits?.has(key), concerns: concerns({ ...held, acceptance: details.acceptance }), run,
          };
          if (!tests.every(({ field, test }) => test(fields[field]))) continue;
        }
        if (found.length === limit) { more = last; break; }
        last = place;
        found.push({
          key, title, status, priority, due, ...details, run, assignees: held.assignees,
          project: project && { key: project.key, name: project.name },
          parents: path.slice(-limits.levels).map(at => index.rows.get(at)!.title),
        });
      }
      return { tasks: found, more };
    },
  };
}
