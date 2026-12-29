import { passages, type AnchorKey, type PassageRow } from "../../../contracts/anchor.ts";
import {
  comments, openNew, projectThread, selections, threads,
  type Comment, type CommentKey, type SelectionKey, type SelectionRow, type Thread, type ThreadKey,
} from "../../../contracts/comment.ts";
import { drafts } from "../../../contracts/editor.ts";
import { Refusal, type Draw, type Key, type Look, type Rec, type Stay } from "../../../kernel/index.ts";
import { AlertBar, derived, fill, h, mount, state, type Child, type Surface, type Words } from "../../../ui/index.ts";
import { createNoteDrawer } from "../note/index.ts";
import { both, createCommentEnv, writeKey, type Around, type Meant } from "../thread/ground.ts";
import type { TrashReads } from "../thread/part.ts";
import { createPassages } from "../thread/passages.ts";
import { createRemoval } from "../thread/remove.ts";
import { createThreadDrawer } from "../thread/thread.ts";
import { words } from "./words.ts";

export type { Around, Meant, TrashReads };

export interface WindowInput {
  readonly embedded?: true;
  readonly missingComment?: true;
  readonly on?: Key | null;
  readonly selected?: boolean | null;
  readonly thread?: ThreadKey | null;
  readonly comment?: CommentKey | null;
  readonly selection?: SelectionKey | null;
  readonly anchor?: AnchorKey | null;
}

function windowOf(around: Around, surface: Surface<any, Stay>, input: WindowInput): () => Child {
  const { about, same, release, trash } = around;
  const { stay, life, title, live } = surface;
  const wanted = input.thread ?? null;
  const on = state<Key | null>(input.on ?? (wanted && stay.get(threads, wanted)?.on) ?? null);
  const writing = state<SelectionKey | null>(wanted ? null : input.selection ?? null);
  const offered = state<SelectionKey | null>(wanted ? input.selection ?? null : null);
  life.own(() => { if (offered.peek()) release(offered.peek()!); });
  const shown = state<ThreadKey | null>(wanted);
  const selected = state(input.selected === true);

  const all = live<Thread>(threads, () => {
    const note = on.value;
    const keys = note && about(note)?.keys;
    return { where: (row: Thread) => row.thread === wanted || note !== null && (keys?.includes(row.on) || same(row.on, note)) };
  });
  const ids = derived(() => all.value.map(row => row.thread).join(" "));
  const said = live<Comment>(comments, () => {
    const mine = new Set(ids.value.split(" "));
    return { where: (row: Comment) => row.thread !== null && mine.has(row.thread) };
  });
  const saved = live<Rec<typeof drafts>>(drafts, { where: (row: Rec<typeof drafts>) => row.module === "comment" });
  const picked = live<SelectionRow>(selections, { where: (row: SelectionRow) => row.$.made.by?.person === stay.me });
  const pointed = live<PassageRow>(passages, () => {
    const mine = new Set(all.value.flatMap(row => row.anchors));
    return { where: (row: PassageRow) => mine.has(row.key) };
  });
  life.effect(() => { on.value ??= all.value.find(row => row.thread === wanted)?.on ?? null; });

  const env = createCommentEnv(around, surface, on, Boolean(input.embedded));

  title(derived(() =>
    env.name.value
      ? fill(shown.value ? words.thread : writing.value ? words.passages : words.about, { name: env.name.value })
      : words.bare,
  ));

  const show = (thread: ThreadKey | null) => {
    env.report(null);
    env.clearPressed();
    writing.value = null;
    shown.value = thread;
  };

  const grouped = derived(() => {
    void env.trashTick.value;
    return {
      byId: new Map(all.value.map(row => [row.thread, row])),
      live: Map.groupBy(said.value, row => row.thread),
      gone: Map.groupBy(trash?.comments() ?? [], row => row.thread),
    };
  });
  const viewOf = (id: ThreadKey) => {
    const { byId, live, gone } = grouped.value;
    return projectThread(stay, byId.get(id), [...(live.get(id) ?? [])], [...(gone.get(id) ?? [])]);
  };

  const removal = createRemoval({
    stay,
    ground: env.ground,
    ...(trash ? { trash } : {}),
    canWrite: row => env.canWrite(row, "visibility"),
    viewOf,
    pressed: env.pressed,
    markPressed: env.markPressed,
    report: env.report,
    fail: env.fail,
    trashChanged: env.bumpTrash,
    onThreadDeleted: deletedId => { if (shown.peek() === deletedId) show(null); },
  });

  const passageSet = createPassages(env, picked, pointed, writing);

  const backLabel = (): Words | null => {
    if (!on.value) return null;
    if (input.embedded) return words.taskBack;
    if (env.item.value) {
      return env.itemTitle.value
        ? fill(words.taskBackNamed, { name: env.itemTitle.value })
        : words.taskBackGeneric;
    }
    return words.back;
  };

  const threadDrawer = createThreadDrawer({
    env,
    passages: passageSet,
    removal,
    said,
    viewOf,
    backLabel,
    onBack: () => show(null),
    offer: thread => passageSet.offer(thread, offered, input.anchor, selection => { shown.value = null; writing.value = selection; }),
    atComment: thread => thread === wanted ? input.comment ?? null : null,
    onStartOtherScope: target => { on.value = target; show(null); },
  });

  const noteDrawer = createNoteDrawer({
    env,
    all,
    saved,
    picked,
    selected,
    removal,
    viewOf,
    onOpenThread: show,
    onOpenDraft: selection => { writing.value = selection; },
  });

  return () => {
    const openThread = shown.value;
    if (!openThread) threadDrawer.clear();
    return [
      env.barrier.value && h(AlertBar, { key: "read-only", tone: "warn", text: both(env.barrier.value) }),
      input.missingComment && !openThread && h(AlertBar, { key: "missing-comment", text: words.missingComment }),
      env.item.value?.is === "missing" ? null : openThread ? threadDrawer.draw(openThread) : writing.value ? passageSet.drawDraft(writing.value, show) : on.value && noteDrawer(on.value),
    ];
  };
}

export const drawWindow = (around: Around): Draw => (screen, stay) => {
  mount(around.host, screen, stay, surface => windowOf(around, surface, screen.input as WindowInput));
};

export interface Shell {
  readonly about: Around["about"];
  here(eye: Look): Promise<WindowInput | null>;
  open(input: WindowInput): Promise<unknown>;
}

export const commentWindow = ({ here, open, about: locate }: Shell) => ({
  async openNew({ on }: { readonly on?: Key | null }, eye: Look) {
    const target = on ? { on: writeKey(locate, on, eye) } : await here(eye);
    if (!target) throw new Refusal("no-note", openNew.refuses["no-note"]);
    await open(target);
    return { shown: "here" } as const;
  },
  async openThread(input: { readonly thread: ThreadKey; readonly comment?: CommentKey | null }) {
    await open(input);
    return { shown: "here" } as const;
  },
});
