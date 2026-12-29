import { anchors } from "../../contracts/anchor.ts";
import { beside, contextModule, privacy, type Visibility } from "../../contracts/context.ts";
import { noteMoments } from "../../contracts/docmodel.ts";
import { fileRegister } from "../../contracts/document.ts";
import { implement, Refusal, type Item, type Key, type Point, type Words } from "../../kernel/index.ts";
import { discussions, recordOf } from "./format.ts";
import { isCurrent, pack, type Moments } from "./pack.ts";
import { checkStanding } from "./standing.ts";

export default implement(contextModule, async context => {
  const given = <Data, T>(point: Point<Data, T>): Promise<() => readonly Item<Data, T>[]> => new Promise(ready => {
    let all: readonly Item<Data, T>[] = [];
    context.items(point, now => { all = now; ready(() => all); });
  });
  /** Nothing is read before it is known who judges what is private and who knows the notes. */
  const [classifiers, moments, engines, registers, nearby] = await Promise.all([given(privacy), given(noteMoments), given(anchors), given(fileRegister), given(beside)]);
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
        const engine = await first(engines, noAnchors), was = now.of(path), { text } = await now.read({ file }, as.speaker ?? as);
        if (now.of(path) === was) engine.see(file, text);
      },
    };
  }

  function scope(path: string): Visibility {
    return registers()[0]?.code?.privacy(path, context) ?? "unknown";
  }
  async function classified(key: Key, path?: string): Promise<boolean> {
    const teamNote = !!path && context.workspace.kind === "team";
    const checks = classifiers();
    if (teamNote && !checks.length) return true;
    for (const item of checks) {
      try {
        const visibility = await (item.code ?? await item.load()).classify(key, path);
        if (visibility === "private" || (teamNote && visibility === "unknown")) return true;
      } catch {
        return true;
      }
    }
    return false;
  }

  const standingDeps = {
    context,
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
        pack: (as, ask, limit, takes) => pack(context, as, ask, limit, { classify: classified, scope }, notesNow, takes, nearby()),
        isCurrent,
        check: (as, sources) => checkStanding(standingDeps, as, sources),
      },
    },
  };
});
