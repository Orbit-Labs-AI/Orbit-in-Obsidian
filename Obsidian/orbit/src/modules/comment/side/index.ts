import type { AnchorKey } from "../../../contracts/anchor.ts";
import { commentModule, comments, openNew, reopenThread, resolveThread, threads, type CommentKey, type ThreadKey } from "../../../contracts/comment.ts";
import { openItem } from "../../../contracts/detail.ts";
import type { FileKey } from "../../../contracts/document.ts";
import { drafts } from "../../../contracts/editor.ts";
import type { Draw, Key, Name, Rec } from "../../../kernel/index.ts";
import type { OpenNote } from "../../../ui/host.ts";
import {
  AlertBar, asWritten, Button, counted, derived, EmptyState, fill, find, FootLine, h, LoadingState, mount, Page, sentence, state, toast, together,
  type Child, type Live, type PickerOption, type RowStay, type ToolbarAction, type Words,
} from "../../../ui/index.ts";
import { discussionOf, type WindowInput } from "../discussion.ts";
import type { CommentPlace } from "../places.ts";
import { resolveIdentity } from "../rules.ts";
import { both, type Around } from "../thread/ground.ts";
import { words as shared } from "../window/words.ts";
import { filterOf, wordsOfFilter } from "./filter.ts";
import { findThreads, inOrderOfText, threadList, type Question, type ThreadRow } from "./list.ts";

const { labels } = commentModule;
const words = {
  title: both(commentModule.name), everywhere: ["全部评论", "All comments"], search: both(labels.search), write: shared.placeholder,
  noNote: ["打开一篇笔记，它的讨论会显示在这里", "Open a note, and its threads appear here"], all: ["看全部讨论", "Show all threads"],
  none: both(labels.none), how: both(labels["how-to"]), noneAnywhere: ["还没有评论", "No comments yet"], noneOpen: both(labels["none-open"]),
  resolved: shared.resolved, back: shared.taskBack, reply: shared.reply, resolve: shared.resolve, reopen: shared.reopen, inNote: both(labels["show-in-note"]),
  settled: ["讨论已解决", "Thread resolved"], undo: shared.undo, some: ["显示前 {n} 段，共 {all} 段", "The first {n} of {all}"], more: ["再显示一些", "Show more"], again: ["重试", "Try again"],
} as const satisfies Record<string, Words>;

/** At once in the list of all notes and items, and as many more with each press. */
const PAGE = 50;
/** Longer than this nobody waits for the places of the passages, and the threads stand in the order in which they began. */
const PLACES_MS = 400;
/** A sidebar that takes more of the window than this covers the note, as on a phone. */
const COVERS = 0.6;

export interface SideNeed {
  readonly around: Around;
  /** The note that the person came from. */
  readonly note: Live<OpenNote | null>;
  /** Its lasting key; nothing while nobody has needed one. */
  keyOf(path: string): FileKey | undefined;
  enter(place: SidePlace): () => void;
  /** Whether the person is in the window in which this stands. */
  isHere(element: Element): boolean;
}
export interface SidePlace extends CommentPlace {
  /** The threads of all notes and items, or those of the open note. */
  list(everywhere: boolean): void;
}

interface Open { readonly path: string; readonly key: FileKey | null }

export const drawSide = ({ around, note, keyOf, enter, isHere }: SideNeed): Draw => (screen, stay) => {
  const { host, same, about, show: goTo } = around, { el } = screen;
  mount(host, { ...screen, host, close: () => host.clearDrawers?.(el.ownerDocument.defaultView as Window & typeof globalThis) }, stay, surface => {
    const { life, ground } = surface, open = state<Open | null>(null), whole = state(false), most = state(PAGE), waited = state<Key | null>(null), seen = state(false), nothing = state(false);
    surface.title(words.title);

    const intoThread = () => { [...el.querySelectorAll<HTMLElement>("[data-entry]")].at(-1)?.focus({ preventScroll: true }); };
    const desk = discussionOf({ ...around, onEscape: intoThread }, surface, { embedded: true }, {
      backLabel: () => words.back,
      onBack: () => { back(); },
    });
    const { env, passages } = desk;
    const filter = filterOf({
      stay, life, look: screen.look, keep: look => { screen.keep?.(look); }, empty: nothing, report: error => host.report(error),
      on: () => { const key = open.peek()?.key; return key ? [key] : null; },
      people: () => {
        const identity = resolveIdentity(around.identity), found = new Map<string, PickerOption>();
        for (const { $: { made } } of stay.all(comments)) {
          const by = identity?.byline?.(made);
          if (by?.person && !by.you && !made.by?.agent && !found.has(by.person)) found.set(by.person, { id: by.person, label: env.whoOf(made).words });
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
    const settled = derived(() => { const key = open.value?.key; return !isNote.value || key === passages.located.value || key === waited.value; });
    const rows = derived(() => { const now = answer.value; return !now ? [] : isNote.value ? inOrderOfText(now.rows, passages.places.value) : now.rows; });
    life.effect(() => { const key = open.value?.key ?? null; return key === null ? undefined : life.after(PLACES_MS, () => { waited.value = key; }); });
    life.effect(() => { void filter.asked.value; void filter.where.value; most.value = PAGE; });

    /** Where one was in each note: its open thread or the comment that is begun. */
    const left = new Map<Key, WindowInput>();
    const listOf = () => { whole.value = false; desk.show({ on: open.peek()?.key ?? null }); };
    const follow = (next: Open) => {
      const was = open.peek();
      if (was && was.path === next.path && was.key === next.key) return;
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
    life.effect(() => { const now = note.value; if (now) follow({ path: now.path, key: keyOf(now.path) ?? null }); });

    /** Shows the passage beside the thread. The keyboard stays here, and where the note is covered nothing moves below. */
    const bringing = state<ThreadKey | null>(null);
    const beside = () => { const box = el.getBoundingClientRect(); return box.width < el.ownerDocument.defaultView!.innerWidth * COVERS; };
    const placeOf = (thread: ThreadKey, anchors: readonly AnchorKey[]) => anchors.map(anchor => passages.places.value.get(anchor)?.shown).find(shown => shown?.span);
    life.effect(() => {
      const thread = bringing.value, on = desk.on.value;
      if (!thread || !on) return;
      const row = stay.get(threads, thread), anchors = row?.anchors ?? [];
      if (anchors.length && passages.located.value !== on && waited.value !== on) return;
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
    const nameOf = ({ last }: ThreadRow) => { const by = last?.by; return !by || stay.workspace.kind === "solo" && by.person === stay.me && !by.agent ? null : by.name; };
    const listed = (place: string, grouped: boolean) => threadList({ label: words.title, place: `comment.${place}`, stay: rowStay, grouped, places: passages.places, drafted, nameOf, previewOf: env.previewOf, actions, onOpen: row => openThread(row.thread, row.on) });
    const ofNote = listed("note", false), ofResolved = listed("resolved", false), ofAll = listed("everywhere", true);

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

    const start = () => env.attempt(() => stay.call(openNew, {}));
    const nameOfNote = () => { const now = open.value; return (now?.key && about(now.key)?.name) ?? now?.path.split("/").at(-1)?.replace(/\.md$/, "") ?? ""; };
    const count = (n: number): Words => n ? counted(n, "段未解决的讨论", "open thread", "open threads") : words.noneOpen;
    const trouble = () => [
      env.trouble(),
      !!failed.value && h(AlertBar, { key: "failed", tone: "crit", text: fill(shared.failed, { reason: String(failed.value) }), exits: [{ label: words.again, onPress: again }] }),
    ];

    const threadPage = (inside: Child): Child => {
      const on = desk.on.value, thread = desk.shown.value, name = env.name.value;
      return h(Page, {
        key: "thread", title: name ? asWritten(name) : words.title,
        ...on && name && { heading: h(Button, { label: asWritten(name), onPress: () => source(on, thread) }) },
      }, env.barrier.value && h(AlertBar, { key: "read-only", tone: "warn", text: both(env.barrier.value as Name) }), inside);
    };
    const notePage = (): Child => {
      const now = open.value, key = now?.key ?? null, here = answer.value;
      if (!now) return h(EmptyState, { key: "no-note", reason: words.noNote, icon: "messages-square", exits: [{ label: words.all, onPress: () => { filter.where.value = "everywhere"; } }] });
      const writing = key && (whole.value || desk.note.drafted(key)) && desk.note.writer(key), extras = () => [key && desk.note.deleted(key)];
      if (key && (!here || !settled.value)) return failed.value ? null : h(LoadingState, { key: "loading", shape: "rows", count: 3 });
      if (filter.on.value) return [writing, rows.value.length ? ofNote(rows.value) : filter.nothing()];
      const live = rows.value.filter(row => row.state !== "resolved"), resolved = rows.value.filter(row => row.state === "resolved"), unsent = key && desk.note.unsent(key);
      if (!rows.value.length && !writing && !unsent) return [h(EmptyState, { key: "none", reason: words.none, detail: words.how, icon: "message-square", primary: { label: words.write, onPress: start } }), extras()];
      return [writing, unsent, live.length > 0 && ofNote(live), desk.note.fold("resolved", words.resolved, resolved.length, false, () => ofResolved(resolved)), extras()];
    };
    const everywhere = (): Child => {
      const here = answer.value;
      if (!here) return failed.value ? null : h(LoadingState, { key: "loading", shape: "rows", count: 6 });
      return rows.value.length ? ofAll(rows.value) : filter.on.value ? filter.nothing() : h(EmptyState, { key: "none", reason: words.noneAnywhere, icon: "message-square" });
    };

    return () => {
      const inside = desk.page();
      if (inside) return threadPage(inside);
      const all = !isNote.value, here = answer.value, some = all || filter.on.value || rows.value.length > 0, chips = filter.chips();
      const foot = all && here && rows.value.length < here.all;
      return h(Page, {
        key: "list", title: all ? words.everywhere : open.value ? asWritten(nameOfNote()) : words.title,
        ...here && some && (rows.value.length > 0 || !filter.on.value) && { says: sentence(filter.on.value ? counted(here.all, "段讨论", "thread", "threads") : count(all ? here.all : rows.value.filter(row => row.state !== "resolved").length), {}) },
        ...some && { find: { label: words.search, value: filter.typed } },
        tools: [
          some && h(Button, { key: "filter", label: wordsOfFilter, icon: "list-filter", onPress: filter.open }),
          !all && open.value && some && h(Button, { key: "write", label: words.write, icon: "message-square-plus", onPress: start }),
        ],
        controls: chips.length ? [chips] : [],
        ...foot && { foot: h(FootLine, {}, [sentence(fill(words.some, { n: rows.value.length, all: here.all }), {}), h(Button, { label: words.more, onPress: () => { most.value += PAGE; } })]) },
      }, trouble(), all ? everywhere() : notePage());
    };
  });
};
