import {
  mostPassages, reopenThread, resolveThread,
  type Comment, type CommentKey, type Thread, type ThreadKey,
} from "../../../contracts/comment.ts";
import { openIdentity } from "../../../contracts/identity.ts";
import type { Key, Stamp } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, counted, derived, EmptyState, fill, h, KeptAfterDelete, menu, Native, ProofMark, sentence, state, Thread as ThreadPart, UnfoldingAction,
  type Child, type Line, type Live, type ThreadEntry, type Words,
} from "../../../ui/index.ts";
import { checkDeleteThreadRight, standingOf } from "../rules.ts";
import { replyIn } from "../window/sending.ts";
import { onDevice, words } from "../window/words.ts";
import { createThreadEntries, type ThreadEntries } from "./entries.ts";
import type { CommentEnv } from "./ground.ts";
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

function facts(count: number, resolved: boolean, isPrivate: boolean, whole: boolean, keeping: typeof words | typeof onDevice): Child {
  const status = resolved ? isPrivate ? keeping.isResolvedPrivate : words.isResolved : isPrivate ? keeping.privateHere : whole ? words.wholeNote : null;
  const comments = count ? counted(count, "条评论", "comment", "comments") : null;
  const text = comments && status ? fill(["{comments} · {status}", "{comments} · {status}"], { comments, status }) : comments ?? status;
  return text && sentence(text, {}, "side");
}

export function createThreadDrawer(options: ThreadDrawerOptions): ThreadDrawer {
  const { env, passages, removal, said, viewOf, backLabel, onBack, offer, atComment, onStartOtherScope } = options;
  const { around, stay, life, host, barrier, canWrite, readOnly, whoOf, credit } = env;
  const { about, privacy, choose } = around;

  let active: { readonly id: ThreadKey; readonly row: ReturnType<typeof state<Thread>>; readonly entries: ThreadEntries } | null = null;
  let drawnEntries: readonly ThreadEntry[] = [], openedMenu: { readonly open: boolean } | null = null;
  const clear = () => { active?.entries.end(); active = null; };
  /** What the button of the box says. While somebody writes in it nothing is changed there, or his place in the words would be lost. */
  let reopens = false, boxOf: ThreadKey | null = null;
  life.own(clear);

  const sessionFor = (row: Thread) => {
    if (active && active.id === row.thread) {
      if (active.row.peek() !== row) active.row.value = row;
      return active.entries;
    }
    clear();
    const rowLive = state(row);
    const own = life.child();
    const threadGround = env.threadGround(rowLive, one => removal.remove("comment", rowLive.peek(), one), own);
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
      ? h(UnfoldingAction, { key: "back", icon: "messages-square", toward: "start", label, onPress: onBack })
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
          ...(goneThread && canWrite(goneThread, "visibility")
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
    const page = about(row.on);
    const target = page?.key ?? row.on;
    const scope = page?.scope ?? privacy(target);
    const writable = canWrite(row);
    const canPoint = writable && scope === "shared";
    const deletedStamp = view.deletedBeforeReply as Stamp | null;
    const deleter = deletedStamp ? whoOf(deletedStamp) : null;
    const canDeleteThread = canWrite(row, "visibility") && checkDeleteThreadRight(row, visibleComments, stay.by, credit.value) === null;
    const provenanceProof = env.proofOf([
      row.$.made, row.$.last,
      ...visibleComments.flatMap(comment => [comment.$.made, comment.$.last]),
    ], row.$.private);
    const provenance = h(ProofMark, { key: "proof", proof: provenanceProof, mode: "line", onInspect: (key: string) => { void stay.call(openIdentity, { source: key }).then(undefined, error => host.report(error)); } });

    if (boxOf !== thread || !env.typing.value) { boxOf = thread; reopens = resolved; }
    const found = passages.forThread(row, canPoint), several = found.length > 1, [only] = found;
    const again = !several && only && !only.lost ? only.onChoose : undefined, pointed = again ? [{ ...only!, onChoose: undefined }] : found;
    const changeStanding = writable && standing !== "resolved-unseen" ? {
      icon: resolved ? "rotate-ccw" : "check",
      label: resolved ? words.reopen : words.resolve,
      onPress: pressStanding(resolved ? reopenThread : resolveThread, row),
    } as const : null;
    const others: Line[] = [];
    if (canPoint && row.on.startsWith("file:") && row.anchors.length < mostPassages) {
      others.push({ id: "add-passage", icon: "text-quote", label: words.another, onPress: () => env.away(() => choose({ on: row.on, thread })) });
    }
    if (again) others.push({ id: "choose-again", icon: "text-select", label: words.choose, onPress: again });
    if (canDeleteThread) others.push({ id: "delete-thread", icon: "trash-2", label: words.deleteThread, section: "danger", onPress: () => removal.remove("thread", row) });
    const backWords = backLabel();
    if (backWords && onBack) others.unshift({ id: "back", icon: "messages-square", label: backWords, onPress: onBack });
    const builtEntries = entriesController.build(row, visibleComments, view.deleted, {
      quotes: passages.quotes.value,
      jump: passages.jump,
      restoreComment: commentRow => removal.restore("comment", commentRow),
    });
    drawnEntries = builtEntries;
    const hold = h(Native, {
      key: "comment-hold",
      mount: (element: HTMLElement, own: import("../../../ui/index.ts").Life) => {
        const parent = element.parentElement, win = element.ownerDocument.defaultView;
        if (!parent || !win) return;
        element.hidden = true;
        parent.classList.add("orbit-comment-drawer");
        own.own(() => parent.classList.remove("orbit-comment-drawer"));
        const openEntry = (entryEl: HTMLElement, event: Event, spot?: { x: number; y: number }) => {
          if (openedMenu?.open) return;
          const actions = drawnEntries.find(one => one.id === entryEl.dataset.entry)?.actions ?? [];
          if (!actions.length) return;
          event.preventDefault();
          event.stopPropagation();
          const lines: Line[] = actions.map(a => ({
            id: a.id, icon: a.icon, label: a.label, onPress: a.onPress,
            ...(a.blocked && { blocked: a.blocked }),
            section: a.section ?? (a.danger ? "danger" as const : "other" as const),
          }));
          openedMenu = menu(lines, { label: words.moreActions })({ at: entryEl, ground: env.ground, life: own, event, ...(spot && { spot }) }) ?? null;
        };
        const entryAt = (target: EventTarget | null) => (target as Element | null)?.closest<HTMLElement>("[data-entry]") ?? null;
        own.on(parent, "contextmenu", event => {
          const entryEl = entryAt(event.target);
          if (!entryEl || (event.target as Element | null)?.closest("button, a, input, textarea")) return;
          const mouse = event as MouseEvent;
          openEntry(entryEl, event, typeof mouse.clientX === "number" ? { x: mouse.clientX, y: mouse.clientY } : undefined);
        }, { capture: true });
        own.on(parent, "keydown", event => {
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          const entryEl = entryAt(event.target);
          if (entryEl) openEntry(entryEl, event);
        });
        own.on(parent, "pointerdown", event => {
          if (event.pointerType !== "touch") return;
          const target = event.target as Element | null, entryEl = entryAt(target);
          if (!entryEl || target?.closest("button, a, input, textarea, [contenteditable='true']")) return;
          const sub = own.child(), { clientX, clientY } = event;
          sub.after(500, () => { sub.end(); openEntry(entryEl, event, { x: clientX, y: clientY }); });
          sub.on(win, "pointermove", next => { if (next.pointerId === event.pointerId && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) > 8) sub.end(); });
          sub.on(win, "blur", () => sub.end());
          for (const type of ["pointerup", "pointercancel", "contextmenu"] as const) sub.on(win, type, () => sub.end(), { capture: true });
        });
      },
    });
    const footer: Child = (changeStanding || others.length > 0) && h(ActionRow, { key: "about", label: words.doable,
      ...(others.length > 0 && { end: h(UnfoldingAction, { key: "thread-more", icon: "ellipsis", words: "icon", toward: "start", label: words.moreActions, onPress: menu(others, { label: words.moreActions }) }) }) },
      changeStanding && h(UnfoldingAction, { key: "resolve", words: "shown", toward: "start", ...changeStanding }));

    return [
      deleter && h(KeptAfterDelete, {
        key: "deleted-before-reply",
        who: deleter.words,
        ...(deletedStamp?.at ? { at: deletedStamp.at } : {}),
        ...(canDeleteThread ? { onDelete: () => removal.remove("thread", row) } : {}),
      }),
      !barrier.value && !writable && (scope === "unknown"
        ? h(AlertBar, { key: "unknown", tone: "warn", text: env.closedReason(row)! })
        : h(AlertBar, {
            key: "changed",
            text: env.closedReason(row)!,
            ...(onStartOtherScope
              ? { exits: [{ label: scope === "private" ? words.startPrivate : words.startShared, onPress: () => env.attempt(async () => onStartOtherScope(page ? await around.fileOf(page.path) : target)) }] }
              : {}),
          })),
      writable && standing === "resolved-unseen" && h(AlertBar, {
        key: "unseen",
        tone: "warn",
        text: words.unseen,
        exits: [{ label: words.resolveAnyway, onPress: pressStanding(resolveThread, row) }],
      }),
      env.trouble(),
      provenance,
      canPoint && offer?.(thread),
      hold,
      h(ThreadPart, {
        key: thread,
        label: env.name.value ? fill(words.thread, { name: env.name.value }) : words.bare,
        passages: pointed,
        ...(several && !pointed.some(one => one.lost || one.says) ? { passageSummary: fill(words.countPassages, { n: pointed.length }) } : {}),
        entries: builtEntries,
        place: thread,
        says: facts(env.place === "item" ? 0 : visibleComments.length, writable && resolved, writable && Boolean(row.$.private), !pointed.length && row.on.startsWith("file:"), stay.workspace.kind === "team" ? onDevice : words),
        ...(at ? { at } : {}),
        ...(footer ? { footer } : {}),
        ...(readOnly() || !writable
          ? {}
          : {
              composer: {
                key: `${thread} ${reopens}`,
                mount: env.writer(
                  asks => replyIn(stay, thread, asks),
                  words.answer,
                  reopens ? words.replyReopen : words.reply,
                  at ? Infinity : NARROW_PX,
                ),
              },
            }),
      }),
    ];
  };

  return { draw, clear };
}
