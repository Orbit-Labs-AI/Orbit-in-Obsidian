import {
  mostPassages, reopenThread, resolveThread,
  type Comment, type CommentKey, type Thread, type ThreadKey,
} from "../../../contracts/comment.ts";
import type { Key } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, confirm, derived, EmptyState, fill, h, menu, sentence, state, Thread as ThreadPart, UnfoldingAction,
  type Child, type Line, type Live, type Words,
} from "../../../ui/index.ts";
import { checkDeleteThreadRight, standingOf } from "../rules.ts";
import { replyIn } from "../window/sending.ts";
import { words } from "../window/words.ts";
import { createThreadEntries, type ThreadEntries } from "./entries.ts";
import { writeKey, type CommentEnv } from "./ground.ts";
import type { PassageSet } from "./passages.ts";
import type { ThreadProjection, ThreadRemoval } from "./remove.ts";

const NARROW_PX = 600;

export interface ThreadDrawerOptions {
  readonly env: CommentEnv;
  readonly passages: PassageSet;
  readonly removal: ThreadRemoval;
  readonly said: Live<readonly Comment[]>;
  viewOf(id: ThreadKey): ThreadProjection;
  backLabel(): Words | null;
  onBack?: () => void;
  offer?(thread: ThreadKey): Child;
  atComment?(thread: ThreadKey): CommentKey | null;
  onStartOtherScope?(target: Key): void;
}

export interface ThreadDrawer {
  draw(thread: ThreadKey): Child;
  clear(): void;
}

function factLine(count: number, writable: boolean, resolved: boolean, isPrivate: boolean): Child {
  if (writable && resolved) {
    return sentence(isPrivate ? words.isResolvedPrivate : words.isResolved, {}, "side");
  }
  if (writable && isPrivate) {
    return count === 1
      ? sentence(words.factOnePrivate, {}, "side")
      : sentence(words.factManyPrivate, { n: asWritten(String(count)) }, "side");
  }
  return count === 1
    ? sentence(words.factOne, {}, "side")
    : sentence(words.factMany, { n: asWritten(String(count)) }, "side");
}

export function createThreadDrawer(options: ThreadDrawerOptions): ThreadDrawer {
  const { env, passages, removal, said, viewOf, backLabel, onBack, offer, atComment, onStartOtherScope } = options;
  const { around, stay, life, host, barrier, canWrite, readOnly, whoOf, credit } = env;
  const { about, privacy, choose } = around;

  let active: { readonly id: ThreadKey; readonly row: ReturnType<typeof state<Thread>>; readonly entries: ThreadEntries } | null = null;
  const clear = () => { active?.entries.end(); active = null; };
  life.own(clear);

  const sessionFor = (row: Thread) => {
    if (active && active.id === row.thread) {
      if (active.row.peek() !== row) active.row.value = row;
      return active.entries;
    }
    clear();
    const rowLive = state(row);
    const own = life.child();
    const threadGround = env.threadGround(rowLive, own);
    const inSight = derived(() => said.value.flatMap(({ thread, comment }) => thread === row.thread ? [comment] : []).join(" "));
    const entries = createThreadEntries(env, threadGround, inSight);
    active = { id: row.thread, row: rowLive, entries };
    return entries;
  };

  const pressStanding = (operation: typeof resolveThread | typeof reopenThread, row: Thread) => async () => {
    env.report(null);
    env.markPressed();
    try {
      await stay.call(operation, { thread: row.thread }, { expect: row.$.revision });
    } catch (error) {
      env.fail(error);
    }
  };

  const drawBack = (): Child => {
    const label = backLabel();
    return label && onBack
      ? h(UnfoldingAction, { key: "back", icon: "arrow-left", words: "shown", label, onPress: onBack })
      : null;
  };

  const draw = (thread: ThreadKey): Child => {
    const view = viewOf(thread);
    const row = view.thread;
    const at = atComment?.(thread) ?? null;
    const back = drawBack();

    if (!row || (!view.visible.length && !view.deleted.length)) {
      const goneThread = view.deletedThread;
      return [
        env.trouble(),
        h(EmptyState, {
          key: "absent",
          reason: goneThread ? words.deleted : row ? words.wordless : words.absent,
          ...(goneThread && canWrite(goneThread)
            ? { exits: [{ label: words.restoreThread, onPress: () => removal.restore("thread", goneThread) }] }
            : {}),
        }),
        back && h(ActionRow, { key: "about", label: words.doable }, back),
      ];
    }

    const entriesController = sessionFor(row);
    const visibleComments = view.visible;
    const standing = standingOf(row).is;
    const resolved = standing === "resolved";
    const target = writeKey(about, row.on);
    const scope = privacy(target);
    const writable = canWrite(row);
    const canPoint = writable && scope === "shared";
    const deleter = view.deletedBeforeReply ? whoOf(view.deletedBeforeReply as import("../../../kernel/index.ts").Stamp) : null;
    const confirmTitle = visibleComments.length === 0
      ? words.confirmDeleteEmptyThread
      : visibleComments.length === 1
        ? words.confirmDeleteOneThread
        : fill(words.confirmDeleteThread, { n: visibleComments.length });

    const moreLines: Line[] = [];
    if (canPoint && row.on.startsWith("file:") && row.anchors.length < mostPassages) {
      moreLines.push({
        id: "add-passage",
        icon: "plus",
        label: words.another,
        onPress: () => env.away(() => choose({ on: row.on, thread })),
      });
    }
    if (writable && checkDeleteThreadRight(row, visibleComments, stay.by, credit.value) === null) {
      moreLines.push({
        id: "delete-thread",
        icon: "trash-2",
        label: words.deleteThread,
        section: "danger",
        onPress: confirm({
          title: confirmTitle,
          says: words.deleteSays,
          act: { label: words.deleteThread, onPress: () => removal.remove("thread", row) },
          tone: "danger",
        }),
      });
    }

    const endActions: Child[] = !writable ? [] : [
      ...(standing !== "resolved-unseen"
        ? [h(UnfoldingAction, {
            key: "resolve",
            icon: resolved ? "rotate-ccw" : "check",
            words: "shown",
            toward: "start",
            label: resolved ? words.reopen : words.resolve,
            onPress: pressStanding(resolved ? reopenThread : resolveThread, row),
          })]
        : []),
      ...(moreLines.length > 0
        ? [h(UnfoldingAction, {
            key: "thread-more",
            icon: "ellipsis",
            words: "icon",
            toward: "start",
            label: words.moreActions,
            onPress: menu(moreLines, { label: words.moreActions }),
          })]
        : []),
    ];

    const footer: Child = (back || endActions.length > 0)
      ? h(ActionRow, { key: "about", label: words.doable, ...(endActions.length > 0 ? { end: endActions } : {}) }, back)
      : undefined;

    return [
      factLine(visibleComments.length, writable, resolved, Boolean(row.$.private)),
      deleter && h(AlertBar, {
        key: "deleted-before-reply",
        text: fill(words.deletedBeforeReply, { person: deleter.you ? words.you : deleter.label }),
        ...(writable ? { exits: [{ label: words.keepThread, onPress: () => removal.restore("thread", row) }] } : {}),
      }),
      !barrier.value && !writable && (scope === "unknown"
        ? h(AlertBar, { key: "unknown", tone: "warn", text: words.unknown })
        : h(AlertBar, {
            key: "changed",
            text: row.$.private ? words.formerlyPrivate : words.formerlyShared,
            ...(onStartOtherScope
              ? { exits: [{ label: row.$.private ? words.startShared : words.startPrivate, onPress: () => onStartOtherScope(target) }] }
              : {}),
          })),
      writable && standing === "resolved-unseen" && h(AlertBar, {
        key: "unseen",
        tone: "warn",
        text: words.unseen,
        exits: [{ label: words.resolveAnyway, onPress: pressStanding(resolveThread, row) }],
      }),
      env.trouble(),
      canPoint && offer?.(thread),
      h(ThreadPart, {
        key: thread,
        label: env.name.value ? fill(words.thread, { name: env.name.value }) : words.bare,
        passages: passages.forThread(row, canPoint),
        entries: entriesController.build(row, visibleComments, view.deleted, {
          quotes: passages.quotes.value,
          jump: passages.jump,
          restoreComment: commentRow => removal.restore("comment", commentRow),
        }),
        place: thread,
        ...(at ? { at } : {}),
        ...(footer ? { footer } : {}),
        ...(readOnly() || !writable
          ? {}
          : {
              composer: {
                key: `${thread} ${resolved} ${host.language.value}`,
                mount: env.writer(
                  asks => replyIn(stay, thread, asks),
                  words.answer,
                  resolved ? words.replyReopen : words.reply,
                  at ? Infinity : NARROW_PX,
                ),
              },
            }),
      }),
    ];
  };

  return { draw, clear };
}
