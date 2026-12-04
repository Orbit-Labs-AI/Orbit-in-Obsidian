"use strict";
const { place, PLACES } = require("../../../core/store-layout");
const { language } = require("../../../../orbit-core/runtime/i18n");

const below = k => PLACES[k].slice(PLACES.root.length + 1);
const name = k => PLACES[k].split("/").at(-1);

const DATA_ITEMS = Object.freeze([
  ["scope", "读取复选框的文件夹，改过默认设置后才有。", "the folders read for checkboxes, created once you customize the default."],
  ["tasksDb", "结构化任务数据库，按月按设备存储。", "structured task records stored by month and device."],
  ["choices", "选择记录与方案日志。", "personal choice records and options log."],
  ["comments", "文档批注记录，按月存储。", "document comment records stored by month."],
  ["publications", "已发布到 GitHub 仓库的页面记录。", "records of pages published to GitHub repositories."],
  ["attachments", "自动维护的附件注册清单。", "auto-maintained vault attachment registry."],
  ["history", "任务改动历史，每台设备每月一个文件。", "task change history, one file per device and month."],
  ["explorer", "Orbit Split View 移动与撤销历史。", "Orbit Split View move and undo history."],
  ["state", "跨设备状态：提醒回执、已读标记、稍后提醒和白板位置。", "cross-device state: reminder receipts, read marks, snoozes and whiteboard positions."],
]);

function storeReadme() {
  const en = language() === "en";
  const rows = DATA_ITEMS.map(([k, zh, enDesc]) => `  - \`${name(k)}${PLACES[k].endsWith(".json") ? "" : "/"}\`${en ? ": " : "："}${en ? enDesc : zh}`).join("\n");
  if (en) {
    return `# Orbit\n\nThe Orbit plugins keep everything they store in this vault in this folder.\n\n- \`${below("tasks")}\`: legacy task list imported into the task store when present.\n- \`${below("projects")}\`: GitHub repository bindings for Orbit Projects.\n- \`${below("canvases")}/\`: canvases exported from Orbit Board.\n- \`${below("data")}/\`: plugin-managed data. Do not edit by hand.\n${rows}\n- \`${below("marker")}\`: marks this folder as Orbit's store.\n`;
  }
  return `# Orbit\n\nOrbit 插件在这个库里保存的内容都在这个文件夹里。\n\n- \`${below("tasks")}\`：旧版任务清单，存在时自动导入任务库。\n- \`${below("projects")}\`：Orbit Projects 的 GitHub 仓库绑定配置。\n- \`${below("canvases")}/\`：从 Orbit Board 导出的画布。\n- \`${below("data")}/\`：插件读写的数据，请不要手动修改。\n${rows}\n- \`${below("marker")}\`：标明这个文件夹是 Orbit 的存储。\n`;
}
const readmeFolders = () => [place("root")];
module.exports = { storeReadme, readmeFolders };
