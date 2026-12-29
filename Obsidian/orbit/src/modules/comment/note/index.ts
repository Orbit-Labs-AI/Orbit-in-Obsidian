import { resolveThread, type Comment, type SelectionKey, type SelectionRow, type Thread, type ThreadKey } from "../../../contracts/comment.ts";
import type { drafts } from "../../../contracts/editor.ts";
import type { Key, Rec } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Disclosure, fill, h, ItemLink, Native, UnfoldingAction,
  type Child, type Live, type Words,
} from "../../../ui/index.ts";
import { mayResolveAll } from "../items.ts";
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

export function createNoteDrawer(options: NoteViewOptions): (requested: Key) => Child {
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

  const trashSection = (goneThreads: readonly Child[], goneComments: readonly Comment[]): Child => {
    const total = goneThreads.length + goneComments.length;
    return fold("deleted", words.deletedSection, total, false, () => [
      ...goneThreads,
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

  const unsentList = (aboutKey: Key): Child => {
    void saved.value;
    void picked.value;
    const unsent = unsentOn(stay, aboutKey, same);
    return fold("unsent", words.unsent, unsent.length, true, () =>
      unsent.map(({ selection, preview }) =>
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
            canWrite(row, "visibility") ? () => removal.restore("thread", row) : undefined,
          ),
        );
      } else {
        goneComments.push(...view.deleted);
        if (first) visibleThreads.push({ row, first });
      }
    }
    const resolved = visibleThreads.filter(({ row }) => standingOf(row).is === "resolved");
    const open = visibleThreads.filter(entry => !resolved.includes(entry));
    const item = env.item.value;
    const ready = item?.is === "open" && mayResolveAll(stay, stay.by, item.resolveAll)
      ? open.map(entry => entry.row).filter(row => canWrite(row)) : [];
    const close = () => env.attempt(async () => {
      const [first, ...others] = ready;
      if (first) await stay.call(resolveThread, { thread: first.thread, also: others.map(row => row.thread) }, { expect: ready.map(row => row.$.revision) });
    });
    const scope = privacy(aboutKey);
    return [
      env.trouble(),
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
      unsentList(aboutKey),
      list("open", words.open, open, true),
      ready.length > 1 && h(UnfoldingAction, { key: "resolve-all", icon: "check-check", words: "shown", label: words.resolveAll, onPress: close }),
      list("resolved", words.resolved, resolved, false),
      trashSection(goneThreads, goneComments),
    ];
  };
}
