import { managedNotes, type ManagedNotes } from "../../contracts/docmodel.ts";
import { projects } from "../../contracts/project.ts";
import { tasks, type taskModule, type TaskKey } from "../../contracts/task.ts";
import { writePage, type noteOperations } from "../../contracts/task-notes.ts";
import { Refusal, type Item, type Eye, type Implementation, type Speaker, type Stop } from "../../kernel/index.ts";
import { lines } from "./lines.ts";
import { boxes, change, hasSigns, plain } from "./checkbox.ts";
import { firstPage, pageChange, path, readable } from "./readable.ts";
import type { Work } from "./work.ts";

type Actions = Pick<Implementation<typeof taskModule>["operations"], keyof typeof noteOperations | "promoteCheckbox">;
type Turn = Speaker & Eye & { readonly key: string };
const unavailable = { en: "Notes are not available yet.", zh: "暂时无法读写笔记。" };

export function notes(work: Work): Actions {
  const { context } = work;
  let provider: Item<Record<never, never>, ManagedNotes> | undefined;
  const listed = Promise.withResolvers<void>();
  const open = async () => {
    await listed.promise;
    if (!provider) throw new Refusal("off", unavailable);
    return provider.code ?? provider.load();
  };
  let hasTasks = false, generation = 0;
  const changed = () => {
    generation++;
    if (!provider) return;
    context.work.at(new Date(context.now() + 60_000).toISOString(), "readable", async caller => {
      await caller.call(writePage, {});
    });
  };
  context.items(managedNotes, items => {
    provider = items[0];
    listed.resolve();
    if (hasTasks) changed();
  });
  context.live(tasks, {}, rows => {
    if (hasTasks || rows.length) changed();
    hasTasks = rows.length > 0;
  });
  context.live(projects, {}, () => { if (hasTasks) changed(); });
  let stops: Stop[] = [];
  const stop = () => { for (const end of stops) end(); stops = []; };
  context.defer(stop);
  work.onBeside = () => {
    stop();
    const affected = (keys: readonly TaskKey[]) => {
      if (keys.some(key => context.get(tasks, key))) changed();
    };
    stops = work.beside.flatMap(one => one.watchReadable?.(affected) ?? []);
    if (hasTasks) changed();
  };
  async function publish(turn: Turn, review?: string) {
    const notes = await open(), started = generation;
    const body = await readable({
      rows: turn.all(tasks), today: work.today, eye: turn, say: words => context.say(words),
      comments: async keys => {
        const all = new Map<TaskKey, string>();
        for (const source of work.beside) {
          for (const [key, value] of await source.readable?.(keys, turn) ?? []) all.set(key, value);
        }
        return all;
      },
    });
    const check = () => {
      if (started !== generation) throw new Refusal("changed", { en: "Tasks changed while the page was being prepared.", zh: "生成任务页期间任务已有变化。" });
    };
    check();
    try {
      await notes.write({
        file: path, module: "task", key: turn.key || undefined, undo: review ? "own step" : "none",
        make({ text }) {
          check();
          const edit = pageChange(text, body, review);
          return text.slice(edit.from, edit.to) === edit.insert ? [] : [edit];
        },
      }, turn);
    } catch (error) {
      if (review || !(error instanceof Refusal && error.code === "no-note")) throw error;
      check();
      await notes.create({ path, text: firstPage(body), module: "task", key: turn.key || undefined }, turn);
    }
  }
  return {
    ...lines(work, open),
    checkboxes: { async run({ file, marked, after = 0 }, turn) {
      const page = await (await open()).read({ file }, turn);
      const list = boxes(page.text).filter(box => !box.task && (!marked || hasSigns(box)));
      const rows = list.slice(after, after + 100).map(({ at, title, ticked, repeats, names, priority, due, parent }) => ({
        at, title, ticked, repeats, names: context.workspace.kind === "solo" ? [] : names, priority, due,
        parent: parent && turn.get(tasks, parent) ? parent : null,
      }));
      return { rows, more: after + rows.length < list.length ? after + rows.length : null };
    } },
    updateCheckbox: { async run({ file, at, words, ticked }, turn) {
      await (await open()).write({
        file, module: "task", key: turn.key || undefined, undo: "own step",
        make: ({ text }) => change(plain(text, at), ticked, words),
      }, turn);
    } },
    writePage: { run: (_, turn) => publish(turn) },
    replacePage: { run: ({ review }, turn) => publish(turn, review) },
  };
}
