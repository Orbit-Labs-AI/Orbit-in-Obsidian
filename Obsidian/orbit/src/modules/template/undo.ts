import { patchNote, type ManagedNotes } from "../../contracts/docmodel.ts";
import { keepRun, templateRuns, undoTemplate } from "../../contracts/template.ts";
import { digest, files, Refusal, undo, type Context, type Eye, type Key, type Of, type Speaker } from "../../kernel/index.ts";
import { cleanPath } from "./list.ts";

const NO_RUN = { zh: "这台设备上没有这次套用的记录。", en: "This device doesn't know of this use." };
const BUSY = { zh: "暂时无法写入这篇笔记。", en: "The note can't be written at this moment." };

export function createUndoer(context: Context, getManaged: () => ManagedNotes | undefined) {
  return async (
    input: Of<typeof undoTemplate["input"]>,
    turn: Eye & Speaker,
  ): Promise<Of<typeof undoTemplate["output"]>> => {
    const row = context.own.get(templateRuns, input.run);
    if (!row || row.state === "back" || cleanPath(input.path) !== cleanPath(row.path)) {
      throw new Refusal("no-run", NO_RUN);
    }

    const managed = getManaged();
    if (!managed) throw new Refusal("busy", BUSY);

    const unmark = (text: string) => {
      if (!row.beforeMarks) return null;
      const marks = new Set(row.tasks.map(key => " ^orbit-" + key.slice(5)));
      const changes: { from: number; to: number; insert: string }[] = [];
      const original = text.replace(/ \^orbit-[a-zA-Z0-9-]+(?=[ \t]*$)/gm, (mark, from: number) => {
        if (!marks.delete(mark)) return mark;
        changes.push({ from, to: from + mark.length, insert: "" });
        return "";
      });
      return digest(original) === row.beforeMarks ? changes : null;
    };
    const current = await managed.read({ file: row.path }, turn).catch((error: unknown) => {
      if (error instanceof Refusal && error.code === "no-note") return null;
      throw error;
    });
    if (current && current.version !== row.version && unmark(current.text) === null) {
      return { path: row.path, note: "kept", tasks: 0, kept: [...row.tasks] };
    }

    let undoneTasks = 0;
    const keptTasks: Key<"task">[] = [];

    for (let i = row.acts.length - 1; i >= 0; i--) {
      const act = row.acts[i]!;
      const taskKey = row.tasks[i];
      try {
        await turn.call(undo, { act });
        undoneTasks++;
      } catch {
        if (taskKey) keptTasks.push(taskKey);
      }
    }

    let noteOutcome: "gone" | "kept" = "kept";
    const latest = current && await managed.read({ file: row.path }, turn);
    if (latest && latest.version !== current!.version && unmark(latest.text) === null) return { path: row.path, note: "kept", tasks: undoneTasks, kept: keptTasks };
    if (!latest) {
      noteOutcome = "gone";
    } else if (row.isNew) {
      const may = turn.may(undoTemplate, { run: input.run, path: row.path }, "permission");
      if (!may.yes) throw new Refusal(may.code, may.says);
      const store = context.use(files);
      await store.trash(row.path);
      noteOutcome = "gone";
    } else if (row.back.length) {
      try {
        let since = latest.version;
        if (row.beforeMarks && latest.version !== row.version) {
          const result = await managed.write({
            file: row.path, undo: "none",
            make(now) {
              const changes = unmark(now.text);
              if (!changes) throw new Refusal("changed", NO_RUN);
              return changes;
            },
          }, { operation: undoTemplate, input, turn });
          since = result.version;
        }
        await turn.call(patchNote, { file: row.path, since, edits: [...row.back] });
        noteOutcome = "gone";
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        noteOutcome = "kept";
      }
    }

    await context.own.call(keepRun, {
      run: input.run,
      template: row.template,
      path: row.path,
      isNew: row.isNew,
      ...(row.was ? { was: row.was } : {}),
      version: row.version,
      back: [...row.back],
      acts: [...row.acts],
      tasks: [...row.tasks],
      state: "back",
      at: row.at ?? new Date(context.now()).toISOString(),
    });

    return {
      path: row.path,
      note: noteOutcome,
      tasks: undoneTasks,
      kept: keptTasks,
    };
  };
}
