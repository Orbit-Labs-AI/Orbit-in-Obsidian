import { docmodelModule, noteMoments, type ManagedNotes, type ManagedWork, type NoteMoments } from "../../contracts/docmodel.ts";
import { registerChanged } from "../../contracts/document.ts";
import { projects } from "../../contracts/project.ts";
import { beside, tasks, type taskModule, type TaskKey } from "../../contracts/task.ts";
import { writePage, type noteOperations } from "../../contracts/task-notes.ts";
import { files, Refusal, type Eye, type Implementation, type Item, type Speaker, type Stop } from "../../kernel/index.ts";
import { lines } from "./lines.ts";
import { notebook } from "./notebook.ts";
import { firstPage, pageChange, path, readable } from "./readable.ts";
import type { Work } from "./work.ts";

type Actions = Pick<Implementation<typeof taskModule>["operations"], keyof typeof noteOperations | "promoteCheckbox">;
type Turn = Speaker & Eye & { readonly key: string };

export function notes(work: Work) {
  const { context } = work;
  const first = Promise.withResolvers<ManagedNotes>();
  let provider: ManagedNotes | undefined, source: Item<Record<never, never>, NoteMoments> | undefined;
  context.defer(context.items(noteMoments, items => { source = items[0]; }));
  const open = async () => {
    if (!context.isOn(docmodelModule)) throw new Refusal("off", { en: "The document model is unavailable.", zh: "文档模型不可用。" });
    await work.sources.ready();
    if (!provider) await source?.load();
    return provider ?? first.promise;
  };
  let hasTasks = false, generation = 0;
  const changed = () => {
    generation++;
    if (!context.isOn(docmodelModule) || !context.has(files)) return;
    context.work.at(new Date(context.now() + 60_000).toISOString(), "readable", async caller => {
      await caller.call(writePage, {});
    });
  };
  let watching = false;
  const watch = () => {
    if (watching || !context.isOn(docmodelModule) || !context.has(files)) return;
    watching = true;
    context.defer(context.live(tasks, { where: row => !row.$.private }, rows => {
      if (hasTasks || rows.length) changed();
      hasTasks = rows.length > 0;
    }));
    context.hear(registerChanged, () => { if (hasTasks) changed(); });
    context.defer(context.live(projects, { where: row => !row.$.private }, () => { if (hasTasks) changed(); }));
  };
  function receive(next: ManagedNotes) {
    provider = next;
    first.resolve(next);
    watch();
    if (hasTasks) changed();
  }
  const declared = Promise.withResolvers<number>();
  context.defer(context.modules(parts => {
    watch();
    declared.resolve(parts.flatMap(({ of }) => of.gives ?? []).filter(gift =>
      gift.to === beside && "data" in gift && typeof gift.data === "object" && gift.data !== null && "readable" in gift.data && gift.data.readable === true).length);
  }));
  let stops: Stop[] = [];
  const stop = () => { for (const end of stops) end(); stops = []; };
  context.defer(stop);
  work.onBeside = () => {
    stop();
    const affected = (keys: readonly TaskKey[]) => {
      if (keys.some(key => { const row = context.get(tasks, key); return !!row && !row.$.private; })) changed();
    };
    stops = work.beside.flatMap(one => one.watchReadable?.(affected) ?? []);
    if (hasTasks) changed();
  };
  work.onBeside();
  async function publish<Input>(turn: Turn, request: ManagedWork<Input>, retry = true): Promise<void> {
    const [notes, expected, sources] = await Promise.all([open(), declared.promise, work.discussions()]);
    if (sources.length < expected || sources.some(one => !one.readable)) throw new Refusal("not-ready", { en: "Threads are unavailable. The task page has not changed.", zh: "讨论暂不可用，任务页未更新。" });
    const compose = () => readable({
      rows: work.rows(turn, "shared"), today: work.today, eye: turn, say: words => context.say(words),
      ...(context.workspace.kind === "solo" && { solo: context.me }),
      comments: async keys => {
        const all = new Map<TaskKey, string>();
        for (const source of sources) {
          for (const [key, value] of await source.readable?.(keys, turn) ?? []) all.set(key, value);
        }
        return all;
      },
    });
    const started = generation, body = await compose();
    const stale = new Refusal("changed", { en: "Tasks changed while the page was being prepared.", zh: "生成任务页期间任务已有变化。" });
    try {
      if (started !== generation) throw stale;
      await notes.write({
        file: path, key: turn.key, undo: "none",
        make({ text }) {
          if (started !== generation) throw stale;
          const saved = context.say({ en: "Manual edits saved at ", zh: "保留的手动修改，时间：" }) + new Date(context.now()).toISOString();
          const edit = pageChange(text, body, saved);
          return text.slice(edit.from, edit.to) === edit.insert ? [] : [edit];
        },
      }, request);
    } catch (error) {
      if (error !== stale && !(error instanceof Refusal && error.code === "no-note")) throw error;
      if (started !== generation) {
        if (retry) return publish(turn, request, false);
        throw stale;
      }
      await notes.create({ path, text: firstPage(body), key: turn.key }, request);
    }
  }
  const { forget, ...checkboxes } = notebook(work, open);
  const { operations: lineOperations, follows } = lines(work, open, forget);
  const operations: Actions = {
    ...lineOperations,
    ...checkboxes,
    writePage: { run: (input, turn) => publish(turn, { operation: writePage, input, turn }) },
  };
  const read: ManagedNotes["read"] = async (request, caller) => (await open()).read(request, caller);
  return { receive, operations, follows, read };
}
