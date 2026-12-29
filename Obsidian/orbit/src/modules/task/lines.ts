import type { FileKey } from "../../contracts/document.ts";
import { notePatched, patchNote, type ManagedNotes } from "../../contracts/docmodel.ts";
import { pageChanged } from "../../contracts/services.ts";
import { createTask, promoteCheckbox, reopenTask, submitTask, tasks, updateTask, type Task, type TaskKey, type taskModule } from "../../contracts/task.ts";
import { writeLine } from "../../contracts/task-notes.ts";
import { digest, Refusal, undo, type Implementation, type Look, type Of, type Speaker } from "../../kernel/index.ts";
import { conflictsIn } from "../../shared/markdown/conflict.ts";
import { apply } from "../../shared/markdown/text.ts";
import { urgency } from "../../shared/task-signs.ts";
import { boxes, change, different, plain, type Box } from "./checkbox.ts";
import { missing, need, requireResolved, type Work } from "./work.ts";

type Actions = Pick<Implementation<typeof taskModule>["operations"], "promoteCheckbox" | "takeLine" | "writeLine" | "reconcileNote" | "readSource">;
const ticked = (row: Task) => row.status === "done" || row.status === "in-review";
const idOf = (key: TaskKey) => "^orbit-" + key.slice(5);
const part = (box: Box) => box.raw.slice(box.start);
const uniqueHome = (row: Task) => !row.$.open.some(one => one.is === "incomplete" || "field" in one && one.field === "home");
const lineHome = (row: Task) => row.home?.as === "line" && uniqueHome(row);
const mark = (row: Task) => row.assignees.map(one => one.to === "agent" ? one.agent : one.person.replace(/^gh-/, ""));
const sameNames = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(one => b.includes(one));

function project(row: Task, solo: boolean) {
  const original = row.home?.words ?? "", box = boxes(original)[0];
  if (!box || box.id || box.repeats || box.raw !== original || box.task) return null;
  let edits;
  try { edits = change(box, ticked(row), row.title); }
  catch (error) {
    if (error instanceof Refusal && error.code === "invalid") return null;
    throw error;
  }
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

export function lines(work: Work, open: () => Promise<ManagedNotes>, forget: (file: FileKey) => void) {
  const { context } = work, solo = context.workspace.kind === "solo";
  const pending = new Map<TaskKey, Task>(), previous = new Map<TaskKey, Task>();
  const submitted = new Map<TaskKey, { before: Task; title: string }>();
  const byFile = work.homes;
  context.live(tasks, {}, (rows, diff, caller) => {
    const touched = diff.all ? new Set([...previous.keys(), ...rows.filter(row => row.home && uniqueHome(row)).map(row => row.key)]) : [...diff.came, ...diff.changed, ...diff.went];
    for (const key of touched) {
      const old = previous.get(key), row = context.get(tasks, key), source = submitted.get(key);
      if (source && source.before.$.revision !== row?.$.revision) submitted.delete(key);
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
      if (source && source.before.$.revision === old.$.revision && row.status === "in-review" && source.title === row.title
          && old.due === row.due && old.priority === row.priority && sameNames(mark(old), mark(row))) {
        pending.delete(key);
        continue;
      }
      if (!pending.has(key)) pending.set(key, old);
      context.work.after(0, "line:" + key, async turn => {
        if (row.$.private) {
          try { await syncLine(key, turn, context.look(turn), "line:" + row.$.revision); }
          catch (error) { if (!(error instanceof Refusal && error.code === "forbidden")) throw error; }
        } else {
          await turn.call(writeLine, { task: key });
        }
      }, caller);
    }
  });
  function linked(file: FileKey, look: Look) {
    return work.register?.keysOf(file, look).some(key => [...byFile.get(key) ?? []].some(task => previous.get(task)?.home?.as === "line"));
  }
  context.hear(pageChanged, async ({ path, origin, before, after, saved }, caller) => {
    if (before === null || origin.is === "orbit" || origin.is === "other" && !saved) return;
    const look = context.look(caller), file = work.register?.keyOf(path, look);
    if (!file || !linked(file, look)) return;
    if (!work.homeScope(file, look) || conflictsIn(after).length) return;
    const resolved = conflictsIn(before).length > 0;
    const was = new Map(boxes(before).map(box => [box.task, box.ticked]));
    const ticks = new Map<TaskKey, Box | null>();
    for (const box of boxes(after)) {
      if (!box.task) continue;
      ticks.set(box.task, ticks.has(box.task) || !box.ticked || !resolved && was.get(box.task) !== false ? null : box);
    }
    if ([...ticks.values()].some(Boolean)) await reconcile(file, caller, look, box => {
      const tick = box.task && ticks.get(box.task);
      return !!tick && (box.ticked && box.at === tick.at || saved && sameExceptTick(box, part(tick)));
    });
  });
  context.hear(notePatched, async ({ file, version, ranges }, caller) => {
    const look = context.look(caller), key = file as FileKey;
    if (!linked(key, look)) return;
    await reconcile(key, caller, look, box => box.ticked && ranges.some(({ from, to }) => from <= box.from + box.tick && box.from + box.tick < to), version);
  });

  async function reconcile(file: FileKey, turn: Speaker, look: Look, take: (box: Box) => boolean, version?: string) {
    const note = await (await open()).read({ file }, turn);
    if (version && note.version !== version || conflictsIn(note.text).length) return;
    const { text } = note;
    const target = work.requireScope(file, look);
    const ids = new Map<string, number>();
    for (const [id] of text.matchAll(/\^orbit-[A-Za-z0-9-]+/g)) ids.set(id, (ids.get(id) ?? 0) + 1);
    let refused: Refusal | undefined;
    for (const box of boxes(text)) {
      if (!take(box)) continue;
      const row = box.task && look.get(tasks, box.task);
      if (!row?.home || !lineHome(row) || row.$.private !== (target.scope === "private") || !work.register?.same(row.home.file, file, look) || ticked(row) || box.repeats || row.archived || row.status === "canceled") continue;
      if (!box.id || ids.get(idOf(row.key)) !== 1 || !box.title || !project(row, solo)) continue;
      if (!sameExceptTick(box, project({ ...row, title: box.title }, solo))) continue;
      const source = { before: row, title: box.title };
      submitted.set(row.key, source);
      try {
        await turn.call(submitTask, { tasks: [row.key], ...(row.title !== box.title && { title: box.title }) },
          { expect: row.$.revision, key: "tick:" + digest(row.key + row.$.revision + box.at) });
      } catch (error) {
        if (submitted.get(row.key) === source) submitted.delete(row.key);
        if (!(error instanceof Refusal)) throw error;
        refused ??= error;
      }
    }
    if (refused) throw refused;
  }

  const promoting = new Map<string, Promise<boolean>>();
  const claim = (file: FileKey, at: string) => "promote:" + digest(JSON.stringify([file, at]));
  async function bind(row: Task, input: Of<typeof promoteCheckbox.input>, turn: Speaker, look: Look) {
    const home = row.home!, expected = project(row, solo);
    if (!expected) throw different();
    const act = row.$.made.act, expectedScope = row.$.private ? "private" : "shared";
    try {
      await (await open()).write({
        file: home.file, key: "mark:" + act, undo: "none",
        make({ text }) {
          work.requireScope(home.file, look, expectedScope);
          requireResolved(text);
          if (need(look, row.key).$.revision !== row.$.revision) throw different();
          const marked = find(text, row.key);
          if (typeof marked !== "string") return [];
          if (marked === "duplicate-id" || row.$.last.act !== act) throw different();
          const box = plain(text, home.at);
          if (part(box) !== home.words) throw different();
          return [{ from: box.from + box.start, to: box.from + box.raw.length, insert: expected }];
        },
      }, { operation: promoteCheckbox, input, turn });
      forget(home.file);
    } catch (error) {
      if (error instanceof Refusal && ["changed", "ambiguous", "no-note", "repeats", "taken", "private"].includes(error.code)
          && look.get(tasks, row.key)?.$.last.act === act) {
        await turn.call(undo, { act });
      }
      throw error;
    }
    return { task: row.key, line: "written" as const, undo: act };
  }

  async function syncLine(task: TaskKey, turn: Speaker, look: Look, key: string): Promise<{ line: "written" | "missing-id" | "duplicate-id" | "changed" }> {
    const row = need(look, task);
    if (!row.home || !lineHome(row)) throw missing();
    const expected = project(row, solo), before = pending.get(task);
    const prior = before && project(before, solo), expectedScope = row.$.private ? "private" : "shared";
    try {
      await (await open()).write({
        file: row.home.file, key, undo: "none",
        make({ text }) {
          work.requireScope(row.home!.file, look, expectedScope);
          requireResolved(text);
          const box = find(text, task);
          if (typeof box === "string") throw new Refusal(box, { en: "The task ID is missing or repeated.", zh: "任务编号缺失或重复。" });
          if (box.repeats || !expected || need(look, task).$.revision !== row.$.revision) throw different();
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
  }

  const follows: Implementation<typeof taskModule>["follows"] = {
    async markLine(event, turn) {
      if (event.operation !== createTask.id || !event.act.req || event.undoes) return;
      const row = event.now(), home = row?.home;
      if (!row || !home || !lineHome(row) || row.$.last.act !== event.act.act) return;
      if (await promoting.get(claim(home.file, home.at))) return;
      const look = context.look(turn);
      if (look.get(tasks, row.key)?.$.last.act !== event.act.act) return;
      try { await bind(row, { file: home.file, at: home.at }, turn, look); }
      catch (error) { if (!(error instanceof Refusal && error.code === "forbidden")) throw error; }
    },
    async unmarkLine(event, turn) {
      if (!event.undoes || event.operation !== createTask.id) return;
      const look = context.look(turn), task = event.record, row = work.deleted(look, task);
      if (!row?.home || !lineHome(row) || row.$.made.act !== event.undoes) return;
      const home = row.home, expected = project(row, solo), expectedScope = row.$.private ? "private" : "shared";
      try {
        await (await open()).write({
          file: home.file, key: event.key, undo: "none",
          make({ text }) {
            work.requireScope(home.file, look, expectedScope);
            const box = find(text, task);
            if (typeof box === "string" || part(box) !== expected || look.get(tasks, task)) return [];
            return [{ from: box.from + box.start, to: box.from + box.raw.length, insert: home.words }];
          },
        }, { operation: writeLine, input: { task }, turn });
        forget(home.file);
      } catch (error) {
        if (!(error instanceof Refusal && error.code === "forbidden")) throw error;
      }
    },
  };
  const operations: Actions = {
    promoteCheckbox: { async run(input, turn) {
      const { file, at, due, priority, assignees, subtasks } = input;
      await open();
      const key = claim(work.register?.canonical(file, turn) ?? file, at);
      const prior = await turn.became(createTask, key);
      if (prior.is === "done") {
        const row = need(turn, prior.out.tasks[0]!);
        if (!row.home || !lineHome(row) || row.home.at !== at || !work.register?.same(file, row.home.file, turn)) throw different();
        const { text } = await (await open()).read({ file }, turn);
        requireResolved(text);
        const expectedScope = row.$.private ? "private" : "shared";
        work.requireScope(file, turn, expectedScope);
        work.requireScope(row.home.file, turn, expectedScope);
        if (typeof find(text, row.key) !== "string") return { task: row.key, line: "written", undo: row.$.made.act };
        if (part(plain(text, at)) !== row.home.words) throw different();
        return bind(row, input, turn, turn);
      }
      const source = await (await open()).read({ file }, turn);
      requireResolved(source.text);
      const box = plain(source.text, at);
      const target = work.requireScope(file, turn);
      const mine = target.scope === "private";
      if (box.id || box.unclear.length || box.ticked || !box.title || part(box).length > 2_000) throw different();
      const patch = turn.may(patchNote);
      if (!patch.yes) throw new Refusal(patch.code, patch.says);
      const parent = box.parent ?? work.noteTask(turn, target.file, mine ? undefined : "shared")?.key;
      if (!mine && parent && turn.get(tasks, parent)?.$.private) throw new Refusal("hidden", createTask.refuses!.hidden!);
      const people = assignees ?? (solo ? (await work.agents())(box.names) : box.names.map(login => ({ to: "person" as const, person: "gh-" + login })));
      if (!parent && !subtasks?.length && !people.length && !(due || box.due) && (priority ?? box.priority) === "none")
        throw new Refusal("plain", { en: "Choose a day, priority, assignee or subtask first.", zh: "请先设置日期、优先级、负责人或子任务。" });
      if ([...work.register?.keysOf(target.file, turn) ?? [target.file]].some(f => [...byFile.get(f) ?? []].some(key => previous.get(key)?.home?.at === at))) throw different();
      const home = { file: target.file, as: "line" as const, at, words: part(box) };
      const slot = claim(target.file, at), ready = Promise.withResolvers<boolean>();
      if (promoting.has(slot)) throw different();
      promoting.set(slot, ready.promise);
      try {
        const result = await turn.call(createTask, {
          title: box.title, ...(mine && { private: true }), home, ...((due || box.due) && { due: due ?? box.due! }), priority: priority ?? box.priority, assignees: people,
          ...(parent && { parent }), ...(subtasks && { subtasks }),
        }, { key });
        const linked = await bind(need(turn, result.out.tasks[0]!), input, turn, turn);
        ready.resolve(true);
        return linked;
      } finally {
        ready.resolve(false);
        promoting.delete(slot);
      }
    } },
    writeLine: { run: ({ task }, turn) => syncLine(task, turn, turn, turn.key) },
    reconcileNote: { run: ({ file }, turn) => reconcile(file, turn, turn, box => box.ticked) },
    takeLine: { async run({ task, at, revision }, turn) {
      const row = need(turn, task);
      if (!row.home || !lineHome(row) || row.$.revision !== revision) throw different();
      const { text } = await (await open()).read({ file: row.home.file }, turn);
      work.requireScope(row.home.file, turn, row.$.private ? "private" : "shared");
      requireResolved(text);
      const box = find(text, task);
      if (typeof box === "string" || box.at !== at || box.repeats || !box.title || box.ticked && !ticked(row)) throw different();
      if (!box.ticked && row.status === "done") {
        await turn.call(reopenTask, { tasks: [task], ...(row.title !== box.title && { title: box.title }) }, { expect: revision });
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
  return { operations, follows };
}
