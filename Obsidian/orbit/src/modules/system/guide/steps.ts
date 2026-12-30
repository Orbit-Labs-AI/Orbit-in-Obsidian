import { listThreads, openNew as openComment } from "../../../contracts/comment.ts";
import { openSettings } from "../../../contracts/config.ts";
import { openNew } from "../../../contracts/detail.ts";
import { getIdentity, join, people } from "../../../contracts/identity.ts";
import { surroundingsChanged } from "../../../contracts/services.ts";
import { openSync, syncChanged, syncStatus } from "../../../contracts/sync.ts";
import { noteSeen, startTour } from "../../../contracts/system-guide.ts";
import { createTask, listTasks } from "../../../contracts/task.ts";
import type { AnyOperation, Name, Operation, Signal, Stay, Stop as End } from "../../../kernel/index.ts";
import { commentOnNote } from "./commenting.ts";
import { sayName, type Asking } from "./naming.ts";

export interface Step {
  readonly id: string;
  readonly name: Name;
  readonly says: Name;
  /** What the button says while this is the next step. */
  readonly does: Name;
  /** The feature in whose section the guide explains it. */
  readonly how?: string;
  /** Only where others work in the same vault. */
  readonly team?: true;
  /** What has to be possible here; else the step isn't there. */
  readonly needs: readonly AnyOperation[];
  /** Real work. Until it is done somebody is new here, and the list stands open. */
  readonly begins?: true;
  /** The fact itself. What only this device can know is told by what was noted on it. */
  readonly done?: (stay: Stay, show: (done: boolean) => void, failed: (why: unknown) => void) => End;
  readonly act: (asking: Asking) => PromiseLike<unknown>;
}

/** An answer follows the records it was read from. What a module knows without a record it tells by a signal. */
const asked = <I, O>(operation: Operation<I, O>, input: (stay: Stay) => I, is: (answer: O) => boolean, ...signals: readonly Signal<never>[]): NonNullable<Step["done"]> =>
  (stay, show, failed) => {
    let end: End | undefined, over = false;
    const ask = () => {
      if (over) return;
      end?.();
      end = stay.answer(operation, input(stay), answer => { show(is(answer)); }, failed);
    };
    for (const signal of signals) stay.on(signal, ask);
    ask();
    return () => { over = true; end?.(); };
  };
const waitsForSomebody: ReadonlySet<string> = new Set(["not-set-up", "stopped", "failed"]);

export const steps: readonly Step[] = [
  {
    id: "name", team: true, needs: [getIdentity, join], how: "identity.alias",
    name: { zh: "填写你的名字", en: "Say what the others call you" },
    says: { zh: "其他人会在任务和评论里看到它。", en: "They see it beside your tasks and comments." },
    does: { zh: "填写名字", en: "Say your name" },
    done: (stay, show, failed) => {
      try {
        return stay.live(people, {}, rows => show(rows.some(row => !row.left && row.ids.includes(stay.me))));
      } catch (error) {
        failed(error);
        return () => {};
      }
    },
    act: sayName,
  },
  {
    id: "sync", team: true, needs: [syncStatus, openSync], how: "sync.method-choice",
    name: { zh: "与团队保持同步", en: "Keep in step with the team" },
    says: { zh: "让其他人收到你的修改，你也收到他们的。", en: "So that the others get what you change, and you get what they change." },
    does: { zh: "打开同步页", en: "Open the sync page" },
    done: asked(syncStatus, () => ({}), ({ by, phase }) => by.includes("git") ? !waitsForSomebody.has(phase) : by.includes("obsidian-sync"), syncChanged, surroundingsChanged),
    act: ({ stay }) => stay.call(openSync, {}),
  },
  {
    id: "task", begins: true, needs: [openNew, createTask, listTasks], how: openNew.feature,
    name: { zh: "写下一项任务", en: "Write down a task" },
    says: { zh: "只需要一个标题，日期和其他内容可以以后再加。", en: "A title is enough. Add a date and the rest whenever you like." },
    does: { zh: "新建任务", en: "New task" },
    done: asked(listTasks, ({ workspace, me }) => ({ in: "all" as const, limit: 1, ...(workspace.kind === "team" && { filters: { askedBy: [me] } }) }), ({ tasks }) => tasks.length > 0),
    act: ({ stay }) => stay.call(openNew, { by: createTask.id }),
  },
  {
    id: "comment", begins: true, needs: [openComment, listThreads], how: openComment.feature,
    name: { zh: "评论一篇笔记", en: "Comment on a note" },
    says: { zh: "评论显示在正文旁边，不会改动笔记。", en: "The comment stands beside the text and never changes the note." },
    does: { zh: "写评论", en: "Write a comment" },
    done: asked(listThreads, () => ({ with: "me" as const, state: "all" as const, most: 1 }), ({ threads }) => threads.length > 0),
    act: commentOnNote,
  },
  {
    id: "setting", needs: [openSettings], how: "config.search",
    name: { zh: "找到一项设置", en: "Find a setting" },
    says: { zh: "用自己的话搜索，例如“字体太小”。", en: "Search in your own words, such as “the text is too small”." },
    does: { zh: "打开设置", en: "Open the settings" },
    act: async ({ stay }) => {
      await stay.call(openSettings, {});
      await stay.call(noteSeen, { seen: "setting" });
    },
  },
  {
    id: "tour", needs: [startTour],
    name: { zh: "熟悉界面", en: "Look around" },
    says: { zh: "逐一介绍 Orbit 的主要位置，每一处都可以试一试。", en: "Points at the main places of Orbit, one after another. You can try each of them." },
    does: { zh: "开始导览", en: "Start the tour" },
    act: ({ stay }) => stay.call(startTour, {}),
  },
];
