import { contextModule, privacy, type PrivacyClassifier } from "../../contracts/context.ts";
import { registeredFiles } from "../../contracts/document.ts";
import { projects } from "../../contracts/project.ts";
import { tasks } from "../../contracts/task.ts";
import { implement, type Item, type Key } from "../../kernel/index.ts";
import { discussions } from "./format.ts";
import { pack } from "./pack.ts";

export default implement(contextModule, context => {
  let classifiers: readonly Item<Record<never, never>, PrivacyClassifier>[] = [];
  context.items(privacy, items => { classifiers = items; });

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
      recordPrivacy: ({ keys }, eye) => keys.map(key => {
        const row = key.startsWith("file:") ? eye.get(registeredFiles, key as Key<"file">)
          : key.startsWith("task:") ? eye.get(tasks, key as Key<"task">) : eye.get(projects, key as Key<"project">);
        return row?.$.private ?? null;
      }),
    },
    gives: {
      "context.pack": { pack: (as, ask, limit, takes) => pack(context, as, ask, limit, classified, takes) },
    },
  };
});
