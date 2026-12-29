import { passages, type AnchorKey, type PassageRow } from "../../contracts/anchor.ts";
import {
  comments, projectThread, threads,
  type Comment, type CommentKey, type SelectionKey, type Thread, type ThreadKey,
} from "../../contracts/comment.ts";
import { drafts } from "../../contracts/editor.ts";
import type { Key, Rec, Stay } from "../../kernel/index.ts";
import { derived, state, together, type Child, type KernelScreen, type Live, type State, type Surface, type Words } from "../../ui/index.ts";
import { createNoteDrawer, type NoteDrawer } from "./note/index.ts";
import { createCommentEnv, type Around, type CommentEnv } from "./thread/ground.ts";
import { createPassages, type PassageSet } from "./thread/passages.ts";
import { createRemoval, type ThreadProjection } from "./thread/remove.ts";
import { createThreadDrawer } from "./thread/thread.ts";
import { drawnQuote } from "./window/standing.ts";

export interface CommentPlace {
  show(wanted: WindowInput): boolean | Promise<boolean>;
}

export interface WindowInput {
  readonly embedded?: true;
  readonly on?: Key | null;
  readonly selected?: boolean | null;
  readonly thread?: ThreadKey | null;
  readonly comment?: CommentKey | null;
  /** Somebody followed a link to a comment that he can't find here. */
  readonly missingComment?: true;
  readonly selection?: SelectionKey | null;
  readonly anchor?: AnchorKey | null;
}

/** What one place reads and writes about a note or an item: the dialog, the sidebar or the details of the item. */
export interface Discussion {
  readonly env: CommentEnv;
  /** What it is about now. */
  readonly on: State<Key | null>;
  /** The thread that is open. */
  readonly shown: Live<ThreadKey | null>;
  /** The passages about which a comment is begun. */
  readonly writing: Live<SelectionKey | null>;
  readonly passages: PassageSet;
  readonly note: NoteDrawer;
  viewOf(id: ThreadKey): ThreadProjection;
  show(wanted: WindowInput): void;
  /** What is open; null while nothing is, so that the place shows what there is to choose from. */
  page(): Child | null;
}

export interface DiscussionOptions {
  readonly place: CommentEnv["place"];
  /** The way back from a thread, in words; null where there is none. */
  backLabel(env: CommentEnv): Words | null;
  onBack?(): void;
}

export function discussionOf(around: Around, surface: Surface<KernelScreen, Stay>, input: WindowInput, options: DiscussionOptions): Discussion {
  const { about, same, release, trash } = around;
  const { stay, life, live } = surface;
  const asked = state<WindowInput>(input), wanted = input.thread ?? null;
  const on = state<Key | null>(input.on ?? (wanted && stay.get(threads, wanted)?.on) ?? null);
  const writing = state<SelectionKey | null>(wanted ? null : input.selection ?? null);
  const offered = state<SelectionKey | null>(wanted ? input.selection ?? null : null);
  const shown = state<ThreadKey | null>(wanted);
  const selected = state(input.selected === true);
  const letGo = () => { const left = offered.peek(); offered.value = null; if (left) release(left); };
  life.own(letGo);

  const all = live<Thread>(threads, () => {
    const note = on.value, open = shown.value;
    const keys = note && about(note)?.keys;
    return { where: (row: Thread) => row.thread === open || note !== null && (keys?.includes(row.on) || same(row.on, note)) };
  });
  const ids = derived(() => all.value.map(row => row.thread).join(" "));
  const said = live<Comment>(comments, () => {
    const mine = new Set(ids.value.split(" "));
    return { where: (row: Comment) => row.thread !== null && mine.has(row.thread) };
  });
  const saved = live<Rec<typeof drafts>>(drafts, { where: (row: Rec<typeof drafts>) => row.module === "comment" });
  const picked = around.picks.rows;
  const pointed = live<PassageRow>(passages, () => {
    const mine = new Set(all.value.flatMap(row => row.anchors));
    return { where: (row: PassageRow) => mine.has(row.key) };
  });
  life.effect(() => { on.value ??= all.value.find(row => row.thread === shown.value)?.on ?? null; });

  const env = createCommentEnv(around, surface, on, options.place);
  const passageSet = createPassages(env, picked, pointed, writing);

  const show = (next: WindowInput) => {
    const thread = next.thread ?? null, selection = next.selection ?? null, leaving = shown.peek() !== thread;
    env.report(null);
    env.clearPressed();
    if (offered.peek() !== selection) letGo();
    together(() => {
      if (leaving) passageSet.close();
      asked.value = next;
      selected.value = next.selected === true;
      offered.value = thread ? selection : null;
      writing.value = thread ? null : selection;
      shown.value = thread;
      on.value = next.on ?? (thread && stay.get(threads, thread)?.on) ?? null;
    });
  };
  const open = (thread: ThreadKey | null) => show({ on: on.peek(), thread });
  const back = options.onBack ?? (() => open(null));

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
    onThreadDeleted: deletedId => { if (shown.peek() === deletedId) back(); },
  });
  const write = (selection: SelectionKey) => show({ on: on.peek(), selection });

  const threadDrawer = createThreadDrawer({
    env,
    passages: passageSet,
    removal,
    said,
    viewOf,
    backLabel: () => options.backLabel(env),
    onBack: back,
    offer: thread => passageSet.offer(thread, offered, asked.value.anchor, write),
    atComment: thread => thread === asked.value.thread ? asked.value.comment ?? null : null,
    onStartOtherScope: target => show({ on: target }),
  });
  const note = createNoteDrawer({
    env, all, saved, picked, selected, removal, viewOf, onOpenThread: open, onOpenDraft: write,
    quoteOf: row => { const quote = row.anchors[0] && passageSet.quotes.value.get(row.anchors[0]); return quote ? drawnQuote(quote) : null; },
  });

  return {
    env, on, shown, writing, passages: passageSet, note, viewOf, show,
    page() {
      const thread = shown.value;
      if (!thread) threadDrawer.clear();
      return thread ? threadDrawer.draw(thread) : writing.value ? passageSet.drawDraft(writing.value, open) : null;
    },
  };
}
