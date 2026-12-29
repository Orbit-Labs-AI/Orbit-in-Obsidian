import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { documentModule, ensureFile, fileKey } from "../../contracts/document.ts";
import { identityReads } from "../../contracts/identity.ts";
import { createTask, taskModule, type Assignee } from "../../contracts/task.ts";
import {
  createNote, insertTemplate, keepRun, templateRuns,
  type PlannedTask,
} from "../../contracts/template.ts";
import { digest, Refusal, type Context, type Eye, type Key, type Of, type Speaker } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, spanOf, type Place } from "../../shared/markdown/place.ts";
import { fillTemplate, mergeFrontmatterForInsert, TOO_LARGE, type FilledTemplate } from "./fill.ts";
import { cleanPath, getTemplateHost, loadTemplate, readRegister, type LoadedTemplate } from "./list.ts";
import { sanitizeFileName } from "./read.ts";

const NO_NOTE = { zh: "没有这篇笔记。", en: "There is no such note." };
const NEED_TITLE = { zh: "请给新笔记写标题。", en: "The new note needs a title." };
const MISSING_BLANKS = { zh: "还有必须填写的空。", en: "A blank that has to be filled in is empty." };
const CHANGED = { zh: "笔记在读取后已有修改，未写入任何内容。", en: "The note has changed since it was read. Nothing was written." };
const TASKS_FAILED = { zh: "笔记已写好，任务没有创建。再试一次只补上任务。", en: "The note is there, but its tasks weren't made. Trying again only adds the tasks." };
const BUSY = { zh: "暂时无法写入这篇笔记。", en: "The note can't be written at this moment." };

function resolveNotePath(context: Context, target: string, eye: Eye): string {
  const checked = fileKey.check(target);
  if (!checked.ok) return cleanPath(target);
  const state = readRegister(context)?.about(checked.value, eye);
  if (state?.is !== "here") throw new Refusal("no-note", NO_NOTE);
  return state.path;
}

function resolveAssignees(context: Context, rawNames: readonly string[] | undefined): Assignee[] | undefined {
  if (!rawNames?.length) return undefined;
  const solo = context.workspace.kind === "solo";
  const out: Assignee[] = [];
  let localAgents: readonly { readonly id: string; readonly name: string }[] = [];
  const stop = context.items(identityReads, items => {
    const reads = items[0]?.code;
    if (reads) localAgents = reads.localAgents().map(a => ({ id: a.id, name: a.name }));
  });
  stop();

  for (const raw of rawNames) {
    const clean = raw.trim();
    if (!clean) continue;
    const slash = clean.indexOf("/");
    if (slash > 0) {
      const person = clean.slice(0, slash);
      const agent = clean.slice(slash + 1);
      if (solo && person !== context.me) continue;
      out.push({ to: "agent", person, agent });
      continue;
    }
    const matchedAgent = localAgents.find(a => a.id === clean || a.name.toLowerCase() === clean.toLowerCase());
    if (matchedAgent) {
      out.push({ to: "agent", person: context.me, agent: matchedAgent.id });
      continue;
    }
    if (!solo) {
      out.push({ to: "person", person: clean });
    }
  }
  return out.length ? out : undefined;
}

function runIdOf(context: Context, turnKey: string | undefined): string {
  if (turnKey) return digest(turnKey).slice(0, 12);
  return digest(`${context.device}:${context.now()}:${Math.random().toString(36).slice(2)}`).slice(0, 12);
}

function checkOutput(context: Context, eye: Eye, loaded: LoadedTemplate, filled: FilledTemplate, destination: string, chosen?: readonly number[]) {
  if (filled.tooLarge) throw new Refusal("too-large", TOO_LARGE);
  const register = readRegister(context);
  const privacy = (path: string) => register?.privacy(path, eye) ?? "unknown";
  const restricted = privacy(loaded.path) === "private" ||
    [...loaded.sources].some(([path, shared]) => !shared || privacy(path) !== "shared");
  if (!restricted) return;
  const sharesTasks = context.workspace.kind === "team" && context.isOn(taskModule) &&
    filled.tasks.some(task => !chosen || chosen.includes(task.line));
  if (privacy(destination) !== "private" || sharesTasks) throw new Refusal("private", {
    zh: "模板或引用的笔记不是公开内容。请选择私有笔记，并取消勾选要创建的团队任务。",
    en: "The template or an included note is not shared. Choose a private note and deselect team tasks.",
  });
}

async function createPlannedTasks(
  context: Context,
  turn: Eye & Speaker,
  runId: string,
  notePath: string,
  noteText: string,
  planned: readonly PlannedTask[],
  chosenLines: readonly number[] | undefined,
  existingActs: readonly string[],
  existingTasks: readonly Key<"task">[],
): Promise<{ readonly acts: string[]; readonly tasks: Key<"task">[] }> {
  const chosen = chosenLines ? new Set(chosenLines) : null;
  const todo = planned.filter(item => !chosen || chosen.has(item.line));
  if (!todo.length || !context.isOn(taskModule)) {
    return { acts: [...existingActs], tasks: [...existingTasks] };
  }

  let ensuredFile: Key<"file"> | undefined;
  if (context.isOn(documentModule)) {
    try {
      const ensured = await turn.call(ensureFile, { path: notePath });
      if (ensured.out.file) ensuredFile = ensured.out.file;
    } catch {
    }
  }

  const lines = noteText.split("\n");
  const acts = [...existingActs];
  const tasks = [...existingTasks];

  for (let i = 0; i < todo.length; i++) {
    const item = todo[i]!;
    if (i < tasks.length) continue;
    const lineText = (lines[item.line - 1] ?? item.title).trim().slice(0, 500);
    const assignees = resolveAssignees(context, item.assignees);
    const created = await turn.call(
      createTask,
      {
        title: item.title,
        ...(item.due ? { due: item.due } : {}),
        ...(assignees ? { assignees } : {}),
        ...(ensuredFile ? { home: { file: ensuredFile, as: "line" as const, at: `L${item.line}`, words: lineText } } : {}),
      },
      { key: `${runId}/task/${item.line}` },
    );
    const key = created.out.tasks[0];
    if (key && !tasks.includes(key)) tasks.push(key);
    if (created.act && !acts.includes(created.act)) acts.push(created.act);
  }
  return { acts, tasks };
}

export function createMaker(context: Context, getManaged: () => ManagedNotes | undefined) {
  const makeNote = async (
    input: Of<typeof createNote["input"]>,
    turn: Eye & Speaker & { readonly key?: string },
  ): Promise<Of<typeof createNote["output"]>> => {
    const managed = getManaged();
    if (!managed) throw new Refusal("busy", BUSY);
    const run = runIdOf(context, turn.key);
    const existing = context.own.get(templateRuns, run);
    const loaded = await loadTemplate(context, turn, input.template);
    const host = getTemplateHost(context);
    const filled = fillTemplate(loaded.raw, {
      host,
      now: context.now(),
      ...(input.title ? { title: input.title } : {}),
      ...(input.answers ? { answers: input.answers } : {}),
      loadInclude: loaded.loadInclude,
    });

    if (existing?.state === "done") {
      return {
        path: existing.path,
        run,
        version: existing.version,
        saved: true,
        tasks: [...existing.tasks],
        left: [...filled.left],
      };
    }

    if (filled.missingRequired.length) throw new Refusal("blanks", MISSING_BLANKS);

    const rawTitle = (input.title ?? filled.title ?? "").trim();
    const safeName = sanitizeFileName(rawTitle);
    if (!safeName) throw new Refusal("title", NEED_TITLE);
    const folder = cleanPath(input.folder ?? filled.folder ?? "");
    const path = existing?.path ?? (folder ? `${folder}/${safeName}.md` : `${safeName}.md`);
    const check = () => checkOutput(context, turn, loaded, filled, path, input.tasks);
    check();
    const nowIso = new Date(context.now()).toISOString();

    let version = existing?.version ?? "";
    let saved = true;

    if (!existing || existing.state === "meant") {
      await context.own.call(keepRun, {
        run,
        template: loaded.path,
        path,
        isNew: true,
        version: "",
        back: [],
        acts: [],
        tasks: [],
        state: "meant",
        at: nowIso,
      });

      check();
      const created = await managed.create(
        { path, ...(turn.key ? { key: `${turn.key}/note` } : {}), text: filled.text },
        { operation: createNote, input, turn },
      );
      version = created.version;
      saved = created.saved;

      await context.own.call(keepRun, {
        run,
        template: loaded.path,
        path,
        isNew: true,
        version,
        back: [],
        acts: [],
        tasks: [],
        state: "noted",
        at: nowIso,
      });
    }

    check();
    try {
      const doneTasks = await createPlannedTasks(
        context,
        turn,
        run,
        path,
        filled.text,
        filled.tasks,
        input.tasks,
        existing?.acts ?? [],
        existing?.tasks ?? [],
      );
      await context.own.call(keepRun, {
        run,
        template: loaded.path,
        path,
        isNew: true,
        version,
        back: [],
        acts: doneTasks.acts,
        tasks: doneTasks.tasks,
        state: "done",
        at: nowIso,
      });
      return { path, run, version, saved, tasks: doneTasks.tasks, left: [...filled.left] };
    } catch {
      throw new Refusal("tasks", TASKS_FAILED);
    }
  };

  const insert = async (
    input: Of<typeof insertTemplate["input"]>,
    turn: Eye & Speaker & { readonly key?: string },
  ): Promise<Of<typeof insertTemplate["output"]>> => {
    const managed = getManaged();
    if (!managed) throw new Refusal("busy", BUSY);
    const run = runIdOf(context, turn.key);
    const existing = context.own.get(templateRuns, run);
    const loaded = await loadTemplate(context, turn, input.template);
    const targetPath = existing?.path ?? resolveNotePath(context, input.file, turn);
    const noteTitle = targetPath.replace(/^.*\//, "").replace(/\.md$/i, "");
    const host = getTemplateHost(context);
    const filled = fillTemplate(loaded.raw, {
      host,
      now: context.now(),
      title: noteTitle,
      ...(input.answers ? { answers: input.answers } : {}),
      loadInclude: loaded.loadInclude,
    });

    if (existing?.state === "done") {
      return {
        path: existing.path,
        run,
        version: existing.version,
        saved: true,
        tasks: [...existing.tasks],
        left: [...filled.left],
      };
    }

    if (filled.missingRequired.length) throw new Refusal("blanks", MISSING_BLANKS);

    const nowIso = new Date(context.now()).toISOString();
    let version = existing?.version ?? "";
    let was = existing?.was ?? input.since;
    let back = existing ? [...existing.back] : [];
    let saved = true;
    let insertedText = filled.text;
    const check = () => checkOutput(context, turn, loaded, filled, targetPath, input.tasks);
    check();

    if (!existing || existing.state === "meant") {
      await context.own.call(keepRun, {
        run,
        template: loaded.path,
        path: targetPath,
        isNew: false,
        was: input.since,
        version: input.since,
        back: [],
        acts: [],
        tasks: [],
        state: "meant",
        at: nowIso,
      });

      const written = await managed.write(
        {
          file: targetPath,
          ...(turn.key ? { key: `${turn.key}/note` } : {}),
          undo: "own step",
          make(now) {
            check();
            if (now.version !== input.since) throw new Refusal("changed", CHANGED);
            const merged = mergeFrontmatterForInsert(now.text, filled.text);
            const changes: { from: number; to: number; insert: string }[] = [];
            if (merged.front !== null) {
              changes.push({ from: 0, to: merged.existingFrontEnd, insert: merged.front });
            }
            let atOffset = now.text.length;
            if (input.at) {
              const tree = parse(now.text);
              const found = find(tree, input.at as Place, true);
              if (!("at" in found)) throw new Refusal("changed", CHANGED);
              atOffset = spanOf(tree, found.at).to;
            }
            const before = now.text.slice(0, atOffset);
            const needsBreak = before.length > 0 && !before.endsWith("\n");
            const prefix = needsBreak ? "\n\n" : before.length > 0 && !before.endsWith("\n\n") ? "\n" : "";
            const bodyChunk = merged.body.replace(/^\n+/, "");
            insertedText = bodyChunk;
            changes.push({ from: atOffset, to: atOffset, insert: prefix + bodyChunk });
            return changes;
          },
        },
        { operation: insertTemplate, input, turn },
      );

      version = written.version;
      was = input.since;
      back = [...written.back];
      saved = written.saved;

      await context.own.call(keepRun, {
        run,
        template: loaded.path,
        path: targetPath,
        isNew: false,
        was,
        version,
        back,
        acts: [],
        tasks: [],
        state: "noted",
        at: nowIso,
      });
    }

    check();
    try {
      const doneTasks = await createPlannedTasks(
        context,
        turn,
        run,
        targetPath,
        insertedText,
        filled.tasks,
        input.tasks,
        existing?.acts ?? [],
        existing?.tasks ?? [],
      );
      await context.own.call(keepRun, {
        run,
        template: loaded.path,
        path: targetPath,
        isNew: false,
        was,
        version,
        back,
        acts: doneTasks.acts,
        tasks: doneTasks.tasks,
        state: "done",
        at: nowIso,
      });
      return { path: targetPath, run, version, saved, tasks: doneTasks.tasks, left: [...filled.left] };
    } catch {
      throw new Refusal("tasks", TASKS_FAILED);
    }
  };

  return { makeNote, insert };
}
