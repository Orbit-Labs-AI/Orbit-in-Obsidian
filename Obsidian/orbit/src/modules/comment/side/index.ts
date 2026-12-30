import type { AnchorKey } from "../../../contracts/anchor.ts";
import { commentModule, comments, openNew, reopenThread, resolveThread, threads, type CommentKey, type ThreadKey } from "../../../contracts/comment.ts";
import { openItem } from "../../../contracts/detail.ts";
import type { FileKey } from "../../../contracts/document.ts";
import { drafts } from "../../../contracts/editor.ts";
import type { Draw, Key, Rec } from "../../../kernel/index.ts";
import type { OpenNote } from "../../../ui/host.ts";
import {
  AlertBar, asWritten, Button, derived, EmptyState, fill, find, FootLine, h, LoadingState, mount, Page, sentence, state, toast, together,
  type Child, type Live, type PickerOption, type RowStay, type ToolbarAction, type Words,
} from "../../../ui/index.ts";
import { discussionOf, type CommentPlace, type WindowInput } from "../discussion.ts";
import { talks } from "../note/talks.ts";
import { threadProofs } from "../proof.ts";
import { creditsProof, proofOf as proofOfStamps } from "../../../shared/record-credit.ts";
import { listDevices, openIdentity, type RecordProof, type Source } from "../../../contracts/identity.ts";
import { resolveIdentity } from "../rules.ts";
import { both, type Around } from "../thread/ground.ts";
import { words as shared } from "../window/words.ts";
import { filterOf } from "./filter.ts";
import { findThreads, groupsOf, inOrderOfText, talkOf, type Question, type TalkNeed, type TalkOf, type ThreadRow } from "./list.ts";

const { labels } = commentModule;
const words = {
  title: both(commentModule.name), everywhere: ["全部评论", "All comments"], search: both(labels.search), write: shared.placeholder,
  noNote: ["打开一篇笔记，它的讨论会显示在这里", "Open a note, and its threads appear here"], all: ["看全部讨论", "Show all threads"],
  unidentified: both(labels.unidentified), devices: both(labels["show-devices"]),
  confirmFormer: ["先确认你以前的设备，评论就会出现。", "Confirm your former device and they appear."],
  none: both(labels.none), how: both(labels["how-to"]), noneAnywhere: ["还没有评论", "No comments yet"],
  back: shared.back, openItem: ["打开条目", "Open the item"], reply: shared.reply, resolve: shared.resolve, reopen: shared.reopen, inNote: both(labels["show-in-note"]),
  settled: ["讨论已解决", "Thread resolved"], undo: shared.undo, some: ["显示前 {n} 段，共 {all} 段", "The first {n} of {all}"], more: ["再显示一些", "Show more"], again: ["重试", "Try again"],
} as const satisfies Record<string, Words>;

/** At once in the list of all notes and items, and as many more with each press. */
const PAGE = 50;
const NOTE_WAIT_MS = 400;
/** A sidebar that takes more of the window than this covers the note, as on a phone. */
const COVERS = 0.6;

export interface SideNeed {
  readonly around: Around;
  /** The note that the person came from. */
  readonly note: Live<OpenNote | null>;
  noteAt(path: string): Open;
  enter(place: SidePlace): () => void;
  /** Whether the person is in the window in which this stands. */
  isHere(element: Element): boolean;
}
export interface SidePlace extends CommentPlace {
  /** The threads of all notes and items, or those of the open note. */
  list(everywhere: boolean): void;
  /** Whether it can be seen now. */
  readonly seen: Live<boolean>;
}

interface Open { readonly path: string; readonly key: FileKey | null; readonly unidentified: boolean }

export const drawSide = ({ around, note, noteAt, enter, isHere }: SideNeed): Draw => (screen, stay) => {
  const { host, same, about, show: goTo } = around, { el } = screen;
  mount(host, { ...screen, host, close: () => host.clearDrawers?.(el.ownerDocument.defaultView as Window & typeof globalThis) }, stay, surface => {
    const { life, ground } = surface, open = state<Open | null>(null), whole = state(false), most = state(PAGE), waited = state<Open | null>(null), seen = state(false), nothing = state(false);
    surface.title(words.title);

    const intoThread = () => { [...el.querySelectorAll<HTMLElement>("[data-entry]")].at(-1)?.focus({ preventScroll: true }); };
    const desk = discussionOf({ ...around, onEscape: intoThread }, surface, {}, {
      place: "side",
      backLabel: () => words.back,
      onBack: () => { back(); },
    });
    const { env, passages } = desk;
    const filter = filterOf({
      stay, life, look: screen.look, keep: look => { screen.keep?.(look); }, empty: nothing, report: error => host.report(error),
      on: () => { const key = open.peek()?.key; return key ? [key] : null; },
      people: () => {
        const identity = resolveIdentity(around.identity), found = new Map<string, PickerOption>();
        for (const row of stay.all(comments)) {
          const made = row.$.made;
          const by = identity?.byline?.(made);
          const proof = proofOfStamps([made, row.$.last], { workspace: stay.workspace.kind, private: row.$.private, identity });
          if (!creditsProof(proof)) continue;
          if (by?.person && !by.you && !made.by?.agent && !found.has(by.person)) found.set(by.person, { id: by.person, label: env.whoOf(made, [row.$.last], row.$.private).words });
        }
        return [...found.values()];
      },
    });
    const isNote = derived(() => filter.where.value === "note");

    const question = derived((): Question | null => {
      if (!isNote.value) return { filter: filter.asked.value, most: most.value };
      const key = open.value?.key;
      if (!key) return null;
      const asked = filter.asked.value;
      return { filter: { ...asked, on: [key], ...!filter.on.value && { state: "all" } }, most: Number.MAX_SAFE_INTEGER };
    });
    const { found, failed, again } = findThreads(stay, life, question);
    /** An answer about another note is none about this one. */
    const answer = derived(() => { const now = found.value, asked = question.value; return now && asked && now.asked.filter.on?.[0] === asked.filter.on?.[0] ? now : null; });
    life.effect(() => { nothing.value = answer.value?.rows.length === 0; });
    const settled = derived(() => { const key = open.value?.key; return !isNote.value || key === passages.located.value || key === waited.value?.key; });
    const rows = derived(() => answer.value?.rows ?? []);
    life.effect(() => {
      const now = open.value;
      if (now?.key || now?.unidentified) return life.after(NOTE_WAIT_MS, () => { waited.value = now; });
    });
    life.effect(() => { void filter.asked.value; void filter.where.value; most.value = PAGE; });

    /** Where one was in each note: its open thread or the comment that is begun. */
    const left = new Map<Key, WindowInput>();
    const listOf = () => { whole.value = false; desk.show({ on: open.peek()?.key ?? null }); };
    const follow = (next: Open) => {
      const was = open.peek();
      if (was && was.path === next.path && was.key === next.key && was.unidentified === next.unidentified) return;
      open.value = next;
      const { on, shown, writing } = desk;
      if (was && (was.key ? next.key !== null && same(was.key, next.key) : was.path === next.path)) {
        if (next.key && (on.peek() === was.key || on.peek() === null)) on.value = next.key;
        return;
      }
      if (was?.key && on.peek() && same(on.peek()!, was.key)) {
        if (shown.peek() || writing.peek()) left.set(was.key, { on: was.key, thread: shown.peek(), selection: writing.peek() });
        else left.delete(was.key);
      }
      if (filter.where.peek() === "everywhere" || next.key && on.peek() && same(on.peek()!, next.key)) return;
      together(() => { listOf(); const there = next.key && left.get(next.key); if (there) desk.show(there); });
    };
    life.effect(() => { const now = note.value; if (now) follow(noteAt(now.path)); });

    /** Shows the passage beside the thread. The keyboard stays here, and where the note is covered nothing moves below. */
    const bringing = state<ThreadKey | null>(null);
    const beside = () => { const box = el.getBoundingClientRect(); return box.width < el.ownerDocument.defaultView!.innerWidth * COVERS; };
    const placeOf = (thread: ThreadKey, anchors: readonly AnchorKey[]) => anchors.map(anchor => passages.places.value.get(anchor)?.shown).find(shown => shown?.span);
    life.effect(() => {
      const thread = bringing.value, on = desk.on.value;
      if (!thread || !on) return;
      const row = stay.get(threads, thread), anchors = row?.anchors ?? [];
      if (anchors.length && passages.located.value !== on && waited.value?.key !== on) return;
      bringing.value = null;
      const place = placeOf(thread, anchors);
      if (!about(on) || !place && note.peek()?.path === about(on)?.path) return;
      void goTo(on, place?.span ?? null, place?.version, true).catch(error => host.report(error));
    });

    const rowStay: RowStay = { current: null, top: null, focused: false };
    const openThread = (thread: ThreadKey, on: Key, { reply = false, comment = null }: { readonly reply?: boolean; readonly comment?: CommentKey | null } = {}) => {
      desk.show({ on, thread, comment });
      if (on.startsWith("file:") && beside()) bringing.value = thread;
      life.frame(reply ? env.write : intoThread);
    };
    const back = () => { listOf(); rowStay.focused = true; bringing.value = null; };
    const settle = (row: ThreadRow) => env.attempt(async () => {
      const { thread, revision } = row;
      if (row.state === "resolved") { await stay.call(reopenThread, { thread }, { expect: revision }); return; }
      await stay.call(resolveThread, { thread }, { expect: revision });
      toast(ground, { key: `comment-resolved:${thread}`, text: words.settled, action: { label: words.undo, onPress: () => stay.call(reopenThread, { thread }) } });
    });
    const source = (on: Key, thread: ThreadKey | null) => env.away(async () => {
      if (on.startsWith("file:")) { const place = thread && placeOf(thread, stay.get(threads, thread)?.anchors ?? []); await goTo(on, place ? place.span : null, place ? place.version : null); return; }
      const first = thread && desk.viewOf(thread).visible[0]?.comment;
      await stay.call(openItem, { item: on, ...first && { at: `comments/${first}` } });
    });

    const actions = (row: ThreadRow): readonly ToolbarAction[] => [
      { id: "reply", icon: "reply", label: words.reply, onPress: () => openThread(row.thread, row.on, { reply: true }) },
      { id: "resolve", icon: row.state === "resolved" ? "rotate-ccw" : "check", label: row.state === "resolved" ? words.reopen : words.resolve, onPress: () => settle(row) },
    ];
    const replies = surface.live<Rec<typeof drafts>>(drafts, { where: (row: Rec<typeof drafts>) => row.module === "comment" && row.parts[2] === "reply" && row.parts[1] === stay.me && row.preview.trim() !== "" });
    const drafted = derived(() => new Set(replies.value.map(({ parts }) => parts[3] as ThreadKey)));
    const alone: TalkNeed["alone"] = by => stay.workspace.kind === "solo" && by.person === stay.me && !by.agent;
    const shown = derived(() => {
      const list = rows.value, source = resolveIdentity(around.identity);
      const proofs = threadProofs<ThreadKey>(
        list.map(row => ({ thread: row.thread, row: stay.get(threads, row.thread) })),
        [...stay.all(comments)],
        { workspace: stay.workspace.kind, identity: source },
      );
      const need = { places: passages.places.value, drafted: drafted.value, alone, previewOf: env.previewOf, proofOf: (row: ThreadRow): RecordProof => proofs.get(row.thread)! };
      return inOrderOfText(list, need.places).map(row => talkOf(row, need));
    });
    const common = { onOpen: ({ row }: TalkOf) => openThread(row.thread, row.on), actions: ({ row }: TalkOf) => actions(row) }, group = ({ row }: TalkOf) => row.on;
    const isResolved = ({ row }: TalkOf) => row.state === "resolved";

    life.on(el, "keydown", event => {
      const at = event.target as HTMLElement;
      if (event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || at.closest("input, textarea, [contenteditable='true']")) return;
      const take = () => { event.preventDefault(); event.stopPropagation(); }, thread = desk.shown.peek();
      if (thread || desk.writing.peek()) { if (event.key === "Escape") { take(); back(); } return; }
      if (event.key === "/") { take(); find(el); return; }
      const id = at.closest<HTMLElement>("[data-id]")?.dataset["id"], row = answer.peek()?.rows.find(one => one.thread === id), key = event.key.toLowerCase();
      if (!row) return;
      if (key === "r") { take(); openThread(row.thread, row.on, { reply: true }); }
      else if (key === "e") { take(); void settle(row); }
    });

    life.seen(el, now => { seen.value = now; });
    life.own(enter({
      seen,
      list(everywhere) { filter.where.value = everywhere ? "everywhere" : "note"; listOf(); },
      show(wanted) {
        if (!seen.peek() || !isHere(el)) return false;
        const { thread = null, comment = null } = wanted, on = wanted.on ?? (thread && stay.get(threads, thread)?.on) ?? null, key = open.peek()?.key;
        if (!thread && !(on && key && same(on, key))) return false;
        if (thread) {
          if (on && !wanted.selection) openThread(thread, on, { comment }); else desk.show({ ...wanted, on });
          return true;
        }
        together(() => { filter.where.value = "note"; desk.show({ ...wanted, on }); whole.value = !wanted.selection; });
        life.frame(env.write);
        return true;
      },
    }));

    const former = state<Source | undefined>(undefined);
    life.effect(() => {
      former.value = undefined;
      if (!isNote.value || !open.value?.unidentified || stay.workspace.kind !== "team" || !resolveIdentity(around.identity)) return;
      if (!stay.may(listDevices).yes || !stay.may(openIdentity).yes) return;
      return stay.answer(listDevices, {}, devices => {
        former.value = devices.find(row => row.former && row.is === "waiting")?.source;
      }, error => { former.value = undefined; host.report(error); });
    });
    const start = () => env.attempt(() => stay.call(openNew, {}));
    const nameOfNote = () => { const now = open.value; return (now?.key && about(now.key)?.name) ?? now?.path.split("/").at(-1)?.replace(/\.md$/, "") ?? ""; };
    const trouble = () => [
      !desk.shown.value && !desk.writing.value && env.trouble(),
      !!failed.value && h(AlertBar, { key: "failed", tone: "crit", text: fill(shared.failed, { reason: String(failed.value) }), exits: [{ label: words.again, onPress: again }] }),
    ];

    const threadPage = (inside: Child): Child => {
      const on = desk.on.value, thread = desk.shown.value, name = env.name.value, here = open.value?.key, away = on && !(here && same(on, here));
      return h(Page, {
        key: "thread", title: name ? asWritten(name) : words.title, news: trouble(),
        ...away && name && { act: { label: on.startsWith("file:") ? words.inNote : words.openItem, icon: "arrow-up-right", tone: "quiet", onPress: () => source(on, thread) } },
      }, env.barrier.value && h(AlertBar, { key: "read-only", tone: "warn", text: both(env.barrier.value) }), inside);
    };
    const notePage = (): Child => {
      const now = open.value, key = now?.key ?? null;
      if (!now) return h(EmptyState, { key: "no-note", reason: words.noNote, icon: "messages-square", exits: [{ label: words.all, onPress: () => { filter.where.value = "everywhere"; } }] });
      if (now.unidentified) {
        const source = former.value;
        if (source || waited.value === now) return h(EmptyState, {
          key: "unidentified", reason: words.unidentified,
          ...source && { detail: words.confirmFormer, primary: { label: words.devices, onPress: () => env.attempt(() => stay.call(openIdentity, { source })) } },
        });
      }
      if (now.unidentified || key && (!answer.value || !settled.value)) return failed.value ? null : h(LoadingState, { key: "loading", shape: "rows", count: 3 });
      const writing = key && (whole.value || desk.note.drafted(key)) && desk.note.writer(key);
      if (filter.on.value) return [writing, shown.value.length ? talks({ id: "found", label: words.title, rows: shown.value, stay: rowStay, ...common }) : filter.nothing()];
      const live = shown.value.filter(one => !isResolved(one)), resolved = shown.value.filter(isResolved);
      const views = key && desk.note.views(key,
        { count: live.length, draw: () => talks({ id: "open", label: shared.open, rows: live, stay: rowStay, ...common }) },
        { count: resolved.length, draw: () => talks({ id: "resolved", label: shared.resolved, rows: resolved, ...common }) });
      return [
        writing,
        !rows.value.length && !writing && h(EmptyState, { key: "none", density: views ? "inline" : "page", reason: words.none, detail: words.how, icon: "message-square", primary: { label: words.write, onPress: start } }),
        views,
      ];
    };
    const everywhere = (): Child => {
      if (!answer.value) return failed.value ? null : h(LoadingState, { key: "loading", shape: "rows", count: 6 });
      return shown.value.length ? talks({ id: "everywhere", label: words.everywhere, rows: shown.value, stay: rowStay, groups: groupsOf(rows.value), group, ...common })
        : filter.on.value ? filter.nothing() : h(EmptyState, { key: "none", reason: words.noneAnywhere, icon: "message-square" });
    };

    return () => {
      const inside = desk.page();
      if (inside) return threadPage(inside);
      const all = !isNote.value, here = answer.value, some = all || !open.value?.unidentified && (filter.on.value || rows.value.length > 0);
      const narrowed = some && filter.narrowed();
      return h(Page, {
        key: "list", title: all ? words.everywhere : open.value ? asWritten(nameOfNote()) : words.title, news: trouble(),
        ...some && { find: { label: words.search, value: filter.typed }, more: filter.lines }, ...(open.value || all) && { views: filter.views },
        ...!all && open.value && some && { act: { label: words.write, icon: "message-square-plus", onPress: start } },
        ...narrowed && { counts: narrowed },
        ...all && here && rows.value.length < here.all && { foot: h(FootLine, {}, [sentence(fill(words.some, { n: rows.value.length, all: here.all }), {}), h(Button, { label: words.more, onPress: () => { most.value += PAGE; } })]) },
      }, all ? everywhere() : notePage());
    };
  });
};
