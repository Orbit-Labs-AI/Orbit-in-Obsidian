import type { NoteMarksCode } from "../../contracts/editor.ts";
import { oldTaskWriter, taskModule } from "../../contracts/task.ts";
import { implement, type Draw } from "../../kernel/index.ts";
import { countedTasks } from "./counted.ts";
import { oldTasks } from "./old/import.ts";
import { datedTasks } from "./dated.ts";
import { taskReferences } from "./reference.ts";
import { page } from "./page.ts";
import { reads } from "./read.ts";
import { progressTasks, waitingTasks } from "./waiting.ts";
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
    const work = new Work(context, options), item = page(work);
    return {
      gives: {
        "task.counted": countedTasks,
        "task.dated": datedTasks(work),
        "task.item": item,
        "task.marks": options.marks ?? { watch: () => () => {} },
        passages: options.passagesPart ?? {
          says: (_item, _stay, show) => { show(null); return () => {}; },
          draw: () => {},
        },
        "task.passages-dialog": options.drawPassages ?? (() => {}),
        "task.old": oldTasks(context),
        "task.progress": progressTasks(work),
        "task.reference": taskReferences(context, work),
        "task.waiting": waitingTasks(work, item),
      },
      operations: { ...reads(work), ...writes(work), importTeamTasks: oldTaskWriter.take, importSoloTasks: oldTaskWriter.take },
    };
  });
}

export default createTaskModule();
