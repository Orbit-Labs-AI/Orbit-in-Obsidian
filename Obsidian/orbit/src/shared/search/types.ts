import type { Answer, Findable, FindInput, LeftOut, limits, Place } from "../../contracts/search.ts";

export const isNote = (path: string) => /\.md$/i.test(path);

/** A file that can be found by its name. Its words count only as long as `changed` and `bytes` are the same. */
export interface NamedFile {
  readonly revision?: number;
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

/** Where one part of a file's words begins in its text, how a place names it, and its page where it has pages. */
export interface WordPart { readonly from: number; readonly at: string; readonly page: number | null }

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
  /** The parts of the words of an attachment, in order; absent for notes and items. */
  readonly parts?: readonly WordPart[];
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
  /** Words whose meaning may stand in other words too, with the quoted ones beside them; empty if every condition is to be met as it is written. */
  readonly free: string;
  /** Whether a sheet meets everything but the free words: quotes, minus and filters hold also for what is found by its meaning. */
  binds(sheet: Sheet, linkedFrom: (path: string) => readonly string[]): boolean;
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
/** A piece of a note or an item whose vector is missing. `of` is the path of the note, or the key of the item with the set in which it came. */
export interface Wanted { readonly digest: string; readonly of: { readonly path: string; readonly revision: number | undefined } | { readonly item: string; readonly set: string }; readonly words: string }
export type ToIndex =
  /** Files that may be found, new or changed since, and the paths of those that are gone. */
  | { readonly do: "files"; readonly files: readonly NamedFile[]; readonly gone: readonly string[]; readonly whole?: true }
  /**
   * What one eye may see of other modules: for a person while his search is open, for an agent during one ask.
   * `begins` replaces the set, further parts add to it; null forgets it. Nothing of it is ever written down.
   */
  | {
    readonly do: "items"; readonly set: string; readonly begins: boolean; readonly items: readonly (Findable & { readonly kind: string })[] | null;
    /** Nothing private was read for it, so vectors may be made of it. */
    readonly shared?: boolean;
    /** With this part the set holds everything that is shared. */
    readonly whole?: boolean;
  }
  /** The words of a file, because the worker asked for them; null if they can't be read now. `deferred` marks a background read paused by the OCR gate, not a final answer. */
  | { readonly do: "text"; readonly path: string; readonly changed: number; readonly bytes: number; readonly text: string | null; readonly parts?: readonly WordPart[]; readonly left?: LeftOut; readonly deferred?: true }
  /** The room in characters, and whether all notes are to be read before anybody asks. */
  | { readonly do: "hold"; readonly room: number; readonly ahead: boolean; readonly inside?: boolean }
  | { readonly do: "ask"; readonly ask: number; readonly input: FindInput; readonly limits: typeof limits; readonly today: string; readonly set: string | null; /** The vector of the question, to find also by meaning. */ readonly sense?: Int8Array }
  /** Finds by meaning from now on, with vectors of this fingerprint and passages of at most so many characters. Null: no longer; with `forget` the kept vectors go too. */
  | { readonly do: "meaning"; readonly home: string; readonly by: { readonly fingerprint: string; readonly most: number } | null; readonly forget?: boolean }
  /** Asks for the next pieces without a vector, at most so many with so many characters together. The answer comes when there are any. */
  | { readonly do: "lacking"; readonly most: number; readonly characters: number }
  /** What was made of them. The refused ones aren't asked for again. */
  | { readonly do: "vectors"; readonly made: readonly (readonly [digest: string, vector: Int8Array])[]; readonly refused: readonly string[] }
  | { readonly do: "stop"; readonly ask: number };

export type FromIndex =
  /** Everything found so far; the last one of an ask has `last`. */
  | { readonly is: "found"; readonly ask: number; readonly answer: Answer; readonly last: boolean }
  | { readonly is: "refused"; readonly ask: number; readonly code: "bad-words"; readonly wrong: Wrong }
  /** Words that are needed, the most urgent first. Whoever reads sends `text` for each. */
  | { readonly is: "wants"; readonly paths: readonly string[]; readonly ahead?: true }
  | { readonly is: "passages"; readonly passages: readonly Wanted[] }
  /** The vectors can't be kept on this device, so none are made any more: each start would pay for them again. */
  | { readonly is: "unkept"; readonly why: "disk" | "unlike" }
  | { readonly is: "holds"; /** Notes that can be found by meaning. */ readonly meant?: number; readonly readingAhead: boolean; readonly notes: { readonly read: number; readonly all: number }; readonly characters: number };
