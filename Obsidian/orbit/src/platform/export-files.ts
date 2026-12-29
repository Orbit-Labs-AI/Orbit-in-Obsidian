import { cleanName } from "../shared/export-name.ts";
import { folderKey } from "../shared/home.ts";

export type ExportExtension = "pdf" | "docx" | "zip";

export function exportName(title: string, format: ExportExtension): string {
  const name = cleanName(title);
  return name.toLowerCase().endsWith("." + format) ? name : name + "." + format;
}

export function exportFolder(path: string, names: readonly string[], join: (dir: string, name: string) => string) {
  const taken = new Set(names.map(name => folderKey(join(path, name))));
  return {
    path,
    remember(target: string) { taken.add(folderKey(target)); },
    reserve(title: string, format: ExportExtension) {
      const name = exportName(title, format);
      const cut = name.length - format.length - 1;
      let candidate = join(path, name);
      for (let n = 2; taken.has(folderKey(candidate)); n++) {
        candidate = join(path, name.slice(0, cut) + " " + n + name.slice(cut));
      }
      taken.add(folderKey(candidate));
      return candidate;
    },
  };
}

export type ExportFolder = ReturnType<typeof exportFolder>;

export interface VaultTarget {
  readonly adapter: {
    list(path: string): Promise<{ readonly files: readonly string[]; readonly folders: readonly string[] }>;
    exists(path: string): Promise<boolean>;
  };
  createBinary(path: string, data: ArrayBuffer): Promise<unknown>;
}

export async function saveVaultExport(vault: VaultTarget, title: string, format: "docx" | "zip", bytes: Uint8Array, folderPath?: string, signal?: AbortSignal, check?: () => void) {
  const dir = folderPath?.replace(/\/+$/, "") || "/";
  const { files, folders } = await vault.adapter.list(dir);
  const names = [...files, ...folders].map(path => path.slice(path.lastIndexOf("/") + 1));
  const folder = exportFolder(dir, names, (parent, name) => parent === "/" ? name : parent + "/" + name);
  let candidate = folder.reserve(title, format);
  while (await vault.adapter.exists(candidate)) {
    signal?.throwIfAborted();
    candidate = folder.reserve(title, format);
  }
  signal?.throwIfAborted();
  check?.();
  await vault.createBinary(candidate, Uint8Array.from(bytes).buffer);
  return candidate;
}
