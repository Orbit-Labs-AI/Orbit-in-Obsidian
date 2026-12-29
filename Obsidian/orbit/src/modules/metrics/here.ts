import type { History, NoteDay } from "../../contracts/metrics.ts";
import type { Day } from "../../kernel/index.ts";
import type { DayTerm } from "../../shared/writing/terms.ts";

/** What one person wrote on one day, as Git tells it here. Null where nobody knows who the author of a commit is. */
export interface PastDay {
  readonly day: Day;
  readonly person: string | null;
  readonly notes: Readonly<Record<string, NoteDay>>;
  readonly commits: number;
}

/** What only this device knows, for a span of days. The numbers add it to the records that everybody has. */
export interface HereDays {
  /** Notes that were changed in each hour of a day, from 0 to 23. */
  readonly hours: ReadonlyMap<Day, readonly number[]>;
  readonly terms: ReadonlyMap<Day, readonly DayTerm[]>;
  /** What this device counted and hasn't put into the log yet, whole days. They take the place of its own records. */
  readonly open: ReadonlyMap<Day, { readonly shared: Readonly<Record<string, NoteDay>>; readonly apart: Readonly<Record<string, NoteDay>> }>;
  /** What Git tells of people whose days aren't in the log. */
  readonly past: readonly PastDay[];
  readonly history: History;
  /** While Git is read: how many commits of how many. */
  readonly reading: { readonly done: number; readonly all: number } | null;
}
export interface Here {
  read(from: Day, to: Day, signal: AbortSignal): Promise<HereDays>;
  /** All notes of the vault as they stand, for the overview. Null while they are being counted for the first time. */
  readonly vault: { readonly notes: number; readonly words: number } | null;
}
