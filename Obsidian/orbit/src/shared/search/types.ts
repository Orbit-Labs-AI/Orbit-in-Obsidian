import type { Answer, Findable, FindInput, limits, Place } from "../../contracts/search.ts";

/** A file that can be found by its name. Its words count only as long as `changed` and `bytes` are the same. */
export interface NamedFile {
  readonly path: string;
  readonly changed: number;
  readonly created: number | null;
  readonly bytes: number;
}

export const blockKinds = ["properties", "heading", "text", "table", "todo", "done", "code"] as const;
/** The blocks of a text in its order, in four columns, because a large vault has hundreds of thousands. `level` is that of a heading, otherwise 0. */
export interface Blocks {
  readonly from: Uint32Array;
  readonly to: Uint32Array;
  readonly kind: Uint8Array;
  readonly level: Uint8Array;
}

/** What a question is held against: a note, the words of an attachment, or an item of another module, all in this one form. */
export interface Sheet {
  readonly title: string;
  readonly path: string | null;
  readonly aliases: readonly string[];
  readonly text: string;
  readonly blocks: Blocks;
  readonly tags: readonly string[];
  /** null: the property is there without a value. */
  readonly properties: Readonly<Record<string, readonly string[] | null>>;
  /** Paths, or the words of the link where no file has that name. */
  readonly links: readonly string[];
}

export interface Span { readonly from: number; readonly to: number }
/** Where a sheet meets a question: in its title and in its text. */
export interface Fit { readonly title: readonly Span[]; readonly text: readonly Span[] }

/** One condition of a question in words, as a person can take it away again. */
export interface Condition { readonly from: number; readonly to: number; readonly says: { readonly zh: string; readonly en: string }; readonly not: boolean }
export interface Wrong { readonly at: number; readonly says: { readonly zh: string; readonly en: string }; /** More typing may mend it, such as a quotation mark that is still open. */ readonly open: boolean }
export interface ReadWords {
  readonly conditions: readonly Condition[];
  readonly wrong: Wrong | null;
  /** The plain words, to be held against names with small typos and pinyin; empty if operators say more than words. */
  readonly names: string;
  readonly linkedFrom?: readonly string[];
  /** `linkedFrom` gives the links of a note; only linked-from: asks for them. */
  test(sheet: Sheet, linkedFrom: (path: string) => readonly string[]): Fit | null;
}
/** `src/shared/search/words.ts`: from what a person typed to a test. */
export type ReadQuestion = (words: string, matchCase: boolean) => ReadWords;

/** `src/workers/index/note.ts`: from the text of a note to its sheet. */
export type SheetOf = (path: string, text: string, pathOf: (link: string, from: string) => string | null) => Sheet;
/** `src/workers/index/excerpt.ts`: the first `most` places that are to be shown, with the version of the text. */
export type PlacesOf = (sheet: Sheet, fit: Fit, most: number) => { readonly version: string; readonly places: readonly Place[] };

/** Files and items go over in parts of at most this many, so that the window never waits: 5,000 items at once take 13 ms. */
export const atOnce = 500;

export function* batches<T>(rows: Iterable<T>) {
  let part: T[] = [];
  for (const row of rows) {
    part.push(row);
    if (part.length === atOnce) { yield part; part = []; }
  }
  if (part.length) yield part;
}
export type ToIndex =
  /** Files that may be found, new or changed since, and the paths of those that are gone. */
  | { readonly do: "files"; readonly files: readonly NamedFile[]; readonly gone: readonly string[] }
  /**
   * What one eye may see of other modules: for a person while his search is open, for an agent during one ask.
   * `begins` replaces the set, further parts add to it; null forgets it. Nothing of it is ever written down.
   */
  | { readonly do: "items"; readonly set: string; readonly begins: boolean; readonly items: readonly (Findable & { readonly kind: string })[] | null }
  /** The words of a file, because the worker asked for them; null if they can't be read now. */
  | { readonly do: "text"; readonly path: string; readonly changed: number; readonly bytes: number; readonly text: string | null }
  /** The room in characters, and whether all notes are to be read before anybody asks. */
  | { readonly do: "hold"; readonly room: number; readonly ahead: boolean }
  | { readonly do: "ask"; readonly ask: number; readonly input: FindInput; readonly limits: typeof limits; readonly today: string; readonly set: string | null }
  | { readonly do: "stop"; readonly ask: number };

export type FromIndex =
  /** Everything found so far; the last one of an ask has `last`. */
  | { readonly is: "found"; readonly ask: number; readonly answer: Answer; readonly last: boolean }
  | { readonly is: "refused"; readonly ask: number; readonly code: "bad-words"; readonly wrong: Wrong }
  /** Words that are needed, the most urgent first. Whoever reads sends `text` for each. */
  | { readonly is: "wants"; readonly paths: readonly string[] }
  | { readonly is: "holds"; readonly readingAhead: boolean; readonly notes: { readonly read: number; readonly all: number }; readonly characters: number };
