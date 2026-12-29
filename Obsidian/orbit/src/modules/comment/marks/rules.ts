import type { AnchorKey, PassageRow, Span } from "../../../contracts/anchor.ts";
import { commentModule, threadStates, type NotePassage, type ThreadKey } from "../../../contracts/comment.ts";
import type { NoteMark } from "../../../contracts/editor.ts";
import type { Name } from "../../../kernel/index.ts";
import { besideOfRead, groupMarks, placedPassages, standsAsRead as standsBeside, type PlacedPassage } from "../../../shared/passage/index.ts";
import { saysOf } from "../window/standing.ts";

export interface PassageMark extends NoteMark { readonly data: { readonly thread: ThreadKey } }
export type Placed = PlacedPassage<NotePassage>;

export const standsAsRead = (text: string, span: Span, row: PassageRow | undefined): boolean =>
  standsBeside(text, span, besideOfRead(row));

export function placedOf(
  found: readonly NotePassage[],
  text: string,
  held: ReadonlyMap<AnchorKey, Span>,
  rowOf: (anchor: AnchorKey) => PassageRow | undefined,
): readonly Placed[] {
  return placedPassages(found, text, held, anchor => besideOfRead(rowOf(anchor)));
}

const both = ([zh, en]: readonly [string, string]): Name => ({ zh, en });
const rank = ({ one, sure }: Placed) => one.resolved ? 2 : sure ? 0 : 1;

export function marksOf(placed: readonly Placed[], say: (words: Name) => string): readonly PassageMark[] {
  const { labels } = commentModule;
  return groupMarks(placed, rank, (lead, all) => {
    const { one, id, span, sure } = lead, { standing } = one.shown;
    const says = saysOf(one.shown).says, notes = [
      ...new Set(all.map(({ one: { thread } }) => thread)).size > 1 ? [labels["several-here"]] : [],
      ...one.resolved ? [threadStates.resolved] : [],
      ...says ? [both(says)] : sure ? [] : [labels.perhaps],
    ];
    return {
      id, ...span,
      kind: sure && standing.is === "here" && standing.at && !standing.at.words ? "block" : "inline",
      tone: !sure ? "muted" : one.resolved ? "resolved" : "accent",
      ...notes.length ? { title: notes.map(say).join(" · ") } : {},
      data: { thread: one.thread },
    };
  });
}
