import type { NoteDay, Writer } from "../../contracts/metrics.ts";
import type { DayTerm } from "../../shared/writing/terms.ts";

/** The key of a note, from `noteKey`. The worker never learns a path. */
type Note = string;
type Day = string;

/** A note as it is now. `text` is null when it is gone. */
export interface Seen { readonly note: Note; readonly title: string; readonly bytes: number; readonly changed: number; readonly text: string | null }

export type Commit = {
  readonly id: string; readonly day: Day; readonly hour: number;
  /** Null where nobody knows who the author is. */
  readonly person: string | null;
  readonly isAgents: boolean;
  readonly changes: readonly { readonly note: Note; readonly was: Note | null; readonly title: string; readonly apart: boolean; readonly isTyped: boolean; readonly isAgents: boolean; readonly before: string | null; readonly after: string | null }[];
};

export type Command =
  /** `store` names the store of this vault and device. Other `rules` than last time let Git's part begin anew. */
  | { readonly do: "open"; readonly store: string; readonly rules: string }
  /** At the start: what stands in the vault. The answer is `wants`, the notes that are new or differ. */
  | { readonly do: "compare"; readonly notes: readonly (readonly [note: Note, bytes: number, changed: number])[] }
  /** The first count of a vault writes no words into a day. */
  | { readonly do: "know"; readonly seen: Seen }
  | { readonly do: "count"; readonly seen: Seen; readonly by: Writer | "arrived"; readonly isAgents: boolean; readonly apart: boolean; readonly day: Day; readonly hour: number }
  | { readonly do: "move"; readonly from: Note; readonly to: Note; readonly title: string; readonly day: Day }
  | { readonly do: "attach"; readonly day: Day; readonly apart: boolean }
  /** These days are in the log now, as far as `mark`. */
  | { readonly do: "kept"; readonly mark: number }
  /** Git's part: where it stands, commits newest first, then the texts that the worker asked for. */
  | { readonly do: "past"; readonly ask: number }
  | { readonly do: "commits"; readonly commits: readonly Commit[]; readonly oldest: boolean }
  | { readonly do: "contents"; readonly contents: readonly (readonly [id: string, bytes: ArrayBuffer | null])[] }
  | { readonly do: "read"; readonly ask: number; readonly from: Day; readonly to: Day };

export type OpenDay = {
  readonly day: Day; readonly shared: Readonly<Record<Note, NoteDay>>; readonly apart: Readonly<Record<Note, NoteDay>>;
  readonly changes: number; readonly attachments: number; readonly arrived: { readonly notes: number; readonly words: number; readonly cut: number }; readonly mentions: Readonly<Record<string, number>>;
};
export type Reply =
  /** `memory`: the store can't be used, so nothing outlives this session. */
  | { readonly is: "open"; readonly store: "kept" | "memory"; readonly isNew: boolean }
  | { readonly is: "wants"; readonly notes: readonly Note[] }
  /** Whole days that aren't in the log yet. */
  | { readonly is: "days"; readonly mark: number; readonly days: readonly OpenDay[]; readonly vault: { readonly notes: number; readonly words: number } }
  | { readonly is: "past"; readonly ask: number; readonly head: string | null }
  | { readonly is: "wants-contents"; readonly ids: readonly string[] }
  | { readonly is: "counted"; readonly commits: number; readonly days: readonly { readonly day: Day; readonly person: string | null; readonly notes: Readonly<Record<Note, NoteDay>>; readonly apart: Readonly<Record<Note, NoteDay>>; readonly commits: number }[] }
  | { readonly is: "read"; readonly ask: number; readonly days: readonly { readonly day: Day; readonly hours: readonly number[]; readonly terms: readonly DayTerm[] }[] }
  | { readonly is: "failed"; readonly what: "store" | "counting" };
