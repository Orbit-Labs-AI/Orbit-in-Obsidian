import { contract, give, point, setting, settings, signal, text, type Json, type Name } from "../kernel/index.ts";

export interface Moving {
  readonly path: string;
  readonly gone: boolean;
  readonly ignored: boolean | null;
  readonly tracked: boolean;
  readonly version?: string;
  readonly device?: string;
  readonly byOrbit?: true;
}

export interface PrivacyRules {
  readonly folder: string | null;
  readonly additional?: readonly string[];
  readonly ignored: boolean | null;
}

export const validFolder = (name: unknown): name is string => typeof name === "string" && name.length <= 200
  && name.trim() === name && !name.startsWith(".") && !/[\\/\u0000-\u001f]/.test(name);
const folded = (name: string) => name.normalize("NFC").toLowerCase();

export function pathPrivacy(path: string, { folder, additional = [], ignored }: PrivacyRules): "private" | "unknown" | "shared" {
  const parts = path.replaceAll("\\", "/").split("/");
  if (ignored || parts.slice(0, -1).some(part => {
    const name = folded(part);
    return name === "私有" || name === "私人" || name === "private" ||
      (folder && name === folded(folder)) || additional.some(other => name === folded(other));
  })) return "private";
  if (!validFolder(folder) || !additional.every(validFolder) || ignored !== false || parts.some(part => !part || part.startsWith(".") || part.includes("\0"))) return "unknown";
  return "shared";
}

function oldFolder(old: Json) {
  if (!old || typeof old !== "object" || !("schema" in old) || old.schema !== 1) return;
  const value = "privateFolder" in old ? old.privateFolder : "";
  if (typeof value !== "string") return;
  const name = value.replace(/\/$/, "");
  return (name || !value) && validFolder(name) ? name : undefined;
}

export const privateFolder = setting({
  id: "guard.private-folder", feature: "guard.private-folder", for: "team", type: text(200), normal: "",
  level: "advanced", at: "sync/method", order: 20, when: { workspace: "team", role: "maintainer" },
  name: { zh: "额外的私有文件夹", en: "Additional private folder" },
  what: { zh: "输入一个文件夹名，任何层级下的同名文件夹都不共享。确认没有其他私有文件夹时请留空。", en: "Enter one folder name. Matching folders at any depth stay private. Leave it blank to confirm there are no others." },
  says: {
    some: { zh: "名为 {value} 的文件夹也不共享。", en: "Folders named {value} also stay private." },
    none: { zh: "没有额外的私有文件夹。", en: "There are no additional private folders." },
  },
  replaces: [{ key: "team/orbit-sync/record/Tools/obsidian/protection.json", read: oldFolder }],
});

export const deletionDecided = signal<null>({
  id: "guard.deletion-decided", feature: "guard.mass-deletion",
  name: { zh: "已选择如何处理删除", en: "A person decided which files to keep" },
});

export const guardReasons = {
  private: { zh: "在私有文件夹里，只留在这台设备上。", en: "This file is in a private folder and stays on this device." },
  excluded: { zh: "Git 的忽略规则排除了它。", en: "Git’s ignore rules exclude this file." },
  "shared-before": { zh: "这个文件以前共享过。已停止同步，请联系维护者移除远端副本并检查历史记录。", en: "This file was shared before. Sync has stopped for it. Ask a maintainer to remove the remote copy and check the history." },
  unknown: { zh: "还不清楚能否共享这个文件，暂不同步。", en: "This file waits until Orbit knows it can be shared." },
  many: { zh: "这批删除超过了上限，请确认删除或恢复文件。", en: "These deletions exceed the limit. Review them and confirm or restore the files." },
  unexpected: { zh: "共享记录在 Orbit 之外被删除，请检查后确认或恢复。", en: "A shared record disappeared outside Orbit. Review the deletions and confirm or restore the files." },
  restore: { zh: "保留现有版本，等待恢复缺失的副本。", en: "The surviving version stays in place until the missing copy is restored." },
} as const satisfies Record<string, Name>;

export type GuardReason = keyof typeof guardReasons;
export interface Guard {
  going(files: readonly Moving[], signal: AbortSignal): Promise<ReadonlyMap<string, GuardReason>>;
  coming(files: readonly Moving[], signal: AbortSignal): Promise<ReadonlyMap<string, GuardReason>>;
}

export const transferGuard = point<null, Guard>({
  id: "guard.transfer", feature: "guard.private-folder", eager: true,
  name: { zh: "同步前检查文件", en: "Check files before transfer" },
});

export const guardModule = contract({
  id: "guard", name: { zh: "保护", en: "Protection" },
  what: { zh: "保护私有文件，检查意外删除。", en: "Keep files private and check unexpected deletions." },
  reads: [settings], settings: [privateFolder], signals: [deletionDecided], points: [transferGuard],
  gives: [give(transferGuard, { id: "guard.check", feature: "guard.private-folder", data: null })],
});
