import type { MarkdownReader } from "../../../contracts/export.ts";
import type { ExportNoteRef } from "../../../platform/export-adapter.ts";
import type { listTaken } from "../../../shared/outgoing.ts";

/** What the dialog asks for Markdown, kept in `export.memory` beside the options of PDF and Word. */
export interface MarkdownChoices {
  readonly reader: MarkdownReader;
  readonly as: "folder" | "archive";
  readonly several: "merge" | "separate";
  /** Names of the properties that go along. */
  readonly properties: readonly string[];
}
export interface BundleFile {
  /** Where it lies beside the text, with a name that every system takes. */
  readonly to: string;
  readonly bytes: number;
  read(): Promise<Uint8Array>;
}
/** All that would be written, worked out before anything is. The dialog shows it, and saving writes exactly this. */
export interface MarkdownBundle {
  /** Name of the file, folder or archive, without its ending. */
  readonly name: string;
  readonly texts: readonly { readonly to: string; readonly text: string }[];
  readonly files: readonly BundleFile[];
  readonly stays: ReturnType<typeof listTaken>;
  /** Paths of other notes whose words go along. */
  readonly notes: readonly string[];
  readonly addresses: readonly string[];
  /** Pictures and files that the notes name and nobody could read. */
  readonly missing: readonly string[];
}
export interface BundleWatch { readonly signal: AbortSignal; onProgress(done: number, all: number): void }
export type MakeBundle = (notes: readonly ExportNoteRef[], title: string, choices: MarkdownChoices, watch: BundleWatch) => Promise<MarkdownBundle>;

/** Where Markdown is written on this device: a folder of the disk on a computer, the vault itself on a tablet or phone. */
export interface MarkdownPlace {
  /** Null if the person has thought better of it. */
  pick(bundle: MarkdownBundle, as: MarkdownChoices["as"], last: string): Promise<string | null>;
  /** Whole or not at all: a file that is there already is replaced only as the person agreed in the file dialog. */
  write(bundle: MarkdownBundle, as: MarkdownChoices["as"], to: string, watch: BundleWatch): Promise<readonly string[]>;
}
