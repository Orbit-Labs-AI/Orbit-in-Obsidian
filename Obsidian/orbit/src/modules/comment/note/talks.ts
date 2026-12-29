import type { ThreadKey } from "../../../contracts/comment.ts";
import {
  fill, h, list, sentence, Time,
  type Child, type Entries, type Fact, type Group, type RowStay, type ToolbarAction, type Words,
} from "../../../ui/index.ts";
import { words } from "../window/words.ts";

/** A thread as it stands in a list. */
export interface Talk {
  readonly thread: ThreadKey;
  /** How it began. */
  readonly first: string;
  /** The first of the words it is about; null where it is about the whole. */
  readonly passage: string | null;
  readonly count: number;
  /** Nobody is named where that would be the only person there is. */
  readonly last: { readonly who: Words | null; readonly at: string | null };
  /** What one has to know before one opens it. */
  readonly state?: Words | null;
  /** The last words, where the list is all that one sees of the thread. */
  readonly said?: string | null;
}

const facts: readonly Fact<Talk>[] = [
  { id: "count", name: words.replyCount, width: 72, end: true, draw: ({ count }) => count === 2 ? words.oneReply : count > 2 && fill(words.replies, { n: count - 1 }) },
  { id: "last", name: words.lastSaid, width: 184, end: true, draw: ({ last: { who, at } }) => who && at ? sentence(words.lastBy, { who, when: h(Time, { at }) }) : who ?? (at && h(Time, { at })) },
];
const rowOf: Pick<Entries<Talk>, "id" | "name" | "after" | "belongs" | "more" | "facts"> = {
  id: ({ thread }) => thread,
  name: ({ first }) => first,
  after: ({ state }) => state ?? null,
  belongs: ({ passage }) => passage ? fill(words.passage, { words: passage }) : null,
  more: ({ said }) => said ?? null,
  facts,
};

export interface TalksOptions<T extends Talk> {
  /** Under which name this device remembers what is unfolded. */
  readonly id: string;
  readonly label: Words;
  readonly rows: readonly T[];
  onOpen(row: T): unknown;
  readonly actions?: (row: T) => readonly ToolbarAction[];
  /** Of several notes and items: each has a heading. */
  readonly groups?: readonly Group[];
  readonly group?: (row: T) => string;
  readonly stay?: RowStay;
}

/** The one drawing of threads in a list: in the dialog, in the details of an item and in the sidebar. */
export const talks = <T extends Talk>({ id, label, rows, onOpen, ...more }: TalksOptions<T>): Child =>
  list<T>({ ...rowOf as unknown as Pick<Entries<T>, keyof typeof rowOf>, label, place: "comment." + id, empty: words.bare, rows, onOpen, ...more });
