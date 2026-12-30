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

export function guardedExportVault(vault: VaultTarget, checkCreation: (path: string) => void): VaultTarget {
  return {
    adapter: vault.adapter,
    createBinary(path, data) {
      checkCreation(path);
      return vault.createBinary(path, data);
    },
    ...(vault.createFolder && { createFolder(path: string) {
      checkCreation(path);
      return vault.createFolder!(path);
    } }),
  };
}

export const sharedPlaceWords = {
  zh: "仓库里的这个保存位置是共享的或会被备份的，私有笔记不能默认写到这里。请改选私有文件夹，或在系统保存窗口中选择仓库外的位置。",
  en: "This place in the vault is shared or backed up, so a private note is not saved here by default. Choose a private folder, or pick a place outside the vault in the save dialog.",
};

export interface ExportPlaceCheck {
  readonly privateCopy?: boolean;
  readonly kind: "file" | "folder";
  readonly vaultRoot?: string | null;
  readonly platform?: string;
  readonly resolve?: (path: string) => Promise<string>;
}

function isWindowsPath(value: string): boolean {
  return /^(?:[a-zA-Z]:(?:[\\/]|$)|\\\\|\/\/[?.]\/)/.test(value);
}

function normalizeSegments(raw: string): string[] {
  const parts: string[] = [];
  for (const seg of raw.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts;
}

function segKey(part: string, windows: boolean): string {
  const folded = part.normalize("NFC").toLowerCase().normalize("NFC");
  return windows ? folded.replace(/[. ]+$/u, "") : folded;
}

function parseDiskPath(raw: string, windows: boolean): { readonly root: string; readonly parts: readonly string[] } | null {
  if (!raw) return null;
  if (windows) {
    let clean = raw.replaceAll("\\", "/");
    if (/^\/\/[?.]\/unc\//i.test(clean)) clean = "//" + clean.slice(8);
    else if (/^\/\/[?.]\//.test(clean)) clean = clean.slice(4);
    const drive = /^([a-zA-Z]):(?:\/(.*)|$)/.exec(clean);
    if (drive) return { root: drive[1]!.toLowerCase() + ":", parts: normalizeSegments(drive[2] ?? "") };
    const unc = /^\/\/([^/]+)\/([^/]+)(?:\/(.*)|$)/.exec(clean);
    if (!unc) return null;
    return {
      root: "//" + segKey(unc[1]!, true) + "/" + segKey(unc[2]!, true),
      parts: normalizeSegments(unc[3] ?? ""),
    };
  }
  if (!raw.startsWith("/")) return null;
  return { root: "/", parts: normalizeSegments(raw) };
}

export function relativeInVault(target: string, vaultRoot: string, platform?: string): string | null {
  const windows = platform === "win32" || (!platform && (isWindowsPath(vaultRoot) || isWindowsPath(target)));
  const root = parseDiskPath(vaultRoot, windows);
  const place = parseDiskPath(target, windows);
  if (!root || !place || root.root !== place.root || place.parts.length < root.parts.length) return null;
  for (let i = 0; i < root.parts.length; i++) {
    if (segKey(place.parts[i]!, windows) !== segKey(root.parts[i]!, windows)) return null;
  }
  return place.parts.slice(root.parts.length).join("/");
}

export async function checkPrivateExportPlace(target: string, options: ExportPlaceCheck): Promise<void> {
  if (!options.privateCopy) return;
  let folder: string;
  if (options.vaultRoot) {
    const [root, place] = options.resolve
      ? await Promise.all([options.resolve(options.vaultRoot), options.resolve(target)])
      : [options.vaultRoot, target];
    const rel = relativeInVault(place, root, options.platform);
    if (rel === null) return;
    if (options.kind === "folder") folder = rel;
    else {
      const slash = rel.lastIndexOf("/");
      folder = slash < 0 ? "" : rel.slice(0, slash);
    }
  } else {
    const clean = normalizeSegments(target.replaceAll("\\", "/")).join("/");
    if (options.kind === "folder") folder = clean;
    else {
      const slash = clean.lastIndexOf("/");
      folder = slash < 0 ? "" : clean.slice(0, slash);
    }
  }
  if (!privateVaultFolder(folder)) throw new Refusal("shared-destination", sharedPlaceWords);
}

export async function saveVaultExport(vault: VaultTarget, title: string, format: "docx" | "zip", bytes: Uint8Array, folderPath?: string, signal?: AbortSignal, check?: () => void, privateCopy?: boolean) {
  const clean = folderPath?.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "") ?? "";
  let dir = clean || "/";
  if (privateCopy) {
    if (clean) await checkPrivateExportPlace(clean, { privateCopy: true, kind: "folder" });
    else dir = "Private";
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
