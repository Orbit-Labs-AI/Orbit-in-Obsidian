import type { FileKey } from "../../contracts/document.ts";
import { notePatched, patchNote, type ManagedNotes } from "../../contracts/docmodel.ts";
import { pageChanged } from "../../contracts/services.ts";
import { createTask, promoteCheckbox, reopenTask, submitTask, tasks, updateTask, type Task, type TaskKey, type taskModule } from "../../contracts/task.ts";
import { writeLine } from "../../contracts/task-notes.ts";
import { digest, Refusal, type Eye, type Implementation, type Look, type Of, type Speaker } from "../../kernel/index.ts";
import { apply } from "../../shared/markdown/text.ts";
import { urgency } from "../../shared/task-signs.ts";
import { boxes, change, different, plain, type Box } from "./checkbox.ts";
import { missing, need, type Work } from "./work.ts";

type Actions = Pick<Implementation<typeof taskModule>["operations"], "promoteCheckbox" | "takeLine" | "writeLine" | "reconcileNote" | "readSource">;
type Turn = Speaker & Eye & { readonly key: string };
const ticked = (row: Task) => row.status === "done" || row.status === "in-review";
const idOf = (key: TaskKey) => "^orbit-" + key.slice(5);
const part = (box: Box) => box.raw.slice(box.start);
const uniqueHome = (row: Task) => !row.$.private && !row.$.open.some(one => one.is === "incomplete" || "field" in one && one.field === "home");
const lineHome = (row: Task) => row.home?.as === "line" && uniqueHome(row);
const mark = (row: Task) => row.assignees.map(one => one.to === "agent" ? one.agent : one.person.replace(/^gh-/, ""));
const sameNames = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(one => b.includes(one));

function project(row: Task, solo: boolean) {
  const original = row.home?.words ?? "", box = boxes(original)[0];
  if (!box || box.id || box.repeats || box.raw !== original || box.task) return null;
  const edits = change(box, ticked(row), row.title);
  const tail: string[] = [];
  const sign = (kind: "name" | "due" | "priority", insert: string) => {
    const spans = box.parts.filter(one => one.kind === kind);
    if (!spans.length && insert) tail.push(insert);
    spans.forEach(({ from, to }, i) => edits.push({ from: box.body + from, to: box.body + to, insert: i ? "" : insert }));
  };
  const names = mark(row);
  if (!sameNames(names, box.names) && (!solo || names.length)) sign("name", names.map(name => "@" + name).join(" "));
  if (row.due !== box.due) sign("due", row.due ? "📅 " + row.due : "");
  if (row.priority !== box.priority) sign("priority", urgency.find(([, priority]) => priority === row.priority)?.[0] ?? "");
  const text = apply(original, edits.sort((a, b) => a.from - b.from));
  const content = text.trimEnd();
  return [content, ...tail, idOf(row.key)].join(" ") + text.slice(content.length);
}

function find(raw: string, key: TaskKey, all = boxes(raw)) {
  const id = idOf(key), first = raw.indexOf(id);
  if (first < 0) return "missing-id";
  if (first !== raw.lastIndexOf(id)) return "duplicate-id";
  return all.find(box => box.task === key && box.id === id.slice(1)) ?? "missing-id";
}

function sameExceptTick(box: Box, target: string | null) {
  const at = box.tick - box.start, line = part(box);
  return !!target && line.slice(0, at) === target.slice(0, at) && line.slice(at + 1) === target.slice(at + 1);
}

export function lines(work: Work, open: () => Promise<ManagedNotes>, forget: (file: FileKey) => void): Actions {
  const { context } = work, solo = context.workspace.kind === "solo";
  const pending = new Map<TaskKey, Task>(), previous = new Map<TaskKey, Task>();
  const byFile = work.homes;
  context.live(tasks, {}, (rows, diff, caller) => {
    const touched = diff.all ? new Set([...previous.keys(), ...rows.filter(row => row.home && uniqueHome(row)).map(row => row.key)]) : [...diff.came, ...diff.changed, ...diff.went];
    for (const key of touched) {
      const old = previous.get(key), row = context.get(tasks, key);
      if (old?.home) {
        const before = byFile.get(old.home.file);
        before?.delete(key);
        if (!before?.size) byFile.delete(old.home.file);
      }
      if (!row?.home || !uniqueHome(row)) { previous.delete(key); pending.delete(key); continue; }
      const keys = byFile.get(row.home.file) ?? new Set<TaskKey>();
      byFile.set(row.home.file, keys);
      keys.add(key);
      previous.set(key, row);
      if (row.home.as !== "line" || old?.home?.as !== "line" || old.home.file !== row.home.file || old.home.at !== row.home.at || old.home.words !== row.home.words) { pending.delete(key); continue; }
      if (old.title === row.title && ticked(old) === ticked(row) && old.due === row.due && old.priority === row.priority && sameNames(mark(old), mark(row))) continue;
      if (!pending.has(key)) pending.set(key, old);
      context.work.after(0, "line:" + key, async turn => { await turn.call(writeLine, { task: key }); }, caller);
    }
  });
  function linked(file: FileKey, look: Look) {
    return work.register?.keysOf(file, look).some(key => [...byFile.get(key) ?? []].some(task => previous.get(task)?.home?.as === "line"));
  }
  context.hear(pageChanged, async ({ path, origin, before, after, saved }, caller) => {
    if (origin.is === "orbit" || origin.is === "other" && !saved) return;
    const look = context.look(caller), file = work.register?.keyOf(path, look);
    if (!file || !linked(file, look)) return;
    const was = new Map(boxes(before).filter(box => box.task).map(box => [box.task, box.ticked]));
    const ticks = new Set(boxes(after).filter(box => box.task && box.ticked && !was.get(box.task)).map(box => box.task));
    if (ticks.size) await reconcile(file, caller, look, box => ticks.has(box.task));
  });
  context.hear(notePatched, async ({ file, version, ranges }, caller) => {
    const look = context.look(caller), key = file as FileKey;
    if (!linked(key, look)) return;
    await reconcile(key, caller, look, box => ranges.some(({ from, to }) => from <= box.from + box.tick && box.from + box.tick < to), version);
  });

  async function reconcile(file: FileKey, turn: Speaker, look: Look, take: (box: Box) => boolean, version?: string) {
    const note = await (await open()).read({ file }, turn);
    if (version && note.version !== version) return;
    const { text } = note;
    work.requireShared(file, look);
    const ids = new Map<string, number>();
    for (const [id] of text.matchAll(/\^orbit-[A-Za-z0-9-]+/g)) ids.set(id, (ids.get(id) ?? 0) + 1);
    for (const box of boxes(text)) {
      if (!take(box)) continue;
      const row = box.task && look.get(tasks, box.task);
      if (!row?.home || !lineHome(row) || !work.register?.same(row.home.file, file, look) || !box.ticked || ticked(row) || box.repeats || row.archived || row.status === "canceled") continue;
      if (!box.id || ids.get(idOf(row.key)) !== 1 || !sameExceptTick(box, project(row, solo))) continue;
      await turn.call(submitTask, { tasks: [row.key] }, { expect: row.$.revision, key: "tick:" + digest(row.key + row.$.revision) });
    }
  }

  async function bind(row: Task, input: Of<typeof promoteCheckbox.input>, turn: Turn) {
    const home = row.home!, expected = project(row, solo);
    if (!expected) throw different();
    await (await open()).write({
      file: home.file, key: turn.key, undo: "own step",
      make({ text }) {
        work.requireShared(home.file, turn);
        if (text.includes(idOf(row.key))) throw different();
        const box = plain(text, home.at);
        if (part(box) !== home.words || need(turn, row.key).$.revision !== row.$.revision) throw different();
        return [{ from: box.from + box.start, to: box.from + box.raw.length, insert: expected }];
      },
    }, { operation: promoteCheckbox, input, turn });
    forget(home.file);
  }

  return {
    promoteCheckbox: { async run(input, turn) {
      const { file, at, due, priority, assignees, subtasks } = input;
      const source = await (await open()).read({ file }, turn), box = plain(source.text, at);
      work.requireShared(file, turn);
      if (box.id || box.unclear.length || box.ticked || !box.title || part(box).length > 2_000) throw different();
      const patch = turn.may(patchNote);
      if (!patch.yes) throw new Refusal(patch.code, patch.says);
      const parent = box.parent ?? work.noteTask(turn, file)?.key;
      const people = assignees ?? (solo ? [] : box.names.map(login => ({ to: "person" as const, person: "gh-" + login })));
      if (!parent && !subtasks?.length && !people.length && !(due || box.due) && (priority ?? box.priority) === "none")
        throw new Refusal("plain", { en: "Choose a day, priority, assignee or subtask first.", zh: "请先设置日期、优先级、负责人或子任务。" });
      if ([...byFile.get(file) ?? []].some(key => previous.get(key)?.home?.at === at)) throw different();
      const home = { file, as: "line" as const, at, words: part(box) };
      const result = await turn.call(createTask, {
        title: box.title, home, ...((due || box.due) && { due: due ?? box.due! }), priority: priority ?? box.priority, assignees: people,
        ...(parent && { parent }), ...(subtasks && { subtasks }),
      }, { key: "promote:" + digest(JSON.stringify([work.register?.canonical(file, turn) ?? file, at])) });
      const task = result.out.tasks[0]!, row = need(turn, task);
      if (result.again) return { task, line: "changed" };
      try { await bind(row, input, turn); }
      catch (error) {
        if (error instanceof Refusal && ["changed", "ambiguous", "no-note"].includes(error.code)) return { task, line: "changed" };
        throw error;
      }
      return { task, line: "written" };
    } },
    writeLine: { async run({ task }, turn) {
      const row = need(turn, task);
      if (!row.home || !lineHome(row)) throw missing();
      const expected = project(row, solo), before = pending.get(task);
      const prior = before && project(before, solo);
      try {
        await (await open()).write({
          file: row.home.file, key: turn.key, undo: "none",
          make({ text }) {
            work.requireShared(row.home!.file, turn);
            const box = find(text, task);
            if (typeof box === "string") throw new Refusal(box, { en: "The task ID is missing or repeated.", zh: "任务编号缺失或重复。" });
            if (box.repeats || !expected || need(turn, task).$.revision !== row.$.revision) throw different();
            if (part(box) === expected || box.ticked === ticked(row) && sameExceptTick(box, expected)) return [];
            if (!prior || part(box) !== prior) throw different();
            return [{ from: box.from + box.start, to: box.from + box.raw.length, insert: expected }];
          },
        }, { operation: writeLine, input: { task }, turn });
        if (pending.get(task) === before) pending.delete(task);
        return { line: "written" };
      } catch (error) {
        if (error instanceof Refusal) {
          for (const line of ["missing-id", "duplicate-id", "changed"] as const) if (error.code === line) return { line };
        }
        throw error;
      }
    } },
    reconcileNote: { run: ({ file }, turn) => reconcile(file, turn, turn, () => true) },
    takeLine: { async run({ task, at, revision }, turn) {
      const row = need(turn, task);
      if (!row.home || !lineHome(row) || row.$.revision !== revision) throw different();
      const { text } = await (await open()).read({ file: row.home.file }, turn);
      work.requireShared(row.home.file, turn);
      const box = find(text, task);
      if (typeof box === "string" || box.at !== at || box.repeats || !box.title || box.ticked && !ticked(row)) throw different();
      if (!box.ticked && row.status === "done") {
        await turn.call(reopenTask, { tasks: [task] }, { expect: revision });
      } else {
        await turn.call(updateTask, {
          tasks: [task], ...(row.title !== box.title && { set: { title: box.title } }),
          ...(!box.ticked && row.status === "in-review" && { status: "todo" }),
        }, { expect: revision });
      }
    } },
    readSource: { async run({ task }, turn) {
      const row = need(turn, task), home = row.home;
      if (!home || !uniqueHome(row)) throw missing();
      const old = { state: "gone" as const, at: null, path: null, line: null, words: home.words };
      try {
        const { text, path } = await (await open()).read({ file: home.file }, turn);
        if (home.as === "note") return { state: "here", at: null, path, line: null, words: text.slice(0, 2_000).toWellFormed() };
        const box = find(text, task);
        if (typeof box === "string") return { ...old, path, state: box };
        const here = box.ticked === ticked(row) && sameExceptTick(box, project(row, solo));
        return { state: here ? "here" : "changed", at: box.at, path, line: text.slice(0, box.from).split("\n").length - 1, words: box.raw.slice(0, 2_000).toWellFormed() };
      } catch (error) {
        if (error instanceof Refusal && error.code === "no-note") throw missing();
        throw error;
      }
    } },
  };
}
