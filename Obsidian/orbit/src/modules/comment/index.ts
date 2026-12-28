import {
  commentModule, commentRefusals, comments, createComment, openNew, openThread, threadOf, threads,
  type Said,
} from "../../contracts/comment.ts";
import { implement, Refusal, type Draw, type Eye, type Key, type Of, type Words } from "../../kernel/index.ts";
import { isDurableKey, namesFit, sameAgain } from "./rules.ts";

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

interface CreateSeen {
  readonly visibility: TargetPrivacy;
}

export function createCommentModule(options: CommentOptions = {}) {
  return implement(commentModule, () => ({
    operations: {
      createComment: {
        async look(input: Of<typeof createComment.input>, eye: Eye): Promise<CreateSeen> {
          if (!("item" in input.on) || !isDurableKey(input.on.item)) {
            return { visibility: "shared" };
          }
          const visibility = options.privacy ? await options.privacy(input.on.item, eye) : "unknown";
          return { visibility };
        },
        do(tx, { on, text: body, names = [], comment: wanted }, seen: CreateSeen) {
          if (!body.trim()) throw new Refusal("empty", commentRefusals.empty);
          if (!("item" in on)) throw new Refusal("no-passage", commentRefusals["no-passage"]);
          if (!isDurableKey(on.item)) throw new Refusal("invalid", invalidTarget);
          if (seen.visibility !== "shared") throw new Refusal("private", commentRefusals.private);
          const saidValue: Said = { text: body, names };
          if (!namesFit(saidValue)) throw new Refusal("invalid", invalidNames);

          if (wanted) {
            const thread = threadOf(wanted);
            const there = tx.get(comments, wanted);
            if (there) {
              const existingThread = there.thread ? tx.get(threads, there.thread) : undefined;
              if (
                existingThread
                && existingThread.on === on.item
                && existingThread.anchor === null
                && sameAgain(there, { thread, after: null, said: saidValue, by: tx.by })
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
      reopenThread(tx, { thread }) {
        tx.need(threads, thread);
        tx.change(threads, thread, { resolved: null });
      },
      replyTo(tx, { thread, after = null, text: body, names = [], comment: wanted }) {
        if (!body.trim()) throw new Refusal("empty", commentRefusals.empty);
        const saidValue: Said = { text: body, names };
        if (!namesFit(saidValue)) throw new Refusal("invalid", invalidNames);

        if (wanted) {
          const there = tx.get(comments, wanted);
          if (there) {
            if (sameAgain(there, { thread, after, said: saidValue, by: tx.by })) return { comment: wanted };
            throw new Refusal("taken", commentRefusals.taken);
          }
          if (tx.fate(comments, wanted) !== "unknown") throw new Refusal("taken", commentRefusals.taken);
        }

        const current = tx.need(threads, thread);
        if (after !== null) {
          const parent = tx.need(comments, after);
          if (parent.thread !== thread) throw new Refusal("other-thread", commentRefusals["other-thread"]);
        }
        const made = tx.create(comments, { thread, after, said: saidValue }, wanted ? { key: wanted } : {});
        tx.change(threads, thread, current.resolved === true ? { last: made, resolved: null } : { last: made });
        return { comment: made };
      },
      resolveThread(tx, { thread }) {
        tx.need(threads, thread);
        tx.change(threads, thread, { resolved: true });
      },
    },
    gives: {
      "comment.window": (screen, stay) => {
        if (!options.draw) throw new Refusal("off", windowUnavailable);
        return options.draw(screen, stay);
      },
    },
  }));
}

export default createCommentModule();
