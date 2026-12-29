import { maybe, one, shape, signal, whole, type Of } from "../kernel/index.ts";

const log = "system.diagnostics-log";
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
const level = one({
  error: { zh: "出错", en: "Error" }, warning: { zh: "警告", en: "Warning" },
  refused: { zh: "已拒绝", en: "Refused" }, slow: { zh: "耗时较长", en: "Slow" },
  info: { zh: "信息", en: "Information" }, resolved: { zh: "已恢复", en: "Resolved" },
}, { zh: "记录类型", en: "Kind of entry" });
export const diagnosticFields = shape({ step, level, ms: maybe(whole(0, 86_400_000)), count: maybe(whole(0, 2_147_483_647)) });
export type Diagnostic = Of<typeof diagnosticFields>;
export const diagnostic = signal<Diagnostic>({ id: "system.diagnostic", feature: log, name: { zh: "本机诊断事件", en: "Device diagnostic" } });
export const declarations = [] as const;
