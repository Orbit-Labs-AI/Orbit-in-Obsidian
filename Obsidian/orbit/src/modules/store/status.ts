import { logFolder, orbitFolder } from "../../shared/orbit-root.ts";
import type { Health, Host, Module, Name, Orbit } from "../../kernel/index.ts";
import type {
  StoreCatalogReport,
  StoreCollectionInfo,
  StoreInspection,
  StoreLayoutReport,
  StoreLogStats,
  StoreStatusReport,
} from "../../contracts/store.ts";

export const DEFAULT_LOG_LIMIT_BYTES = 5 * 1024 * 1024;
export const CAPACITY_WARNING_RATIO = 0.75;

export function sanitizeStorePath(path: string): string {
  if (path.startsWith("private/") || path.includes("/private/")) return "private/log/";
  return path;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${bytes} B`;
}

export function describeAside(
  entry: Health["aside"][number],
  solo: boolean,
): StoreStatusReport["aside"][number] {
  const path = sanitizeStorePath(entry.path);
  const isPrivate = path === "private/log/";
  const line = isPrivate ? undefined : entry.line;

  if (isPrivate) {
    return {
      path,
      why: entry.why,
      summary: {
        zh: "这台设备上有私密记录暂时无法读取，已单独保留。",
        en: "A private record on this device could not be read and was set aside.",
      },
      action: {
        zh: "文件未作改动。检查这台设备是否登录了正确账号，或更新 Orbit 后重试。",
        en: "The file was left unchanged. Check that this device uses the expected account or update Orbit and try again.",
      },
    };
  }

  switch (entry.why) {
    case "newer":
      return {
        path,
        ...(line !== undefined ? { line } : {}),
        why: entry.why,
        summary: {
          zh: solo
            ? "部分记录由更新版本的 Orbit 写入，当前版本暂不读取。"
            : "部分记录由更新版本的 Orbit 写入，当前版本暂不读取。",
          en: "Some records were written by a newer version of Orbit and are held aside for now.",
        },
        action: {
          zh: "更新这台设备上的 Orbit 后，这些记录会自动恢复读取。",
          en: "Update Orbit on this device; these records will load automatically once updated.",
        },
      };
    case "not-allowed":
      return {
        path,
        ...(line !== undefined ? { line } : {}),
        why: entry.why,
        summary: {
          zh: "部分记录无法确认归属，已暂时隐藏。",
          en: "Some records could not be verified as yours and were hidden.",
        },
        action: {
          zh: "原始文件未作改动。确认当前账号设置正确后重新打开。",
          en: "The original files are unchanged. Confirm your account setup and reopen.",
        },
      };
    case "not-ours":
      return {
        path,
        ...(line !== undefined ? { line } : {}),
        why: entry.why,
        summary: {
          zh: `检测到非 Orbit 命名的日志文件（${path}），已忽略。`,
          en: `Unrecognized log file (${path}) was ignored.`,
        },
        action: {
          zh: `如果这是误放的文件，可以移出 ${logFolder}；无需手动修改其他记录。`,
          en: `Move the stray file out of ${logFolder} if it does not belong there; leave other logs untouched.`,
        },
      };
    case "cut":
    case "altered":
      return {
        path,
        ...(line !== undefined ? { line } : {}),
        why: entry.why,
        summary: {
          zh: `日志文件（${path}）不完整或校验不一致，已隔离以保护其他记录。`,
          en: `Log file (${path}) is incomplete or failed verification and was set aside.`,
        },
        action: {
          zh: solo
            ? "等待同步完成后再检查；若另一台设备上的副本完好，重新同步即可恢复。"
            : "等待同步完成后再检查；若其他设备上的副本完好，重新同步即可恢复。",
          en: solo
            ? "Wait for sync to finish and recheck; resyncing from another of your devices will restore it if intact."
            : "Wait for sync to finish and recheck; resyncing from another device will restore it if intact.",
        },
      };
    default:
      return {
        path,
        ...(line !== undefined ? { line } : {}),
        why: entry.why,
        summary: {
          zh: `日志文件（${path}）中有无法解析的行，已跳过并保留原文件。`,
          en: `Log file (${path}) contains unreadable lines that were skipped while keeping the file intact.`,
        },
        action: {
          zh: "其余记录仍可正常使用。等待同步完成或更新 Orbit 后再次检查。",
          en: "Other records remain usable. Wait for sync to finish or update Orbit and check again.",
        },
      };
  }
}

export function describeMissing(
  entry: Health["missing"][number],
  solo: boolean,
): StoreStatusReport["missing"][number] {
  const waiting = entry.waiting;
  return {
    act: entry.act,
    device: entry.device,
    waiting,
    since: entry.since,
    summary: {
      zh: `有 ${waiting} 条变更正在等待前序记录到达（自 ${entry.since} 起）。`,
      en: `${waiting} ${waiting === 1 ? "change is" : "changes are"} waiting for an earlier record to arrive (since ${entry.since}).`,
    },
    action: {
      zh: solo
        ? "先让你的其他设备完成一次同步；若该设备已永久停用，可在对应记录中选择“不再等待”。"
        : "先等待相关设备完成一次同步；若该设备已永久停用，可在对应记录中选择“不再等待”。",
      en: solo
        ? "Let your other device finish syncing first; if that device is permanently gone, choose Stop waiting on the affected item."
        : "Wait for the sending device to finish syncing; if that device is permanently gone, choose Stop waiting on the affected item.",
    },
  };
}

export function describeHeld(entry: Health["held"][number]): StoreStatusReport["held"][number] {
  const path = sanitizeStorePath(entry.path);
  const isPrivate = path === "private/log/";
  return {
    path,
    why: entry.why,
    summary: isPrivate
      ? {
          zh: "一份私密记录文件暂时未能通过当前同步方式送出。",
          en: "A private record file is currently held back by your sync carrier.",
        }
      : entry.says,
    action: {
      zh: "检查同步服务设置与单文件大小限制；问题解除后会自动继续同步。",
      en: "Check your sync service settings and file size limits; syncing resumes automatically once resolved.",
    },
  };
}

export function buildCapacity(stats: StoreLogStats): StoreStatusReport["capacity"] {
  const limitBytes = Math.max(1, Math.min(DEFAULT_LOG_LIMIT_BYTES, stats.limitBytes || DEFAULT_LOG_LIMIT_BYTES));
  const utilizationPercent = Math.min(100, Math.round((stats.largestBytes / limitBytes) * 100));
  const level: StoreStatusReport["capacity"]["level"] =
    stats.largestBytes >= limitBytes
      ? "limit"
      : stats.largestBytes >= Math.floor(limitBytes * CAPACITY_WARNING_RATIO)
        ? "warning"
        : "ok";

  const summary: Name = level === "limit"
    ? {
        zh: `单个日志文件已达到容量上限（${formatBytes(stats.largestBytes)} / ${formatBytes(limitBytes)}）。结束决策与解决评论仍可继续。`,
        en: `A log file has reached the capacity limit (${formatBytes(stats.largestBytes)} / ${formatBytes(limitBytes)}). Closing decisions and resolving threads remain allowed.`,
      }
    : level === "warning"
      ? {
          zh: `日志文件接近容量上限（${utilizationPercent}%，${formatBytes(stats.largestBytes)} / ${formatBytes(limitBytes)}）。结束决策与解决评论始终可用。`,
          en: `Log capacity is approaching its limit (${utilizationPercent}%, ${formatBytes(stats.largestBytes)} / ${formatBytes(limitBytes)}). Closing decisions and resolving threads always remain allowed.`,
        }
      : {
          zh: `当前有 ${stats.files} 个活动日志文件，共 ${formatBytes(stats.totalBytes)}，单文件上限 ${formatBytes(limitBytes)}。`,
          en: `${stats.files} active log ${stats.files === 1 ? "file" : "files"} (${formatBytes(stats.totalBytes)} total, ${formatBytes(limitBytes)} per-file limit).`,
        };

  return {
    files: stats.files,
    totalBytes: stats.totalBytes,
    largestBytes: stats.largestBytes,
    limitBytes,
    utilizationPercent,
    level,
    carrierKind: stats.carrierKind,
    summary,
    closingAllowed: true,
  };
}

export function buildStoreStatus(
  health: Health,
  stats: StoreLogStats,
  collections: readonly StoreCollectionInfo[],
  solo: boolean,
): StoreStatusReport {
  const aside = health.aside.map(entry => describeAside(entry, solo));
  const missing = health.missing.map(entry => describeMissing(entry, solo));
  const held = health.held.map(entry => describeHeld(entry));
  const capacity = buildCapacity(stats);
  const tooMany = stats.tooMany ?? 0;
  const unopenedCollections = collections.filter(item => item.ownerState !== "running" && item.ownerState !== "idle");

  const issueCount = aside.length + missing.length + held.length + unopenedCollections.length
    + (capacity.level === "ok" ? 0 : 1) + (tooMany > 0 ? 1 : 0);
  const healthy = issueCount === 0 && health.unwritten === 0;

  const summary: Name = healthy
    ? {
        zh: `存储正常，${collections.length} 个记录集已就绪。`,
        en: `Store is healthy; ${collections.length} ${collections.length === 1 ? "collection is" : "collections are"} ready.`,
      }
    : {
        zh: `有 ${Math.max(1, issueCount)} 项存储状态需要查看。`,
        en: `${Math.max(1, issueCount)} store ${Math.max(1, issueCount) === 1 ? "item needs" : "items need"} attention.`,
      };

  return {
    aside,
    missing,
    held,
    unwritten: health.unwritten,
    tooMany,
    capacity,
    unopenedCollections,
    healthy,
    summary,
  };
}

export function buildStoreCatalog(collections: readonly StoreCollectionInfo[]): StoreCatalogReport {
  return { collections: [...collections] };
}

export function buildStoreLayout(
  collections: readonly StoreCollectionInfo[],
  legacyFolders: readonly string[],
  workspace: "solo" | "team",
): StoreLayoutReport {
  const ready = collections.filter(item => item.ownerState === "running" || item.ownerState === "idle").length;
  const unopened = collections.length - ready;
  return {
    folder: orbitFolder,
    layout: "unified-v1",
    workspace,
    legacyFolders: [...legacyFolders],
    readiness: {
      total: collections.length,
      ready,
      unopened,
      items: [...collections],
    },
    catalog: [...collections],
  };
}

export interface InspectableRunning {
  readonly orbit: Orbit;
  readonly host: {
    readonly carrier?: Host["carrier"];
    readonly disk: {
      read(path: string): Promise<string | undefined>;
      write(path: string, text: string): Promise<void>;
    };
  };
}

export function inspectOrbitStore(
  getRunning: () => InspectableRunning | undefined,
  declaredModules: readonly Module[],
  checkLegacy: () => Promise<readonly string[]>,
): StoreInspection {
  return {
    async health() {
      const running = getRunning();
      if (!running) return { aside: [], missing: [], unwritten: 0, held: [] };
      return running.orbit.health();
    },
    logStats() {
      const running = getRunning();
      if (!running) {
        return {
          files: 0,
          totalBytes: 0,
          largestBytes: 0,
          limitBytes: DEFAULT_LOG_LIMIT_BYTES,
          carrierKind: "none",
          tooMany: 0,
        };
      }
      let totalBytes = 0;
      let largestBytes = 0;
      let files = 0;
      for (const [path, file] of running.orbit.store.log.files.entries()) {
        if (path.startsWith("private/") || path.includes("/private/")) continue;
        files += 1;
        totalBytes += file.length;
        if (file.length > largestBytes) largestBytes = file.length;
      }
      const carrier = running.host.carrier;
      return {
        files,
        totalBytes,
        largestBytes,
        limitBytes: carrier?.most ? Math.min(DEFAULT_LOG_LIMIT_BYTES, carrier.most) : DEFAULT_LOG_LIMIT_BYTES,
        carrierKind: carrier?.kind ?? "none",
        tooMany: 0,
      };
    },
    collections() {
      const running = getRunning();
      const states = new Map(running ? running.orbit.parts().map(part => [part.id, part]) : []);
      const out: StoreCollectionInfo[] = [];
      for (const mod of declaredModules) {
        const part = states.get(mod.of.id);
        for (const col of mod.of.collections ?? []) {
          out.push({
            id: col.id,
            name: col.name ?? { zh: col.id, en: col.id },
            feature: col.feature,
            owner: mod.of.id,
            place: col.place ?? "space",
            most: col.most ?? null,
            ownerState: part?.state ?? "off",
            ...(part?.failure ? { ownerFailure: part.failure } : {}),
          });
        }
      }
      return out.sort((a, b) => a.id.localeCompare(b.id));
    },
    legacyFolders() {
      return checkLegacy();
    },
    async readReadme() {
      const running = getRunning();
      if (!running) return undefined;
      return running.host.disk.read("README.md");
    },
    async writeReadme(text: string) {
      const running = getRunning();
      if (!running) return;
      await running.host.disk.write("README.md", text);
    },
  };
}
