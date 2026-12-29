import { logRoot, orbitFolder } from "../../shared/orbit-root.ts";
import type { Name } from "../../kernel/index.ts";

export type Tell = (words: Name) => void;

export const unavailable = {
  en: `Orbit cannot open device storage. Records in ${orbitFolder} are read-only. Copy any unsaved text, allow local storage or free space and reload Orbit.`,
  zh: `Orbit 无法打开这台设备的本地存储，${orbitFolder} 中的记录仅供查看。请复制尚未保存的文字，允许这台设备的本地存储或腾出空间，然后重新加载 Orbit。`,
};
export const lost = {
  en: `Orbit lost access to device storage. Your files are still in ${orbitFolder}. Copy any unsaved text, check free space and reload Orbit.`,
  zh: `Orbit 无法继续访问这台设备的本地存储。文件仍在 ${orbitFolder} 中，请复制尚未保存的文字，检查可用空间，然后重新加载 Orbit。`,
};
export const rebuilt = {
  en: "No local copy was found. Orbit will read the records again. Local drafts may be missing. Verify your identity before asking another device to act.",
  zh: "找不到这台设备的本地副本。Orbit 将重新读取记录。本地草稿可能已丢失。请先确认这台设备的身份，再请求其他设备执行操作。",
};
export const busy = {
  en: "Orbit is waiting for the previous session to finish using this device’s records.",
  zh: "Orbit 正在等待上一次会话释放这台设备的记录。",
};
export const occupied = {
  en: "Another window is still using this vault. Orbit opened the records read-only. Copy any unsaved text, close the other window and reload Orbit.",
  zh: "其他窗口仍在使用这个仓库。Orbit 已以只读模式打开记录。请复制尚未保存的文字，关闭另一个窗口，然后重新加载 Orbit。",
};

export const blocked = {
  en: "Opening device storage is blocked. Close other windows using this vault.",
  zh: "无法打开这台设备的本地存储，请关闭正在使用这个仓库的其他窗口。",
};
export const changed = {
  en: `A saved record differs from this device’s copy. Orbit kept both. Check the file in ${logRoot} before restoring it.`,
  zh: `一条已保存的记录与这台设备的副本不同，Orbit 已保留两份。请检查 ${logRoot} 中的文件后再恢复。`,
};
export const failed = {
  en: `Orbit could not open the records. Check access to ${orbitFolder} and reload the plugin.`,
  zh: `Orbit 无法打开记录。请检查 ${orbitFolder} 的访问权限，重新加载插件。`,
};
export function writeError(error: unknown): Name {
  const code = (error as { code?: string; name?: string } | null)?.code;
  if (code === "ENOSPC" || code === "EDQUOT" || (error instanceof DOMException && error.name === "QuotaExceededError")) {
    return {
      en: "Orbit could not confirm the save. Existing records are still on disk. Free space, reload Orbit and check before retrying.",
      zh: "Orbit 无法确认是否已保存，原有记录仍在磁盘上。请腾出空间，重新加载 Orbit，核对后再试。",
    };
  }
  return {
    en: `Orbit could not confirm the save. Existing records are still on disk. Check write access to ${orbitFolder} and reload before retrying.`,
    zh: `Orbit 无法确认是否已保存，原有记录仍在磁盘上。请检查 ${orbitFolder} 的写入权限，重新加载后再试。`,
  };
}
