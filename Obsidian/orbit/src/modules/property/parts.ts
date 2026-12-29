import type { ManagedNotes } from "../../contracts/docmodel.ts";
import type { About, NoteChange, PageType, propertyModule, PropertyHost, PropertyReads, reasons } from "../../contracts/property.ts";
import type { Caller, Context, Day, Implementation } from "../../kernel/index.ts";

/** Which properties a note is meant to have: by the setting of the workspace and by where the note is. */
export type Scheme = "none" | "dates" | "four" | "seven";
export type SetValues = {
  readonly added?: Day; readonly updated?: Day; readonly Agent?: readonly string[]; readonly Types?: readonly PageType[];
  readonly Author?: readonly string[]; readonly Owner?: string | null; readonly Reviewer?: readonly string[];
};
export interface Choice { readonly tags: ReadonlySet<string>; readonly properties: ReadonlySet<string> }

/** What tidying makes of the head of one note. `before` and `after` are the whole head with its fences; the text below is never part of it. */
export interface Plan {
  readonly refused: keyof typeof reasons | "drawing" | null;
  readonly before: string;
  readonly after: string;
  readonly changes: readonly NoteChange[];
  readonly kept: readonly string[];
  readonly tags: readonly string[];
  readonly own: readonly { readonly name: string; readonly value: string }[];
}
export interface Rules {
  /** Old names, order and form into the scheme. */
  tidy(note: string, scheme: Scheme, choice: Choice): Plan;
  /** Only the named properties; every other byte stays. */
  set(note: string, values: SetValues, scheme: Scheme): Plan;
  read(path: string, values: Readonly<Record<string, unknown>>): About;
  /** Whether the title, a folder or another property says what the tag says. */
  isSaid(tag: string, note: { readonly path: string; readonly types: readonly string[]; readonly agents: readonly string[] }): boolean;
}

/** What every part gets from index.ts. */
export interface Desk {
  readonly context: Context;
  readonly rules: Rules;
  readonly host: PropertyHost;
  /** This module's own way into notes; index.ts gets it through `property.notes`, soon after docmodel has started. */
  readonly notes: Promise<ManagedNotes>;
  schemeOf(path: string): Scheme;
}

type Doing = Implementation<typeof propertyModule>["operations"];
export type TidyPart = (desk: Desk) => Pick<Doing, "continueTidy" | "dropRun" | "keepRun" | "listChanges" | "tidyAll" | "tidyNote" | "undoTidy">;
export type PeoplePart = (desk: Desk) => Pick<Doing, "getProperties" | "handOver" | "updatePeople" | "updateProperties"> & { readonly reads: PropertyReads };
/** Follows what the person writes, for as long as the module runs. */
export type CreditPart = (desk: Desk, caller: Caller) => void;
/** Draws people and agents in the properties and in the title bar. */
export type FieldsPart = (desk: Desk) => void;
