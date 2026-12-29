import { passages, type AnchorKey, type EditStep, type Span, type Version } from "../../../contracts/anchor.ts";
import { showResolved, type CommentPassages, type NotePassage, type ThreadKey } from "../../../contracts/comment.ts";
import type { FileKey } from "../../../contracts/document.ts";
import type { NoteMarkHost, NoteMarksCode } from "../../../contracts/editor.ts";
import type { Context, Stop } from "../../../kernel/index.ts";
import { createMarksDriver, type MarkHostLike } from "../../../shared/passage/index.ts";
import { marksOf, placedOf, type PassageMark } from "./rules.ts";

export interface MarksNeed {
  readonly passages: CommentPassages;
  keyOf(note: string): FileKey | undefined;
  onKeys(run: () => void): Stop;
  see(file: FileKey, text: string, edits?: readonly EditStep[]): Version | null;
  open(thread: ThreadKey): void;
}

export function noteMarksOf(context: Context, need: MarksNeed): NoteMarksCode {
  const driver = createMarksDriver<FileKey, NotePassage, PassageMark>({
    watch: (file, show) => need.passages.watch(file, show),
    keyOf: need.keyOf,
    onKeys: need.onKeys,
    see: need.see,
    open: mark => need.open(mark.data.thread),
    marks(found, text, held) {
      const placed = placedOf(found, text, held, anchor => context.get(passages, anchor));
      const resolvedToo = context.setting(showResolved);
      const sure = new Map(placed.flatMap(({ one, span, sure: ok }) => ok ? [[one.anchor, span] as const] : []));
      return {
        marks: marksOf(placed.filter(({ one }) => resolvedToo || !one.resolved), words => context.say(words)),
        sure,
      };
    },
    after: (ms, id, run) => { context.work.after(ms, id, run); },
    forget: id => { context.work.forget(id); },
    aborted: () => context.signal.aborted,
    extraStops: redraw => [context.settings([showResolved], redraw)],
  });
  return {
    onClick: ({ mark, event }) => driver.onClick({ mark: mark as PassageMark, event }),
    watch: (host: NoteMarkHost) => driver.watch(host as unknown as MarkHostLike<PassageMark>),
  };
}
