import { composeModule, listWorks, moveBlocks, resumeWork, takeOut, undoWork, works, type WorkKey } from "../../contracts/compose.ts";
import { startsWithOrbit } from "../../contracts/config.ts";
import { getBlocks, type ManagedNotes } from "../../contracts/docmodel.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { implement, Refusal, type Of } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { Journal } from "./journal.ts";
import { moving, recover, undoing } from "./move.ts";

export default implement(composeModule, async context => {
  const door = Promise.withResolvers<ManagedNotes>();
  const ready = Promise.withResolvers<FileRegister>();
  const stop = context.items(fileRegister, ([item]) => {
    if (item) ready.resolve(item.load());
    else ready.reject(new Refusal("off", fileRegister.name!));
  });
  const journal = new Journal(context, door.promise, await ready.promise.finally(stop));
  function report(work: WorkKey, twice: boolean) {
    if (!context.has(screens)) return;
    const ui = context.use(screens);
    toast(ui.here, { key: work, text: twice ? ["原笔记有变化，请查看两篇笔记。", "The original changed. Check both notes."] : ["内容已移到另一篇笔记。", "Moved to the other note."],
      action: { label: ["撤销", "Undo"], onPress: () => ui.stay(context.signal).call(undoWork, { work }) } });
  }

  let started = false;
  context.defer(context.items(startsWithOrbit, (_, caller) => {
    if (started) return;
    started = true;
    context.work.once("recover moves", "idle", async job => {
      for (const { work, state } of context.own.all(works)) {
        if (state === "begun" || state === "undoing") await job.call(resumeWork, { work });
      }
    }, caller);
  }));
  return {
    operations: {
      keepWork: (tx, { work }) => journal.keep(tx, work),
      tellMoved: (tx, input) => journal.tell(tx, input),
      listWorks({ open }, eye): Of<typeof listWorks.output> {
        const shown = [...context.own.all(works)].reverse().flatMap(({ work, state, steps, title, does }) => {
          if (open && state !== "begun" && state !== "twice" && state !== "undoing") return [];
          const paths = steps.map(step => step.path);
          if (!eye.may(getBlocks).yes || !paths.every(path => journal.visible(path, eye))) return [];
          return [{ work, state, title, does, paths }];
        });
        return { works: shown };
      },
      moveBlocks: { async run(input, turn) {
        const { work, along, stayed, twice } = await journal.alone(() => moving(journal, { input, turn, operation: moveBlocks }, turn.key));
        report(work, twice);
        return { work, along, stayed, twice };
      } },
      takeOut: { async run(input, turn) {
        const answer = await journal.alone(() => moving(journal, { input, turn, operation: takeOut }, turn.key));
        report(answer.work, answer.twice);
        return answer;
      } },
      undoWork: { async run(input, turn) {
        const row = journal.load(input.work, turn);
        if (!row) throw new Refusal("no-work", undoWork.refuses["no-work"]);
        return journal.alone(() => undoing(journal, { turn, operation: undoWork, input }, row));
      } },
      resumeWork: { async run({ work }, turn) {
        if (turn.via !== "automatic" || turn.by.agent) return;
        const row = journal.load(work, turn);
        if (!row) return;
        await journal.alone(() => recover(journal, turn, row));
        const done = context.own.get(works, work);
        if (done && (done.state === "done" || done.state === "twice")) report(work, done.state === "twice");
      } },
    },
    gives: { "compose.notes": notes => door.resolve(notes) },
  };
});
