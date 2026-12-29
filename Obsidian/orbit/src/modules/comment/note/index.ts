import { resolveThread, type Comment, type SelectionKey, type Thread, type ThreadKey } from "../../../contracts/comment.ts";
import type { SelectionRow } from "../selections.ts";
import type { drafts } from "../../../contracts/editor.ts";
import type { Key, Rec } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Disclosure, fill, h, ItemLink, list, Native, sentence, Time, UnfoldingAction,
  type Child, type Fact, type Live, type Words,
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
  /** The first of the words it points at; nothing where it is about the whole. */
  quoteOf(row: Thread): string | null;
  onOpenThread(thread: ThreadKey): void;
  onOpenDraft(selection: SelectionKey): void;
}

interface Talk { readonly row: Thread; readonly first: Comment; readonly last: Comment; readonly count: number }

export function createNoteDrawer(options: NoteViewOptions): (requested: Key) => Child {
  const { env, all, saved, picked, selected, removal, viewOf, quoteOf, onOpenThread, onOpenDraft } = options;
  const { around, stay, host, barrier, canWrite, canRestore, readOnly, previewOf, say } = env;
  const { about, same, privacy } = around, { whoOf } = env;
  const fold = (id: string, label: Words, count: number, waits: boolean, draw: () => Child) =>
    count > 0 ? [{ id, waits, says: fill(words.counted, { name: label, n: count }), draw }] : [];

  const facts: readonly Fact<Talk>[] = [
    { id: "count", name: words.replies, width: 72, end: true, draw: ({ count }) => count === 2 ? words.oneReply : count > 2 && fill(words.replies, { n: count - 1 }) },
    { id: "last", name: words.lastSaid, width: 184, end: true, draw: ({ last }) => {
      const who = whoOf(last.$.made).words, { at } = last.$.made;
      return at ? sentence(words.lastBy, { who, when: h(Time, { at }) }) : who;
    } },
  ];
  const talks = (id: string, label: Words, rows: readonly Talk[]): Child => list<Talk>({
    label, place: "comment." + id, rows, facts, empty: words.bare,
    id: ({ row }) => row.thread,
    name: ({ first }) => previewOf(first.said.text),
    belongs: ({ row }) => { const quote = quoteOf(row); return quote ? fill(words.passage, { words: quote }) : null; },
    onOpen: ({ row }) => onOpenThread(row.thread),
  });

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

  const trashed = (goneThreads: readonly Child[], goneComments: readonly Comment[]) =>
    fold("deleted", words.deletedSection, goneThreads.length + goneComments.length, false, () => [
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

  return (requested: Key): Child => {
    const aboutKey = writeKey(about, requested);
    const goneThreads: Child[] = [];
    const visibleThreads: Talk[] = [];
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
        if (first) visibleThreads.push({ row, first, last: view.visible.at(-1)!, count: view.visible.length });
      }
    }
    const resolved = visibleThreads.filter(({ row }) => standingOf(row).is === "resolved");
    const open = visibleThreads.filter(one => !resolved.includes(one)), scope = privacy(aboutKey), item = env.item.value;
    const ready = item?.is === "open" && mayResolveAll(stay, stay.by, item.resolveAll) ? open.map(({ row }) => row).filter(row => canWrite(row)) : [];
    const resolveAll = () => env.attempt(async () => {
      const [first, ...others] = ready;
      if (first) await stay.call(resolveThread, { thread: first.thread, also: others.map(row => row.thread) }, { expect: ready.map(row => row.$.revision) });
    });
    const folds = [...unsent(aboutKey), ...fold("resolved", words.resolved, resolved.length, false, () => talks("resolved", words.resolved, resolved)), ...trashed(goneThreads, goneComments)];
    return [
      env.trouble(),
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
      open.length > 0 && talks("open", words.open, open),
      ready.length > 1 && h(UnfoldingAction, { key: "resolve-all", icon: "check-check", words: "shown", label: words.resolveAll, onPress: resolveAll }),
      folds.length > 0 && h(Disclosure, { key: "rest", label: words.back, place: "comment.rest", folds }),
    ];
  };
}
