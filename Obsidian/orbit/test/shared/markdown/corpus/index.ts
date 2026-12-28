import { batch1Notes } from "./batch1.ts"
import { batch2Notes } from "./batch2.ts"
import { batch3Notes } from "./batch3.ts"
import { batch4Notes } from "./batch4.ts"
import type { RealNoteCase } from "./types.ts"

export const ALL_NOTES: readonly RealNoteCase[] = [
  ...batch1Notes,
  ...batch2Notes,
  ...batch3Notes,
  ...batch4Notes,
].sort((a, b) => a.id.localeCompare(b.id))

export type { RealNoteCase, HeldAnchor, HumanVerdict, PlaceRole } from "./types.ts"
