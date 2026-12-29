import { resolveThread, type Comment, type SelectionKey, type Thread, type ThreadKey } from "../../../contracts/comment.ts";
import type { SelectionRow } from "../selections.ts";
import type { drafts } from "../../../contracts/editor.ts";
import type { Key, Rec } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Disclosure, fill, h, ItemLink, Native, UnfoldingAction,
  type Child, type Fold, type Live, type Words,
} from "../../../ui/index.ts";
import { mayResolveAll } from "../items.ts";
import { standingOf } from "../rules.ts";
import { writeKey, type CommentEnv } from "../thread/ground.ts";
import type { ThreadProjection, ThreadRemoval } from "../thread/remove.ts";
import { firstWords } from "../window/preview.ts";
import { draftedOn, startOn, unsentOn } from "../window/sending.ts";
import { onDevice, words } from "../window/words.ts";
import { talks, type Talk } from "./talks.ts";

export interface NoteViewOptions {
  readonly env: CommentEnv;
  readonly all: Live<readonly Thread[]>;
  readonly saved: Live<readonly Rec<typeof drafts>[]>;
  readonly picked: Live<readonly SelectionRow[]>;
  readonly selected: { value: boolean; peek(): boolean };
  readonly removal: ThreadRemoval;
  viewOf(id: ThreadKey): ThreadProjection;
  /** The first of the words it points at; nothing where it is about the whole. */
  quoteOf(row: Thread): string | null;
  onOpenThread(thread: ThreadKey): void;
  onOpenDraft(selection: SelectionKey): void;
}

/** What stands about a whole note or item: the box for a new comment, its threads, and in one line each what isn't sent yet, what is resolved and what was deleted. */
export interface NoteDrawer {
  page(requested: Key): Child;
  /** The box for a comment on all of it, or why none can be written. */
  writer(requested: Key): Child;
  /** Words for that box that were written and not sent. */
  drafted(requested: Key): boolean;
  /** The lines below the open threads; whoever has a list of the resolved ones of his own gives them. */
  rest(requested: Key, resolved?: { readonly count: number; draw(): Child }): Child;
}

export function createNoteDrawer(options: NoteViewOptions): NoteDrawer {
  const { env, all, saved, picked, selected, removal, viewOf, quoteOf, onOpenThread, onOpenDraft } = options;
  const { around, stay, host, barrier, canWrite, canRestore, readOnly, previewOf, say } = env;
  const { about, same, privacy } = around, { whoOf } = env;
  const fold = (id: string, label: Words, count: number, waits: boolean, draw: () => Child): readonly Fold[] =>
    count > 0 ? [{ id, waits, says: fill(words.counted, { name: label, n: count }), draw }] : [];

  const trashRow = (key: string, titleText: string, onOpen: () => void, onRestore?: () => void): Child =>
    h(
      ActionRow,
      {
        key,
        label: words.deletedSection,
        ...(onRestore ? { end: h(UnfoldingAction, { icon: "rotate-ccw", words: "shown", label: words.restore, onPress: onRestore }) } : {}),
      },
      h(ItemLink, { title: titleText, to: "message", hang: true, onOpen }),
    );

  const unsent = (aboutKey: Key) => {
    void saved.value;
    void picked.value;
    const kept = unsentOn(stay, env.around.picks, aboutKey, same);
    return fold("unsent", words.unsent, kept.length, true, () =>
      kept.map(({ selection, preview }) =>
        h(ItemLink, {
          key: selection,
          title: firstWords(preview, { picture: say(words.picture), formula: say(words.formula) }),
          to: "message",
          hang: true,
          onOpen: () => onOpenDraft(selection),
        }),
      ),
    );
  };
  const drafted = (requested: Key): boolean => {
    const aboutKey = writeKey(about, requested);
    return saved.value.some(({ parts: [, person, kind, id], preview }) =>
      person === stay.me && kind === "on" && preview.trim() !== "" && same(id as Key, aboutKey));
  };

  const found = (aboutKey: Key) => {
    const live: (Talk & { readonly row: Thread })[] = [], goneThreads: { readonly row: Thread; readonly first: Comment | undefined }[] = [], goneComments: Comment[] = [];
    const keys = about(aboutKey)?.keys;
    for (const row of all.value) {
      if (!keys?.includes(row.on) && !same(row.on, aboutKey)) continue;
      const view = viewOf(row.thread);
      const first = view.visible.find(one => one.after === null) ?? view.visible[0];
      if (view.deletedThread) { goneThreads.push({ row, first }); continue; }
      goneComments.push(...view.deleted);
      if (!first) continue;
      const { made } = view.visible.at(-1)!.$, { you, words: who } = whoOf(made);
      live.push({ row, thread: row.thread, first: previewOf(first.said.text), passage: quoteOf(row), count: view.visible.length, last: { who: you && stay.workspace.kind === "solo" ? null : who, at: made.at ?? null } });
    }
    return { live, goneThreads, goneComments };
  };

  const deleted = ({ goneThreads, goneComments }: ReturnType<typeof found>) =>
    fold("deleted", words.deletedSection, goneThreads.length + goneComments.length, false, () => [
      ...goneThreads.map(({ row, first }) =>
        trashRow(
          "del-thread:" + row.thread,
          first ? previewOf(first.said.text) : say(words.deleted),
          () => onOpenThread(row.thread),
          canWrite(row, "visibility") ? () => removal.restore("thread", row) : undefined,
        ),
      ),
      ...goneComments.map(row =>
        trashRow(
          "del-comment:" + row.comment,
          previewOf(row.said.text),
          () => { if (row.thread) onOpenThread(row.thread); },
          canRestore(row) ? () => removal.restore("comment", row) : undefined,
        ),
      ),
    ]);
  const isResolved = ({ row }: { readonly row: Thread }) => standingOf(row).is === "resolved";
  const list = (id: string, label: Words, rows: readonly Talk[]) => talks({ id, label, rows, onOpen: ({ thread }) => onOpenThread(thread) });

  const rest: NoteDrawer["rest"] = (requested, own) => {
    const aboutKey = writeKey(about, requested), all = found(aboutKey), settled = all.live.filter(isResolved);
    const resolved = own ?? { count: settled.length, draw: () => list("resolved", words.resolved, settled) };
    const folds = [...unsent(aboutKey), ...fold("resolved", words.resolved, resolved.count, false, () => resolved.draw()), ...deleted(all)];
    return folds.length > 0 && h(Disclosure, { key: "rest", label: words.back, place: "comment.rest", folds });
  };

  const writer = (requested: Key): Child => {
    const aboutKey = writeKey(about, requested), scope = privacy(aboutKey);
    return [
      scope === "private" && h(AlertBar, { key: "private", text: stay.workspace.kind === "team" ? onDevice.privateStart : words.privateStart }),
      readOnly()
        ? null
        : scope === "unknown" && !barrier.value
          ? h(AlertBar, { key: "unknown", tone: "warn", text: env.unknown() })
          : selected.value
            ? h(AlertBar, {
                key: "selected",
                tone: "warn",
                text: scope === "private" ? words.privatePassage : words.selected,
                exits: [{ label: words.whole, onPress: () => { selected.value = false; } }],
              })
            : h(Native, {
                key: `${aboutKey} ${host.language.value}`,
                mount: (element, own) =>
                  env.writer(
                    asks => startOn(stay, draftedOn(stay, aboutKey, (one, other) => same(one, other) && privacy(one) === scope), onOpenThread, asks),
                    words.placeholder,
                    words.send,
                    0,
                  )(element, own),
              }),
    ];
  };

  const page = (requested: Key): Child => {
    const open = found(writeKey(about, requested)).live.filter(one => !isResolved(one)), item = env.item.value;
    const ready = item?.is === "open" && mayResolveAll(stay, stay.by, item.resolveAll) ? open.map(({ row }) => row).filter(row => canWrite(row)) : [];
    const close = () => env.attempt(async () => {
      const [first, ...others] = ready;
      if (first) await stay.call(resolveThread, { thread: first.thread, also: others.map(row => row.thread) }, { expect: ready.map(row => row.$.revision) });
    });
    return [
      env.trouble(), writer(requested), open.length > 0 && list("open", words.open, open),
      ready.length > 1 && h(UnfoldingAction, { key: "resolve-all", icon: "check-check", words: "shown", label: words.resolveAll, onPress: close }),
      rest(requested),
    ];
  };
  return { page, writer, drafted, rest };
}
