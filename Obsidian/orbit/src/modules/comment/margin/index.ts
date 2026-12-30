import {
  collapseMargin, commentModule, comments, marginWidth, openList, openNew, showInMargin, showResolved, threads,
  type Comment, type NotePassage, type ThreadKey,
} from "../../../contracts/comment.ts";
import type { RecordProof } from "../../../contracts/identity.ts";
import type { FileKey } from "../../../contracts/document.ts";
import { drafts } from "../../../contracts/editor.ts";
import { updateSettings, type Key, type Rec, type Setting, type Stay } from "../../../kernel/index.ts";
import {
  AlertBar, derived, h, mount, Native, state, together,
  type Child, type Live, type MarginCard, type MarginOwner, type NoteMargin, type Screens, type Words,
} from "../../../ui/index.ts";
import { attachProof, threadProofs } from "../proof.ts";
import { isCreditedTo } from "../../../shared/record-credit.ts";
import { discussionOf, type CommentPlace, type WindowInput } from "../discussion.ts";
import { resolveIdentity } from "../rules.ts";
import { talks } from "../note/talks.ts";
import { findThreads, talkOf, type Question, type TalkOf } from "../side/list.ts";
import { both, previewFor, type Around, type CommentEnv } from "../thread/ground.ts";
import { cardOf, draftCard, NEW, reactionsByThread } from "./cards.ts";
import { marginHead } from "./head.ts";

const words = {
  lost: both(commentModule.labels.lost),
} as const satisfies Record<string, Words>;

/** So long nobody has used the margin before it collapses again. */
const FOLD_MS = 1200;

export interface MarginNeed {
  readonly ui: Screens;
  readonly stay: Stay;
  around(host: Screens["host"]): Around;
  /** The lasting key of the note at this path; nothing while nobody has needed one. */
  keyOf(path: string): FileKey | undefined;
  watch(file: FileKey, show: (all: readonly NotePassage[]) => void): () => void;
  /** The list of threads stands beside the notes and can be seen. */
  readonly listed: Live<boolean>;
  enter(place: CommentPlace): () => void;
  open(wanted: WindowInput): Promise<unknown>;
}

/** The threads of the open notes, each beside its words. */
export class Margins {
  readonly #need: MarginNeed;
  readonly #open = new Set<{ readonly path: Live<string>; toggle(): boolean }>();
  constructor(need: MarginNeed) { this.#need = need; }

  /** Expands or collapses the margin of this note; false where it has none. */
  toggle(path: string) { return [...this.#open].filter(one => one.path.peek() === path).map(one => one.toggle()).some(Boolean); }

  readonly setup = (margin: NoteMargin): MarginOwner => {
    const { ui, stay, keyOf, watch, listed, enter, open: openElsewhere } = this.#need;
    const { life, path, room, ground, inUse, rests } = margin;
    const around = this.#need.around(ground.host);
    /** What the person wants in this pane; "peek" opened by pointer rest and folds back on its own, true/false chosen by hand, null default. */
    const wants = state<boolean | "peek" | null>(null), card = state<ThreadKey | typeof NEW | null>(null), begun = state<WindowInput | null>(null);
    const option = <T>(of: Setting<T>, onChanged?: () => void) => {
      const now = state(stay.setting(of));
      life.own(stay.settings([of as Setting], () => {
        const next = stay.setting(of);
        if (now.peek() !== next) { now.value = next; onChanged?.(); }
      }));
      return now;
    };
    const shows = option(showInMargin, () => { wants.value = null; });
    const collapses = option(collapseMargin, () => { wants.value = null; });
    const width = option(marginWidth), resolvedToo = option(showResolved);
    const key = derived(() => keyOf(path.value) ?? null), found = state<readonly NotePassage[]>([]), noteComments = state<readonly Comment[]>([]);
    const visible = derived(() => key.value !== null && (shows.value || wants.value === true || wants.value === "peek"));
    const collapsed = derived(() => listed.value || room.value === "none" || (wants.value === null ? room.value === "moves" && collapses.value : wants.value === false));
    const question = derived((): Question | null => visible.value ? { filter: { on: [key.value!], state: resolvedToo.value ? "all" : "open" }, most: Number.MAX_SAFE_INTEGER } : null);
    const answer = findThreads(stay, life, question).found;

    life.effect(() => { const file = visible.value ? key.value : null; found.value = []; return file ? watch(file, all => { found.value = all; }) : undefined; });
    life.effect(() => { void path.value; together(() => { wants.value = null; card.value = null; begun.value = null; }); });

    const written = state<ReadonlySet<ThreadKey>>(new Set());
    const hasNewDraft = state(false);
    life.own(stay.live(drafts, { where: (row: Rec<typeof drafts>) => row.module === "comment" && row.parts[1] === stay.me && row.preview.trim() !== "" }, rows => {
      written.value = new Set(rows.filter(row => row.parts[2] === "reply").map(row => row.parts[3] as ThreadKey));
      const file = key.peek();
      hasNewDraft.value = Boolean(file && rows.some(row => row.parts[2] === "new" && row.parts[3] === file));
    }));

    const places = derived(() => new Map(found.value.map(one => [one.anchor as string, one])));
    const solo = stay.workspace.kind === "solo";
    const alone = (by: { readonly person: string | null; readonly agent: string | null }) => solo && by.person === stay.me && !by.agent;
    const previewOf = previewFor(around);
    const rows = derived(() => {
      const now = answer.value;
      return now && now.asked.filter.on?.[0] === key.value
        ? now.rows.map(row => talkOf(row, { places: places.value, drafted: written.value, alone, previewOf }))
        : [];
    });
    const threadIds = derived(() => new Set(rows.value.map(row => row.thread)));
    life.effect(() => {
      const mine = threadIds.value;
      if (!mine.size) { noteComments.value = []; return; }
      return stay.live(comments, { where: (row: Comment) => row.thread !== null && mine.has(row.thread) }, list => { noteComments.value = list; });
    });
    const proofSource = () => resolveIdentity(around.identity);
    const proofContext = (privateRow?: boolean) => ({ workspace: stay.workspace.kind, private: privateRow, identity: proofSource() });
    const provenReaction = (row: Comment, person: string): boolean => {
      const stamp = stay.wrote(comments, row.comment, "reactions", person);
      return Boolean(stamp && isCreditedTo(stamp, { person }, proofContext(row.$.private)));
    };
    const reactions = derived(() => reactionsByThread(noteComments.value, stay.me, provenReaction));

    const spotOf = ({ row }: TalkOf) => { const all = row.passages.flatMap(({ anchor }) => places.value.get(anchor)?.shown.span?.from ?? []); return all.length ? Math.min(...all) : null; };
    const isLost = (talk: TalkOf) => talk.row.passages.length > 0 && spotOf(talk) === null;
    const isLooking = ({ row }: TalkOf) => row.passages.some(({ anchor }) => { const now = places.value.get(anchor)?.shown; return !now || now.standing.is === "looking"; });
    const writingNow = () => {
      const open = card.peek();
      return begun.peek() !== null || open === NEW || (open !== null && written.peek().has(open));
    };

    const shut = () => { together(() => { card.value = null; begun.value = null; }); };
    /** The new comment that the command asked for: its box takes the keyboard as it opens. */
    let asked: WindowInput | null = null;
    /** The environment of the new comment that stands open; the command puts the keyboard into its box. */
    let standing: CommentEnv | null = null;
    /** The whole thread, or the box of a new comment, drawn as in the dialog. */
    const whole = (input: WindowInput) => h(Native, { key: input.thread ?? NEW, mount: (el, own) => {
      const run = ui.stay(own.signal);
      mount(ground.host, { el, input, signal: own.signal, title() {}, close: shut, pressed: ui.pressed, host: ground.host }, run, surface => {
        const desk = discussionOf(around, surface, input, { place: "margin", backLabel: () => null, onBack: shut });
        if (!input.thread) { standing = desk.env; surface.life.own(() => { if (standing === desk.env) standing = null; }); }
        if (input === asked) { asked = null; surface.life.frame(desk.env.write); }
        surface.life.effect(() => { const now = desk.shown.value; if (now && card.peek() === NEW) together(() => { card.value = now; begun.value = null; }); });
        return () => [
          desk.env.barrier.value && h(AlertBar, { key: "read-only", tone: "warn", text: both(desk.env.barrier.value) }),
          desk.page() ?? (desk.on.value && desk.note.writer(desk.on.value)),
        ];
      });
    } });

    const beginsAt = state<number | null>(null);
    const cards = derived((): readonly MarginCard[] => {
      const next = begun.value, reacted = reactions.value;
      const located = rows.value.filter(talk => !isLost(talk));
      const proofs = threadProofs<ThreadKey>(
        located.map(talk => ({ thread: talk.thread, row: stay.get(threads, talk.thread) })),
        noteComments.value,
        { workspace: stay.workspace.kind, identity: proofSource() },
      );
      const drawn = located
        .map(talk => cardOf({ ...talk, proof: proofs.get(talk.thread)! }, talk.row.passages.length ? spotOf(talk) : null, reacted.get(talk.thread), { solo, alone, draw: whole, now: ground.clock.now() }))
        .sort((a, b) => (a.at ?? -1) - (b.at ?? -1));
      return [
        ...next ? [draftCard(beginsAt.value, next, whole)] : [],
        ...drawn,
      ];
    });
    const openCount = derived(() => rows.value.filter(({ row }) => row.state !== "resolved").length);
    const lost = derived(() => {
      const missing = rows.value.filter(talk => isLost(talk) && !isLooking(talk));
      const proofs = threadProofs<ThreadKey>(
        missing.map(talk => ({ thread: talk.thread, row: stay.get(threads, talk.thread) })),
        noteComments.value,
        { workspace: stay.workspace.kind, identity: proofSource() },
      );
      return attachProof(missing, (thread: ThreadKey) => proofs.get(thread)!);
    });
    const toggleResolved = () => stay.call(updateSettings, { set: { [showResolved.id]: !resolvedToo.peek() }, for: "device" });
    const head = (): Child => marginHead({
      openCount: openCount.value,
      lostCount: lost.value.length,
      resolvedToo: resolvedToo.value,
      extraLines: () => ui.lines("comment.margin", { note: path.value }),
      onToggleResolved: toggleResolved,
      onJumpLost: () => margin.scrollTo("foot:"),
      onWrite: () => stay.call(openNew, {}),
      onEverywhere: () => stay.call(openList, { all: true }),
      onCollapse: () => { if (!writingNow()) wants.value = false; },
    });
    const foot = () => talks({ id: "margin-lost", label: words.lost, rows: lost.value, onOpen: ({ thread, row }) => openElsewhere({ on: row.on, thread }) });

    /** Nothing collapses over a card that is open, a draft, a menu, a field or somebody's words. */
    life.effect(() => {
      if (wants.value !== "peek" || !collapses.value || room.value !== "moves" || inUse.value || card.value !== null || writingNow() || hasNewDraft.value) return;
      return life.after(FOLD_MS, () => { if (wants.peek() === "peek" && !inUse.peek() && card.peek() === null && !writingNow()) wants.value = null; });
    });
    /** Pointer rest near the edge opens the collapsed margin when auto-collapse is on (comment.margin-fold). */
    life.effect(() => { if (rests.value && collapsed.value && !listed.value && room.value === "moves" && collapses.value) wants.value = "peek"; });

    const isHere = () => ground.win.peek() === ui.here.win.peek();
    life.own(enter({ show(wanted) {
      const file = key.peek(), { thread = null } = wanted, on = wanted.on ?? (thread && stay.get(threads, thread)?.on) ?? null;
      if (!file || !on || around.about(on)?.path !== path.peek() || !isHere() || wanted.missingComment || listed.peek()) return false;
      const nowRoom = margin.roomNow(width.peek());
      if (nowRoom === "none") return false;
      const canShow = shows.peek() || wants.peek() === true || wants.peek() === "peek";
      if (!canShow) return false;
      const isCollapsed = wants.peek() === null ? nowRoom === "moves" && collapses.peek() : wants.peek() === false;
      if (isCollapsed && thread !== null) return false;
      if (thread && !rows.peek().some(talk => talk.thread === thread && !isLost(talk))) return false;
      together(() => {
        if (!thread && isCollapsed) wants.value = true;
        begun.value = thread ? null : wanted;
        beginsAt.value = (wanted.selection && around.picks.get(wanted.selection)?.reads[0]?.span?.from) ?? ui.notes.picked()?.spans[0]?.from ?? null;
        card.value = thread ?? NEW;
      });
      if (thread !== null) asked = null;
      else if (standing) life.frame(() => standing?.write());
      else asked = wanted;
      if (thread) margin.scrollTo(thread);
      return true;
    } }));

    const one = {
      path,
      toggle() {
        if (key.peek() === null) return false;
        const nowRoom = margin.roomNow(width.peek());
        if (nowRoom === "none") return false;
        const willExpand = !visible.peek() || collapsed.peek();
        if (!willExpand && writingNow()) return true;
        wants.value = willExpand;
        return true;
      },
    };
    this.#open.add(one);
    life.own(() => { this.#open.delete(one); });

    return {
      content: derived(() => visible.value && (cards.value.length || lost.value.length)
        ? { cards: cards.value, head, ...lost.value.length && { foot }, open: card.value, width: width.value, collapsed: collapsed.value }
        : null),
      onOpen(id, from) {
        if (id === null) {
          const fresh = card.peek() === NEW;
          if (fresh && (from.event as Partial<KeyboardEvent>).key !== "Escape") return;
          shut();
          if (fresh) margin.focus();
          return;
        }
        const talk = rows.peek().find(one => one.thread === id);
        if (!talk) return;
        if (!collapsed.peek() || room.peek() === "moves" && !listed.peek()) {
          together(() => { if (collapsed.peek()) wants.value = true; begun.value = null; card.value = talk.thread; });
          return;
        }
        void openElsewhere({ on: talk.row.on as Key, thread: talk.thread });
      },
      onWidth: to => { width.value = to; void stay.call(updateSettings, { set: { [marginWidth.id]: to }, for: "device" }); },
    };
  };
}
