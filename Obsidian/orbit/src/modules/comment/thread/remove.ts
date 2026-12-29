import {
  commentRefusals, comments, deleteComment, deleteThread, restoreComment, restoreThread, threads,
  type Comment, type CommentKey, type Thread, type ThreadKey,
} from "../../../contracts/comment.ts";
import { undo, type ActId, type Gesture, type Name, type Stay } from "../../../kernel/index.ts";
import { toast, type From, type Ground, type Words } from "../../../ui/index.ts";
import { checkDeleteRight } from "../rules.ts";
import { reasonOf, words } from "../window/words.ts";
import type { PartOf, ThreadGround, TrashReads } from "./part.ts";

const both = ({ zh, en }: Name): Words => [zh, en];

export interface ThreadProjection {
  readonly thread: Thread | undefined;
  readonly deletedThread: Thread | undefined;
  readonly deletedBeforeReply: unknown;
  readonly visible: readonly Comment[];
  readonly deleted: readonly Comment[];
}

export interface RemovalHost {
  readonly stay: Stay;
  readonly ground: Ground;
  readonly trash?: TrashReads;
  canWrite(row: Thread): boolean;
  viewOf(id: ThreadKey): ThreadProjection;
  pressed(event: unknown): Gesture | undefined;
  markPressed(): void;
  report(problem: Words | null): void;
  fail(error: unknown, deleting?: boolean): Words;
  trashChanged(): void;
  onThreadDeleted?(thread: ThreadKey): void;
}

export interface ThreadRemoval {
  restore(kind: "comment" | "thread", row: Comment | Thread): Promise<void>;
  remove(kind: "comment" | "thread", threadRow: Thread, commentRow?: Comment): Promise<void>;
}

async function undoDeleted(
  host: {
    readonly stay: Stay;
    readonly ground: Ground;
    canWrite(): boolean;
    findGone(): Comment | Thread | undefined;
    pressed(event: unknown): Gesture | undefined;
    report(problem: Words | null): void;
    fail(error: unknown): Words;
    trashChanged(): void;
  },
  kind: "comment" | "thread",
  id: CommentKey | ThreadKey,
  act: ActId | undefined,
  from: From,
): Promise<void> {
  try {
    if (!host.canWrite()) {
      host.report(words.undoUnavailable);
      toast(host.ground, { key: "comment-undo-refused:" + id, text: words.undoUnavailable });
      return;
    }
    const gone = host.findGone();
    if (!gone) {
      toast(host.ground, { key: "comment-undo-finished:" + id, text: words.nothingToUndo });
      return;
    }
    const gesture = host.pressed(from.event);
    if (act && gesture) {
      const liveThread = kind === "comment" && (gone as Comment).thread ? host.stay.get(threads, (gone as Comment).thread!) : undefined;
      const undone = await host.stay.call(undo, { act }, { press: gesture, expect: liveThread ? [gone.$.revision, liveThread.$.revision] : gone.$.revision });
      if (undone.out.undone > 0) { host.trashChanged(); return; }
    }
    await (kind === "comment"
      ? host.stay.call(restoreComment, { comment: id as CommentKey }, { expect: gone.$.revision })
      : host.stay.call(restoreThread, { thread: id as ThreadKey }, { expect: gone.$.revision }));
    host.trashChanged();
  } catch (error) {
    const shown = host.fail(error);
    toast(host.ground, { key: "comment-undo-refused:" + id, text: shown });
  }
}

export function createRemoval(host: RemovalHost): ThreadRemoval {
  return {
    async restore(kind, row) {
      host.report(null);
      host.markPressed();
      try {
        const id = kind === "comment" ? (row as Comment).comment : (row as Thread).thread;
        await (kind === "comment"
          ? host.stay.call(restoreComment, { comment: id as CommentKey }, { expect: row.$.revision })
          : host.stay.call(restoreThread, { thread: id as ThreadKey }, { expect: row.$.revision }));
        host.trashChanged();
        toast(host.ground, { key: `comment-restore:${kind}:${id}`, text: kind === "comment" ? words.restoredComment : words.restoredThread });
      } catch (error) {
        host.fail(error);
      }
    },
    async remove(kind, threadRow, commentRow) {
      host.report(null);
      host.markPressed();
      const id = kind === "comment" ? commentRow!.comment : threadRow.thread;
      try {
        const done = kind === "comment"
          ? await host.stay.call(deleteComment, { comment: commentRow!.comment }, { expect: [commentRow!.$.revision, threadRow.$.revision] })
          : await host.stay.call(deleteThread, { thread: threadRow.thread }, { expect: threadRow.$.revision });
        host.trashChanged();
        if (kind === "thread") host.onThreadDeleted?.(threadRow.thread);
        toast(host.ground, {
          key: "comment-delete:" + id,
          text: kind === "comment" ? words.deletedCommentToast : words.deletedThreadToast,
          action: {
            label: words.undo,
            onPress: from => undoDeleted({
              stay: host.stay,
              ground: host.ground,
              canWrite: () => host.canWrite(threadRow),
              findGone: () => {
                if (kind === "comment") return host.trash?.comments().find(one => one.comment === id);
                const view = host.viewOf(id as ThreadKey);
                return view.deletedThread ?? (view.deletedBeforeReply ? view.thread : undefined);
              },
              pressed: event => host.pressed(event),
              report: text => host.report(text),
              fail: error => host.fail(error),
              trashChanged: () => host.trashChanged(),
            }, kind, id, done.act, from),
          },
        });
      } catch (error) {
        host.fail(error, true);
      }
    },
  };
}

async function deleteEntry(at: ThreadGround, row: Comment): Promise<void> {
  const threadRow = at.thread.peek();
  let act: ActId | undefined;
  const done = await at.attempt(async () => {
    const out = await at.stay.call(deleteComment, { comment: row.comment }, { expect: [row.$.revision, threadRow.$.revision] });
    act = out.act;
  }, { deleting: true });
  if (!done) return;
  at.trashChanged?.();
  toast(at.ground, {
    key: "comment-delete:" + row.comment,
    text: words.deletedCommentToast,
    action: {
      label: words.undo,
      onPress: from => undoDeleted({
        stay: at.stay,
        ground: at.ground,
        canWrite: () => at.closed.peek() === null,
        findGone: () => at.trash?.comments().find(one => one.comment === row.comment),
        pressed: event => at.pressed(event),
        report: text => at.report?.(text),
        fail: error => {
          const shown = both(reasonOf(error));
          at.report?.(shown);
          return shown;
        },
        trashChanged: () => at.trashChanged?.(),
      }, "comment", row.comment, act, from),
    },
  });
}

export const removePart: PartOf = at => ({
  acts(one) {
    if (at.closed.value !== null) return [];
    const problemRight = checkDeleteRight(one, at.stay.by, at.credit.value);
    if (problemRight === "not-yours") return [];
    return [{
      id: "delete",
      icon: "trash-2",
      label: words.deleteComment,
      danger: true,
      section: "danger",
      ...(problemRight
        ? { blocked: both(commentRefusals[problemRight]), onPress: () => {} }
        : { onPress: () => deleteEntry(at, one) }),
    }];
  },
});
