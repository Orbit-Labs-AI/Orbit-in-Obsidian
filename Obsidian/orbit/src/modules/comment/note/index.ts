import type { Comment, SelectionKey, SelectionRow, Thread, ThreadKey } from "../../../contracts/comment.ts";
import type { drafts } from "../../../contracts/editor.ts";
import type { Key, Rec } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Disclosure, h, ItemLink, Native, state, UnfoldingAction,
  type Child, type Live, type Words,
} from "../../../ui/index.ts";
import { standingOf } from "../rules.ts";
import { writeKey, type CommentEnv } from "../thread/ground.ts";
import type { ThreadProjection, ThreadRemoval } from "../thread/remove.ts";
import { firstWords } from "../window/preview.ts";
import { draftedOn, startOn, unsentOn } from "../window/sending.ts";
import { words } from "../window/words.ts";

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

export function createNoteDrawer(options: NoteViewOptions): (requested: Key) => Child {
  const { env, all, saved, picked, selected, removal, viewOf, onOpenThread, onOpenDraft } = options;
  const { around, stay, host, barrier, canWrite, canRestore, readOnly, previewOf, say } = env;
  const { about, same, privacy } = around;
  const opened = state(true);

  const list = (
    key: string,
    label: Words,
    rows: readonly { readonly row: Thread; readonly first: Comment }[],
    open: boolean,
  ): Child =>
    rows.length > 0 && h(
      Disclosure,
      { key, title: label, summary: asWritten(String(rows.length)), place: "comment." + key, ...(open ? { open: opened } : {}) },
      ...rows.map(({ row, first }) =>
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

  const trashSection = (goneThreads: readonly Child[], goneComments: readonly Comment[]): Child => {
    const total = goneThreads.length + goneComments.length;
    if (total === 0) return null;
    return h(
      Disclosure,
      { key: "deleted", title: words.deletedSection, summary: asWritten(String(total)), place: "comment.deleted" },
      ...goneThreads,
      ...goneComments.map(row =>
        trashRow(
          "del-comment:" + row.comment,
          previewOf(row.said.text),
          () => { if (row.thread) onOpenThread(row.thread); },
          canRestore(row) ? () => removal.restore("comment", row) : undefined,
        ),
      ),
    );
  };

  const unsentList = (aboutKey: Key): Child => {
    void saved.value;
    void picked.value;
    const unsent = unsentOn(stay, aboutKey, same);
    return unsent.length > 0 && h(
      Disclosure,
      { key: "unsent", title: words.unsent, summary: asWritten(String(unsent.length)), place: "comment.unsent", open: opened },
      ...unsent.map(({ selection, preview }) =>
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

  return (requested: Key): Child => {
    const aboutKey = writeKey(about, requested);
    const goneThreads: Child[] = [];
    const visibleThreads: { readonly row: Thread; readonly first: Comment }[] = [];
    const goneComments: Comment[] = [];
    const keys = about(aboutKey)?.keys;
    for (const row of all.value) {
      if (!keys?.includes(row.on) && !same(row.on, aboutKey)) continue;
      const view = viewOf(row.thread);
      const first = view.visible.find(one => one.after === null) ?? view.visible[0];
      if (view.deletedThread) {
        goneThreads.push(
          trashRow(
            "del-thread:" + row.thread,
            first ? previewOf(first.said.text) : say(words.deleted),
            () => onOpenThread(row.thread),
            canWrite(row) ? () => removal.restore("thread", row) : undefined,
          ),
        );
      } else {
        goneComments.push(...view.deleted);
        if (first) visibleThreads.push({ row, first });
      }
    }
    const resolved = visibleThreads.filter(({ row }) => standingOf(row).is === "resolved");
    const scope = privacy(aboutKey);
    return [
      env.trouble(),
      scope === "private" && h(AlertBar, { key: "private", text: words.privateStart }),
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
      unsentList(aboutKey),
      list("open", words.open, visibleThreads.filter(row => !resolved.includes(row)), true),
      list("resolved", words.resolved, resolved, false),
      trashSection(goneThreads, goneComments),
    ];
  };
}
