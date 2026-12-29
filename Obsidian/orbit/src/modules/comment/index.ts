import { anchors as anchorsPoint, createAnchor, passages, type AnchorKey, type Anchors, type Evidence } from "../../contracts/anchor.ts";
import {
  addPassage, commentModule, commentRefusals, comments, createComment, deleteComment, deleteThread, forgetSelection, itemRules, mostPassages, namesFit, openNew, openThread, readThread, reopenThread, replyTo, resolveThread, restoreComment, restoreThread, selections, setSelection, threadOf, threads, visibleThread,
  type CommentPassages, type ItemRule, type Said, type Thread,
} from "../../contracts/comment.ts";
import type { TargetPrivacy } from "../../shared/privacy.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { fileOfPlace } from "../../shared/passage/index.ts";
import { implement, Refusal, type By, type Draw, type Eye, type Item, type Key, type Of, type Point, type Stamp, type Tx, type Words } from "../../kernel/index.ts";
import { countedComments } from "./counted.ts";
import { chosenIn, draftSelections } from "./passages.ts";
import { readOneThread } from "./read/get.ts";
import { readThreadList } from "./read/list.ts";
import type { ReadEnv } from "./read/match.ts";
import { waitingThreads, type NameOfTarget } from "./waiting.ts";
import { canRestoreComment, checkDeleteRight, checkDeleteThreadRight, creditFor, isDurableKey, sameSending, unsettled, type CommentIdentity } from "./rules.ts";
import { allowDelete, destinations, type Destination, type PrivacyCheck } from "./privacy.ts";

export type OpenNewInput = Of<typeof openNew.input>;
export type OpenNewOutput = Of<typeof openNew.output>;
export type OpenThreadInput = Of<typeof openThread.input>;
export type OpenThreadOutput = Of<typeof openThread.output>;

export interface CommentWindow {
  openNew(input: OpenNewInput, eye: Eye): OpenNewOutput | Promise<OpenNewOutput>;
  openThread(input: OpenThreadInput, eye: Eye): OpenThreadOutput | Promise<OpenThreadOutput>;
}

export type { PrivacyCheck };

export interface CommentOptions {
  readonly window?: CommentWindow | (() => CommentWindow | undefined);
  readonly draw?: Draw;
  readonly privacy?: PrivacyCheck;
  readonly currentPrivacy?: (on: Key) => TargetPrivacy;
  readonly same?: (a: Key, b: Key) => boolean;
  readonly myIds?: (by: By) => Iterable<string>;
  readonly identity?: CommentIdentity;
  readonly anchors?: () => Anchors | undefined | Promise<Anchors | undefined>;
  readonly passages?: CommentPassages;
  readonly nameOf?: NameOfTarget;
  readonly register?: () => FileRegister | undefined | Promise<FileRegister | undefined>;
  readonly agentName?: (stamp: Stamp) => string | null;
}

interface About extends Destination { readonly reads: readonly Evidence[] }
type Chosen = Of<typeof addPassage.input>["on"];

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

const anchorsOff: Words = {
  zh: "现在不能指向原文，所以没有写入；可以评论整篇笔记",
  en: "Passages can’t be pointed at now, so nothing was written; you can comment on the whole note",
};

const resolveWindow = (given: CommentOptions["window"]): CommentWindow | undefined =>
  typeof given === "function" ? given() : given;

export function createCommentModule(options: CommentOptions = {}) {
  const same = options.same ?? ((one: Key, other: Key) => one === other);

  return implement(commentModule, context => {
    const watchPoint = <Data, Code>(point: Point<Data, Code>) => {
      let current: readonly Item<Data, Code>[] = [];
      const stop = context.items(point, items => { current = items; });
      context.defer(stop);
      return {
        all: () => current,
        first: async (): Promise<Code | undefined> => {
          const item = current[0];
          if (!item) return undefined;
          return item.code ?? item.load().catch(() => undefined);
        },
      };
    };
    const rulesPoint = watchPoint(itemRules);
    const identityPoint = watchPoint(identityReads);
    const registerPoint = watchPoint(fileRegister);
    const anchorFallback = watchPoint(anchorsPoint);
    const readEnv: ReadEnv = {
      context,
      privacy: options.privacy,
      same,
      myIds: options.myIds,
      identityOption: options.identity,
      identity: () => identityPoint.first(),
      register: async () => (options.register ? await options.register() : await registerPoint.first()),
      anchors: async () => (options.anchors ? await options.anchors() : await anchorFallback.first()),
      itemRule: async (kind: string): Promise<ItemRule | undefined> => {
        const found = rulesPoint.all().find(one => one.data.kind === kind);
        if (!found) return undefined;
        return found.code ?? found.load().catch(() => undefined);
      },
      agentName: options.agentName,
    };
    const creditOf = (by: By) => creditFor(by, context.device, options.identity, options.myIds);
    const { check, checkUndo, onThread, verify } = destinations(creditOf, options.privacy, options.currentPrivacy);
    const checkPassages = async (files: readonly FileKey[], eye: Eye, row?: Thread): Promise<Destination> => {
      const targets = await Promise.all([...new Set(files)].map(file => check(file, eye, row)));
      const first = targets[0];
      if (!first) throw new Refusal("no-passage", commentRefusals["no-passage"]);
      if (targets.some(place => place.private)) throw new Refusal("private", commentRefusals.privatePassage);
      if (targets.some(place => !same(place.on, first.on)) || row && !same(row.on, first.on)) throw new Refusal("other-note", commentRefusals["other-note"]);
      return first;
    };

    const filesOf = (file: FileKey, reads: readonly Evidence[]) =>
      [file, ...reads.flatMap(read => read.around ? [fileOfPlace(read.place), fileOfPlace(read.around)] : [fileOfPlace(read.place)])];

    const readChosen = async (chosen: Chosen, eye: Eye, row?: Thread): Promise<About> => {
      const anchors = await options.anchors?.();
      if (!anchors) throw new Refusal("off", anchorsOff);
      if ("selection" in chosen) {
        const found = chosenIn(eye.get(selections, chosen.selection), eye.by);
        if (!found) throw new Refusal("no-passage", commentRefusals["no-passage"]);
        const place = await checkPassages(filesOf(found.file, found.reads), eye, row);
        return { ...place, reads: found.reads };
      }
      const place = await checkPassages(chosen.passages.map(entry => fileOfPlace(entry.at)), eye, row);
      const found = await Promise.all(chosen.passages.map(({ at, since, span }) => anchors.read(at, since, span)));
      if (found.some(({ file }) => !same(file, place.on))) throw new Refusal("other-note", commentRefusals["other-note"]);
      return { ...place, reads: found.map(({ read }) => read) };
    };
    const point = (tx: Tx, { on, reads }: About): readonly AnchorKey[] => reads.map(read => tx.do(createAnchor, { file: on as FileKey, read }).anchor);

    const changeComment = (restoring: boolean) => ({
      checkUndo,
      async look({ comment }: Of<typeof deleteComment.input>, eye: Eye): Promise<Destination | null> {
        const row = restoring ? eye.deleted(comments, comment) : eye.get(comments, comment);
        if (!row) return null;
        const parent = row.thread && eye.get(threads, row.thread);
        if (!parent || row.$.private !== parent.$.private || unsettled(parent, ["on"])) throw new Refusal("private", commentRefusals.private);
        return check(parent.on, eye, parent);
      },
      do(tx: Tx, { comment }: Of<typeof deleteComment.input>, plan: Destination | null) {
        const row = restoring ? tx.deleted(comments, comment) : tx.get(comments, comment);
        if (!row) {
          if (restoring && tx.get(comments, comment)) throw new Refusal("stale", commentRefusals["not-deleted"]);
          throw new Refusal("missing", { zh: "找不到这条评论", en: "Comment not found" }, { in: comments.id, id: comment });
        }
        const parent = row.thread && tx.get(threads, row.thread);
        if (!parent || row.$.private !== parent.$.private || unsettled(parent, ["on"])) throw new Refusal("private", commentRefusals.private);
        verify(plan, parent.on, parent);
        const credit = creditOf(tx.by);
        if (restoring) {
          if (!canRestoreComment(row, tx.by, credit)) throw new Refusal("not-yours", commentRefusals["not-yours"]);
          tx.restore(comments, comment);
        } else {
          allowDelete(checkDeleteRight(row, tx.by, credit));
          tx.change(threads, parent.thread, { last: parent.last });
          tx.delete(comments, comment);
        }
      },
    });
    return {
    operations: {
      createComment: {
        checkUndo,
        async look({ on, text: body }: Of<typeof createComment.input>, eye: Eye): Promise<About> {
          if (!body.trim()) throw new Refusal("empty", commentRefusals.empty);
          if ("item" in on && !isDurableKey(on.item)) throw new Refusal("invalid", invalidTarget);
          return "item" in on ? { ...await check(on.item, eye), reads: [] } : readChosen(on, eye);
        },
        do(tx, { text: body, names = [], comment: wanted }, about: About) {
          const scope = { private: verify(about, about.on).private };
          const saidValue: Said = { text: body, names };
          if (!namesFit(saidValue)) throw new Refusal("invalid", invalidNames);

          if (wanted) {
            const thread = threadOf(wanted);
            const there = tx.get(comments, wanted);
            if (there) {
              const existingThread = there.thread ? visibleThread(tx, there.thread) : undefined;
              if (there.$.private !== scope.private || existingThread && existingThread.$.private !== scope.private) {
                throw new Refusal("private", commentRefusals.private);
              }
              const reads = existingThread?.anchors.filter(anchor => tx.wrote(threads, existingThread.thread, "anchors", anchor)?.act === existingThread.$.made.act)
                .map(anchor => tx.get(passages, anchor)?.read ?? null) ?? [];
              if (
                sameSending(
                  { comment: there, thread: existingThread, reads },
                  { thread, after: null, said: saidValue, by: tx.by, root: about },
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
            tx.create(threads, { on: about.on, anchors: point(tx, about), last: wanted }, { ...scope, key: thread });
            tx.create(comments, { thread, after: null, said: saidValue }, { ...scope, key: wanted });
            return { thread, comment: wanted };
          }

          const thread = tx.create(threads, { on: about.on, anchors: point(tx, about), last: null }, scope);
          const first = tx.create(comments, { thread, after: null, said: saidValue }, scope);
          tx.change(threads, thread, { last: first });
          return { thread, comment: first };
        },
      },
      openThread(input, eye) {
        const existingThread = visibleThread(eye, input.thread);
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
      reopenThread: onThread<Of<typeof reopenThread.input>>((tx, { thread }) => {
        tx.change(threads, thread, { resolved: null });
      }),
      replyTo: onThread<Of<typeof replyTo.input>, Of<typeof replyTo.output>>(
        (tx, { thread, after = null, about = null, text: body, names = [], comment: wanted }, current) => {
          if (!body.trim()) throw new Refusal("empty", commentRefusals.empty);
          const saidValue: Said = { text: body, names };
          if (!namesFit(saidValue)) throw new Refusal("invalid", invalidNames);

          if (wanted) {
            const there = tx.get(comments, wanted);
            if (there) {
              if (there.$.private !== current.$.private) throw new Refusal("private", commentRefusals.private);
              if (sameSending({ comment: there, thread: current, reads: [] }, { thread, after, about, said: saidValue, by: tx.by })) {
                return { comment: wanted };
              }
              throw new Refusal("taken", commentRefusals.taken);
            }
            if (tx.fate(comments, wanted) !== "unknown") throw new Refusal("taken", commentRefusals.taken);
          }

          if (after !== null) {
            const parent = tx.need(comments, after);
            if (parent.$.private !== current.$.private) throw new Refusal("private", commentRefusals.private);
            if (parent.thread !== thread) throw new Refusal("other-thread", commentRefusals["other-thread"]);
          }
          if (about !== null && !current.anchors.includes(about)) throw new Refusal("other-passage", commentRefusals["other-passage"]);
          const made = tx.create(comments, { thread, after, about, said: saidValue }, { private: current.$.private, ...wanted ? { key: wanted } : {} });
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
      addPassage: {
        checkUndo,
        async look({ thread, on }: Of<typeof addPassage.input>, eye: Eye): Promise<About> {
          return readChosen(on, eye, eye.get(threads, thread));
        },
        do(tx, { thread }, about: About) {
          const row = visibleThread(tx, thread);
          if (!row) throw new Refusal("missing", { zh: "找不到这段讨论", en: "Thread not found" }, { in: threads.id, id: thread });
          verify(about, about.on, row);
          if (unsettled(row, ["on"]) || !same(row.on, about.on)) throw new Refusal("other-note", commentRefusals["other-note"]);
          if (row.anchors.length + about.reads.length > mostPassages) throw new Refusal("too-many", commentRefusals["too-many"]);
          const anchors = point(tx, about);
          tx.change(threads, thread, { anchors: { add: anchors, order: [...row.anchors, ...anchors] } });
          return { anchors };
        },
      },
      setSelection: {
        look({ file, reads }: Of<typeof setSelection.input>, eye: Eye) {
          if (eye.by.agent) throw new Refusal("person-only", commentRefusals["person-only"]);
          return checkPassages(filesOf(file, reads), eye);
        },
        do(tx, { selection, file, reads }, place: Destination) {
          verify(place, file);
          const row = selection ? tx.get(selections, selection) : undefined;
          const mine = row ? chosenIn(row, tx.by) : !selection || draftSelections(tx, tx.by.person).has(selection);
          if (!reads.length || !mine) throw new Refusal("no-passage", commentRefusals["no-passage"]);
          if (row?.file && !same(row.file, file)) throw new Refusal("other-note", commentRefusals["other-note"]);
          if (!row) return { selection: tx.create(selections, { file, reads }, selection ? { key: selection } : {}) };
          tx.change(selections, row.selection, { reads });
          return { selection: row.selection };
        },
      },
      forgetSelection(tx, { selection }) {
        if (tx.by.agent) throw new Refusal("person-only", commentRefusals["person-only"]);
        const row = tx.get(selections, selection);
        if (row?.$.made.by?.person === tx.by.person && !draftSelections(tx, tx.by.person).has(selection)) tx.delete(selections, selection);
      },
      getThread: (input, eye) => readOneThread(input, eye, readEnv),
      listThreads: (input, eye) => readThreadList(input, eye, readEnv),
      resolveThread: onThread<Of<typeof resolveThread.input>>((tx, { thread }) => {
        tx.change(threads, thread, { resolved: true });
      }),
      deleteComment: changeComment(false),
      restoreComment: changeComment(true),
      deleteThread: onThread<Of<typeof deleteThread.input>>((tx, { thread }, current) => {
        const { visible, deleted } = readThread(tx, thread);
        allowDelete(checkDeleteThreadRight(current, visible, tx.by, creditOf(tx.by)));
        const ids = [...visible, ...deleted].map(row => row.comment);
        tx.change(threads, thread, { covered: { [context.device]: ids }, last: current.last });
      }),
      restoreThread: onThread<Of<typeof restoreThread.input>>((tx, { thread }, current) => {
        const devices = Object.keys(current.covered);
        if (!devices.length) throw new Refusal("stale", commentRefusals["thread-not-deleted"]);
        tx.change(threads, thread, { covered: Object.fromEntries(devices.map(id => [id, null])) });
      }, undefined, true),
    },
    gives: {
      "comment.counted": countedComments,
      "comment.passages": options.passages ?? { watch: (_, show) => { show([]); return () => {}; } },
      "comment.waiting": waitingThreads(context, options.nameOf, options.privacy),
      "comment.window": (screen, stay) => {
        if (!options.draw) throw new Refusal("off", windowUnavailable);
        return options.draw(screen, stay);
      },
    },
  };
  });
}

export default createCommentModule();
