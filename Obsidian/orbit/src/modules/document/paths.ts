import { vaultPathInput } from "../../shared/path.ts";
import { Refusal, type FileInfo, type Files } from "../../kernel/index.ts";

export { normalizeVaultPath as normalizePath } from "../../shared/path.ts";

export function assertValidPath(raw: string): string {
  if (typeof raw !== "string") {
    throw new Refusal("invalid", { en: "File path must be text.", zh: "文件路径必须是文本。" });
  }
  const clean = vaultPathInput(raw);
  if (!clean || clean.length > 1_000) {
    throw new Refusal("invalid", { en: "File path cannot be empty.", zh: "文件路径不能为空。" });
  }
  const parts = clean.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.includes("\0")) {
      throw new Refusal("invalid", { en: `Invalid file path: ${raw}`, zh: `无效的文件路径：${raw}` });
    }
  }
  return clean;
}

export function samePath(a: string, b: string): boolean {
  if (a === b) return true;
  return a.normalize("NFC") === b.normalize("NFC");
}

export function isUnderFolder(path: string, folder: string): boolean {
  if (path.length > folder.length && path.startsWith(folder) && path.charCodeAt(folder.length) === 47) return true;
  let ascii = true;
  for (let i = 0; i < folder.length; i++) {
    if (folder.charCodeAt(i) > 127) { ascii = false; break; }
  }
  if (ascii) return false;
  const nfcPath = path.normalize("NFC");
  const nfcFolder = folder.normalize("NFC");
  return nfcPath.length > nfcFolder.length && nfcPath.startsWith(nfcFolder) && nfcPath.charCodeAt(nfcFolder.length) === 47;
}

export function rebasePath(path: string, fromFolder: string, toFolder: string): string {
  if (path.startsWith(fromFolder) && path.charCodeAt(fromFolder.length) === 47) {
    return toFolder + path.slice(fromFolder.length);
  }
  const nfcPath = path.normalize("NFC");
  const nfcFrom = fromFolder.normalize("NFC");
  return toFolder + nfcPath.slice(nfcFrom.length);
}

export function basename(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? path : path.slice(slash + 1);
}

export function dirname(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

export function extname(path: string): string {
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

export function findFileInfo(vault: Files | undefined, path: string): FileInfo | undefined {
  if (!vault) return undefined;
  const exact = vault.get(path);
  if (exact) return exact.folder ? undefined : exact;
  const nfc = path.normalize("NFC");
  if (nfc !== path) {
    const found = vault.get(nfc);
    if (found) return found.folder ? undefined : found;
  }
  const nfd = path.normalize("NFD");
  if (nfd !== path && nfd !== nfc) {
    const found = vault.get(nfd);
    if (found) return found.folder ? undefined : found;
  }
  return undefined;
}

export function isFolderOnDisk(vault: Files | undefined, path: string): boolean {
  if (!vault) return false;
  return vault.get(path)?.folder === true;
}
