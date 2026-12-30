import type { listTaken } from "../shared/outgoing.ts";
import type { DesktopExportFiles } from "./export-adapter.ts";
import { saveVaultExport, type VaultTarget } from "./export-files.ts";

export interface BundleFile {
  readonly path?: string;
  /** Where it lies beside the text, with a name that every system takes. */
  readonly to: string;
  readonly bytes: number;
  read(): Promise<Uint8Array>;
}
/** All that would be written, worked out before anything is. The dialog shows it, and saving writes exactly this. */
export interface MarkdownBundle {
  check?(): void;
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
  readonly private?: boolean;
}
export interface BundleWatch { readonly signal: AbortSignal; onProgress(done: number, all: number): void }

/** Where Markdown is written on this device: a folder of the disk on a computer, the vault itself on a tablet or phone. */
export interface MarkdownPlace {
  /** Null if the person has thought better of it. */
  pick(bundle: MarkdownBundle, as: "archive" | "folder", last: string): Promise<string | null>;
  /** Whole or not at all: a file that is there already is replaced only as the person agreed in the file dialog. */
  write(bundle: MarkdownBundle, as: "archive" | "folder", to: string, watch: BundleWatch): Promise<readonly string[]>;
}

export type PackMarkdown = (bundle: MarkdownBundle, watch: BundleWatch) => Promise<Uint8Array>;

export function createMarkdownPlace(
  desktop: () => Promise<Pick<DesktopExportFiles, "pickFolder" | "pickSavePath" | "checkPrivatePlace"> | null>,
  vault: VaultTarget,
  pack: PackMarkdown,
): MarkdownPlace {
  let picked: { readonly path: string; commit(bytes: Uint8Array, signal: AbortSignal, check?: () => void): Promise<void> } | undefined;
  return {
    async pick(bundle, as, last) {
      picked = undefined;
      const disk = await desktop();
      if (!disk) return bundle.private ? "Private" : "/";
      if (as === "folder") {
        const to = await disk.pickFolder(last || undefined);
        if (!to) return null;
        if (bundle.private) await disk.checkPrivatePlace?.(to, "folder");
        return to;
      }
      const to = await disk.pickSavePath(bundle.name, last || undefined, "zip");
      if (!to) return null;
      if (bundle.private) await disk.checkPrivatePlace?.(to, "file");
      picked = await (await import("./desktop/markdown-desktop.ts")).archiveDestination(to);
      return to;
    },
    async write(bundle, as, to, watch) {
      watch.signal.throwIfAborted();
      bundle.check?.();
      const disk = await desktop();
      if (!disk) return [await saveVaultExport(vault, bundle.name, "zip", await pack(bundle, watch), bundle.private ? to : "/", watch.signal, bundle.check, bundle.private)];
      if (bundle.private) await disk.checkPrivatePlace?.(to, as === "folder" ? "folder" : "file");
      if (as === "folder") return (await import("./desktop/markdown-desktop.ts")).writeMarkdownFolder(bundle, to, watch);
      const target = picked;
      picked = undefined;
      if (!target || target.path !== to) throw new Error("Choose an archive destination first");
      await target.commit(await pack(bundle, watch), watch.signal, bundle.check);
      return [to];
    },
  };
}
