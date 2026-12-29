import type { WordDesktopBackend, WordHostAdapter } from "../../../../src/platform/word-adapter.ts";

export function tinyPng(): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x03,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
    0x0c, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
    0x00, 0x03, 0x01, 0x01, 0x00, 0xc9, 0xfe, 0x92, 0xef, 0x00, 0x00, 0x00,
    0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
}

export function createMockWordAdapter(options?: {
  isMobile?: boolean;
  assets?: Record<string, Uint8Array>;
  savePath?: string | null;
  folderPath?: string | null;
  existingFiles?: Record<string, Uint8Array>;
  pictureToPng?: NonNullable<WordHostAdapter["pictureToPng"]>;
}) {
  const isMobile = Boolean(options?.isMobile);
  const written = new Map<string, Uint8Array>(Object.entries(options?.existingFiles ?? {}));
  const vaultWritten = new Map<string, Uint8Array>();
  const opened: string[] = [];
  let desktopLoads = 0;

  const backend: WordDesktopBackend = {
    async pickWordSavePath(defaultName) {
      if (options?.savePath !== undefined) return options.savePath;
      return "/out/" + defaultName + ".docx";
    },
    async pickWordFolder() {
      if (options?.folderPath !== undefined) return options.folderPath;
      return "/out";
    },
    openWordPath(target) {
      opened.push(target);
    },
    async writeWordFile(target, bytes) {
      written.set(target, new Uint8Array(bytes));
    },
    async listDirNames(dir) {
      const prefix = dir.endsWith("/") ? dir : dir + "/";
      return Array.from(written.keys())
        .filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes("/"))
        .map(p => p.slice(prefix.length));
    },
    isAbsolutePath: p => p.startsWith("/"),
    normalizePath: p => p.replace(/\/+/g, "/").replace(/\/$/, "") || "/",
    joinPath: (...parts) => parts.join("/").replace(/\/+/g, "/"),
    dirnamePath: p => {
      const i = p.lastIndexOf("/");
      return i > 0 ? p.slice(0, i) : "/";
    },
  };

  const adapter: WordHostAdapter = {
    isMobile,
    async desktop() {
      if (isMobile) return null;
      desktopLoads++;
      return backend;
    },
    async readBinaryAsset(assetPath) {
      return options?.assets?.[assetPath] ?? null;
    },
    ...(options?.pictureToPng ? { pictureToPng: options.pictureToPng } : {}),
    async saveWordToVault(defaultName, bytes, folder) {
      const prefix = folder ? folder.replace(/\/+$/, "") + "/" : "";
      let candidate = prefix + defaultName + ".docx";
      for (let n = 2; vaultWritten.has(candidate); n++) {
        candidate = prefix + defaultName + " " + n + ".docx";
      }
      vaultWritten.set(candidate, new Uint8Array(bytes));
      return candidate;
    },
  };

  return { adapter, written, vaultWritten, opened, getDesktopLoads: () => desktopLoads };
}
