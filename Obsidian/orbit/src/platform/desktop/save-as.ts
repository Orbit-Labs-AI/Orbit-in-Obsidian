import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Refusal } from "../../kernel/index.ts";

export function createDesktopSaveAs(): (name: string, data: Uint8Array) => Promise<string | null> {
  return async (name: string, data: Uint8Array): Promise<string | null> => {
    const electron = await import("electron");
    const dialog = electron.remote?.dialog;
    if (!dialog || typeof dialog.showSaveDialog !== "function") {
      throw new Refusal("off", {
        en: "Saving a file with the system dialog is unavailable in this version of Obsidian.",
        zh: "当前版本的 Obsidian 无法打开系统保存对话框。",
      });
    }
    const result = await dialog.showSaveDialog(electron.remote?.getCurrentWindow(), {
      defaultPath: name,
      properties: ["showOverwriteConfirmation", "createDirectory"],
    });
    if (result.canceled || !result.filePath) return null;
    const target = result.filePath;
    const temp = join(dirname(target), `.orbit-save-${randomUUID()}.part`);
    try {
      await writeFile(temp, data);
      await rename(temp, target);
      return target;
    } catch {
      await unlink(temp).catch(() => undefined);
      throw new Refusal("failed", {
        en: "Could not save the file.",
        zh: "无法保存文件。",
      });
    }
  };
}
