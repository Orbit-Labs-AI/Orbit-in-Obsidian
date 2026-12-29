import type { MarkdownReader } from "../../../contracts/export.ts";
import type { ExportNoteRef } from "../../../platform/export-adapter.ts";
import type { BundleWatch, MarkdownBundle } from "../../../platform/markdown-place.ts";
export type { BundleFile, BundleWatch, MarkdownBundle, MarkdownPlace } from "../../../platform/markdown-place.ts";

/** What the dialog asks for Markdown, kept in `export.memory` beside the options of PDF and Word. */
export interface MarkdownChoices {
  readonly reader: MarkdownReader;
  readonly as: "folder" | "archive";
  readonly several: "merge" | "separate";
  /** Names of the properties that go along. */
  readonly properties: readonly string[];
  readonly includeEmbeds?: boolean;
}
export type MakeBundle = (notes: readonly ExportNoteRef[], title: string, choices: MarkdownChoices, watch: BundleWatch) => Promise<MarkdownBundle>;
