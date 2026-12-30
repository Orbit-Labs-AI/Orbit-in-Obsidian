import { give, point, type AnyOperation, type Of, type Watch } from "../kernel/index.ts";
import type { Actor, PlaceMay } from "./access.ts";

/** What somebody is about to do with files. `path` is a path or the lasting key of a note; a folder means all that lies in it. */
export type Touch =
  /** `puts`: every change only puts a block into the note, here are their texts. Some may go into a closed note, such as one's own vote. */
  | { readonly does: "edit"; readonly path: string; readonly puts?: readonly string[]; readonly change?: { readonly before: string; readonly after: string } }
  | { readonly does: "create" | "delete" | "hand-over"; readonly path: string }
  | { readonly does: "move" | "copy"; readonly path: string; readonly into: string }
  /** Something for the whole workspace that a team leaves to its maintainers, such as tidying all notes. */
  | { readonly does: "look-after" };
export type Deed = Touch["does"];

/** How another module decides about places, such as `guard` about protected paths. Everyone has to say yes; null: nothing to say. */
export type PlaceRule = (touch: Touch, by: Actor) => PlaceMay | null;
export const placeRules = point<Record<string, never>, PlaceRule>({
  id: "access.place-rules", feature: "access.check", eager: true, name: { zh: "谁可以改动文件", en: "Who may change files" },
});

export interface CreationNames extends Pick<Watch, "nameOf" | "say"> {
  normalizeVaultPath(path: string): string;
  portableFileName(name: string, fallback: string, maxLength: number): string;
}

/** Which places an operation changes, worked out from its input and the names used by the caller. Whoever declares the operation gives it; then access answers for its button, its call, the command line and an agent alike, and nobody asks for a role. */
export interface Touches<Op extends AnyOperation = AnyOperation> {
  readonly of: Op;
  readonly places: (input: Of<Op["input"]>, names: CreationNames & { folderOf(path: string): string }) => readonly Touch[];
}
export const touches = point<Touches>({ id: "access.touches", feature: "access.check", name: { zh: "操作会改动哪些文件", en: "Which files an operation changes" } });
export const touching = <Op extends AnyOperation>(of: Op, places: Touches<Op>["places"]) => give(touches, { id: of.id, feature: of.feature, data: { of, places } });
