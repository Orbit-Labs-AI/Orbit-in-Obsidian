import type { Comment, SelectionKey, SelectionRow, Thread, ThreadKey } from "../../../contracts/comment.ts";
import type { drafts } from "../../../contracts/editor.ts";
import type { Key, Rec } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Disclosure, fill, h, ItemLink, Native, UnfoldingAction,
  type Child, type Live, type Words,
} from "../../../ui/index.ts";
import { standingOf } from "../rules.ts";
import { writeKey, type CommentEnv } from "../thread/ground.ts";
import type { ThreadProjection, ThreadRemoval } from "../thread/remove.ts";
import { firstWords } from "../window/preview.ts";
import { draftedOn, startOn, unsentOn } from "../window/sending.ts";
import { onDevice, words } from "../window/words.ts";

export interface NoteViewOptions {
  readonly env: CommentEnv;
  readonly all: Live<readonly Thread[]>;
  readonly saved: Live<readonly Rec<typeof drafts>[]>;
  readonly picked: Live<readonly SelectionRow[]>;
  readonly selected: { value: boolean; peek(): boolean };
  readonly removal: ThreadRemoval;
  viewOf(id: ThreadKey): ThreadProjection;
  onOpenThread(thread: ThreadKey): void;
  onOpenDraft(selection: SelectionKey): void;
}

/** What stands about a whole note or item: the box for a new comment, what isn't sent yet, its threads and what was deleted. */
export interface NoteDrawer {
  page(requested: Key): Child;
  /** The box for a comment on all of it, or why none can be written. */
  writer(requested: Key): Child;
  /** Words for that box that were written and not sent. */
  drafted(requested: Key): boolean;
  unsent(requested: Key): Child;
  deleted(requested: Key): Child;
  /** One line that says what is in it and how much, and opens there; nothing where there is nothing. */
  fold(key: string, label: Words, count: number, waits: boolean, draw: () => Child): Child;
}

export function createNoteDrawer(options: NoteViewOptions): NoteDrawer {
  const { env, all, saved, picked, selected, removal, viewOf, onOpenThread, onOpenDraft } = options;
  const { around, stay, host, barrier, canWrite, canRestore, readOnly, previewOf, say } = env;
  const { about, same, privacy } = around;
  const fold = (key: string, label: Words, count: number, waits: boolean, draw: () => Child) =>
    count > 0 && h(Disclosure, {
      key, label, place: "comment." + key,
      folds: [{ id: key, waits, says: fill(words.counted, { name: label, n: count }), draw }],
    });

  const list = (
    key: string,
    label: Words,
    rows: readonly { readonly row: Thread; readonly first: Comment }[],
    open: boolean,
  ): Child =>
    fold(key, label, rows.length, open, () =>
      rows.map(({ row, first }) =>
        h(ItemLink, { key: row.thread, title: previewOf(first.said.text), to: "message", hang: true, onOpen: () => onOpenThread(row.thread) }),
      ),
    );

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

  const unsent = (requested: Key): Child => {
    void saved.value;
    void picked.value;
    const begun = unsentOn(stay, writeKey(about, requested), same);
    return fold("unsent", words.unsent, begun.length, true, () =>
      begun.map(({ selection, preview }) =>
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
    const live: { readonly row: Thread; readonly first: Comment }[] = [], goneThreads: { readonly row: Thread; readonly first: Comment | undefined }[] = [], goneComments: Comment[] = [];
    const keys = about(aboutKey)?.keys;
    for (const row of all.value) {
      if (!keys?.includes(row.on) && !same(row.on, aboutKey)) continue;
      const view = viewOf(row.thread);
      const first = view.visible.find(one => one.after === null) ?? view.visible[0];
      if (view.deletedThread) goneThreads.push({ row, first });
      else {
        goneComments.push(...view.deleted);
        if (first) live.push({ row, first });
      }
    }
    return { live, goneThreads, goneComments };
  };

  const deleted = (requested: Key): Child => {
    const { goneThreads, goneComments } = found(writeKey(about, requested));
    return fold("deleted", words.deletedSection, goneThreads.length + goneComments.length, false, () => [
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
  };

  const writer = (requested: Key): Child => {
    const aboutKey = writeKey(about, requested), scope = privacy(aboutKey);
    return [
      scope === "private" && h(AlertBar, { key: "private", text: stay.workspace.kind === "team" ? onDevice.privateStart : words.privateStart }),
      readOnly()
        ? null
        : scope === "unknown" && !barrier.value
          ? h(AlertBar, { key: "unknown", tone: "warn", text: words.unknown })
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
    const { live } = found(writeKey(about, requested));
    const resolved = live.filter(({ row }) => standingOf(row).is === "resolved");
    return [
      env.trouble(),
      writer(requested),
      unsent(requested),
      list("open", words.open, live.filter(row => !resolved.includes(row)), true),
      list("resolved", words.resolved, resolved, false),
      deleted(requested),
    ];
  };
  return { page, writer, drafted, unsent, deleted, fold };
}
