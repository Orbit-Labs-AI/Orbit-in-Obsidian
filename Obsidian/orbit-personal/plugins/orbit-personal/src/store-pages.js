"use strict";
// The one page the store writes about itself: Orbit/README.md, which says what the folder holds, in the interface
// language of the moment it is written. The record service writes it where it is missing; the caller adds the front
// matter. Pure text with no Obsidian imports; store-layout.js has the places.
const { place, PLACES } = require("../../../core/store-layout");
const { language } = require("../../../../orbit-core/runtime/i18n");

// A place's path below the store root, and its last segment, as the README names them.
const below = key => PLACES[key].slice(PLACES.root.length + 1);
const name = key => PLACES[key].split("/").at(-1);

function chinese() {
  return `# Orbit

Orbit 插件在这个库里保存的内容都在这个文件夹里。

- \`${below("tasks")}\`：任务清单。请在 Orbit Board 里编辑任务。这个文件可以移动或改名，Orbit 按它的属性 \`orbit_kind: tasks\` 找到它。
- \`已完成任务 <年份> Q<季度>.md\`：一个季度里关闭的任务，从任务清单移到这里。
- \`${below("canvases")}/\`：从 Orbit Board 导出的画布，第一次导出时创建。
- \`${below("data")}/\`：只给插件读写的数据，请不要手动修改。
  - \`${name("scope")}\`：读取复选框的文件夹，改过默认设置后才有。
  - \`${name("history")}/\`：任务的改动记录，每台设备每月一个文件。
  - \`${name("explorer")}/\`：Orbit Split View 的改动记录，每台设备每月一个文件。
  - \`${name("state")}/\`：在你的其他设备上也要用到的状态：提醒回执、已读标记、稍后提醒、上次查看动态的时间和白板位置。每台设备只写自己的文件。
- \`${below("marker")}\`：标明这个文件夹是 Orbit 的存储。
`;
}

function english() {
  return `# Orbit

The Orbit plugins keep everything they store in this vault in this folder.

- \`${below("tasks")}\`: the task list. Edit tasks in Orbit Board. You may move or rename this file: Orbit finds it by its property \`orbit_kind: tasks\`.
- \`已完成任务 <year> Q<quarter>.md\`: the tasks closed in a quarter, moved here out of the task list.
- \`${below("canvases")}/\`: canvases exported from Orbit Board, created on the first export.
- \`${below("data")}/\`: data that only the plugins read and write. Do not edit it by hand.
  - \`${name("scope")}\`: the folders that are read for checkboxes, there only once you changed the default.
  - \`${name("history")}/\`: changes to tasks, one file per device and month.
  - \`${name("explorer")}/\`: Orbit Split View's change history, one file per device and month.
  - \`${name("state")}/\`: what follows you to your other devices: reminder receipts, read marks, snoozes, your last visit of the activity view and whiteboard positions. Each device writes only its own files.
- \`${below("marker")}\`: marks this folder as Orbit's store.
`;
}

// The README's text, without front matter. Earlier callers pass (layout, root, folder); they are ignored.
function storeReadme() { return language() === "en" ? english() : chinese(); }
// The folders whose README the store writes: only its root.
const readmeFolders = () => [place("root")];

module.exports = { storeReadme, readmeFolders };
