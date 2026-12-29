import type { AnchorKey, PassageRow, Shown, Span } from "../../../contracts/anchor.ts";
import { commentModule, threadStates, type NotePassage, type ThreadKey } from "../../../contracts/comment.ts";
import type { NoteMark } from "../../../contracts/editor.ts";
import type { Name } from "../../../kernel/index.ts";
import { limits } from "../../../shared/passage/index.ts";
import { saysOf } from "../window/standing.ts";

export interface PassageMark extends NoteMark { readonly data: { readonly thread: ThreadKey } }

/** One place in the text for a passage. `sure`: these are the words that were chosen, and nothing about it is guessed. */
export interface Placed { readonly one: NotePassage; readonly id: string; readonly span: Span; readonly sure: boolean }

const OLD_BESIDE = 64;

/** The words stand between the very text between which they were read. So the second of two equal words is certain, though no place could name it. */
function standsAsRead(text: string, { from, to }: Span, row: PassageRow | undefined): boolean {
  const read = row?.chosen ?? row?.read, old = row?.old;
  const beside = read ? { before: read.before, after: read.after, most: limits.beside }
    : old ? { before: old.first.before, after: (old.last ?? old.first).after, most: OLD_BESIDE } : null;
  if (!beside) return false;
  /** Shorter than it may be: there the note began or ended. One less, because no character is cut in two. */
  const { before, after, most } = beside, start = from - before.length, end = to + after.length;
  return start >= 0 && text.startsWith(before, start) && text.startsWith(after, to)
    && (before.length >= most - 1 || start === 0) && (after.length >= most - 1 || end === text.length);
}

const spansOf = ({ standing, span }: Shown): readonly Span[] =>
  span ? [span] : standing.is === "unsure" ? standing.among.flatMap(({ words }) => words ? [words] : []) : [];

/** `held`: where the certain ones stand if one goes only by what has been typed since. */
export function placedOf(found: readonly NotePassage[], text: string, held: ReadonlyMap<AnchorKey, Span>, rowOf: (anchor: AnchorKey) => PassageRow | undefined): readonly Placed[] {
  return found.flatMap(one => {
    const { anchor, shown: { standing } } = one, before = held.get(anchor);
    return spansOf(one.shown).map(({ from, to }, nth) => ({
      one, id: nth ? `${anchor}/${nth}` : anchor, span: { from, to },
      sure: standing.is === "here" && (standing.proven
        || standing.words === "same" && standsAsRead(text, { from, to }, rowOf(anchor))
        || before?.from === from && before.to === to),
    }));
  });
}

const both = ([zh, en]: readonly [string, string]): Name => ({ zh, en });
const rank = ({ one, sure }: Placed) => one.resolved ? 2 : sure ? 0 : 1;

/** One mark for each stretch of text. Where several threads speak of the same one, it leads to the oldest that is open and certain. */
export function marksOf(placed: readonly Placed[], say: (words: Name) => string): readonly PassageMark[] {
  const { labels } = commentModule, stretches = Map.groupBy(placed, ({ span }) => `${span.from}:${span.to}`);
  return [...stretches.values()].map(all => {
    const lead = all.reduce((best, next) => rank(next) < rank(best) ? next : best), { one, id, span, sure } = lead, { standing } = one.shown;
    const says = saysOf(one.shown).says, notes = [
      ...new Set(all.map(({ one: { thread } }) => thread)).size > 1 ? [labels["several-here"]] : [],
      ...one.resolved ? [threadStates.resolved] : [],
      ...says ? [both(says)] : sure ? [] : [labels.perhaps],
    ];
    return {
      id, ...span,
      /** A doubt always has its dotted line, so that nobody needs the colour. */
      kind: sure && standing.is === "here" && standing.at && !standing.at.words ? "block" : "inline",
      tone: !sure ? "muted" : one.resolved ? "resolved" : "accent",
      ...notes.length ? { title: notes.map(say).join(" · ") } : {},
      data: { thread: one.thread },
    };
  });
}
