import fs from "node:fs";
import path from "node:path";
import type { DesktopExportFiles } from "../export-adapter.ts";
import { checkPrivateExportPlace, exportFolder, exportName } from "../export-files.ts";
import { replaceFile } from "./replace-file.ts";

type Electron = typeof import("electron");

export async function resolveRealPath(target: string): Promise<string> {
  let current = path.resolve(target);
  const missing: string[] = [];
  let hops = 0;
  for (;;) {
    try {
      const real = await fs.promises.realpath(current);
      return missing.length ? path.join(real, ...missing.reverse()) : real;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if ((code === "ENOENT" || code === "ENOTDIR") && hops < 40) {
        try {
          const stat = await fs.promises.lstat(current);
          if (stat.isSymbolicLink()) {
            const linked = await fs.promises.readlink(current);
            current = path.resolve(path.dirname(current), linked);
            hops++;
            continue;
          }
        } catch {
        }
      }
      const parent = path.dirname(current);
      if (parent === current) return missing.length ? path.join(current, ...missing.reverse()) : current;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

export function desktopExportFiles(
  loadElectron: () => Promise<Electron>,
  vaultRoot?: string | (() => string | null | undefined),
): DesktopExportFiles {
  const base = () => (typeof vaultRoot === "function" ? vaultRoot() : vaultRoot);
  const dialog = async (kind: "save" | "folder") => {
    const { remote } = await loadElectron();
    if (!remote?.dialog) throw new Error("The " + kind + " dialog is not available.");
    const active = (globalThis as { activeWindow?: { electronWindow?: unknown } }).activeWindow;
    return { owner: active?.electronWindow || remote.getCurrentWindow(), dialog: remote.dialog };
  };
  const existing = (dir?: string) => dir && fs.existsSync(dir) ? dir : undefined;
  return {
    async pickSavePath(title, lastDir, format = "pdf", reason) {
      const { owner, dialog: picker } = await dialog("save");
      const dir = existing(lastDir);
      const name = exportName(title, format);
      const result = await picker.showSaveDialog(owner, {
        defaultPath: dir ? path.join(dir, name) : name,
        filters: [{ name: format === "pdf" ? "PDF" : format === "zip" ? "ZIP" : "Word", extensions: [format] }],
        properties: ["showOverwriteConfirmation", "createDirectory"],
        ...(reason && { title: reason, message: reason }),
      });
      if (result.canceled || !result.filePath) return null;
      return result.filePath.toLowerCase().endsWith("." + format) ? result.filePath : result.filePath + "." + format;
    },

    async pickFolder(lastDir) {
      const { owner, dialog: picker } = await dialog("folder");
      const result = await picker.showOpenDialog(owner, {
        defaultPath: existing(lastDir),
        properties: ["openDirectory", "createDirectory"],
      });
      return result.canceled ? null : result.filePaths?.[0] ?? null;
    },

    openPath(target) {
      void loadElectron()
        .then(async electron => electron.shell.openPath(target))
        .then(error => { if (error) console.error("Orbit export", error); })
        .catch(error => console.error("Orbit export", error));
    },

    writeFile: (target, bytes) => replaceFile(target, bytes),

    async folder(target) {
      const dir = path.normalize(target);
      if (!path.isAbsolute(dir)) throw new Error("The folder dialog is not available.");
      return exportFolder(dir, await fs.promises.readdir(dir), path.join);
    },

    dirnamePath: path.dirname,

    async checkPrivatePlace(targetPath, kind) {
      const root = base();
      if (!root) return;
      await checkPrivateExportPlace(targetPath, {
        privateCopy: true,
        kind,
        vaultRoot: root,
        platform: process.platform,
        resolve: resolveRealPath,
      });
    },
  };
}
