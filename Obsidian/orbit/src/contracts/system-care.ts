import { command, operation, service, settingsPart, shape, whole } from "../kernel/index.ts";

const feature = "system.clean-device-and-rebuild";
export const deviceIndexes = service<{ rebuild(signal: AbortSignal): Promise<number> }>("system.device-indexes", {
  zh: "这台设备暂时无法重建缓存。", en: "This device cannot rebuild its caches right now.",
}, ["system"]);

export const cleanDevice = operation({
  id: "system.clean-device", feature, does: "reach", agent: "may", uses: [deviceIndexes],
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

export const carePart = settingsPart({ id: "system.care", feature, at: "maintenance/tools", name: cleanDevice.name, icon: "brush" });
export const careContract = {
  operations: { cleanDevice },
  gives: [carePart, command(cleanDevice, {
    icon: "brush", replaces: ["team/orbit-identity/command/rebuild-caches", "personal/orbit-personal/command/rebuild-caches"],
  })],
} as const;
