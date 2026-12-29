import { listThreads, openNew as openComment } from "../../../contracts/comment.ts";
import { openSettings } from "../../../contracts/config.ts";
import { openNew } from "../../../contracts/detail.ts";
import { getIdentity, openIdentity } from "../../../contracts/identity.ts";
import { syncNow, syncStatus } from "../../../contracts/sync.ts";
import { noteSeen, startTour, type GuideHost } from "../../../contracts/system-guide.ts";
import { openGuide, type GuideOpenInput } from "../../../contracts/system-reader.ts";
import { createTask, listTasks } from "../../../contracts/task.ts";
import type { AnyOperation, Name, Operation, Stay, Stop as End } from "../../../kernel/index.ts";
import type { Screens } from "../../../ui/index.ts";

export interface Doing {
  readonly stay: Stay;
  readonly ui: Pick<Screens, "host" | "note" | "notes">;
  readonly host: Pick<GuideHost, "lastNote">;
}
export interface Step {
  readonly id: string;
  readonly name: Name;
  readonly says: Name;
  /** Where the guide explains it. */
  readonly page?: GuideOpenInput;
  /** Only where others work in the same vault. */
  readonly team?: true;
  /** What has to be possible here; else the step isn't there. */
  readonly needs: readonly AnyOperation[];
  /** Real work. Until it is done somebody is new here, and the list stands open. */
  readonly begins?: true;
  /** The fact itself. What only this device can know is told by what was noted on it. */
  readonly done?: (stay: Stay, show: (done: boolean) => void) => End;
  readonly act: (doing: Doing) => PromiseLike<unknown>;
}

const asked = <I, O>(operation: Operation<I, O>, input: (stay: Stay) => I, is: (answer: O) => boolean): NonNullable<Step["done"]> =>
  (stay, show) => stay.answer(operation, input(stay), answer => { show(is(answer)); });

/** Obsidian tells of the note in front a moment after it was opened. */
async function inFront({ host, note }: Doing["ui"], path: string) {
  const life = host.life.child(), { promise, resolve } = Promise.withResolvers<void>();
  life.effect(() => { if (note.value?.path === path) resolve(); });
  life.after(1_000, resolve);
  try { await promise; } finally { life.end(); }
}

const howToComment = { page: "comment", section: "write-a-comment" };

export const steps: readonly Step[] = [
  {
    id: "name", team: true, needs: [getIdentity, openIdentity], page: { page: "together" },
    name: { zh: "填写你的名字", en: "Say what the others call you" },
    says: { zh: "其他人会在任务和评论里看到它。", en: "They see it beside your tasks and comments." },
    done: asked(getIdentity, () => ({}), ({ called }) => called.trim() !== ""),
    act: ({ stay }) => stay.call(openIdentity, {}),
  },
  {
    id: "sync", team: true, needs: [syncStatus, syncNow], page: { page: "devices" },
    name: { zh: "与团队同步一次", en: "Bring this device in step with the team" },
    says: { zh: "收取别人的修改，发出你的修改。", en: "Fetches what others changed and sends what you changed." },
    done: asked(syncStatus, () => ({}), ({ phase }) => phase === "settled" || phase === "working"),
    act: ({ stay }) => stay.call(syncNow, {}),
  },
  {
    id: "task", begins: true, needs: [openNew, createTask, listTasks], page: { page: "tasks", section: "write-a-task-down" },
    name: { zh: "写下一项任务", en: "Write down a task" },
    says: { zh: "只需要一个标题，日期和其他内容可以以后再加。", en: "A title is enough. Add a date and the rest whenever you like." },
    done: asked(listTasks, ({ workspace, me }) => ({ in: "all" as const, limit: 1, ...(workspace.kind === "team" && { filters: { askedBy: [me] } }) }), ({ tasks }) => tasks.length > 0),
    act: ({ stay }) => stay.call(openNew, { by: createTask.id }),
  },
  {
    id: "comment", begins: true, needs: [openComment, listThreads], page: howToComment,
    name: { zh: "评论一篇笔记", en: "Comment on a note" },
    says: { zh: "评论显示在正文旁边，不会改动笔记。", en: "The comment stands beside the text and never changes the note." },
    done: asked(listThreads, () => ({ with: "me" as const, state: "all" as const, most: 1 }), ({ threads }) => threads.length > 0),
    act: async doing => {
      const { stay, ui, host } = doing, path = ui.note.peek()?.path ?? host.lastNote();
      if (!path) return stay.call(openGuide, howToComment);
      await ui.notes.show(path);
      await inFront(ui, path);
      return stay.call(openComment, {});
    },
  },
  {
    id: "setting", needs: [openSettings], page: { page: "settings", section: "say-what-is-wrong-or-find-a-setting" },
    name: { zh: "找到一项设置", en: "Find a setting" },
    says: { zh: "用自己的话搜索，例如“字体太小”。", en: "Search in your own words, such as “the text is too small”." },
    act: async ({ stay }) => {
      await stay.call(openSettings, {});
      await stay.call(noteSeen, { seen: "setting" });
    },
  },
  {
    id: "tour", needs: [startTour],
    name: { zh: "熟悉界面", en: "Look around" },
    says: { zh: "逐一介绍 Orbit 的主要位置，每一处都可以试一试。", en: "Points at the main places of Orbit, one after another. You can try each of them." },
    act: ({ stay }) => stay.call(startTour, {}),
  },
];
