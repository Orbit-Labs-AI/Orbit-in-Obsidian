import { openNew, type CommentKey, type ThreadKey } from "../../../contracts/comment.ts";
import { Refusal, type Draw, type Key, type Look, type Stay } from "../../../kernel/index.ts";
import { AlertBar, derived, fill, h, mount, type Child, type Surface } from "../../../ui/index.ts";
import { discussionOf, type WindowInput } from "../discussion.ts";
import { both, writeKey, type Around, type CommentEnv, type Meant } from "../thread/ground.ts";
import type { TrashReads } from "../thread/part.ts";
import { words } from "./words.ts";

export type { Around, Meant, TrashReads, WindowInput };

function windowOf(around: Around, surface: Surface<any, Stay>, input: WindowInput): () => Child {
  const backLabel = ({ on, taskKey, taskRow }: CommentEnv) => {
    if (!on.value) return null;
    if (input.embedded) return words.taskBack;
    if (!taskKey.value) return words.back;
    return taskRow.value?.title ? fill(words.taskBackNamed, { name: taskRow.value.title }) : words.taskBackGeneric;
  };
  const { env, on, shown, writing, note, page } = discussionOf(around, surface, input, { backLabel });
  surface.title(derived(() =>
    env.name.value
      ? fill(shown.value ? words.thread : writing.value ? words.passages : words.about, { name: env.name.value })
      : words.bare,
  ));
  return () => [
    env.barrier.value && h(AlertBar, { key: "read-only", tone: "warn", text: both(env.barrier.value) }),
    page() ?? (on.value && note.page(on.value)),
  ];
}

export const drawWindow = (around: Around): Draw => (screen, stay) => {
  mount(around.host, screen, stay, surface => windowOf(around, surface, screen.input as WindowInput));
};

export interface Shell {
  readonly about: Around["about"];
  here(eye: Look): Promise<WindowInput | null>;
  open(input: WindowInput): Promise<unknown>;
  /** Shows the list beside the notes: of the open note, of the one at this path or of everything. */
  list(input: { readonly all?: boolean | null; readonly path?: string | null }): Promise<unknown>;
  /** What an agent wants to show, for the person to open. */
  offer(open: () => Promise<unknown>): void;
}

export const commentWindow = ({ here, open, list, offer, about: locate }: Shell) => ({
  async openNew({ on }: { readonly on?: Key | null }, eye: Look) {
    const target = on ? { on: writeKey(locate, on, eye) } : await here(eye);
    if (!target) throw new Refusal("no-note", openNew.refuses["no-note"]);
    await open(target);
    return { shown: "here" } as const;
  },
  async openList(input: Parameters<Shell["list"]>[0], { by }: Pick<Look, "by">) {
    if (by.agent) { offer(() => list(input)); return { shown: "offered" } as const; }
    await list(input);
    return { shown: "here" } as const;
  },
  async openThread(input: { readonly thread: ThreadKey; readonly comment?: CommentKey | null }) {
    await open(input);
    return { shown: "here" } as const;
  },
});
