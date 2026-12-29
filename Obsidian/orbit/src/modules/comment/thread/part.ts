import type { Comment, Thread } from "../../../contracts/comment.ts";
import type { FieldsService } from "../../../contracts/editor.ts";
import type { Gesture, Stamp, Stay } from "../../../kernel/index.ts";
import type { Child, Ground, Host, Life, Live, ThreadAuthor, ThreadBody, ThreadEntryAction, ThreadReaction, Words } from "../../../ui/index.ts";

/** What one drawing of a thread lends to its parts, in the dialog, the sidebar, the margin and the details of an item alike. */
export interface ThreadGround {
  readonly stay: Stay;
  readonly life: Life;
  readonly host: Host;
  readonly ground: Ground;
  readonly fields: FieldsService;
  /** As `readThread` shows it. */
  readonly thread: Live<Thread>;
  /** Why nobody can write here now; null where one can. */
  readonly closed: Live<Words | null>;
  /** Where links and pictures in the words start from. */
  notePath(): string;
  author(wrote: Stamp): ThreadAuthor;
  pressed(event: unknown): Gesture | undefined;
  /** True once it is done. Otherwise the reason stands above the thread. */
  attempt(work: () => PromiseLike<unknown>): Promise<boolean>;
}

export interface CommentNote {
  readonly id: string;
  readonly words: Words;
  readonly onPress?: ThreadEntryAction["onPress"];
}

/** What one function adds to every comment of a thread. Each has a file of its own in this folder and one line in `parts.ts`, whose order is the order of the actions. */
export interface CommentPart {
  acts?(one: Comment): readonly ThreadEntryAction[];
  /** In place of the words, such as the field in which they are changed. */
  body?(one: Comment): ThreadBody | null;
  reactions?(one: Comment): readonly ThreadReaction[];
  /** Beside the time, such as "changed". */
  notes?(one: Comment): readonly CommentNote[];
  beneath?(one: Comment): Child;
}

export type PartOf = (at: ThreadGround) => CommentPart;
