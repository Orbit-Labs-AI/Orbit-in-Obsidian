"use strict";

module.exports = Object.assign({}, require("../shared/common"), {
  "English": "English",
  "Orbit in Obsidian Personal is not running. Enable the plugin and try again.": "Orbit in Obsidian 个人效率版没有运行。请启用这个插件后重试。",
  "Unknown request operation.": "未知的请求操作。",
  "scope.set takes watchedFolders and excludedFolders, each a list of vault folders.": "scope.set 只接受 watchedFolders 和 excludedFolders，两者都是库中文件夹的列表。",
  "Orbit could not read its settings, so it uses the defaults: {error}": "Orbit 无法读取它的设置，暂用默认设置：{error}",
  "Orbit brought over the tasks of Orbit Personal 0.0.1, but {count} old file(s) could not be put into the trash: {files}. Orbit tries again at the next start.":
    "Orbit 已迁入 Orbit Personal 0.0.1 的任务，但有 {count} 个旧文件没能移到回收站：{files}。Orbit 会在下次启动时重试。",
  "Orbit could not bring over the tasks of Orbit Personal 0.0.1: {error} Nothing was put into the trash; Orbit tries again at the next start.": "Orbit 没能迁入 Orbit Personal 0.0.1 的任务：{error} 没有文件被移到回收站；Orbit 会在下次启动时重试。",
  "Language of the Orbit plugins. Note content is not translated.": "Orbit 插件的界面语言。不翻译笔记内容。",
  "Reminds you on this device of tasks that are due and of pages that wait for your review. Acknowledging a reminder clears it on all your devices.": "在这台设备上提醒你到期的任务和等待你审阅的页面。标为已读的提醒会在你的所有设备上清除。",
  "A slider and its value in the status bar set how wide notes are on this device. Each device keeps its own width; clicking the value goes back to the default width.": "状态栏里的滑块和数值设置这台设备上笔记的宽度。每台设备各自保存宽度；点击数值回到默认宽度。",
  "Default width": "默认宽度",
  "Rebuild caches": "重建缓存",
  "Rebuilding reads the tasks and their history again on this device. Your notes stay as they are.": "重建会在这台设备上重新读取任务及其改动记录。你的笔记保持不变。",
  "Caches rebuilt.": "缓存已重建。",
});
