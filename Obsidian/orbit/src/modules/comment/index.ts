import {
  commentModule, commentRefusals, comments, createComment, deleteComment, deleteThread, openNew, openThread,
  reopenThread, replyTo, resolveThread, restoreComment, restoreThread, threadOf, threads,
  type Comment, type CommentKey, type Said, type Thread, type ThreadKey,
} from "../../contracts/comment.ts";
import type { Place } from "../../contracts/detail.ts";
import { implement, Refusal, type By, type Draw, type Eye, type Key, type Look, type Of, type Tx, type Words } from "../../kernel/index.ts";
import { checkDeleteRight, checkDeleteThreadRight, hasDeletedUnseen, isDurableKey, myIdsFor, namesFit, orderByMade, sameSending, unsettled, type DeleteRefusal } from "./rules.ts";

export type OpenNewInput = Of<typeof openNew.input>;
export type OpenNewOutput = Of<typeof openNew.output>;
export type OpenThreadInput = Of<typeof openThread.input>;
export type OpenThreadOutput = Of<typeof openThread.output>;

export interface CommentWindow {
  openNew(input: OpenNewInput, eye: Eye): OpenNewOutput | Promise<OpenNewOutput>;
  openThread(input: OpenThreadInput, eye: Eye): OpenThreadOutput | Promise<OpenThreadOutput>;
}

export type TargetPrivacy = "shared" | "private" | "unknown";
export type PrivacyCheck = (target: Key, eye: Eye) => TargetPrivacy | Promise<TargetPrivacy>;

export interface CommentOptions {
  readonly window?: CommentWindow | (() => CommentWindow | undefined);
  readonly draw?: Draw;
  readonly privacy?: PrivacyCheck;
  readonly checkTask?: (key: Key<"task">, look: Look) => void;
  readonly same?: (a: Key, b: Key) => boolean;
  readonly myIds?: (by: By) => Iterable<string>;
}

const invalidTarget: Words = {
  zh: "评论目标必须是稳定的笔记或条目编号，不能使用路径",
  en: "Comment target must be a durable note or item key, not a path",
};

const invalidNames: Words = {
  zh: "引用的位置超出了评论内容范围",
  en: "Mention offsets do not fit the comment text",
};

const windowUnavailable: Words = {
  zh: "评论窗口尚未连接",
  en: "Comment window is not available here",
};

const resolveWindow = (given: CommentOptions["window"]): CommentWindow | undefined =>
  typeof given === "function" ? given() : given;

export function createCommentModule(options: CommentOptions = {}) {
  const checkedTask = (target: Key, look: Look) => {
    if (!options.checkTask || !target.startsWith("task:")) return false;
    options.checkTask(target as Key<"task">, look);
    return true;
  };
  const requireShared = async (target: Key, eye: Eye): Promise<Key> => {
    if (checkedTask(target, eye)) return target;
    const visibility = options.privacy ? await options.privacy(target, eye) : "unknown";
    if (visibility !== "shared") throw new Refusal("private", commentRefusals.private);
    return target;
  };

  const myIdsOf = (by: By) => myIdsFor(by, options.myIds?.(by));

  const allowDelete = (problem: DeleteRefusal | null) => {
    if (problem) throw new Refusal(problem, commentRefusals[problem]);
  };

  const threadOfComment = (
    look: { get: Tx["get"]; deleted: Tx["deleted"] },
    row: Comment,
  ): Thread | undefined => (row.thread ? look.get(threads, row.thread) ?? look.deleted(threads, row.thread) : undefined);

  const restorableComment = (look: { get: Tx["get"]; deleted: Tx["deleted"] }, id: CommentKey): Comment | undefined => {
    const gone = look.deleted(comments, id);
    if (gone) return gone;
    const live = look.get(comments, id);
    return live && hasDeletedUnseen(live) ? live : undefined;
  };

  const restorableThread = (look: { get: Tx["get"]; deleted: Tx["deleted"] }, id: ThreadKey): Thread | undefined => {
    const gone = look.deleted(threads, id);
    if (gone) return gone;
    const live = look.get(threads, id);
    return live && hasDeletedUnseen(live) ? live : undefined;
  };

  const onSharedThread = <I extends { readonly thread: ThreadKey }, O = void>(
    work: (tx: Tx, input: I, current: Thread) => O,
    onMissing?: (tx: Tx, input: I) => void,
  ) => ({
    async look(input: I, eye: Eye): Promise<Key | null> {
      const row = eye.get(threads, input.thread);
      if (!row) return null;
      if (unsettled(row, ["on"])) throw new Refusal("private", commentRefusals.private);
      return requireShared(row.on, eye);
    },
    do(tx: Tx, input: I, checkedTarget: Key | null): O {
      const current = tx.get(threads, input.thread);
      if (!current) {
        onMissing?.(tx, input);
        tx.need(threads, input.thread);
      }
      const live = current!;
      if (checkedTarget !== live.on || unsettled(live, ["on"])) {
        throw new Refusal("private", commentRefusals.private);
      }
      checkedTask(live.on, tx.visible);
      return work(tx, input, live);
    },
  });

  const draw: Draw = (screen, stay) => {
    if (!options.draw) throw new Refusal("off", windowUnavailable);
    return options.draw(screen, stay);
  };
  return implement(commentModule, () => ({
    operations: {
      createComment: {
        async look(input: Of<typeof createComment.input>, eye: Eye): Promise<Key | null> {
          if (!("item" in input.on) || !isDurableKey(input.on.item)) return null;
          return requireShared(input.on.item, eye);
        },
        do(tx, { on, text: body, names = [], comment: wanted }, checkedTarget: Key | null) {
          if (!body.trim()) throw new Refusal("empty", commentRefusals.empty);
          if (!("item" in on)) throw new Refusal("no-passage", commentRefusals["no-passage"]);
          if (!isDurableKey(on.item)) throw new Refusal("invalid", invalidTarget);
          if (checkedTarget !== on.item) throw new Refusal("private", commentRefusals.private);
          checkedTask(on.item, tx.visible);
          const saidValue: Said = { text: body, names };
          if (!namesFit(saidValue)) throw new Refusal("invalid", invalidNames);

          if (wanted) {
            const thread = threadOf(wanted);
            const there = tx.get(comments, wanted);
            if (there) {
              const existingThread = there.thread ? tx.get(threads, there.thread) : undefined;
              if (
                sameSending(
                  { comment: there, thread: existingThread, read: null },
                  { thread, after: null, said: saidValue, by: tx.by, root: { on: on.item, read: null } },
                  options.same,
                )
              ) {
                return { thread, comment: wanted };
              }
              throw new Refusal("taken", commentRefusals.taken);
            }
            if (
              tx.fate(comments, wanted) !== "unknown"
              || tx.get(threads, thread) !== undefined
              || tx.fate(threads, thread) !== "unknown"
            ) {
              throw new Refusal("taken", commentRefusals.taken);
            }
            tx.create(threads, { on: on.item, anchor: null, last: wanted }, { key: thread });
            tx.create(comments, { thread, after: null, said: saidValue }, { key: wanted });
            return { thread, comment: wanted };
          }

          const thread = tx.create(threads, { on: on.item, anchor: null, last: null });
          const first = tx.create(comments, { thread, after: null, said: saidValue });
          tx.change(threads, thread, { last: first });
          return { thread, comment: first };
        },
      },
      openThread(input, eye) {
        const existingThread = eye.get(threads, input.thread);
        if (!existingThread) {
          throw new Refusal("missing", { zh: "找不到这段讨论", en: "Thread not found" }, { in: threads.id, id: input.thread });
        }
        if (input.comment !== undefined && input.comment !== null) {
          const existingComment = eye.get(comments, input.comment);
          if (!existingComment) {
            throw new Refusal("missing", { zh: "找不到这条评论", en: "Comment not found" }, { in: comments.id, id: input.comment });
          }
          if (existingComment.thread !== input.thread) {
            throw new Refusal("other-thread", commentRefusals["other-thread"]);
          }
        }
        const ui = resolveWindow(options.window);
        if (!ui) throw new Refusal("off", windowUnavailable);
        return ui.openThread(input, eye);
      },
      openNew(input, eye) {
        if (input.on !== undefined && input.on !== null && !isDurableKey(input.on)) {
          throw new Refusal("invalid", invalidTarget);
        }
        const ui = resolveWindow(options.window);
        if (!ui) throw new Refusal("off", windowUnavailable);
        return ui.openNew(input, eye);
      },
      reopenThread: onSharedThread<Of<typeof reopenThread.input>>((tx, { thread }) => {
        tx.change(threads, thread, { resolved: null });
      }),
      replyTo: onSharedThread<Of<typeof replyTo.input>, Of<typeof replyTo.output>>(
        (tx, { thread, after = null, text: body, names = [], comment: wanted }, current) => {
          if (!body.trim()) throw new Refusal("empty", commentRefusals.empty);
          const saidValue: Said = { text: body, names };
          if (!namesFit(saidValue)) throw new Refusal("invalid", invalidNames);

          if (wanted) {
            const there = tx.get(comments, wanted);
            if (there) {
              if (sameSending({ comment: there, thread: current, read: null }, { thread, after, said: saidValue, by: tx.by })) {
                return { comment: wanted };
              }
              throw new Refusal("taken", commentRefusals.taken);
            }
            if (tx.fate(comments, wanted) !== "unknown") throw new Refusal("taken", commentRefusals.taken);
          }

          if (after !== null) {
            const parent = tx.need(comments, after);
            if (parent.thread !== thread) throw new Refusal("other-thread", commentRefusals["other-thread"]);
          }
          const made = tx.create(comments, { thread, after, said: saidValue }, wanted ? { key: wanted } : {});
          tx.change(threads, thread, current.resolved === true ? { last: made, resolved: null } : { last: made });
          return { comment: made };
        },
        (tx, { text: body, names = [], comment: wanted }) => {
          if (!body.trim()) throw new Refusal("empty", commentRefusals.empty);
          if (!namesFit({ text: body, names })) throw new Refusal("invalid", invalidNames);
          if (wanted && (tx.get(comments, wanted) !== undefined || tx.fate(comments, wanted) !== "unknown")) {
            throw new Refusal("taken", commentRefusals.taken);
          }
        },
      ),
      resolveThread: onSharedThread<Of<typeof resolveThread.input>>((tx, { thread }) => {
        tx.change(threads, thread, { resolved: true });
      }),
      deleteComment: {
        async look({ comment }: Of<typeof deleteComment.input>, eye: Eye): Promise<Key | null> {
          const row = eye.get(comments, comment);
          if (!row) return null;
          const parent = threadOfComment(eye, row);
          if (!parent || unsettled(parent, ["on"])) throw new Refusal("private", commentRefusals.private);
          return requireShared(parent.on, eye);
        },
        do(tx, { comment }, checkedTarget: Key | null) {
          const row = tx.need(comments, comment);
          const parent = threadOfComment(tx, row);
          if (!parent || checkedTarget !== parent.on || unsettled(parent, ["on"])) {
            throw new Refusal("private", commentRefusals.private);
          }
          allowDelete(checkDeleteRight(row, tx.by, myIdsOf(tx.by)));
          const liveThread = row.thread ? tx.get(threads, row.thread) : undefined;
          tx.delete(comments, comment);
          if (liveThread) {
            const nextLast = liveThread.last === comment
              ? ([...tx.all(comments)].filter(one => one.thread === liveThread.thread).at(-1)?.comment ?? null)
              : liveThread.last;
            tx.change(threads, liveThread.thread, { last: nextLast });
          }
        },
      },
      restoreComment: {
        async look({ comment }: Of<typeof restoreComment.input>, eye: Eye): Promise<Key | null> {
          const row = restorableComment(eye, comment);
          if (!row) return null;
          const parent = threadOfComment(eye, row);
          if (!parent || unsettled(parent, ["on"])) throw new Refusal("private", commentRefusals.private);
          return requireShared(parent.on, eye);
        },
        do(tx, { comment }, checkedTarget: Key | null) {
          const row = restorableComment(tx, comment);
          if (!row) {
            if (tx.get(comments, comment)) throw new Refusal("stale", commentRefusals["not-deleted"]);
            throw new Refusal("missing", { zh: "找不到这条评论", en: "Comment not found" }, { in: comments.id, id: comment, fate: tx.fate(comments, comment) });
          }
          const parent = threadOfComment(tx, row);
          if (!parent || checkedTarget !== parent.on || unsettled(parent, ["on"])) {
            throw new Refusal("private", commentRefusals.private);
          }
          allowDelete(checkDeleteRight(row, tx.by, myIdsOf(tx.by)));
          const liveThread = row.thread ? tx.get(threads, row.thread) : undefined;
          tx.restore(comments, comment);
          if (liveThread) {
            const live = [...tx.all(comments)].filter(one => one.thread === liveThread.thread && one.comment !== row.comment);
            live.push(row);
            live.sort(orderByMade);
            const nextLast = live.at(-1)?.comment ?? null;
            if (nextLast !== liveThread.last) tx.change(threads, liveThread.thread, { last: nextLast });
          }
        },
      },
      deleteThread: onSharedThread<Of<typeof deleteThread.input>>((tx, { thread }, current) => {
        const own = [...tx.all(comments)].filter(one => one.thread === thread);
        allowDelete(checkDeleteThreadRight(current, own, tx.by, myIdsOf(tx.by)));
        tx.delete(threads, thread);
      }),
      restoreThread: {
        async look({ thread }: Of<typeof restoreThread.input>, eye: Eye): Promise<Key | null> {
          const row = restorableThread(eye, thread);
          if (!row) return null;
          if (unsettled(row, ["on"])) throw new Refusal("private", commentRefusals.private);
          return requireShared(row.on, eye);
        },
        do(tx, { thread }, checkedTarget: Key | null) {
          const row = restorableThread(tx, thread);
          if (!row) {
            if (tx.get(threads, thread)) throw new Refusal("stale", commentRefusals["thread-not-deleted"]);
            throw new Refusal("missing", { zh: "找不到这段讨论", en: "Thread not found" }, { in: threads.id, id: thread, fate: tx.fate(threads, thread) });
          }
          if (checkedTarget !== row.on || unsettled(row, ["on"])) {
            throw new Refusal("private", commentRefusals.private);
          }
          const own = [...tx.all(comments)].filter(one => one.thread === thread);
          allowDelete(checkDeleteThreadRight(row, own, tx.by, myIdsOf(tx.by)));
          tx.restore(threads, thread);
        },
      },
    },
    gives: {
      "comment.window": draw,
      comments: {
        draw(screen, stay) {
          const { item, at } = screen.input as Place;
          const comment = at?.startsWith("comments/comment:") ? at.slice("comments/".length) as CommentKey : null;
          const thread = comment && stay.get(comments, comment)?.thread;
          const here = thread && stay.get(threads, thread)?.on === item ? { thread, comment } : {};
          return draw({ ...screen, input: { on: item, embedded: true, ...here } }, stay);
        },
      },
    },
  }));
}

export default createCommentModule();
