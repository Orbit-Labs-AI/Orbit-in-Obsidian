import { foundComments } from "./found.ts";
import { localRights } from "../../contracts/access.ts";
import { threadMoves } from "./follow-move.ts";
import { anchors as anchorsPoint, createAnchor, passages, type AnchorKey, type Anchors, type Evidence } from "../../contracts/anchor.ts";
import {
  projectThread, addPassage, commentModule, commentRefusals, comments, createComment, deleteComment, deleteThread, itemRefusals, mostPassages, namesFit, oldCommentsWriter, oldThreadsWriter, openList, openNew, openOnBlock, openThread, reactTo, readThread, reopenThread, replyTo, resolveThread, restoreComment, restoreThread, threadOf, threads, toggleMargin, visibleThread,
  type CommentKey, type CommentPassages, type Said, type Thread, type ThreadKey,
} from "../../contracts/comment.ts";
import { readableTasks } from "./readable.ts";
import type { Place } from "../../contracts/detail.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { MessageKey } from "../../contracts/message-records.ts";
import type { NoteMarksCode } from "../../contracts/editor.ts";
import { identityReads } from "../../contracts/identity.ts";
import { fileOfPlace } from "../../shared/passage/index.ts";
import { implement, Refusal, type By, type Draw, type Eye, type Item, type Key, type Look, type Of, type Point, type Tx, type Words } from "../../kernel/index.ts";
import { changesToComments, checkedWording, onComment, settleOwnWords } from "./change.ts";
import { commentRules } from "./access.ts";
import { oldComments, oldThreads } from "./old.ts";
import { countedComments } from "./counted.ts";
import { filesOf, type Selections } from "./selections.ts";
import { readOneThread } from "./read/get.ts";
import { readThreadList } from "./read/list.ts";
import { formerPaths, type ReadEnv } from "./read/match.ts";
import { waitingThreads, type NameOfTarget } from "./waiting.ts";
import { canRestoreComment, checkDeleteRight, checkDeleteThreadRight, creditFor, isDurableKey, resolveIdentity, sameSending, unsettled, type IdentitySource } from "./rules.ts";
import { allowDelete, destinations, type CurrentPrivacy, type Destination, type PrivacyCheck } from "./privacy.ts";
import { discussions, isItem, itemScope, mayResolveAll } from "./items.ts";
import { commentDraftPlace } from "./draft-place.ts";
import { createCommentEraseDependents } from "./erase-dependents.ts";
import { commentReferences } from "./reference.ts";
import { commentVersionMarks } from "./versions.ts";

export type OpenNewInput = Of<typeof openNew.input>;
export type OpenNewOutput = Of<typeof openNew.output>;
export type OpenThreadInput = Of<typeof openThread.input>;
export type OpenThreadOutput = Of<typeof openThread.output>;

export interface CommentWindow {
  openNew(input: OpenNewInput, eye: Eye): OpenNewOutput | Promise<OpenNewOutput>;
  openThread(input: OpenThreadInput, eye: Eye): OpenThreadOutput | Promise<OpenThreadOutput>;
  toggleMargin(): Promise<Of<typeof toggleMargin.output>>;
  openList(input: Of<typeof openList.input>, eye: Eye): Of<typeof openList.output> | Promise<Of<typeof openList.output>>;
  openOnBlock(input: Of<typeof openOnBlock.input>, eye: Eye): Of<typeof openOnBlock.output> | Promise<Of<typeof openOnBlock.output>>;
}

export type { PrivacyCheck };

export interface CommentOptions {
  readonly window?: CommentWindow | (() => CommentWindow | undefined);
  readonly draw?: Draw;
  readonly side?: Draw;
  readonly privacy?: PrivacyCheck;
  readonly readPrivacy?: PrivacyCheck;
  readonly registerReady?: Promise<void>;
  readonly currentPrivacy?: CurrentPrivacy;
  readonly same?: (a: Key, b: Key, eye?: Look) => boolean;
  readonly identity?: IdentitySource | undefined;
  readonly anchors?: () => Anchors | undefined | Promise<Anchors | undefined>;
  readonly passages?: CommentPassages;
  readonly chosen?: Selections["get"];
  readonly marks?: NoteMarksCode;
  readonly nameOf?: NameOfTarget;
  readonly register?: () => FileRegister | undefined | Promise<FileRegister | undefined>;
  readonly registerNow?: () => FileRegister | undefined;
}

interface About extends Destination { readonly reads: readonly Evidence[] }
type Chosen = Of<typeof addPassage.input>["on"];

const invalidTarget: Words = {
  zh: "评论目标必须是稳定的笔记或条目编号，不能使用路径",
  en: "Comment target must be a durable note or item key, not a path",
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

  const draw: Draw = (screen, stay) => {
    if (!options.draw) throw new Refusal("off", windowUnavailable);
    return options.draw(screen, stay);
  };
  return implement(commentModule, context => {
    const creditOf = (by: By) => creditFor(by, context.device, resolveIdentity(options.identity), localRights(context, by).maintains);
    const items = discussions(context);
    const content = destinations(items, options.privacy, options.currentPrivacy);
    const { check, checkUndo, onThread, verify } = content;
    const visibility = destinations(items, options.privacy, options.currentPrivacy, "visibility");
    const readPrivacy = options.readPrivacy ?? options.privacy;
    const watchPoint = <Data, Code>(point: Point<Data, Code>) => {
      let current: readonly Item<Data, Code>[] = [];
      context.defer(context.items(point, items => { current = items; }));
      const peek = (matches?: (data: Data) => boolean): Code | undefined => {
        const item = matches ? current.find(one => matches(one.data)) : current[0];
        return item?.code;
      };
      const load = async (matches?: (data: Data) => boolean): Promise<Code | undefined> => {
        const item = matches ? current.find(one => matches(one.data)) : current[0];
        return item?.code ?? item?.load();
      };
      return { peek, load };
    };
    const fileRegisterPoint = watchPoint(fileRegister);
    const identityPoint = watchPoint(identityReads);
    const proofIdentity = () => {
      const given = resolveIdentity(options.identity);
      if (given?.proof) return given;
      const point = identityPoint.peek();
      return point?.proof ? point : undefined;
    };
    const readEnv: ReadEnv = {
      context,
      former: formerPaths(context),
      same,
      get identityOption() { return resolveIdentity(options.identity); },
      identity: identityPoint.load,
      register: options.register ?? fileRegisterPoint.load,
      anchors: options.anchors ?? watchPoint(anchorsPoint).load,
      item: items.ask,
    };
    const moving = threadMoves(readEnv.anchors, options.currentPrivacy);
    const checkPassages = async (files: readonly FileKey[], eye: Eye, row?: Thread): Promise<Destination> => {
      const targets = await Promise.all([...new Set(files)].map(file => check(file, eye, row)));
      const first = targets[0];
      if (!first) throw new Refusal("no-passage", commentRefusals["no-passage"]);
      if (targets.some(place => place.private)) throw new Refusal("private", commentRefusals.privatePassage);
      if (targets.some(place => !same(place.on, first.on, eye)) || row && !same(row.on, first.on, eye)) throw new Refusal("other-note", commentRefusals["other-note"]);
      return first;
    };

    const readChosen = async (chosen: Chosen, eye: Eye, row?: Thread): Promise<About> => {
      const anchors = await options.anchors?.();
      if (!anchors) throw new Refusal("off", anchorsOff);
      if ("selection" in chosen) {
        const found = !eye.by.agent && eye.by.person === context.me && options.chosen?.(chosen.selection);
        if (!found) throw new Refusal("no-passage", commentRefusals["no-passage"]);
        const place = await checkPassages(filesOf(found.file, found.reads), eye, row);
        return { ...place, reads: found.reads };
      }
      const place = await checkPassages(chosen.passages.map(entry => fileOfPlace(entry.at)), eye, row);
      const found = await Promise.all(chosen.passages.map(({ at, since, span }) => anchors.read(at, since, span)));
      if (found.some(({ file }) => !same(file, place.on, eye))) throw new Refusal("other-note", commentRefusals["other-note"]);
      return { ...place, reads: found.map(({ read }) => read) };
    };
    const point = (tx: Tx, { on, reads }: About): readonly AnchorKey[] => reads.map(read => tx.do(createAnchor, { file: on as FileKey, read }).anchor);

    const changeComment = (restoring: boolean) => ({
      checkUndo: visibility.checkUndo,
      async look({ comment }: Of<typeof deleteComment.input>, eye: Eye): Promise<Destination | null> {
        const row = restoring ? eye.deleted(comments, comment) : eye.get(comments, comment);
        if (!row) return null;
        const parent = row.thread && eye.get(threads, row.thread);
        if (!parent || row.$.private !== parent.$.private || unsettled(parent, ["on"])) throw new Refusal("private", commentRefusals.private);
        return visibility.check(parent.on, eye, parent);
      },
      do(tx: Tx, { comment }: Of<typeof deleteComment.input>, plan: Destination | null) {
        const row = restoring ? tx.deleted(comments, comment) : tx.get(comments, comment);
        if (!row) {
          if (restoring && tx.get(comments, comment)) throw new Refusal("stale", commentRefusals["not-deleted"]);
          throw new Refusal("missing", { zh: "找不到这条评论", en: "Comment not found" }, { in: comments.id, id: comment });
        }
        const parent = row.thread && tx.get(threads, row.thread);
        if (!parent || row.$.private !== parent.$.private || unsettled(parent, ["on"])) throw new Refusal("private", commentRefusals.private);
        visibility.verify(plan, parent.on, tx.visible, parent);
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
      followThread: moving.write,
      ...changesToComments(content, creditOf, readEnv),
      importTeamComments: oldCommentsWriter.take, importSoloComments: oldCommentsWriter.take,
      importTeamThreads: oldThreadsWriter.take, importSoloThreads: oldThreadsWriter.take,
      createComment: {
        checkUndo,
        async look({ on, text: body }: Of<typeof createComment.input>, eye: Eye): Promise<About> {
          if (!body.trim()) throw new Refusal("empty", commentRefusals.empty);
          if ("item" in on && !isDurableKey(on.item)) throw new Refusal("invalid", invalidTarget);
          return "item" in on ? { ...await check(on.item, eye), reads: [] } : readChosen(on, eye);
        },
        do(tx, { text: body, names = [], comment: wanted }, about: About) {
          const scope = { private: verify(about, about.on, tx.visible).private };
          const saidValue = checkedWording(body, names);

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
                  (one, other) => same(one, other, tx.visible),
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
            const msg = about.on.startsWith("message:") ? { message: about.on as MessageKey } : {};
            tx.create(threads, { on: about.on, anchors: point(tx, about), last: wanted }, { ...scope, key: thread });
            tx.create(comments, { thread, after: null, ...msg, said: saidValue }, { ...scope, key: wanted });
            return { thread, comment: wanted };
          }

          const msg = about.on.startsWith("message:") ? { message: about.on as MessageKey } : {};
          const thread = tx.create(threads, { on: about.on, anchors: point(tx, about), last: null }, scope);
          const first = tx.create(comments, { thread, after: null, ...msg, said: saidValue }, scope);
          tx.change(threads, thread, { last: first });
          return { thread, comment: first };
        },
      },
      async openThread(input, eye) {
        const existingThread = visibleThread(eye, input.thread);
        if (!existingThread) {
          throw new Refusal("missing", { zh: "找不到这段讨论", en: "Thread not found" }, { in: threads.id, id: input.thread });
        }
        if (input.fromLink) {
          if (existingThread.$.private || unsettled(existingThread, ["on"])) throw new Refusal("private", commentRefusals.private);
          const place = await check(existingThread.on, eye, existingThread);
          const current = visibleThread(eye, input.thread);
          if (!current || current.$.revision !== existingThread.$.revision) throw new Refusal("changed", commentRefusals.stale);
          verify(place, current.on, eye, current);
        } else if (isItem(existingThread.on)) {
          const talk = await items.ask(existingThread.on, eye);
          if (talk.is === "missing" || "private" in talk && talk.private !== existingThread.$.private) throw new Refusal("missing", itemRefusals.missing);
        }
        if (input.comment !== undefined && input.comment !== null) {
          const existingComment = eye.get(comments, input.comment);
          if (!existingComment) {
            throw new Refusal("missing", { zh: "找不到这条评论", en: "Comment not found" }, { in: comments.id, id: input.comment });
          }
          if (existingComment.$.private !== existingThread.$.private || unsettled(existingComment, ["thread"])) throw new Refusal("private", commentRefusals.private);
          if (existingComment.thread !== input.thread) {
            throw new Refusal("other-thread", commentRefusals["other-thread"]);
          }
        }
        const ui = resolveWindow(options.window);
        if (!ui) throw new Refusal("off", windowUnavailable);
        return ui.openThread({ thread: input.thread, ...(input.comment !== undefined && input.comment !== null ? { comment: input.comment } : {}) }, eye);
      },
      toggleMargin() {
        const ui = resolveWindow(options.window);
        if (!ui) throw new Refusal("off", windowUnavailable);
        return ui.toggleMargin();
      },
      openList(input, eye) {
        const ui = resolveWindow(options.window);
        if (!ui) throw new Refusal("off", windowUnavailable);
        return ui.openList(input, eye);
      },
      openOnBlock(input, eye) {
        const ui = resolveWindow(options.window);
        if (!ui) throw new Refusal("off", windowUnavailable);
        return ui.openOnBlock(input, eye);
      },
      async openNew(input, eye) {
        if (input.on !== undefined && input.on !== null && !isDurableKey(input.on)) {
          throw new Refusal("invalid", invalidTarget);
        }
        if (input.selection !== undefined && input.selection !== null) {
          if (eye.by.agent) throw new Refusal("person-only", { zh: "只有本人可以打开所选原文的草稿。", en: "Only the person can open a draft for a saved selection." });
          const choice = eye.by.person === context.me && options.chosen?.(input.selection);
          if (!choice || choice.file !== input.on) throw new Refusal("no-passage", commentRefusals["no-passage"]);
        }
        const ui = resolveWindow(options.window);
        if (!ui) throw new Refusal("off", windowUnavailable);
        if (input.on && (eye.by.agent || isItem(input.on))) await check(input.on, eye);
        return ui.openNew(input, eye);
      },
      reactTo: onComment<Of<typeof reactTo.input>>(content, (tx, { comment, reaction }) => {
        tx.change(comments, comment, { reactions: reaction });
      }),
      reopenThread: onThread<Of<typeof reopenThread.input>>((tx, { thread }) => {
        tx.change(threads, thread, { resolved: null });
      }),
      replyTo: onThread<Of<typeof replyTo.input>, Of<typeof replyTo.output>>(
        (tx, { thread, after = null, about = null, text: body, names = [], comment: wanted }, current) => {
          const saidValue = checkedWording(body, names);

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
          const msg = current.on.startsWith("message:") ? { message: current.on as MessageKey } : {};
          const made = tx.create(comments, { thread, after, about, ...msg, said: saidValue }, { private: current.$.private, ...wanted ? { key: wanted } : {} });
          tx.change(threads, thread, current.resolved === true ? { last: made, resolved: null } : { last: made });
          return { comment: made };
        },
        (tx, { text: body, names = [], comment: wanted }) => {
          checkedWording(body, names);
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
          verify(about, about.on, tx.visible, row);
          if (unsettled(row, ["on"]) || !same(row.on, about.on, tx.visible)) throw new Refusal("other-note", commentRefusals["other-note"]);
          if (row.anchors.length + about.reads.length > mostPassages) throw new Refusal("too-many", commentRefusals["too-many"]);
          const anchors = point(tx, about);
          tx.change(threads, thread, { anchors: { add: anchors, order: [...row.anchors, ...anchors] } });
          return { anchors };
        },
      },
      getThread: (input, eye) => readOneThread(input, eye, readEnv),
      listThreads: (input, eye) => readThreadList(input, eye, readEnv),
      resolveThread: onThread<Of<typeof resolveThread.input>>((tx, { thread, also }, row, place) => {
        if (also?.length) {
          if (!isItem(row.on) || !mayResolveAll(context, tx.by, place.resolveAll)) throw new Refusal("not-allowed", resolveThread.refuses["not-allowed"]);
          for (const key of new Set(also)) {
            if (key === thread) continue;
            const other = visibleThread(tx.visible, key);
            if (!other) throw new Refusal("missing", itemRefusals.missing);
            if (other.on !== row.on || other.$.private !== row.$.private || unsettled(other, ["on"])) throw new Refusal("other-item", resolveThread.refuses["other-item"]);
            tx.change(threads, key, { resolved: true });
          }
        }
        tx.change(threads, thread, { resolved: true });
      }),
      deleteComment: changeComment(false),
      restoreComment: changeComment(true),
      deleteThread: visibility.onThread<Of<typeof deleteThread.input>>((tx, { thread }, current) => {
        const { visible, deleted } = readThread(tx, thread);
        allowDelete(checkDeleteThreadRight(current, visible, tx.by, creditOf(tx.by)));
        const ids = [...visible, ...deleted].map(row => row.comment);
        tx.change(threads, thread, { covered: { [context.device]: ids }, last: current.last });
      }),
      restoreThread: visibility.onThread<Of<typeof restoreThread.input>>((tx, { thread }, current) => {
        const devices = Object.keys(current.covered);
        if (!devices.length) throw new Refusal("stale", commentRefusals["thread-not-deleted"]);
        tx.change(threads, thread, { covered: Object.fromEntries(devices.map(id => [id, null])) });
      }, undefined, true),
    },
    follows: {
      sameAuthor: (event, caller) => settleOwnWords(context, caller, event.record, creditOf(caller.by)),
    },
    gives: {
      "comment.found": foundComments(context, readPrivacy, options.registerReady),
      "comment.follow-move": moving.follow,
      ...commentRules(context, creditOf, items, options.currentPrivacy),
      "comment.old-comments": oldComments(context),
      "comment.old-threads": oldThreads(context),
      "comment.counted": countedComments,
      "comment.draft-place": commentDraftPlace({
        context,
        currentPrivacy: options.currentPrivacy,
        privacy: readPrivacy,
        register: readEnv.register,
        registerNow: () => options.registerNow?.() ?? fileRegisterPoint.peek(),
        items, chosen: options.chosen,
      }),
      "comment.erase-dependents": createCommentEraseDependents(context, readEnv.identity),
      "comment.reference": commentReferences(context, { creditOf, privacy: readPrivacy, currentPrivacy: options.currentPrivacy }),
      "comment.version-marks": commentVersionMarks({ context, register: readEnv.register, same }),
      "comment.marks": options.marks ?? { watch: () => () => {} },
      "comment.passages": options.passages ?? { watch: (_, show) => { show([]); return () => {}; } },
      "comment.task-copy": readableTasks(context, readPrivacy),
      "comment.waiting": waitingThreads(context, options.nameOf, async (on, eye) =>
        isItem(on) ? itemScope(await items.ask(on, eye)) : await readPrivacy?.(on, eye) ?? "unknown", proofIdentity),
      "comment.side"(screen, stay) {
        if (!options.side) throw new Refusal("off", windowUnavailable);
        return options.side(screen, stay);
      },
      "comment.window": draw,
      comments: {
        counts(stay, show) {
          let last = "";
          const update = () => {
            const owner = new Map<ThreadKey, Key>();
            for (const row of stay.all(threads)) if (visibleThread(stay, row.thread)) owner.set(row.thread, row.on);
            const counts = new Map<Key, number>();
            if (owner.size) for (const one of stay.all(comments)) {
              const target = one.thread && owner.get(one.thread);
              if (target) counts.set(target, (counts.get(target) ?? 0) + 1);
            }
            const sign = JSON.stringify([...counts].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
            if (sign === last) return;
            last = sign;
            show(counts);
          };
          const stopThreads = stay.live(threads, {}, update);
          const stopComments = stay.live(comments, {}, update);
          update();
          return () => { stopThreads(); stopComments(); };
        },
        draw(screen, stay) {
          const { item, at } = screen.input as Place;
          const comment = at?.startsWith("comments/comment:") ? at.slice("comments/".length) as CommentKey : null;
          const thread = comment && stay.get(comments, comment)?.thread;
          const found = thread && stay.get(threads, thread)?.on === item;
          const here = found ? { thread, comment } : comment ? { missingComment: true as const } : {};
          return draw({ ...screen, input: { on: item, embedded: true, ...here } }, stay);
        },
        says(item, stay, show) {
          const tell = () => {
            const mine = new Map([...stay.all(threads)].filter(row => row.on === item).map(row => [row.thread, row])), said = Map.groupBy([...stay.all(comments)].filter(row => row.thread !== null && mine.has(row.thread)), row => row.thread);
            const here = [...mine.values()].map(row => projectThread(stay, row, said.get(row.thread) ?? [])).filter(({ thread }) => thread), n = here.reduce((sum, { visible }) => sum + visible.length, 0), over = n > 0 && here.every(({ thread }) => thread!.resolved);
            show(!n ? { zh: "写评论", en: "Write a comment" } : { zh: `${n} 条评论${over ? "，已解决" : ""}`, en: `${n} ${n === 1 ? "comment" : "comments"}${over ? ", resolved" : ""}` }, n > 0 ? n : null);
          };
          const stops = [stay.live(threads, {}, tell), stay.live(comments, {}, tell), stay.rights(tell)];
          return () => { for (const stop of stops) stop(); };
        },
      },
    },
  };
  });
}

export default createCommentModule();
