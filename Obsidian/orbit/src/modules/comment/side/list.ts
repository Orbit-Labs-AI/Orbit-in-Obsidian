import { commentModule, listThreads, threadStates, type NotePassage, type ThreadFilter, type ThreadKey } from "../../../contracts/comment.ts";
import type { Name, Of, Stay, Stop } from "../../../kernel/index.ts";
import {
  asWritten, fill, h, list, state, Time,
  type Child, type Entries, type Life, type Live, type RowStay, type ToolbarAction, type Words,
} from "../../../ui/index.ts";
import { drawnQuote, saysOf } from "../window/standing.ts";

export type ThreadRow = Of<typeof listThreads.output>["threads"][number];
export interface Question { readonly filter: ThreadFilter; readonly most: number }
export interface Found { readonly asked: Question; readonly rows: readonly ThreadRow[]; readonly all: number }

const { labels } = commentModule, both = ({ zh, en }: Name): Words => [zh, en];
const words = {
  quote: ["「{words}」", "“{words}”"], who: ["最后评论的人", "Last comment by"], when: ["最后评论的时间", "Last comment"], draft: ["回复未发出", "Reply not sent"],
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

export interface ThreadListOptions {
  readonly label: Words;
  /** Under which name this device remembers what is unfolded. */
  readonly place: string;
  /** Where one was in the list stays while a thread is open. */
  readonly stay: RowStay;
  /** Of many notes and items: each has a heading. */
  readonly grouped: boolean;
  readonly places: Live<ReadonlyMap<string, NotePassage>>;
  readonly drafted: Live<ReadonlySet<ThreadKey>>;
  /** Who works alone need not read his own name on every line; null leaves it out. */
  nameOf(row: ThreadRow): string | null;
  /** The first words of what somebody wrote, without the signs of Markdown. */
  previewOf(text: string): string;
  onOpen(row: ThreadRow): unknown;
  actions(row: ThreadRow): readonly ToolbarAction[];
}

export function threadList({ label, place, stay, grouped, places, drafted, nameOf, previewOf, onOpen, actions }: ThreadListOptions): (rows: readonly ThreadRow[]) => Child {
  const passageOf = (row: ThreadRow) => row.passages[0];
  const isLost = (row: ThreadRow) => row.passages.length > 0 && row.passages.every(({ anchor, lost }) => { const now = places.value.get(anchor)?.shown; return now ? saysOf(now).lost === true : lost === true; });
  const entries: Omit<Entries<ThreadRow>, "rows"> = {
    label, place, empty: "",
    id: row => row.thread,
    name: row => cut(previewOf(row.first?.start ?? ""), NAME),
    after: row => {
      const said: Words[] = [
        ...drafted.value.has(row.thread) ? [words.draft] : [],
        ...row.state === "resolved" ? [words.resolved] : row.state === "resolved-unseen" ? [words.unseen] : [],
        ...isLost(row) ? [words.lost] : [],
      ];
      return said.length ? [said.map(one => one[0]).join("，"), said.map(one => one[1]).join(", ")] as Words : null;
    },
    belongs: row => { const passage = passageOf(row); return passage ? fill(words.quote, { words: cut(drawnQuote(passage.text), PASSAGE) }) : null; },
    facts: [
      { id: "who", name: words.who, width: 110, draw: nameOf },
      { id: "when", name: words.when, width: 90, end: true, draw: row => row.last?.at ? h(Time, { at: row.last.at }) : null },
    ],
    more: row => row.comments > 1 && row.last ? cut(previewOf(row.last.start), LAST) : null,
    ...grouped && { group: (row: ThreadRow) => row.on },
    onOpen, actions,
  };
  return rows => list<ThreadRow>({
    ...entries, rows, stay,
    ...grouped && { groups: [...new Map(rows.map(row => [row.on, { id: row.on, name: asWritten(row.title), ...row.is === "deleted" && { more: words.gone } }])).values()] },
  });
}
