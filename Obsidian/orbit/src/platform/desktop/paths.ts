import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, posix, win32 } from "node:path";
import { writeBeside } from "./disk.ts";
import { Refusal } from "../../kernel/index.ts";
import { assertVaultPath, isProtectedVaultPath } from "../host/names.ts";

export interface PhysicalPathOptions {
  readonly configDir?: string;
  readonly allowProtected?: boolean;
  readonly requireFile?: boolean;
  readonly singleLink?: boolean;
}

function stripWindowsPrefix(value: string): string {
  if (value.startsWith("\\\\?\\UNC\\") || value.startsWith("\\\\?\\unc\\")) return "\\\\" + value.slice(8);
  if (value.startsWith("\\\\?\\")) return value.slice(4);
  return value;
}

export function nativeDiskPath(target: string, platform: string = process.platform): string {
  if (platform === "win32") {
    return win32.toNamespacedPath(win32.normalize(target));
  }
  return posix.normalize(target);
}

export function joinDiskPath(root: string, segments: readonly string[], platform: string = process.platform): string {
  if (platform === "win32") {
    return nativeDiskPath(win32.join(root, ...segments), "win32");
  }
  return posix.join(root, ...segments);
}

function withinRoot(rootReal: string, candidateReal: string, platform: string = process.platform): string | null {
  if (platform === "win32") {
    const cleanRoot = win32.normalize(stripWindowsPrefix(rootReal));
    const cleanCandidate = win32.normalize(stripWindowsPrefix(candidateReal));
    const rel = win32.relative(cleanRoot, cleanCandidate);
    if (rel === ".." || rel.startsWith("..\\") || win32.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) return null;
    return rel.split("\\").join("/");
  }
  const rel = posix.relative(posix.normalize(rootReal), posix.normalize(candidateReal));
  if (rel === ".." || rel.startsWith("../") || posix.isAbsolute(rel)) return null;
  return rel;
}

function errnoCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : "";
}

function forbidden(en: string, zh: string): Refusal {
  return new Refusal("forbidden", { en, zh });
}

export async function verifyPhysicalPath(
  root: string,
  relativePath: string,
  options: PhysicalPathOptions = {},
): Promise<string> {
  if (typeof root !== "string" || !root) {
    throw forbidden("Cannot verify folder boundaries without a vault base path.", "缺少仓库根目录，无法校验路径边界。");
  }
  const clean = assertVaultPath(relativePath, {
    ...(options.configDir !== undefined ? { configDir: options.configDir } : {}),
    ...(options.allowProtected !== undefined ? { allowProtected: options.allowProtected } : {}),
  });
  let rootReal: string;
  try {
    rootReal = await realpath(nativeDiskPath(root));
  } catch {
    throw forbidden("Cannot resolve the vault folder on disk.", "无法解析仓库在磁盘上的真实路径。");
  }

  const segments = clean.split("/");
  let current = rootReal;
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!;
    const isLast = index === segments.length - 1;
    current = join(current, segment);
    const nativeCurrent = nativeDiskPath(current);
    let stat;
    try {
      stat = await lstat(nativeCurrent);
    } catch (error) {
      const code = errnoCode(error);
      if (code === "ENOENT") {
        if (options.requireFile) {
          throw forbidden("Path is not a plain file inside the folder.", "该路径不是文件夹内的普通独立文件。");
        }
        return joinDiskPath(rootReal, segments);
      }
      if (code === "ENOTDIR") {
        throw forbidden("Path parent is not a folder.", "路径的父级不是文件夹。");
      }
      throw error;
    }
    if (stat.isSymbolicLink()) {
      throw forbidden("Orbit cannot follow a symbolic link.", "Orbit 不能跟随符号链接访问文件。");
    }
    if (!isLast && !stat.isDirectory()) {
      throw forbidden("Path parent is not a folder.", "路径的父级不是文件夹。");
    }
    if (isLast && options.requireFile && !stat.isFile()) {
      throw forbidden("Path is not a plain file inside the folder.", "该路径不是文件夹内的普通独立文件。");
    }
    if (isLast && options.singleLink && stat.nlink !== 1) {
      throw forbidden("Path has more than one link.", "该文件存在多个硬链接。");
    }
    let resolved: string;
    try {
      resolved = await realpath(nativeCurrent);
    } catch {
      throw forbidden("Orbit cannot resolve this path inside the folder.", "无法在文件夹内解析该路径。");
    }
    const rel = withinRoot(rootReal, resolved);
    if (rel === null) {
      throw forbidden("Path resolves outside the folder.", "路径解析到了文件夹之外。");
    }
    if (!options.allowProtected && rel && isProtectedVaultPath(rel, options.configDir, clean)) {
      throw forbidden("Path resolves into a protected folder.", "路径解析到了受保护文件夹内。");
    }
  }
  return nativeDiskPath(current);
}

function trimTrailingSeparator(target: string): string {
  const normalized = nativeDiskPath(target);
  if (process.platform === "win32") {
    return normalized.replace(/(?<![:\\])\\+$/, "");
  }
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}

export async function requirePlainFile(root: string, path: string): Promise<void> {
  if (typeof root !== "string" || !isAbsolute(root) || typeof path !== "string" || path.includes("\\")) {
    throw forbidden("Expected a path inside the folder.", "需要文件夹内的有效相对路径。");
  }
  const rootStat = await lstat(trimTrailingSeparator(root));
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw forbidden("Expected an unlinked folder.", "根目录必须是非符号链接的普通文件夹。");
  }
  await verifyPhysicalPath(root, path, {
    allowProtected: true,
    requireFile: true,
    singleLink: true,
  });

export async function replacePlainFile(root: string, path: string, text: string, confirm: () => Promise<void>) {
  await requirePlainFile(root, path);
  await writeBeside(joinDiskPath(root, path.split("/")), text, confirm);
}
}
