import { openNew, toggleMargin, type CommentKey, type SelectionKey, type ThreadKey } from "../../../contracts/comment.ts";
import { Refusal, type Draw, type Key, type Look, type Stay } from "../../../kernel/index.ts";
import type { Picked } from "../../../ui/host.ts";
import { AlertBar, asWritten, derived, h, mount, type Child, type KernelScreen, type Surface } from "../../../ui/index.ts";
import { discussionOf, type WindowInput } from "../discussion.ts";
import { both, writeKey, type Around, type Meant } from "../thread/ground.ts";
import type { TrashReads } from "../thread/part.ts";
import { words } from "./words.ts";

export type { Around, Meant, TrashReads, WindowInput };

function windowOf(around: Around, surface: Surface<KernelScreen, Stay>, input: WindowInput): () => Child {
  const { env, on, shown, note, page } = discussionOf(around, surface, input, { place: input.embedded ? "item" : "window", backLabel: () => on.value && words.back });
  surface.title(derived(() => env.name.value ? asWritten(env.name.value) : words.bare));
  return () => [
    env.barrier.value && h(AlertBar, { key: "read-only", tone: "warn", text: both(env.barrier.value) }),
    input.missingComment && !shown.value && h(AlertBar, { key: "missing-comment", text: words.missingComment }),
    env.item.value?.is !== "missing" && (page() ?? (on.value && note.page(on.value))),
  ];
}

export const drawWindow = (around: Around): Draw => (screen, stay) => {
  mount(around.host, screen, stay, surface => windowOf(around, surface, screen.input as WindowInput));
};

type NoteSelection = { readonly path: string; readonly picked: Picked | null };

export interface Shell {
  readonly about: Around["about"];
  readonly signal?: AbortSignal;
  ready?(eye?: Look): Promise<unknown>;
  capture(eye: Look, path?: string | null): Promise<NoteSelection | null>;
  here(note: NoteSelection, eye: Look, still?: () => boolean): Promise<WindowInput | null>;
  open(input: WindowInput): Promise<unknown>;
  /** Shows the list beside the notes: of the open note, of the one at this path or of everything. */
  list(input: { readonly all?: boolean | null; readonly path?: string | null }): Promise<unknown>;
  /** Expands or collapses the comments beside the open note; null where none is open, false where nothing can stand beside it. */
  toggleMargin(): boolean | null;
  /** Lets the person choose a block of the open note, or of the one at this path, and opens the box on it. */
  choose(path?: string | null): Promise<unknown>;
  /** What an agent wants to show or to be told, for the person to open. */
  offer(what: "list" | "block" | "new", open: () => Promise<unknown>): void;
}

export const commentWindow = ({ capture, here, open, list, choose, offer, toggleMargin: expand, about: locate, ready, signal }: Shell) => {
  let opening = 0;
  const still = (turn: number) => turn === opening && !signal?.aborted;
  return {
    async toggleMargin() {
      const done = expand();
      if (done === null) throw new Refusal("no-note", toggleMargin.refuses["no-note"]);
      if (!done) await list({});
      return { shown: "here" } as const;
    },
    async openList(input: Parameters<Shell["list"]>[0], { by }: Pick<Look, "by">) {
      if (by.agent) { offer("list", () => list(input)); return { shown: "offered" } as const; }
      await list(input);
      return { shown: "here" } as const;
    },
    async openOnBlock({ path }: { readonly path?: string | null }, { by }: Pick<Look, "by">) {
      if (by.agent) { offer("block", () => choose(path)); return { shown: "offered" } as const; }
      await choose(path);
      return { shown: "here" } as const;
    },
    async openNew({ on, path, selection }: { readonly on?: Key | null; readonly path?: string | null; readonly selection?: SelectionKey | null }, eye: Look) {
      const turn = ++opening, note = on ? null : await capture(eye, path);
      await ready?.(eye);
      if (!still(turn)) return { shown: "here" } as const;
      const about = on ? { on: writeKey(locate, on, eye), ...selection ? { selection } : {} } : note && await here(note, eye, () => still(turn));
      if (!still(turn)) return { shown: "here" } as const;
      if (!about) throw new Refusal("no-note", openNew.refuses["no-note"]);
      if (eye.by.agent) { offer("new", () => open(about)); return { shown: "offered" } as const; }
      await open(about);
      return { shown: "here" } as const;
    },
    async openThread(input: { readonly thread: ThreadKey; readonly comment?: CommentKey | null }, eye?: Look) {
      const turn = ++opening;
      await ready?.(eye);
      if (!still(turn)) return { shown: "here" } as const;
      await open(input);
      return { shown: "here" } as const;
    },
  };
};
