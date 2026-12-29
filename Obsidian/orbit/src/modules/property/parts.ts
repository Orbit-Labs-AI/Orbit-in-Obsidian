import type { ManagedNotes } from "../../contracts/docmodel.ts";
import type { About, NoteChange, PageType, propertyModule, PropertyHost, PropertyReads, reasons, Tidied } from "../../contracts/property.ts";
import type { Context, Day, Implementation, Words } from "../../kernel/index.ts";

/** Which properties a note is meant to have: by the setting of the workspace and by where the note is. */
export type Scheme = "none" | "dates" | "four" | "seven";
/** One note as the rules see it. Its path tells a drawing and the board of a member. The text has LF and no byte order mark, as docmodel gives it. */
export interface NoteAt { readonly path: string; readonly text: string; readonly scheme: Scheme }
export type SetValues = {
  readonly added?: Day; readonly updated?: Day; readonly Agent?: readonly string[]; readonly Types?: readonly PageType[];
  readonly Author?: readonly string[]; readonly Owner?: string | null; readonly Reviewer?: readonly string[];
};
export interface Choice { readonly tags: ReadonlySet<string>; readonly properties: ReadonlySet<string> }

/** What tidying makes of the head of one note. `before` and `after` are the whole head with its fences; the text below is never part of it. */
export interface Plan {
  readonly refused: keyof typeof reasons | "drawing" | null;
  /** What exactly is in the way, in a sentence, and in which line of the note. */
  readonly stands?: { readonly says: Words; readonly line: number | null };
  readonly before: string;
  readonly after: string;
  readonly changes: readonly NoteChange[];
  /** They stand there, and stay because their value is not clear. */
  readonly kept: readonly string[];
  /** The scheme has them and the note doesn't. They are told, never guessed. */
  readonly missing: readonly string[];
  readonly tags: readonly string[];
  readonly own: readonly { readonly name: string; readonly value: string }[];
}
export interface Rules {
  /** Old names, order and form into the scheme. */
  tidy(note: NoteAt, choice: Choice): Plan;
  /** Only the named properties; every other byte stays. */
  set(note: NoteAt, values: SetValues): Plan;
  /** What the scheme doesn't have isn't read either: without an owner in the scheme nobody owns a note by its properties. */
  read(note: Pick<NoteAt, "path" | "scheme">, values: Readonly<Record<string, unknown>>): About;
  /** Whether the title, a folder or another property says what the tag says. */
  isSaid(tag: string, note: { readonly path: string; readonly types: readonly string[]; readonly agents: readonly string[] }): boolean;
}

/** Somebody who can be named in a property: `key` is what stands there. Whoever has left may stay in a note, and can't be added. */
export interface Member { readonly key: string; readonly name: string; readonly left: boolean }

/** What every part gets from index.ts. */
export interface Desk {
  readonly context: Context;
  readonly rules: Rules;
  readonly host: PropertyHost;
  /** This module's own way into notes; index.ts gets it through `property.notes`, soon after docmodel has started. */
  readonly notes: Promise<ManagedNotes>;
  /** The members of the team as they are now; none alone. */
  members(): readonly Member[];
  schemeOf(path: string): Scheme;
  /** Orbit writes nothing here, whatever the scheme: the archive, a template, an excluded or hidden folder. */
  isLeftAlone(path: string): boolean;
}

type Doing = Implementation<typeof propertyModule>["operations"];
export type TidyPart = (desk: Desk, finished?: (result: Tidied) => void) => Pick<Doing, "continueTidy" | "getRun" | "listChanges" | "listRuns" | "saveRun" | "takeOver" | "tidyAll" | "tidyNote" | "undoTidy">;
export type PeoplePart = (desk: Desk) => Pick<Doing, "getProperties" | "handOver" | "saveHandover" | "updatePeople" | "updateProperties"> & { readonly reads: PropertyReads };
/** Hears what the person types, for as long as the module runs. Each callback of the context brings its own caller; the one of the start is over by then. */
export type CreditPart = (desk: Desk) => Pick<Doing, "creditNote">;
/** Draws people and agents in the properties and in the title bar. */
export type FieldsPart = (desk: Desk) => (() => void) | undefined;
