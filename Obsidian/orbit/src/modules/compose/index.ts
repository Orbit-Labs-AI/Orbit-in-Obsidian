import { composeDialog, composeModule, openCompose, editThrough, joinNotes, listWorks, moveBlocks, resumeWork, showElsewhere, splitNote, takeOut, undoWork, works, type WorkKey } from "../../contracts/compose.ts";
import { getBlocks, type ManagedNotes } from "../../contracts/docmodel.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { implement, Refusal, type Of } from "../../kernel/index.ts";
import { drag } from "./drag.ts";
import { editWindow, subject, windowFor } from "./window.ts";
import { asWritten, screens, toast } from "../../ui/index.ts";
import { Journal } from "./journal.ts";
import { joining } from "./join.ts";
import { showing } from "./show.ts";
import { splitting } from "./split.ts";
import { editing } from "./through.ts";
import { moving, recover, undoing } from "./move.ts";

export default implement(composeModule, async context => {
  const door = Promise.withResolvers<ManagedNotes>();
  const ready = Promise.withResolvers<FileRegister>();
  const stop = context.items(fileRegister, ([item]) => {
    if (item) ready.resolve(item.load());
    else ready.reject(new Refusal("off", fileRegister.name!));
  });
  const journal = new Journal(context, door.promise, await ready.promise.finally(stop));
  function report(work: WorkKey) {
    if (!context.has(screens)) return;
    const row = context.own.get(works, work);
    if (!row) return;
    const ui = context.use(screens), { footnotes, links, comments, tasks } = row.along;
    const results = [
      footnotes && { zh: `${footnotes} 条脚注`, en: `Footnotes: ${footnotes}` },
      links && { zh: `${links} 个链接`, en: `Links: ${links}` },
      comments && { zh: `${comments} 段讨论`, en: `Threads: ${comments}` },
      tasks && { zh: `${tasks} 项任务`, en: `Tasks: ${tasks}` },
    ].flatMap(item => item ? [context.say(item)] : []);
    const note = row.state === "twice" ? context.say({ zh: "笔记有变化，请查看保留的副本。", en: "A note changed. Check the retained copy." })
      : results.length ? results.join(" · ") : context.say({ zh: "笔记已更新。", en: "Notes updated." });
    const stayed = row.stayed.length ? context.say({ zh: "留在原处：", en: "Stayed: " }) + row.stayed.join(" · ") : "";
    toast(ui.here, { key: work, text: asWritten([note, stayed].filter(Boolean).join(" · ")),
      action: { label: ["撤销", "Undo"], onPress: () => ui.stay(context.signal).call(undoWork, { work }) } });
  }
  function reported<T extends { work: WorkKey }>(answer: T) { report(answer.work); return answer; }
  const ui = context.has(screens) ? context.use(screens) : undefined;
  let started = false;
  const start = (session?: AbortSignal) => {
    if (started || context.signal.aborted || session?.aborted) return;
    started = true;
    if (ui) drag(journal, ui);
    context.work.once("recover moves", "idle", async job => {
      if (session?.aborted) return;
      for (const { work, state } of context.own.all(works)) {
        if (session?.aborted) return;
        if (state === "begun" || state === "undoing") await job.call(resumeWork, { work });
      }
    });
  };
  if (ui?.whenAttached) context.defer(ui.whenAttached(start));
  else start();
  return {
    operations: {
      openCompose: async (input, eye) => {
        if (!context.has(screens)) throw new Refusal("off", openCompose.name);
        const ui = context.use(screens), path = input.path ?? input.paths?.[0] ?? ui.note.peek()?.path;
        if (path && !journal.visible(path, eye)) throw new Refusal("no-note", openCompose.refuses["no-note"]!);
        await subject(journal, input, ui.stay(eye.signal));
        await ui.open(composeDialog, input);
      },
      editThrough: { run: (input, turn) => journal.alone(() => editing(journal, { input, turn, operation: editThrough }, turn.key)).then(reported) },
      joinNotes: { run: (input, turn) => journal.alone(() => joining(journal, { input, turn, operation: joinNotes }, turn.key)).then(reported) },
      showElsewhere: { run: (input, turn) => journal.alone(() => showing(journal, { input, turn, operation: showElsewhere }, turn.key)).then(reported) },
      splitNote: { run: (input, turn) => journal.alone(() => splitting(journal, { input, turn, operation: splitNote }, turn.key)).then(reported) },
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
        report(work);
        return { work, along, stayed, twice };
      } },
      takeOut: { async run(input, turn) {
        const answer = await journal.alone(() => moving(journal, { input, turn, operation: takeOut }, turn.key));
        report(answer.work);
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
        if (done && (done.state === "done" || done.state === "twice")) report(work);
      } },
    },
    follows: {
      followMove: (event, caller) => journal.delivered(event, caller),
      followUndo: (event, caller) => journal.delivered(event, caller),
    },
    gives: { "compose.window": windowFor(journal), "compose.original": editWindow(journal), "compose.notes": notes => door.resolve(notes) },
  };
});
