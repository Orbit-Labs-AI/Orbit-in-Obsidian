import { point, type Name } from "../kernel/index.ts";

export interface Moving {
  readonly path: string;
  readonly gone: boolean;
  readonly ignored: boolean;
  readonly tracked: boolean;
  readonly version?: string;
  readonly device?: string;
  readonly byOrbit?: true;
}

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
