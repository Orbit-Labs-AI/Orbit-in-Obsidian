import {
  eraseRefusals,
  pendingErases,
  type PendingEraseDevice,
  type eraseStatus,
} from "../../../contracts/erase.ts";
import type { Context, KernelErase, Name, Of, Read } from "../../../kernel/index.ts";

export interface EraseStatusCounts {
  readonly pendingOwnRemovals: number;
  readonly pendingDevices: readonly PendingEraseDevice[];
  readonly restoredBackupFiles: number;
  readonly scheduled: number;
}

function pendingSince(since: string): string {
  const time = new Date(since);
  if (Number.isNaN(time.getTime())) return since;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${time.getUTCFullYear()}-${pad(time.getUTCMonth() + 1)}-${pad(time.getUTCDate())} ${pad(time.getUTCHours())}:${pad(time.getUTCMinutes())} UTC`;
}

function pendingSays({ device, scope, files, since }: PendingEraseDevice, language: "en" | "zh"): string {
  const at = pendingSince(since);
  if (language === "zh") {
    return `设备 ${device} 尚未跟上：${files} 个${scope === "shared" ? "共享" : "私密"}记录文件自 ${at} 起仍保留旧副本`;
  }
  const kind = scope === "shared" ? "shared" : "private";
  return `device ${device} has not followed yet: ${files} ${kind} log file${files === 1 ? "" : "s"} still hold${files === 1 ? "s" : ""} old copies since ${at}`;
}

const sentenceCase = (text: string): string => text ? text[0]!.toUpperCase() + text.slice(1) : text;

export function formatEraseStatusSays(counts: EraseStatusCounts): Name | null {
  const en: string[] = [];
  const zh: string[] = [];
  const devices = counts.pendingDevices.length;
  if (devices > 0) {
    en.push("Erased on this device. " + counts.pendingDevices.map(device => sentenceCase(pendingSays(device, "en"))).join("; ") + ".");
    zh.push("已在这台设备上彻底抹除。" + counts.pendingDevices.map(device => pendingSays(device, "zh")).join("；") + "。");
  }
  const restored = counts.restoredBackupFiles;
  if (restored > 0) {
    en.push(
      restored === 1
        ? "1 restored backup file still holds erased records. Their words stay hidden."
        : `${restored} restored backup files still hold erased records. Their words stay hidden.`,
    );
    zh.push(`检测到 ${restored} 个恢复的旧备份文件仍含已抹除记录，其中的文字已保持隐藏。`);
  }
  const own = counts.pendingOwnRemovals;
  if (own > 0) {
    en.push(
      own === 1
        ? "1 old log file is waiting for sync confirmation before removal."
        : `${own} old log files are waiting for sync confirmation before removal.`,
    );
    zh.push(`有 ${own} 个旧日志文件正在等待同步确认后再移除。`);
  }
  if (!en.length && counts.scheduled > 0) {
    const n = counts.scheduled;
    en.push(
      n === 1
        ? "1 item is scheduled to be erased for good after the undo window."
        : `${n} items are scheduled to be erased for good after the undo window.`,
    );
    zh.push(`有 ${n} 项内容将在撤销期结束后彻底抹除。`);
  }
  if (!en.length) return null;
  return { en: en.join(" "), zh: zh.join("") };
}

export function eraseStatusOperation(
  context: Context,
  kernel: KernelErase,
): Read<Of<typeof eraseStatus.input>, Of<typeof eraseStatus.output>, never> {
  return async (_input, eye) => {
    if (eye.by.person !== context.me || !eye.readPrivate()) {
      return {
        erasedRecords: 0,
        pendingOwnRemovals: 0,
        pendingDevices: [],
        restoredBackupFiles: 0,
        scheduled: 0,
        says: null,
      };
    }
    const status = await kernel.status();
    const scheduled = [...context.own.all(pendingErases)].length;
    const pendingDevices: PendingEraseDevice[] = status.pendingDevices.slice(0, 200).map(device => ({
      device: device.device,
      scope: device.scope,
      files: device.files,
      since: device.since,
    }));
    const says = formatEraseStatusSays({
      pendingOwnRemovals: status.pendingOwnRemovals,
      pendingDevices,
      restoredBackupFiles: status.restoredBackupFiles,
      scheduled,
    });
    return {
      erasedRecords: status.erasedRecords,
      pendingOwnRemovals: status.pendingOwnRemovals,
      pendingDevices,
      restoredBackupFiles: status.restoredBackupFiles,
      scheduled,
      says,
    };
  };
}

export { eraseRefusals };
