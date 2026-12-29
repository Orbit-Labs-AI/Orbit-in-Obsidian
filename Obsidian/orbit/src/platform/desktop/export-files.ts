import fs from "node:fs";
import path from "node:path";
import type { DesktopExportFiles } from "../export-adapter.ts";
import { exportFolder, exportName } from "../export-files.ts";
import { replaceFile } from "./replace-file.ts";

type Electron = typeof import("electron");

export function desktopExportFiles(loadElectron: () => Promise<Electron>): DesktopExportFiles {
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
  };
}
