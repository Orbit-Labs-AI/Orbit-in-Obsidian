export type MatchReason = "name" | "reading" | "oldName" | "symptom";

export type MatchField = "name" | "altName" | "oldName" | "symptom";

export interface MatchRange {
  readonly start: number;
  readonly end: number;
}

export interface FieldScore {
  readonly score: number;
  readonly reason: MatchReason;
  readonly utf16Spans?: readonly (readonly [number, number])[];
  readonly cpIndices?: readonly number[];
}

export interface MatchEntry<T = unknown> {
  readonly id: string;
  readonly name: string;
  readonly altName?: string;
  readonly oldNames?: readonly string[];
  readonly symptoms?: readonly string[];
  readonly recentAt?: number;
  readonly boost?: number;
  readonly data?: T;
}

export interface MatchHit<T = unknown> {
  readonly id: string;
  readonly entry: MatchEntry<T>;
  readonly score: number;
  readonly reason: MatchReason;
  readonly field: MatchField;
  readonly matchedText: string;
  readonly ranges: readonly MatchRange[];
}

export interface MatchWork {
  readonly scanned: number;
  readonly narrowed: boolean;
  readonly scored: number;
  readonly fieldChecks: number;
}

export interface SearchOptions<T = unknown> {
  readonly limit?: number;
  readonly now?: number;
  readonly recentIds?: readonly string[];
  readonly filter?: (entry: MatchEntry<T>) => boolean;
}

export interface SearchResult<T = unknown> {
  readonly hits: readonly MatchHit<T>[];
  readonly total: number;
  readonly work: MatchWork;
}

export interface MatchIndex<T = unknown> {
  readonly size: number;
  search(query: string, options?: SearchOptions<T>): readonly MatchHit<T>[];
  searchDetailed(query: string, options?: SearchOptions<T>): SearchResult<T>;
  set(entry: MatchEntry<T>): void;
  delete(id: string): boolean;
  has(id: string): boolean;
  get(id: string): MatchEntry<T> | undefined;
  markUsed(id: string, at?: number): void;
  clearHistory(): void;
}

export interface FoldedText {
  readonly text: string;
  readonly codes: Uint32Array;
  readonly rawStart: Int32Array;
  readonly rawEnd: Int32Array;
}
