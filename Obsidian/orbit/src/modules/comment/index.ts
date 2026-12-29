import { oldComments, oldThreads } from "./old.ts";
import {
  commentModule, commentRefusals, comments, createComment, openNew, openThread, reopenThread, replyTo, resolveThread, threadOf, threads,
  type Said, type Thread, type ThreadKey,
} from "../../contracts/comment.ts";
import { implement, Refusal, type Act, type Draw, type Eye, type Key, type Of, type Tx, type Words } from "../../kernel/index.ts";
import { isDurableKey, namesFit, sameSending, unsettled } from "./rules.ts";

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
  readonly same?: (a: Key, b: Key) => boolean;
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
  const requireShared = async (target: Key, eye: Eye): Promise<Key> => {
    const visibility = options.privacy ? await options.privacy(target, eye) : "unknown";
    if (visibility !== "shared") throw new Refusal("private", commentRefusals.private);
    return target;
  };

  const checkUndo = async (act: Act, eye: Eye) => {
    const change = act.do.find(c => c.in === threads.id);
    const row = change && eye.get(threads, change.id as ThreadKey);
    if (!row || unsettled(row, ["on"])) throw new Refusal("private", commentRefusals.private);
    await requireShared(row.on, eye);
  };

  const onSharedThread = <I extends { readonly thread: ThreadKey }, O = void>(
    work: (tx: Tx, input: I, current: Thread) => O,
    onMissing?: (tx: Tx, input: I) => void,
  ) => ({
    checkUndo,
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
      return work(tx, input, live);
    },
  });

  return implement(commentModule, () => ({
    operations: {
      importTeamComments: oldComments.writer.take, importSoloComments: oldComments.writer.take,
      importTeamThreads: oldThreads.writer.take, importSoloThreads: oldThreads.writer.take,
      createComment: {
        checkUndo,
        async look(input: Of<typeof createComment.input>, eye: Eye): Promise<Key | null> {
          if (!("item" in input.on) || !isDurableKey(input.on.item)) return null;
          return requireShared(input.on.item, eye);
        },
        do(tx, { on, text: body, names = [], comment: wanted }, checkedTarget: Key | null) {
          if (!body.trim()) throw new Refusal("empty", commentRefusals.empty);
          if (!("item" in on)) throw new Refusal("no-passage", commentRefusals["no-passage"]);
          if (!isDurableKey(on.item)) throw new Refusal("invalid", invalidTarget);
          if (checkedTarget !== on.item) throw new Refusal("private", commentRefusals.private);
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
    },
    gives: {
      "comment.old-comments": oldComments,
      "comment.old-threads": oldThreads,
      "comment.window": (screen, stay) => {
        if (!options.draw) throw new Refusal("off", windowUnavailable);
        return options.draw(screen, stay);
      },
    },
  }));
}

export default createCommentModule();
