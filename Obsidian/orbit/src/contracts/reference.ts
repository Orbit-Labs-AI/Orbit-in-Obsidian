import type { FileKey } from "./document.ts";
import { point, type By, type Look, type May, type Revision, type Tx, type Words } from "../kernel/index.ts";

export type Action = "archive" | "delete" | "restore";

export interface Reference {
  readonly id: string;
  readonly title: Words;
  /** Those of the asked files on which it hangs. */
  readonly files: readonly FileKey[];
  readonly revisions: readonly Revision[];
  /** Null: it can go. Otherwise why it stays, in one sentence for a person. */
  readonly stays: Words | null;
  /** What goes along by the rule of its own module, such as the open subtasks of a task. */
  readonly along?: readonly Words[];
  take(tx: Tx, action: Action): void;
  /** Hangs it on another note; left out where that makes no sense. */
  attach?(tx: Tx, from: FileKey, to: FileKey): void;
}

/** For `restore` it lists what is archived or deleted and hangs on these files, otherwise what is here. */
export type References = (keys: readonly FileKey[], look: Look, action: Action) => readonly Reference[];

export const reference = point<Record<never, never>, References>({
  id: "lifecycle.reference", feature: "lifecycle.reference-registry",
  name: { en: "What belongs to a note", zh: "笔记的关联内容" },
});

/** Whoever decides about places answers for every file that would go or come back. All have to say yes. */
export type PathRule = (by: By, action: Action, path: string, look: Look) => May;
export const pathRules = point<Record<never, never>, PathRule>({
  id: "lifecycle.path-rule", feature: "lifecycle.preview-impact",
  name: { en: "Who may archive or delete a file", zh: "谁可以归档或删除文件" },
});
