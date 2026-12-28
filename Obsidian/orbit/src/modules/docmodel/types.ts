import type { NoteCandidate, NoteRefusal, NoteWhy } from "../../contracts/docmodel.ts"
import type { By, Caller, Pages } from "../../kernel/index.ts"
import type { Place, Spot, Version } from "../../shared/markdown/place.ts"
import type { Block, Change, MarkdownTree, Span } from "../../shared/markdown/tree.ts"

declare const proven: unique symbol
/** A place that may be written: followed through every edit since it was read, or named by an `^id` that stands once. What a search has found is another type. */
export type Proven =
  | { readonly [proven]: true; readonly state: "same" | "edited"; readonly at: Spot; readonly by: "edits" | "id" }
  | { readonly [proven]: true; readonly state: "unsure"; readonly candidates: readonly [Spot, ...Spot[]] }
  | { readonly [proven]: true; readonly state: "gone"; readonly near: Block | null }

export type Where = "before" | "after" | "end"
/** Text is written as if the block stood alone: `> `, indents and item numbers are added here. */
export type Edit =
  | { readonly do: "replace"; readonly at: Place; readonly text: string }
  | { readonly do: "remove"; readonly at: Place }
  | { readonly do: "words"; readonly at: Place; readonly find: string; readonly text: string }
  | { readonly do: "insert"; readonly at: Place; readonly where: Where; readonly text: string }
  | { readonly do: "move"; readonly at: Place; readonly to: Place; readonly where: Where }

export type Why = NoteWhy
export type Candidate = NoteCandidate
export type Refused = NoteRefusal
export type No = { readonly ok: false; readonly version: Version | null; readonly refused: readonly Refused[] }
export type Yes = {
  readonly ok: true
  readonly version: Version
  readonly changes: readonly Change[]
  readonly back: readonly Edit[]
  /** false: it stands in the open note, and the file follows with the next save. */
  readonly saved: boolean
  /** It stood there before this call. */
  readonly already: boolean
}
export type Patched = Yes | No

export interface Guard { readonly owner: string; readonly use: string; regions(tree: MarkdownTree): Iterable<Span> }

/** Kept on this device before the first byte moves, so that the same key can be asked again after a crash. */
export interface Intent {
  readonly path: string
  readonly file: string | null
  readonly request: string
  /** What the text was, and what it is to become. */
  readonly was: string
  readonly version: string
  readonly back: readonly Edit[]
  readonly done: boolean
}

export interface Host {
  readonly pages: Pages
  readonly signal: AbortSignal
  readonly guards: () => readonly Guard[]
  readonly intents: { get(key: string): Intent | undefined; set(key: string, intent: Intent, from: Caller | undefined): Promise<void> }
  exists(path: string): boolean
  /** Runs once, soon, however often it is asked for under this name. */
  soon(name: string, run: () => void): void
  /** What stands above an answer whose block is gone. */
  readonly lost: string
  /** Draws an answer that grows; `blocks` are its parts of this moment. */
  mount(box: HTMLElement, path: string, blocks: () => readonly string[], grown: () => void): { draw(): void; end(): void }
  /** The lasting key of a note, if it has one. */
  keyOf(path: string): string | null
}

export interface PatchRequest {
  readonly path: string
  readonly since?: Version | undefined
  readonly edits: readonly Edit[]
  readonly by: By
  readonly key?: string | undefined
  /** Whose call this is, for what is kept under its key. */
  readonly from?: Caller | undefined
  readonly dryRun?: boolean | undefined
}
export interface WriteRequest {
  readonly path: string
  readonly by: By
  readonly key?: string | undefined
  readonly from?: Caller | undefined
  readonly module: string
  readonly undo: "own step" | "none"
  make(tree: MarkdownTree): readonly Change[]
}
