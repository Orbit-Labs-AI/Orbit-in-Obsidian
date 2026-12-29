import { moveAnchor, quoteOf, type AnchorKey, type Evidence, type PassageRow } from "../../../contracts/anchor.ts";
import {
  addPassage, discussionPrivacy, mostPassages,
  type NotePassage, type SelectionKey, type Thread, type ThreadKey,
} from "../../../contracts/comment.ts";
import type { FileKey } from "../../../contracts/document.ts";
import { Refusal, type Key } from "../../../kernel/index.ts";
import {
  AlertBar, derived, fill, h, state, Thread as ThreadPart,
  type Child, type Live, type ThreadPassage,
} from "../../../ui/index.ts";
import type { SelectionRow } from "../selections.ts";
import { startOnPassages } from "../window/sending.ts";
import { drawnQuote, foldQuote, passageView } from "../window/standing.ts";
import { words } from "../window/words.ts";
import { storiesOf } from "./compare.ts";
import type { CommentEnv } from "./ground.ts";

export interface PassageSet {
  /** The note whose places are known, though perhaps none of them was found. */
  readonly located: Live<Key | null>;
  readonly places: Live<ReadonlyMap<string, NotePassage>>;
  readonly quotes: Live<ReadonlyMap<string, string>>;
  jump(anchor: AnchorKey): () => void;
  forThread(row: Thread, canPoint: boolean): readonly ThreadPassage[];
  /** Folds every open story when the thread is left or another one is shown. */
  close(): void;
  offer(
    thread: ThreadKey,
    offered: { value: SelectionKey | null; peek(): SelectionKey | null },
    anchor: AnchorKey | null | undefined,
    onStartSeparate: (selection: SelectionKey) => void,
  ): Child;
  drawDraft(selection: SelectionKey, onStarted: (thread: ThreadKey) => void): Child;
}

export function createPassages(
  env: CommentEnv,
  picked: Live<readonly SelectionRow[]>,
  pointed: Live<readonly PassageRow[]>,
  writing: Live<SelectionKey | null>,
): PassageSet {
  const { around, stay, life, host, on } = env;
  const { passages: marks, choose, show: goTo, release, snapshot, versionOf, privacy } = around;
  const places = state<ReadonlyMap<string, NotePassage>>(new Map());
  const located = state<Key | null>(null);
  const writingAt = state<ReadonlyMap<Evidence, { version: string; span: Evidence["span"]; changed: boolean }>>(new Map());

  life.effect(() => {
    const note = on.value;
    if (!note?.startsWith("file:")) return;
    let turn = 0;
    const stop = marks.watch(note as FileKey, found => {
      const mine = ++turn;
      void versionOf(note as FileKey).then(version => {
        if (turn === mine) {
          places.value = new Map(found.filter(one => !one.shown.span || one.shown.version === version).map(one => [one.anchor, one]));
          located.value = note;
        }
      }, error => { if (turn === mine) located.value = note; host.report(error); });
    });
    return () => { turn++; stop(); };
  });

  life.effect(() => {
    const selection = writing.value;
    const row = selection && picked.value.find(one => one.selection === selection);
    if (!row?.file) return;
    let ended = false;
    void snapshot(row.file).then(async seen => {
      if (!seen || ended) return;
      const locations = await Promise.all(row.reads.map(async read => {
        const now = await seen.locate(read);
        return now ? [[read, { version: seen.version, ...now }] as const] : [];
      }));
      if (!ended) writingAt.value = new Map(locations.flat());
    }).catch(error => host.report(error));
    return () => { ended = true; };
  });

  const quotes = derived(() => new Map<string, string>(pointed.value.flatMap(row => {
    const was = row.chosen ?? row.read ?? places.value.get(row.key)?.shown.was;
    return was ? [[row.key, quoteOf(was)] as const] : [];
  })));

  const jump = (anchor: AnchorKey) => () => {
    void env.away(() => {
      const now = places.peek().get(anchor)?.shown;
      return goTo(on.peek()!, now?.span, now?.version);
    });
  };

  const stories = storiesOf({
    env,
    row: anchor => pointed.value.find(one => one.key === anchor),
    shownOf: anchor => places.value.get(anchor)?.shown,
  });
  const forThread = (row: Thread, canPoint: boolean): readonly ThreadPassage[] =>
    row.anchors.map(anchor => {
      const { shown: now } = places.value.get(anchor) ?? {};
      const file = on.value, anew = stories.says(anchor), unfold = stories.unfold(anchor, now, canPoint);
      return passageView(anchor, quotes.value.get(anchor) ?? (now?.was ? quoteOf(now.was) : "…"), now, {
        ...(anew ? { says: anew } : {}), ...(unfold ? { unfold } : {}),
        ...(now?.span ? { onJump: jump(anchor) } : {}),
        ...(file && canPoint ? { onChoose: () => env.away(() => choose({ on: file, thread: row.thread, anchor })) } : {}),
      });
    });

  const offer = (
    thread: ThreadKey,
    offered: { value: SelectionKey | null; peek(): SelectionKey | null },
    anchor: AnchorKey | null | undefined,
    onStartSeparate: (selection: SelectionKey) => void,
  ): Child => {
    const selection = offered.value;
    const row = picked.value.find(one => one.selection === selection);
    const first = row?.reads[0];
    if (!selection || !row || !first) return false;
    const { version: since, span } = first;
    const take = () => env.attempt(async () => {
      if (privacy(row.file) !== "shared") throw new Refusal("private", discussionPrivacy(around.about(row.file)?.path));
      if (anchor) await stay.call(moveAnchor, { anchor, to: { at: row.file, since, ...(span ? { span } : {}) } });
      else await stay.call(addPassage, { thread, on: { selection } });
      offered.value = null;
      release(selection);
    });
    return h(AlertBar, {
      key: "offered",
      icon: "file-text",
      text: fill(words.chosen, { words: drawnQuote(quoteOf(first)).slice(0, 80) }),
      exits: [
        { label: anchor ? words.thisOne : words.addHere, onPress: take },
        { label: words.separate, onPress: () => { offered.value = null; onStartSeparate(selection); } },
      ],
    });
  };

  const drawDraft = (selection: SelectionKey, onStarted: (thread: ThreadKey) => void): Child => {
    const row = picked.value.find(one => one.selection === selection);
    const about: Key | null = on.value;
    if (!about) return false;
    const reads = row?.reads ?? [];
    const scope = privacy(about);
    const allowed = scope === "shared";
    return [
      env.trouble(),
      !allowed && h(AlertBar, { key: "private", tone: "warn", text: scope === "private" ? words.privatePassage : env.unknown() }),
      h(ThreadPart, {
        key: selection,
        label: fill(words.passages, { name: env.name.value }),
        entries: [],
        empty: {
          reason: reads.length ? words.pointed : words.dropped,
          starters: allowed && reads.length < mostPassages
            ? [{ label: reads.length ? words.another : words.choose, onPick: () => env.away(() => choose({ on: about, selection })) }]
            : [],
        },
        passages: reads.map((read, index) => {
          const now = writingAt.value.get(read);
          return {
            key: String(index),
            ...foldQuote(quoteOf(read)),
            ...(now?.changed ? { says: words.whileWriting } : {}),
            ...(now?.span ? { onJump: () => env.away(() => goTo(about, now.span, now.version)) } : {}),
            ...(row && reads.length > 1
              ? { onRemove: () => env.attempt(async () => around.picks.set({ selection, file: row.file, reads: row.reads.filter((_, at) => at !== index) })) }
              : {}),
          };
        }),
        composer: {
          key: selection,
          mount: env.writer(asks => startOnPassages(stay, around.picks, selection, onStarted, asks), words.placeholder, words.send, 0),
        },
      }),
    ];
  };

  return { places, located, quotes, jump, forThread, close: stories.close, offer, drawDraft };
}
