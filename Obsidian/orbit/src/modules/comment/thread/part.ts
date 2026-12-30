import type { Comment, Thread } from "../../../contracts/comment.ts";
import type { FieldsService } from "../../../contracts/editor.ts";
import type { Gesture, Stamp, Stay } from "../../../kernel/index.ts";
import type { Child, Ground, Host, Life, Live, ThreadAuthor, ThreadBody, ThreadEntryAction, ThreadReaction, Words } from "../../../ui/index.ts";
import type { AuthorCredit } from "../rules.ts";
import type { Around } from "./ground.ts";

export interface TrashReads {
  comments(): readonly Comment[];
}

export interface ThreadGround {
  readonly stay: Stay;
  readonly life: Life;
  readonly host: Host;
  readonly ground: Ground;
  readonly fields: FieldsService;
  readonly thread: Live<Thread>;
  readonly closed: Live<Words | null>;
  readonly canRemove: Live<boolean>;
  remove(one: Comment): Promise<void>;
  readonly credit: Live<AuthorCredit>;
  readonly trash?: TrashReads;
  notePath(): string;
  canShare(): boolean;
  author(wrote: Stamp): ThreadAuthor;
  pressed(event: unknown): Gesture | undefined;
  attempt(work: () => PromiseLike<unknown>, options?: { readonly deleting?: boolean }): Promise<boolean>;
  report?(problem: Words | null): void;
  trashChanged?(): void;
}

export interface CommentNote {
  readonly id: string;
  readonly words: Words;
  readonly icon?: string;
  readonly onPress: ThreadEntryAction["onPress"];
}

export interface CommentPart {
  acts?(one: Comment): readonly ThreadEntryAction[];
  body?(one: Comment): ThreadBody | null;
  reactions?(one: Comment): readonly ThreadReaction[];
  notes?(one: Comment, reactions: readonly ThreadReaction[]): readonly CommentNote[];
  beneath?(one: Comment): Child;
}

export interface PartGround extends ThreadGround {
  readonly around: Pick<Around, "fileOf" | "identity">;
}

export type PartOf = (at: PartGround) => CommentPart;
