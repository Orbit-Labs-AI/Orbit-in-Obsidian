import { command, flag, list, operation, orNull, service, settingsPart, shape, text, whole } from "../kernel/index.ts";
import type { DeviceSummary } from "./transfer.ts";

const feature = "system.clean-device-and-rebuild";
export const deviceIndexes = service<{ rebuild(signal: AbortSignal): Promise<number> }>("system.device-indexes", {
  zh: "这台设备暂时无法重建缓存。", en: "This device cannot rebuild its caches right now.",
}, ["system"]);

export const cleanDevice = operation({
  id: "system.clean-device", feature, does: "reach", stays: "here", agent: "may", uses: [deviceIndexes],
  name: { zh: "重建本机缓存", en: "Rebuild device caches" },
  what: { zh: "从记录重建本机索引，保留笔记、草稿、设置和未同步的修改。", en: "Rebuild local indexes from records. Keep notes, drafts, settings and unsynced changes." },
  says: (_, language) => language === "zh" ? "重建本机索引" : "Rebuild local indexes",
  input: shape({}), output: shape({ read: whole(0, Number.MAX_SAFE_INTEGER), ms: whole(0, Number.MAX_SAFE_INTEGER) }), example: { input: {} },
  refuses: {
    stale: { zh: "记录有变或不完整，已停止重建。", en: "Rebuild stopped because records changed or were incomplete." },
    failed: { zh: "无法重建索引，请检查本机记录和可用空间。", en: "Could not rebuild indexes. Check local records and available storage." },
  },
  replaces: ["team/orbit-identity/operation/maintenance.clean", "personal/orbit-personal/operation/maintenance.rebuild"],
});

export interface CleanupPreview {
  readonly files: readonly { readonly path: string; readonly bytes: number }[];
}

export interface SharedCleanup {
  ready(): boolean;
  watch(tell: () => void): () => void;
  review(view: DeviceSummary): Promise<CleanupPreview>;
  commit(plan: CleanupPreview, authorized: () => Promise<boolean>): Promise<boolean>;
}

export const sharedFiles = service<SharedCleanup>("system.shared-files", {
  zh: "请在已启用 Git 同步的团队电脑上查看。", en: "Use a computer with Git sync enabled for this team.",
}, ["system"]);

const shared = {
  feature: "system.clean-shared", does: "reach", agent: "never", uses: [sharedFiles],
  when: { workspace: "team", role: "maintainer", device: "computer", carrier: "git" },
  refuses: {
    stale: { zh: "预览已失效。请重新查看文件。", en: "This preview is no longer valid. Review the files again." },
    busy: { zh: "请先完成迁移和同步，并检查设备版本。", en: "Finish migration and sync, then check device versions." },
    failed: { zh: "无法核实清理结果。请检查同步状态，再重新预览。", en: "Could not verify cleanup. Check sync, then review the files again." },
  },
} as const;
const ticket = text(160, { zh: "本次预览编号", en: "ID of this preview" });
const bytes = whole(0, Number.MAX_SAFE_INTEGER);

export const inspectShared = operation({
  ...shared, id: "system.inspect-shared",
  name: { zh: "过期共享文件", en: "Obsolete shared files" },
  what: { zh: "查看旧版索引和长期不用的设备标记，不改动任何文件。", en: "Review retired indexes and silent device markers without changing any files." },
  says: (_, language) => language === "zh" ? "预览过期共享文件" : "Preview obsolete shared files",
  input: shape({}), output: shape({ preview: orNull(ticket), files: list(shape({ path: text(512), bytes }), 2_000) }),
});

export const cleanShared = operation({
  ...shared, id: "system.clean-shared",
  name: { zh: "一次提交清理共享文件", en: "Remove shared files in one commit" },
  what: { zh: "只移除刚刚确认的过期文件。保留笔记、记录、设置和未同步的修改。",
    en: "Remove only the obsolete files just approved. Keep notes, records, settings and unsynced changes." },
  says: (_, language) => language === "zh" ? "清理已确认的共享文件" : "Remove the approved shared files",
  input: shape({ preview: ticket, confirm: flag() }), output: shape({ removed: whole(0, 2_000) }),
});

export const carePart = settingsPart({ id: "system.care", feature, at: "maintenance/tools", name: cleanDevice.name, icon: "brush" });
export const careContract = {
  operations: { cleanDevice, cleanShared, inspectShared },
  gives: [carePart, command(cleanDevice, {
    icon: "brush", replaces: ["team/orbit-identity/command/rebuild-caches", "personal/orbit-personal/command/rebuild-caches"],
  })],
} as const;
