import { contextModule, privacy, type PrivacyClassifier } from "../../contracts/context.ts";
import { noteMoments } from "../../contracts/docmodel.ts";
import { implement, Refusal, type Item, type Key } from "../../kernel/index.ts";
import { discussions, recordOf } from "./format.ts";
import { isCurrent, pack, type Moments, type Sights } from "./pack.ts";

export default implement(contextModule, async context => {
  let classifiers: readonly Item<Record<never, never>, PrivacyClassifier>[] = [];
  let rights = 0, moments: readonly Item<Record<never, never>, Moments>[] = [];
  context.rights(() => { rights++; });
  /** Nothing is read before it is known who judges what is private and who knows the notes. */
  await Promise.all([
    new Promise<void>(ready => { context.items(privacy, items => { classifiers = items; ready(); }); }),
    new Promise<void>(ready => { context.items(noteMoments, items => { moments = items; ready(); }); }),
  ]);
  const sights: Sights = {
    rights: () => rights,
    async notes() {
      const [one] = moments;
      if (!one) throw new Refusal("off", { zh: "文档模型没有运行", en: "The document model isn’t running" });
      return one.code ?? one.load();
    },
  };

  async function classified(key: Key, path?: string): Promise<boolean> {
    let shared = false;
    for (const item of classifiers) {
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

  return {
    operations: {
      readDiscussion: ({ on }, eye) => discussions(context, eye, on),
      recordPrivacy: ({ keys }, eye) => keys.map(key => recordOf(eye, key)?.$.private ?? null),
    },
    gives: {
      "context.pack": { pack: (as, ask, limit, takes) => pack(context, as, ask, limit, classified, sights, takes), isCurrent },
    },
  };
});
