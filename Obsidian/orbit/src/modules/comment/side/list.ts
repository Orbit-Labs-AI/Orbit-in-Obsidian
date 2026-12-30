import { commentModule, listThreads, threadStates, type NotePassage, type ThreadFilter, type ThreadKey } from "../../../contracts/comment.ts";
import type { Name, Of, Stay, Stop } from "../../../kernel/index.ts";
import type { RecordProof } from "../../../contracts/identity.ts";
import { asWritten, state, type Group, type Life, type Live, type Words } from "../../../ui/index.ts";
import type { Talk } from "../note/talks.ts";
import { drawnQuote, saysOf } from "../window/standing.ts";

export type ThreadRow = Of<typeof listThreads.output>["threads"][number];
export interface Question { readonly filter: ThreadFilter; readonly most: number }
export interface Found { readonly asked: Question; readonly rows: readonly ThreadRow[]; readonly all: number }

const { labels } = commentModule, both = ({ zh, en }: Name): Words => [zh, en];
const words = {
  draft: ["回复未发出", "Reply not sent"],
  resolved: both(threadStates.resolved), unseen: ["标为已解决后又有回复", "Answered after it was resolved"], lost: both(labels.lost),
  gone: ["已删除，仍可阅读", "deleted, can still be read"],
} as const satisfies Record<string, Words>;

/** The most that `comment.list` gives in one answer. */
const AT_ONCE = 100;
const NAME = 140, PASSAGE = 70, LAST = 160;
const cut = (text: string, most: number) => { const letters = Array.from(text.replace(/\s+/g, " ").trim()); return letters.length > most ? letters.slice(0, most - 1).join("").trimEnd() + "…" : letters.join(""); };

/** The threads that fit, asked as an agent asks for them, each answer followed by itself. What was found last stays until the next is there. */
export function findThreads(stay: Stay, life: Life, question: Live<Question | null>) {
  const found = state<Found | null>(null), failed = state<unknown>(null), turn = state(0);
  life.effect(() => {
    const asked = question.value;
    void turn.value;
    failed.value = null;
    if (!asked) { found.value = null; return; }
    const pages: Of<typeof listThreads.output>[] = [], stops: Stop[] = [];
    let over = false;
    const drop = (from: number) => { for (const stop of stops.splice(from)) stop(); pages.splice(from); };
    const page = (at: number, after?: string) => {
      drop(at);
      stops[at] = stay.answer(listThreads, { ...asked.filter, ...after && { after }, most: Math.min(AT_ONCE, asked.most - at * AT_ONCE) }, answer => {
        if (over) return;
        const known = pages[at]?.more, { more } = answer;
        pages[at] = answer;
        if (!more || (at + 1) * AT_ONCE >= asked.most) drop(at + 1);
        else if (more !== known || !pages[at + 1]) return page(at + 1, more);
        found.value = { asked, rows: pages.flatMap(({ threads }) => threads), all: pages[0]!.all };
      }, why => { if (over) return; if (at) page(0); else failed.value = why; });
    };
    page(0);
    return () => { over = true; drop(0); };
  });
  return { found: found as Live<Found | null>, failed: failed as Live<unknown>, again: () => { turn.value += 1; } };
}

const NOWHERE = Number.MAX_SAFE_INTEGER;
/** In the order of the text: what is about the whole note first, what isn't found any more last. */
export function inOrderOfText(rows: readonly ThreadRow[], places: ReadonlyMap<string, NotePassage>): readonly ThreadRow[] {
  const at = new Map(rows.map(row => [row, row.passages.length ? Math.min(...row.passages.map(({ anchor }) => places.get(anchor)?.shown.span?.from ?? NOWHERE)) : -1] as const));
  const began = (row: ThreadRow) => row.first?.at ?? "";
  return [...rows].sort((a, b) => at.get(a)! - at.get(b)! || (began(a) < began(b) ? -1 : began(a) > began(b) ? 1 : a.thread < b.thread ? -1 : 1));
}

export interface TalkOf extends Talk { readonly row: ThreadRow }
export interface TalkNeed {
  readonly places: ReadonlyMap<string, NotePassage>;
  readonly drafted: ReadonlySet<ThreadKey>;
  /** Whether the only person there is wrote it himself. */
  alone(by: { readonly person: string | null; readonly agent: string | null }): boolean;
  /** The first words of what somebody wrote, without the signs of Markdown. */
  previewOf(text: string): string;
  proofOf?(row: ThreadRow): RecordProof | undefined;
}
export function talkOf(row: ThreadRow, { places, drafted, alone, previewOf, proofOf }: TalkNeed): TalkOf {
  const { first, last, passages: [passage], comments: count, thread } = row, by = last?.by;
  const isLost = row.passages.length > 0 && row.passages.every(({ anchor, lost }) => { const now = places.get(anchor)?.shown; return now ? saysOf(now).lost === true : lost === true; });
  const state = [
    ...drafted.has(thread) ? [words.draft] : [], ...row.state === "resolved" ? [words.resolved] : row.state === "resolved-unseen" ? [words.unseen] : [], ...isLost ? [words.lost] : [],
  ];
  return {
    row, thread, count, first: cut(previewOf(first?.start ?? ""), NAME), passage: passage ? cut(drawnQuote(passage.text), PASSAGE) : null,
    last: { who: by && !alone(by) ? asWritten(by.name) : null, at: last?.at ?? null },
    state: state.length ? [state.map(one => one[0]).join("，"), state.map(one => one[1]).join(", ")] : null,
    said: count > 1 && last ? cut(previewOf(last.start), LAST) : null,
    ...(proofOf ? { proof: proofOf(row) } : {}),
  };
}
/** The notes and items of these threads, those with the latest comment first. */
export const groupsOf = (rows: readonly ThreadRow[]): readonly Group[] =>
  [...new Map(rows.map(row => [row.on, { id: row.on, name: asWritten(row.title), ...row.is === "deleted" && { more: words.gone } }])).values()];
