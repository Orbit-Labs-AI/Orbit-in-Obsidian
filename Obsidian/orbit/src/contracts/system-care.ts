import { command, dialog, operation, service, settingsPart, shape, text, whole, type Of } from "../kernel/index.ts";

const feature = "system.clean-device-and-rebuild";
const name = { zh: "清理文件与重建缓存", en: "Clean up files and rebuild caches" };
const preview = text(40, { zh: "刚才预览时拿到的编号", en: "ID from the most recent preview" });
const count = whole(0, Number.MAX_SAFE_INTEGER);
const summary = shape({ preview, indexes: count, bytes: count });
export type CleanupSummary = Of<typeof summary>;
export type IndexRebuild = CleanupSummary & { rebuild(signal: AbortSignal): Promise<number> };

export const deviceIndexes = service<{ inspect(signal: AbortSignal): Promise<IndexRebuild> }>("system.device-indexes", {
  zh: "这台设备暂时无法重建缓存。", en: "This device cannot rebuild its caches right now.",
}, ["system"]);

const stale = { zh: "预览已过期或记录有变，请重新查看。", en: "The preview expired or records changed. Review the indexes again." };
const failed = { zh: "没能重建索引。请检查本机记录和可用空间后重试。", en: "Could not rebuild the indexes. Check the records and available storage, then try again." };
export const cleanupRefusals = { stale, failed };

export const inspectCleanup = operation({
  id: "system.inspect-cleanup", feature, does: "read", agent: "may", uses: [deviceIndexes],
  name: { zh: "预览本机清理", en: "Preview device cleanup" },
  what: { zh: "查看可以从记录重建的本机索引数量和文件大小，不改动文件。", en: "Count local indexes that can be rebuilt from records and show their file size without changing files." },
  input: shape({}), output: summary, example: { input: {} },
  replaces: ["team/orbit-identity/operation/maintenance.status"],
});

export const cleanDevice = operation({
  id: "system.clean-device", feature, does: "reach", agent: "never", uses: [deviceIndexes], refuses: cleanupRefusals,
  name: { zh: "重建本机缓存", en: "Rebuild device caches" },
  what: { zh: "重新读取记录，只替换预览过的本机索引。保留笔记、草稿、设置和未同步的修改。", en: "Read the records again and replace only the reviewed local indexes. Keep notes, drafts, settings and unsynced changes." },
  says: (_, language) => language === "zh" ? "重建刚刚预览的本机索引" : "Rebuild the local indexes in the preview",
  input: shape({ preview }), output: shape({ read: count }), example: { input: { preview: "from-preview" } },
  replaces: ["team/orbit-identity/operation/maintenance.clean", "personal/orbit-personal/operation/maintenance.rebuild"],
});

export const carePart = settingsPart({ id: "system.care", feature, at: "maintenance/tools", name, icon: "brush" });
export const cleanupDialog = dialog({ id: "system.review-cleanup", feature, name, icon: "brush", size: "small", main: cleanDevice });
export const careContract = {
  operations: { cleanDevice, inspectCleanup },
  gives: [carePart, cleanupDialog, command(cleanDevice, {
    icon: "brush", replaces: ["team/orbit-identity/command/rebuild-caches", "personal/orbit-personal/command/rebuild-caches"],
  })],
} as const;
