import { collection, contract, dialog, give, list, maybe, moment, one, operation, service, settingsPart, shape, signal, statusItems, text, whole, writes, type Of, type Stop } from "../kernel/index.ts";
import { startsWithOrbit } from "./config.ts";
import { clipboard } from "./services.ts";
import { buildContract } from "./system-build.ts";
import { careContract } from "./system-care.ts";
import { firstSteps, guideContract, guideNote, moduleGuides, startWay } from "./system-guide.ts";
import { readerContract } from "./system-reader.ts";

const health = "system.health-indicator", log = "system.diagnostics-log", query = "system.diagnostics-query";
const name = { zh: "诊断与维护", en: "Diagnostics and maintenance" };
const step = one({
  "store.aside": { zh: "有些记录暂时读不了", en: "Some records could not be read" },
  "store.newer": { zh: "请在这台设备上更新 Orbit", en: "Update Orbit on this device" },
  "card.fetch": { zh: "获取链接卡片", en: "Fetch a link card" },
  "diagram.render": { zh: "绘制示意图", en: "Draw a diagram" },
  "diagram.folder": { zh: "绘制文件夹地图", en: "Draw a folder map" },
  "diagram.heatmap": { zh: "绘制热力图", en: "Draw a heatmap" },
  "project.request": { zh: "请求项目数据", en: "Request project data" },
  "project.binding": { zh: "关联项目", en: "Link a project" },
  "sync.transfer": { zh: "同步文件", en: "Sync files" },
  "system.clean": { zh: "清理文件", en: "Clean up files" },
  "system.update": { zh: "更新 Orbit", en: "Update Orbit" },
  "system.rollback": { zh: "恢复旧版本", en: "Restore a working version" },
  "system.guide": { zh: "打开新手指南", en: "Open the guide" },
}, { zh: "哪一步", en: "Which step" });
type Source = Of<typeof step> extends `${infer Module}.${string}` ? Module : never;
const sources = [...new Set(Object.keys(step.options).map(key => key.split(".")[0]!))] as [Source, ...Source[]];
const level = one({
  error: { zh: "出错", en: "Error" }, warning: { zh: "警告", en: "Warning" },
  refused: { zh: "已拒绝", en: "Refused" }, slow: { zh: "耗时较长", en: "Slow" },
  info: { zh: "信息", en: "Information" }, resolved: { zh: "已恢复", en: "Resolved" },
}, { zh: "记录类型", en: "Kind of entry" });
export const diagnosticFields = shape({ step, level, ms: maybe(whole(0, 86_400_000)), count: maybe(whole(0, 2_147_483_647)) });
export type Diagnostic = Of<typeof diagnosticFields>;
export const diagnostic = signal<Diagnostic>({ id: "system.diagnostic", feature: log, name: { zh: "本机诊断事件", en: "Device diagnostic" } });
export const diagnosticRow = shape({ ...diagnosticFields.fields, at: whole(0, 8_640_000_000_000_000) });
export type DiagnosticRow = Of<typeof diagnosticRow>;
export const logLimit = 500;
export const deviceLog = collection({
  id: "system.device-log", feature: log, name: { zh: "本机日志", en: "Device log" },
  place: "device", key: { id: text(7) }, most: 1, fields: { rows: list(diagnosticRow, logLimit), through: whole(0, Number.MAX_SAFE_INTEGER) },
});
export const recordHealth = service<{ readonly version: string; watch(show: (aside: number, newer?: boolean) => void): Stop }>("system.record-health", {
  zh: "当前设备无法检查记录。", en: "This device cannot check the records.",
}, ["system"]);

export const recent = operation({
  id: "system.recent", feature: query, does: "read", agent: "may",
  name: { zh: "查看本机日志", en: "Read the device log" },
  what: { zh: "按功能、步骤、类型和时间筛选，最近的记录排在前面。", en: "Filter by module, step, kind and time, newest first." },
  input: shape({
    module: maybe(one(sources, { zh: "哪项功能", en: "Reporting module" })),
    step: maybe(step), level: maybe(level), since: maybe(moment({ zh: "从何时起", en: "At or after this time" })),
    limit: maybe(whole(1, logLimit, { zh: "最多返回几条", en: "How many entries to return" })),
  }),
  output: list(diagnosticRow, logLimit), example: { input: { level: "warning" } },
});
export const stats = operation({
  id: "system.stats", feature: query, does: "read", agent: "may",
  name: { zh: "统计本机日志", en: "Count device log entries" },
  what: { zh: "查看保留、待保存和因写满而跳过的条数。", en: "Count retained, unsaved and dropped entries." },
  input: shape({}), output: shape({ retained: whole(0, logLimit), pending: whole(0, logLimit), dropped: whole(0, Number.MAX_SAFE_INTEGER) }),
  example: { input: {} },
});
export const flush = operation({
  id: "system.flush", feature: query, does: "write", silent: true, agent: "may",
  name: { zh: "立即保存日志", en: "Save the log now" },
  what: { zh: "把尚未保存的诊断记录写入这台设备。", en: "Save pending diagnostic entries on this device." },
  input: shape({}), writes: [writes(deviceLog, { create: true, fields: ["rows", "through"] })], example: { input: {} },
});
export const copyReport = operation({
  id: "system.copy-report", feature: query, does: "reach", agent: "never", uses: [clipboard],
  name: { zh: "复制以便反馈", en: "Copy for a report" },
  what: { zh: "复制最近的诊断记录，不含笔记内容和个人信息。", en: "Copy recent diagnostics without note content or personal details." },
  input: shape({}), says: (_, language) => language === "zh" ? "复制本机日志" : "Copy the device log", example: { input: {} },
});

export const problems = dialog({ id: "system.problems", name, icon: "activity", feature: health, size: "small" });
export const logDialog = dialog({ id: "system.device-report", name: deviceLog.name!, icon: "scroll-text", feature: log, size: "medium" });
const { operations: { cleanDevice, cleanShared, inspectShared }, gives: [care, rebuild] } = careContract;
const { operations: { checkBuild, copyUpdate, releaseNotes, restartBuild, updateGuide }, gives: [build, version] } = buildContract;

const [guideView, guideCommand, readerPart] = readerContract.gives, { noteSeen, startTour, startModuleGuide, resetModuleGuides } = guideContract.operations;

export const systemModule = contract({
  id: "system", name, what: { zh: "有事需要你处理时，告诉你原因和下一步。", en: "Explains what needs attention and what you can do." },
  settings: [guideNote, moduleGuides],
  collections: [deviceLog, ...guideContract.collections], signals: [diagnostic],
  operations: { checkBuild, cleanDevice, cleanShared, copyReport, copyUpdate, flush, inspectShared, noteSeen, ...readerContract.operations, recent, releaseNotes, resetModuleGuides, restartBuild, startModuleGuide, startTour, stats, updateGuide },
  gives: [
    build, care, rebuild, logDialog, firstSteps, readerPart, guideView,
    give(startsWithOrbit, { id: "system.listen", feature: log, data: null }),
    settingsPart({ id: "system.log", feature: log, name: logDialog.name, icon: logDialog.icon, at: "maintenance/tools" }),
    guideCommand, problems, startWay,
    settingsPart({ id: "system.state", feature: health, name, icon: "activity", warnsWhenWaiting: true }),
    give(statusItems, { id: "system.status", feature: health, when: { device: "computer" },
      data: { id: "system.status", feature: health, name, icon: "activity", opens: problems } }),
    version,
  ],
});
