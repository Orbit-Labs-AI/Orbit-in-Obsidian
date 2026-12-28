import fs from "node:fs";
import path from "node:path";
import type { WordDesktopBackend } from "../word-adapter.ts";
import { replaceFile } from "./replace-file.ts";

interface ActiveWindowOwner {
  activeWindow?: { electronWindow?: unknown };
}

function cleanFileName(name: string): string {
  return String(name).replace(/[\\/:*?"<>|]/g, " ").trim() || "export";
}

export function createDesktopWordBackend(): WordDesktopBackend {
  let electronCache: typeof import("electron") | null = null;
  const loadElectron = async (): Promise<typeof import("electron")> => {
    if (!electronCache) {
      electronCache = await import("electron");
    }
    return electronCache;
  };

  return {
    async pickWordSavePath(defaultName: string, lastDir?: string): Promise<string | null> {
      const electron = await loadElectron();
      const dialog = (electron as unknown as { remote?: { dialog?: { showSaveDialog(win: unknown, opts: unknown): Promise<{ canceled?: boolean; filePath?: string }> } } }).remote?.dialog;
      if (!dialog) throw new Error("The save dialog is not available.");
      const safeName = cleanFileName(defaultName);
      const fileName = safeName.toLowerCase().endsWith(".docx") ? safeName : safeName + ".docx";
      const defaultPath = lastDir ? path.join(lastDir, fileName) : fileName;
      const hostWin = (globalThis as unknown as ActiveWindowOwner).activeWindow?.electronWindow;
      const result = await dialog.showSaveDialog(hostWin, {
        defaultPath,
        filters: [{ name: "Word", extensions: ["docx"] }],
      });
      if (result.canceled || !result.filePath) return null;
      return result.filePath.toLowerCase().endsWith(".docx") ? result.filePath : result.filePath + ".docx";
    },

    async pickWordFolder(lastDir?: string): Promise<string | null> {
      const electron = await loadElectron();
      const dialog = (electron as unknown as { remote?: { dialog?: { showOpenDialog(win: unknown, opts: unknown): Promise<{ canceled?: boolean; filePaths?: string[] }> } } }).remote?.dialog;
      if (!dialog) throw new Error("The folder dialog is not available.");
      const hostWin = (globalThis as unknown as ActiveWindowOwner).activeWindow?.electronWindow;
      const result = await dialog.showOpenDialog(hostWin, {
        defaultPath: lastDir || undefined,
        properties: ["openDirectory", "createDirectory"],
      });
      return result.canceled || !result.filePaths?.[0] ? null : result.filePaths[0];
    },

    openWordPath(targetPath: string): void {
      void loadElectron().then(electron => {
        electron.shell?.openPath?.(targetPath);
      });
    },

    writeWordFile: (targetPath: string, bytes: Uint8Array): Promise<void> => replaceFile(targetPath, bytes),

    async listDirNames(dirPath: string): Promise<string[]> {
      return fs.promises.readdir(dirPath);
    },

    isAbsolutePath(targetPath: string): boolean {
      return path.isAbsolute(targetPath);
    },

    normalizePath(targetPath: string): string {
      return path.normalize(targetPath);
    },

    joinPath(...parts: string[]): string {
      return path.join(...parts);
    },

    dirnamePath(targetPath: string): string {
      return path.dirname(targetPath);
    },
  };
}
