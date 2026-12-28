export type PlaceRole = "comment" | "task-source" | "link" | "words-comment" | "section-link" | "row-link" | "multi-block"

export type HumanVerdict =
  | { readonly kind: "same"; readonly needle: string; readonly occurrence?: number }
  | { readonly kind: "changed"; readonly needle: string; readonly occurrence?: number; readonly note?: string }
  | { readonly kind: "gone"; readonly note?: string }
  | { readonly kind: "ambiguous"; readonly note?: string }

export interface HeldAnchor {
  readonly id: string
  readonly role: PlaceRole
  /** How to locate the initial spot in version 0 (or startVersion). */
  readonly startVersion?: number
  /** Substring identifying the block (or first block) in startVersion. */
  readonly needle: string
  /** 0-based occurrence of matching unit/block if needle appears more than once. */
  readonly occurrence?: number
  /** If set, select a heading section. */
  readonly section?: boolean
  /** If set, select words inside the block matching this exact substring. */
  readonly words?: string
  /** If set, select multiple contiguous units ending at the block containing endNeedle. */
  readonly endNeedle?: string
  readonly endOccurrence?: number
  /** Expected human ground truth for each version index > startVersion (key = version index). */
  readonly expect: Readonly<Record<number, HumanVerdict>>
  readonly description: string
}

export interface RealNoteCase {
  readonly id: string
  readonly title: string
  readonly category: string
  readonly language: "zh" | "en" | "mixed"
  readonly versions: readonly {
    readonly label: string
    readonly text: string
  }[]
  /** Indices of versions to keep in a "missing versions" replay (e.g. [0, 2, 5]). */
  readonly sparseCheckpoints: readonly number[]
  readonly anchors: readonly HeldAnchor[]
}
