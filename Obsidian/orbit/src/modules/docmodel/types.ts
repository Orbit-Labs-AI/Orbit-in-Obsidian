import type { NoteCandidate, NoteRefusal, NoteWhy } from "../../contracts/docmodel.ts"
import type { By, Pages, RequestVia } from "../../kernel/index.ts"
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
  | { readonly do: "pin"; readonly at: Place; readonly text: string }
  | { readonly do: "unpin"; readonly at: Place; readonly text: string }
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
  readonly rawBack?: readonly Change[]
  readonly back: readonly Edit[]
  /** false: it stands in the open note, and the file follows with the next save. */
  readonly saved: boolean
  /** It was written before this call, once. Whoever has changed or undone it since was free to. */
  readonly already: boolean
  /** What the note was right after that. */
  readonly wrote?: Version
  /** Only in a dry run with a key: what was noted about the write that had it. */
  readonly kept?: Intent["state"]
}
export type Patched = Yes | No

export interface Guard { readonly owner: string; readonly use: string; readonly isSealed?: boolean; regions(tree: MarkdownTree): Iterable<Span> }

/**
 * Kept on this device before the first byte moves, so that the same key can be asked again after a crash.
 * `meant`: about to be written. `pending`: it was written into the text, and nobody knows yet whether the disk has it. `saved`: the disk has had it.
 */
export interface Intent {
  readonly path: string
  readonly file: string | null
  readonly request: string
  /** What the text was, and what it is to become. */
  readonly was: string
  readonly version: string
  readonly rawBack?: string
  readonly back: readonly Edit[]
  readonly state: "meant" | "pending" | "saved"
}

export interface Host {
  readonly pages: Pages
  readonly signal: AbortSignal
  readonly guards: () => readonly Guard[]
  /** `drop`: it is certain that nothing was written. */
  readonly intents: { get(key: string): Intent | undefined; set(key: string, intent: Intent): Promise<void>; drop(key: string): Promise<void> }
  exists(path: string): boolean
  /** The file as it is on the disk, also while the note is open. */
  disk(path: string): Promise<string>
  /** Runs once, soon, however often it is asked for under this name. */
  soon(name: string, run: () => void): void
  /** What stands above an answer whose block is gone. */
  readonly lost: string
  /** Draws an answer that grows; `blocks` are its parts of this moment. */
  mount(box: HTMLElement, path: string, blocks: () => readonly string[], grown: () => void): { draw(): void; end(): void }
}

/** Asked in every turn: throws if the caller may not do there any more what he is about to do, and gives the lasting key of the note at this path. */
export type CheckNote = ((path: string) => string | null) & { readonly requested?: RequestVia | undefined }

export interface PatchRequest {
  readonly check?: CheckNote | undefined
  readonly path: string
  readonly since?: Version | undefined
  readonly edits: readonly Edit[]
  readonly by: By
  readonly key?: string | undefined
  readonly dryRun?: boolean | undefined
  readonly life?: AbortSignal | undefined
  ask?(before?: string, after?: string): void
}
export interface WriteRequest {
  readonly dryRun?: boolean | undefined
  readonly rawBack?: readonly Change[] | undefined
  readonly check?: CheckNote | undefined
  readonly path: string
  readonly by: By
  readonly key?: string | undefined
  readonly module: string
  readonly undo: "own step" | "none"
  /** What is done, in the same words whenever it is asked for again. */
  readonly work: string
  /** The operation it is for. Once that has ended nothing is written any more; what is written by then gets its receipt all the same. */
  readonly life?: AbortSignal | undefined
  /** Throws if the caller may not do it any more. Asked at every turn. */
  ask(): void
  /** The same for what changes outside the regions of the module, said as edits. */
  askFor(edits: readonly Edit[], since: Version): void
  make(tree: MarkdownTree, version: Version): readonly Change[]
}
export interface CreateRequest extends Pick<WriteRequest, "path" | "by" | "key" | "module" | "work" | "check"> {
  readonly raw?: string | undefined
  readonly text: string
  /** Makes the file, or false if one is there. */
  put(path: string, text: string): Promise<boolean>
}
