import type { NoteEdit, NoteWritten } from "../../contracts/docmodel.ts";
import type { CheckedNote, FoundInNote, NoteFinding, NoteRepair } from "../../contracts/lint.ts";
import type { NoteLinks } from "../../contracts/lifecycle.ts";
import type { Caller, Eye, Stop } from "../../kernel/index.ts";
import type { Change, MarkdownTree } from "../../shared/markdown/tree.ts";

/** What the rules about links ask of the vault. It is handed in, so that the rules stay pure. */
export interface Surroundings extends Pick<NoteLinks, "write"> {
  follow(link: string, from: string): ReturnType<NoteLinks["follow"]>;
  /** Names of notes or files that resemble this one, the likeliest first, as a link in the note would write them. */
  near(name: string, from: string): readonly string[];
  /** Headings and block IDs of a note, as the part of a link behind `#`. */
  places(path: string): Promise<readonly string[]>;
}
/** The rules that every note has: all of `noteRules`. */
export type CheckNote = (note: CheckedNote, around: Surroundings) => Promise<readonly NoteFinding[]>;
/** One `docmodel.patch` that makes exactly these changes; null where the places of a note can't say them. */
export type AsEdits = (tree: MarkdownTree, changes: readonly Change[]) => readonly NoteEdit[] | null;

/** A finding with its repairs as the rule gave them: the view patches or presses, an agent gets the same as `edits` or `call`. */
export interface Found extends Omit<FoundInNote, "repairs"> { readonly repairs: readonly NoteRepair[] }
export interface Checked {
  readonly path: string;
  /** For `since`; null while a folder is looked through. */
  readonly version: string | null;
  readonly findings: readonly Found[];
}
export interface Progress { readonly notes: readonly Checked[]; readonly looked: number; readonly all: number; readonly unread: readonly string[] }

/** What the module knows about notes at this moment. The list, the marks in the text and the operation all ask here. */
export interface Desk {
  /** The findings of a note as it stands, now and again whenever its text has rested, a file has come or gone, or a rule asks for it. All who follow one note share one look. */
  follow(path: string, show: (now: Checked) => void): Stop;
  /** Every note of a folder, or of the vault with an empty name, until the signal of the eye ends. */
  through(folder: string, eye: Eye, show: (so: Progress) => void): Promise<void>;
  /** One step of undo in this note. Several findings are mended together or not at all. */
  repair(checked: Checked, repairs: readonly NoteRepair[], caller: Caller): Promise<NoteWritten>;
}
