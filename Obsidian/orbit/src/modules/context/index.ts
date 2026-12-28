import { contextModule, privacy, type Ask, type PrivacyClassifier } from "../../contracts/context.ts";
import { implement } from "../../kernel/index.ts";
import { buildContextPacket } from "./pack.ts";

export default implement(contextModule, context => {
  let classifiers: readonly PrivacyClassifier[] = [];
  let generation = 0;

  const stopPrivacy = context.items(privacy, items => {
    const turn = ++generation;
    const loaded: PrivacyClassifier[] = [];
    let pending = false;
    for (const item of items) {
      if (item.code) {
        loaded.push(item.code);
      } else {
        pending = true;
      }
    }
    classifiers = loaded;
    if (!pending) return;
    void Promise.all(items.map(item => (item.code ? Promise.resolve(item.code) : item.load().catch(() => null)))).then(
      resolved => {
        if (turn !== generation || context.signal.aborted) return;
        classifiers = resolved.filter((item): item is PrivacyClassifier => item !== null);
      },
    );
  });

  context.defer(() => {
    generation += 1;
    stopPrivacy();
    classifiers = [];
  });

  return {
    operations: {
      async packContext({ ask, limit }, eye) {
        return context.work.run({ lane: "now", signal: eye.signal }, speaker =>
          buildContextPacket(context, speaker, eye, ask as Ask, limit, () => classifiers),
        );
      },
    },
  };
});
