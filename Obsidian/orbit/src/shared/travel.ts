import type { MarkdownReader } from "../contracts/export.ts";
import type { Change } from "./markdown/tree.ts";

export interface Diagram { readonly info: string; readonly source: string }
export interface TravelWays {
  /** `github` and what understands the same draws callouts, formulas, diagrams and footnotes itself; `plain` may be any editor or a mail. */
  readonly reader: MarkdownReader;
  /** For the names of callouts that a reader doesn't know. */
  readonly language: "zh" | "en";
  /** Whether a single line end shows as a line break, as it does in Obsidian unless strict line breaks are on. */
  readonly breaks: boolean;
  /** Where the picture of a diagram lies beside the text. Asked like the ways of `outgo`: call `travel` once, draw what `diagrams` names, call it again. Without an answer the source stays as code. */
  readonly drawn?: (diagram: Diagram) => string | null;
}
export interface Travelled {
  /** `apply(text, changes)`; without changes where the author's own way of writing shows everywhere. */
  readonly text: string;
  readonly changes: readonly Change[];
  readonly diagrams: readonly Diagram[];
}
/**
 * The second step on the way out. `outgoing.ts` has decided what leaves the vault; this only changes how it is written, so that
 * it shows elsewhere what Obsidian showed. It brings nothing from the vault, and every word of the text is still there afterwards.
 */
export type Travel = (text: string, ways: TravelWays) => Travelled;

/** The address of each heading, in their order, as GitHub makes it: `Tides & winds` is `tides--winds`, and the second of the same name ends in `-1`. */
export type Slugs = (headings: readonly string[]) => readonly string[];

export interface Part { readonly title: string; readonly text: string }
/** Several notes as one text: each title above its note, headings below it, and the labels of footnotes and link definitions kept apart. */
export type Join = (parts: readonly Part[]) => string;
