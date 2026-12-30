import { resolveThread, type Comment, type SelectionKey, type Thread, type ThreadKey } from "../../../contracts/comment.ts";
import type { SelectionRow } from "../selections.ts";
import type { drafts } from "../../../contracts/editor.ts";
import type { Key, Rec } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, fill, h, ItemLink, Native, Segmented, state, UnfoldingAction,
  type Child, type Live, type Words,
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

type Group = { readonly count: number; draw(): Child };

export interface NoteDrawer {
  page(requested: Key): Child;
  /** The box for a comment on all of it, or why none can be written. */
  writer(requested: Key): Child;
  /** Words for that box that were written and not sent. */
  drafted(requested: Key): boolean;
  views(requested: Key, open: Group, resolved: Group): Child;
}

export function createNoteDrawer(options: NoteViewOptions): NoteDrawer {
  const { env, all, saved, picked, selected, removal, viewOf, quoteOf, onOpenThread, onOpenDraft } = options;
  const { around, stay, host, barrier, canWrite, canRestore, readOnly, previewOf, say } = env;
  const { about, same, privacy } = around, { whoOf, proofOf } = env;
  const kind = (id: string, name: Words, count: number, draw: () => Child) =>
    count > 0 ? [{ id, label: fill(words.counted, { name, n: count }), draw }] : [];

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
    return kind("unsent", words.unsent, kept.length, () =>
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
      const lastRow = view.visible.at(-1)!, { made } = lastRow.$;
      const { you, words: who } = whoOf(made, [lastRow.$.last], lastRow.$.private);
      const proof = proofOf([row.$.made, row.$.last, ...view.visible.flatMap(one => [one.$.made, one.$.last])], row.$.private);
      live.push({ row, thread: row.thread, first: previewOf(first.said.text), passage: quoteOf(row), count: view.visible.length, last: { who: you && stay.workspace.kind === "solo" ? null : who, at: made.at ?? null }, ...(proof ? { proof } : {}) });
    }
    return { live, goneThreads, goneComments };
  };

  const deleted = ({ goneThreads, goneComments }: ReturnType<typeof found>) =>
    kind("deleted", words.deletedSection, goneThreads.length + goneComments.length, () => [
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

  const choice = state("");
  let pickedOn: Key | undefined;
  const kinds = (key: Key, all: ReturnType<typeof found>, open: Group, resolved: Group, close?: () => void) => {
    const groups = [
      ...kind("open", words.unresolved, open.count, open.draw),
      ...unsent(key),
      ...kind("resolved", words.resolved, resolved.count, resolved.draw),
      ...deleted(all),
    ];
    if (pickedOn !== key || !groups.some(one => one.id === choice.peek())) {
      pickedOn = undefined;
      choice.value = groups[0]?.id ?? "";
    }
    const active = groups.find(one => one.id === choice.value);
    if (!active) return null;
    const several = groups.length > 1 || active.id !== "open";
    const end = active.id === "open" && close && h(UnfoldingAction, { icon: "check-check", words: "shown", label: words.resolveAll, onPress: close });
    return [
      (several || end) && h(ActionRow, { key: "kinds", label: words.kinds, end },
        several && h(Segmented, { label: words.kinds, options: groups, value: choice, onPick: () => { pickedOn = key; } })),
      active.draw(),
    ];
  };
  const views: NoteDrawer["views"] = (requested, open, resolved) => {
    const key = writeKey(about, requested);
    return kinds(key, found(key), open, resolved);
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
                key: aboutKey,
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
    const key = writeKey(about, requested), all = found(key), item = env.item.value;
    const open = all.live.filter(one => !isResolved(one)), resolved = all.live.filter(isResolved);
    const ready = item?.is === "open" && mayResolveAll(stay, stay.by, item.resolveAll) ? open.map(({ row }) => row).filter(row => canWrite(row)) : [];
    const close = () => env.attempt(async () => {
      const [first, ...others] = ready;
      if (first) await stay.call(resolveThread, { thread: first.thread, also: others.map(row => row.thread) }, { expect: ready.map(row => row.$.revision) });
    });
    return [
      env.trouble(), writer(requested),
      kinds(key, all,
        { count: open.length, draw: () => list("open", words.open, open) },
        { count: resolved.length, draw: () => list("resolved", words.resolved, resolved) },
        ready.length > 1 ? close : undefined),
    ];
  };
  return { page, writer, drafted, views };
}
