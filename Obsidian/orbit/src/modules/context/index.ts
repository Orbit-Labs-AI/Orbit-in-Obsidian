import { anchors } from "../../contracts/anchor.ts";
import { itemRules } from "../../contracts/comment-items.ts";
import { beside, contextModule, privacy, type Visibility } from "../../contracts/context.ts";
import { noteMoments } from "../../contracts/docmodel.ts";
import { fileRegister } from "../../contracts/document.ts";
import { transferGuard } from "../../contracts/guard.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { implement, Refusal, type Item, type Point, type Words } from "../../kernel/index.ts";
import { watchItems, watchPoint } from "../../shared/points.ts";
import { discussions, recordOf } from "./format.ts";
import { classifier, isCurrent, pack, type Moments } from "./pack.ts";
import { checkStanding } from "./standing.ts";

export default implement(contextModule, async context => {
  const given = async <Data, T>(point: Point<Data, T>) => {
    const items = watchItems<Item<Data, T>>(context.signal, show => context.items(point, show));
    await items.ready;
    return () => items.now;
  };
  /** Nothing is read before it is known who judges what is private and who knows the notes. */
  const [classifiers, moments, engines, registers, nearby, guards, items] = await Promise.all([given(privacy), given(noteMoments), given(anchors), given(fileRegister), given(beside), given(transferGuard), given(itemRules)]);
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

  let identity: IdentityReads | undefined;
  context.defer(watchPoint(context, identityReads, code => { identity = code; }).dispose);

  const standingDeps = {
    context,
    classify: classifier(context, classifiers),
    register: () => optional(registers),
    moments: () => optional(moments),
    anchors: () => optional(engines),
    guard: () => optional(guards),
    identity: () => identity,
    messageRule: () => optional(() => items().filter(item => item.module === "message" && item.data.kind === "message")),
  };

  return {
    operations: {
      checkSources: async ({ sources }, eye) => ({ sources: await checkStanding(standingDeps, eye, sources) }),
      readDiscussion: ({ on }, eye) => discussions(context, eye, on, identity),
      recordPrivacy: ({ keys }, eye) => keys.map(key => recordOf(eye, key)?.$.private ?? null),
    },
    gives: {
      "context.pack": {
        pack: (as, ask, limit, takes) => pack(context, as, ask, limit, { classifiers, scope, guard: () => optional(guards) }, notesNow, takes, nearby()),
        isCurrent,
        check: (as, sources) => checkStanding(standingDeps, as, sources),
      },
    },
  };
});
