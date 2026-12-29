import type { FileKey } from "./document.ts";
import { point, type Look, type Revision, type Tx, type Words } from "../kernel/index.ts";

export type Action = "archive" | "delete";

export interface Reference {
  readonly id: string;
  readonly title: Words;
  readonly revisions: readonly Revision[];
  readonly keep: boolean;
  take(tx: Tx, action: Action): void;
}

export type References = (keys: readonly FileKey[], look: Look, action: Action) => readonly Reference[];

export const reference = point<Record<never, never>, References>({
  id: "lifecycle.reference", feature: "lifecycle.reference-registry",
  name: { en: "What belongs to a note", zh: "笔记的关联内容" },
});
