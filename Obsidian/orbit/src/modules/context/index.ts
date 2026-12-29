import { anchors } from "../../contracts/anchor.ts";
import { contextModule, privacy } from "../../contracts/context.ts";
import { noteMoments } from "../../contracts/docmodel.ts";
import { fileRegister } from "../../contracts/document.ts";
import { implement, Refusal, type Item, type Key, type Point, type Words } from "../../kernel/index.ts";
import { discussions, recordOf } from "./format.ts";
import { isCurrent, pack, type Moments } from "./pack.ts";
import { checkStanding } from "./standing.ts";

export default implement(contextModule, async (context, caller) => {
  const given = <Data, T>(point: Point<Data, T>): Promise<() => readonly Item<Data, T>[]> => new Promise(ready => {
    let all: readonly Item<Data, T>[] = [];
    context.items(point, now => { all = now; ready(() => all); });
  });
  const [classifiers, moments, engines, registers] = await Promise.all([
    given(privacy), given(noteMoments), given(anchors), given(fileRegister),
  ]);
  async function first<T>(all: () => readonly Item<unknown, T>[], off: Words): Promise<T> {
    const [one] = all();
    if (!one) throw new Refusal("off", off);
    return one.code ?? one.load();
  }
  async function optional<T>(all: () => readonly Item<unknown, T>[]): Promise<T | undefined> {
    const [one] = all();
    return one ? one.code ?? one.load() : undefined;
  }
  const noNotes = { zh: "文档模型没有运行", en: "The document model isn’t running" };
  const noAnchors = { zh: "锚点模块没有运行", en: "The anchor module isn’t running" };
  async function notesNow(): Promise<Moments> {
    const now = await first(moments, noNotes);
    return {
      of: path => now.of(path),
      async show(file, path, as) {
        const engine = await first(engines, noAnchors), was = now.of(path), { text } = await now.read({ file }, as);
        if (now.of(path) === was) engine.see(file, text);
      },
    };
  }

  async function classified(key: Key, path?: string): Promise<boolean> {
    let shared = false;
    for (const item of classifiers()) {
      try {
        const visibility = await (item.code ?? await item.load()).classify(key, path);
        if (visibility === "private") return true;
        if (visibility === "shared") shared = true;
      } catch {
        return true;
      }
    }
    return !!path && !shared && context.workspace.kind === "team";
  }

  const standingDeps = {
    context,
    caller,
    classify: classified,
    register: () => optional(registers),
    moments: () => optional(moments),
    anchors: () => optional(engines),
  };

  return {
    operations: {
      checkSources: async ({ sources }, eye) => ({ sources: await checkStanding(standingDeps, eye, sources) }),
      readDiscussion: ({ on }, eye) => discussions(context, eye, on),
      recordPrivacy: ({ keys }, eye) => keys.map(key => recordOf(eye, key)?.$.private ?? null),
    },
    gives: {
      "context.pack": {
        pack: (as, ask, limit, takes) => pack(context, as, ask, limit, classified, notesNow, takes),
        isCurrent,
        check: (as, sources) => checkStanding(standingDeps, as, sources),
      },
    },
  };
});
