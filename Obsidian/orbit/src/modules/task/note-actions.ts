import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { ensureFile } from "../../contracts/document.ts";
import { statuses } from "../../contracts/task.ts";
import { makeNoteTask, readSource, takeLine } from "../../contracts/task-notes.ts";
import { Refusal, type Draw, type Gesture, type Stay } from "../../kernel/index.ts";
import { ActionRow, AlertBar, Button, asWritten, h, mount, pair, screens, sentence, state, type Child, type Screens, type Words } from "../../ui/index.ts";
import { FileText } from "../../shared/markdown/text.ts";
import { boxes, different } from "./checkbox.ts";
import { lineChange } from "./lines.ts";
import { changedNote } from "./notebook.ts";
import { need, requireResolved, type Work } from "./work.ts";

interface Review {
  readonly summary: Child;
  readonly action: Words;
  apply(press: Gesture | undefined): Promise<void>;
}

async function wholeNote(work: Work, ui: Screens, path: string, stay: Stay, read: ManagedNotes["read"]): Promise<Review> {
  const text = await ui.notes.text(path);
  if (text === null) throw changedNote();
  requireResolved(text);
  await work.sources.ready();
  const scope = work.register?.privacy(path, stay);
  if (!scope || scope === "unknown") throw new Refusal("private", {
    en: "Check how this note is shared before making it a task.", zh: "请先确认这篇笔记的共享范围，再将它转为任务。",
  });
  const known = work.register?.keyOf(path, stay);
  const { path: source, text: reviewed, version: since } = await read({ file: path }, stay);
  if (source !== path || reviewed !== new FileText(text).text) throw changedNote();
  return {
    summary: [
      sentence(["{path}", "{path}"], { path: asWritten(path) }),
      sentence(pair(makeNoteTask.what), {}),
      stay.workspace.kind === "team" && sentence(scope === "private"
        ? ["只有你能看到这项任务。", "Only you will see this task."]
        : ["团队成员能看到这项任务。", "Your team will see this task."], {}),
    ],
    action: ["转为任务", "Make task"],
    async apply(press) {
      if (await ui.notes.text(path) !== text || work.register?.privacy(path, stay) !== scope || work.register?.keyOf(path, stay) !== known) throw changedNote();
      const file = known ?? (await stay.call(ensureFile, { path })).out.file;
      await stay.call(makeNoteTask, { file, since }, { press });
    },
  };
}

async function reviewLine(work: Work, ui: Screens, path: string, stay: Stay): Promise<Review> {
  const cursor = ui.notes.cursor();
  const offset = cursor?.offset;
  const box = cursor?.path === path && offset != null && boxes(cursor.text).find(one => one.from <= offset && offset <= one.from + one.raw.length);
  if (!box || !box.task) throw new Refusal("missing", {
    en: "Place the cursor on a linked task line in the editor.", zh: "请在编辑模式下把光标放在已关联任务的那一行。",
  });
  const task = box.task, row = need(stay, task);
  await work.sources.ready();
  const file = work.register?.keyOf(path, stay);
  if (!file || row.home?.as !== "line" || !work.register?.same(row.home.file, file, stay)) throw different();
  const { out } = await stay.call(readSource, { task });
  if (out.path !== path || out.at !== box.at) throw different();
  const { title, untick } = lineChange(row, box);
  if (!title && !untick) throw new Refusal("unchanged", {
    en: "There is no new title or untick to apply.", zh: "这一行的标题未变，也没有取消勾选。",
  });
  return {
    summary: [
      sentence(["原任务：{title}（{status}）", "Current: {title} ({status})"], { title: asWritten(row.title), status: pair(statuses[row.status]) }),
      sentence(["修改后：{title}（{status}）", "After: {title} ({status})"], { title: asWritten(box.title), status: pair(statuses[untick ? "todo" : row.status]) }),
    ],
    action: untick ? ["重新打开任务", "Reopen task"] : ["更新标题", "Update title"],
    async apply(press) {
      await stay.call(takeLine, { task, at: box.at, revision: row.$.revision }, { press });
    },
  };
}

export function noteActions(work: Work, read: ManagedNotes["read"]) {
  const draw = (prepare: typeof wholeNote): Draw => async (screen, stay) => {
    const ui = work.context.use(screens), path = (screen.input as { path?: string }).path ?? ui.note.value?.path;
    const problem = state<Words | null>(null);
    let review: Review | undefined;
    try {
      if (!path || !/\.md$/i.test(path)) throw new Refusal("missing", { en: "Open a note first.", zh: "请先打开一篇笔记。" });
      review = await prepare(work, ui, path, stay, read);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      problem.value = pair(error.says);
    }
    if (screen.signal.aborted) return;
    const apply = async ({ event }: { event: Event }) => {
      try {
        await review!.apply(screen.pressed(event));
        screen.close();
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        problem.value = pair(error.says);
      }
    };
    mount(screen, stay, () => () => [
      review?.summary,
      problem.value && h(AlertBar, { tone: "warn", text: problem.value }),
      h(ActionRow, {
        label: ["任务", "Task"],
        end: review && !problem.value && h(Button, { label: review.action, tone: "main", onPress: apply }),
      }, h(Button, { label: ["取消", "Cancel"], onPress: () => screen.close() })),
    ]);
  };
  return { "task.make-note-dialog": draw(wholeNote), "task.review-line-dialog": draw(reviewLine) };
}
