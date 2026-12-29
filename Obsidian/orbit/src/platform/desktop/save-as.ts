import { held } from "./busy.ts";
import { replaceFile } from "./replace-file.ts";
import { Refusal } from "../../kernel/index.ts";

export function createDesktopSaveAs(): (name: string, data: Uint8Array) => Promise<string | null> {
  return async (name: string, data: Uint8Array): Promise<string | null> => {
    const electron = await import("electron");
    const dialog = electron.remote?.dialog;
    if (!dialog || typeof dialog.showSaveDialog !== "function") {
      throw new Refusal("off", {
        en: "Saving a file with the system dialog is unavailable in this version of Obsidian.",
        zh: "当前版本的 Obsidian 无法打开系统保存弹窗。",
      });
    }
    const result = await dialog.showSaveDialog(electron.remote?.getCurrentWindow(), {
      defaultPath: name,
      properties: ["showOverwriteConfirmation", "createDirectory"],
    });
    if (result.canceled || !result.filePath) return null;
    const target = result.filePath;
    try {
      await replaceFile(target, data);
      return target;
    } catch (error) {
      throw new Refusal("failed", held(error) ? {
        en: "Another program may have this file open. Save under another name or close the file and try again.",
        zh: "其他程序可能正在使用这个文件。请换个名称保存，或关闭文件后重试。",
      } : {
        en: "Could not save the file.",
        zh: "无法保存文件。",
      });
    }
  };
}
