import type { NoteMarksCode } from "../../contracts/editor.ts";
import { talk } from "./talk.ts";
import { foundTasks } from "./found.ts";
import { oldTaskWriter, taskModule } from "../../contracts/task.ts";
import { implement, type Draw } from "../../kernel/index.ts";
import { taskKindCode, taskTagNamesSource } from "./blocks.ts";
import { countedTasks } from "./counted.ts";
import { datedTasks } from "./dated.ts";
import { createTaskEraseStaying } from "./erase-staying.ts";
import { noteActions } from "./note-actions.ts";
import { notes } from "./notes.ts";
import { ofProject } from "./of-project.ts";
import { oldTasks } from "./old/import.ts";
import { page, sourcesOf } from "./page.ts";
import { reads } from "./read.ts";
import { marked } from "./readable.ts";
import { taskReferences } from "./reference.ts";
import { progressTasks, waitingTasks } from "./waiting.ts";
import { taskMoves } from "./follow-move.ts";
import { Work, type WorkHooks } from "./work.ts";
import { writes } from "./write.ts";

export interface TaskOptions extends WorkHooks {
  readonly marks?: NoteMarksCode;
  readonly drawPassages?: Draw;
  readonly passagesPart?: {
    readonly draw: Draw;
    readonly says: NonNullable<import("../../contracts/detail.ts").PartCode["says"]>;
  };
}

export function createTaskModule(options: TaskOptions = {}) {
  return implement(taskModule, context => {
    const moving = taskMoves();
    const work = new Work(context, options), sources = sourcesOf(work), notebook = notes(work), item = page(work, sources);
    return {
      gives: {
        "task.block": taskKindCode,
        "task.block-tags": taskTagNamesSource(context),
        "task.counted": countedTasks(work),
        "task.dated": datedTasks(work),
        "task.erase-staying": createTaskEraseStaying(context),
        "task.follow-move": moving.follow,
        "task.found": foundTasks(context),
        "task.item": item,
        "task.marks": options.marks ?? { watch: () => () => {} },
        "task.notes": notebook.receive,
        ...noteActions(work, notebook.read),
        "task.of-project": ofProject(sources.of),
        "task.old": oldTasks(context),
        "task.passages-dialog": options.drawPassages ?? (() => {}),
        "task.progress": progressTasks(work),
        "task.readable": marked,
        "task.reference": taskReferences(context, work),
        "task.talk": talk(work),
        "task.waiting": waitingTasks(work, item),
        passages: options.passagesPart ?? {
          says: (_item, _stay, show) => { show(null); return () => {}; },
          draw: () => {},
        },
      },
      follows: notebook.follows,
      operations: { ...reads(work), ...writes(work), ...notebook.operations, followTask: moving.write, importTeamTasks: oldTaskWriter.take, importSoloTasks: oldTaskWriter.take },
    };
  });
}

export default createTaskModule();
