import { Refusal } from "../kernel/index.ts";
import { privateVaultFolder } from "../contracts/document.ts";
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
  createFolder?(path: string): Promise<unknown>;
}

const sharedPlaceWords = {
  zh: "仓库里的这个保存位置是共享的或会被备份的，私有笔记不能默认写到这里。请改选私有文件夹，或在系统保存窗口中选择仓库外的位置。",
  en: "This place in the vault is shared or backed up, so a private note is not saved here by default. Choose a private folder, or pick a place outside the vault in the save dialog.",
};

export async function saveVaultExport(vault: VaultTarget, title: string, format: "docx" | "zip", bytes: Uint8Array, folderPath?: string, signal?: AbortSignal, check?: () => void, privateCopy?: boolean) {
  const clean = folderPath?.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "") ?? "";
  let dir = clean || "/";
  if (privateCopy && !privateVaultFolder(clean)) {
    if (clean) throw new Refusal("shared-destination", sharedPlaceWords);
    dir = "Private";
  }
  if (privateCopy && !(await vault.adapter.exists(dir))) await vault.createFolder?.(dir);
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
