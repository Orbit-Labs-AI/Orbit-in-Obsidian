"use strict";
// Orbit Personal: wording that differs from the upstream suite. i18n.js asks these catalogs first, so a key here wins
// over the upstream catalog: `zh` holds the Simplified Chinese text of a key, `en` the English text that replaces a key
// (upstream shows the key itself in English). A key is the exact English text of the upstream source; build.mjs stops
// when a key no longer occurs there. `own` lists the keys that only the edition's modules use.
const own = ["Me", "Outside"];
const MEMBER_ROOT = "Where a member's folder is created: <member root>/<alias> (@<login>). Folders that already exist are found by their bindings wherever they are moved. Default: 团队/成员与分工.";
const LANGUAGE = "Language of the Orbit collaboration plugins and Orbit Split View. Member aliases and note content are not translated.";
const EXCLUDED = "One vault-relative folder per line, not case-sensitive. Orbit Identity never creates, attributes or relabels notes in these folders or below them. Obsidian's excluded files are honored too.";
const SAVED = "Saved in this plugin's data.json, never in the collaboration journal. Where Orbit Sync shares the team settings, the maintainers' values apply to every member and arrive here on their own.";
const SLIDER = "A slider and its value in the status bar set how wide notes are on this device. Each device keeps its own width; clicking the value goes back to the team default.";
const ON_START = "After the first sync of a session, team activity opens as a tab when it has something to show you since your last visit (with the filters you chose there).";
const OLDER = "And older changes: only the newest {count} commits were read.";
const NO_ACTIVITY = "No new activity: mentions, replies and edits to your text appear here.";

const zh = {
  "Me": "我",
  "Outside": "外部",
  // The activity view.
  "Team activity": "个人动态",
  "Open team activity": "打开个人动态",
  "Loading team activity…": "正在读取个人动态…",
  "Team activity is unavailable.": "个人动态暂时无法读取。",
  "Show team activity on start": "启动时显示个人动态",
  [ON_START]: "Obsidian 启动后，如果库里有自上次查看以来的改动，个人动态会作为标签页打开（沿用你在那里选的筛选条件）。",
  [OLDER]: "还有更早的改动：只读取了最新的 {count} 批改动。",
  "By member": "按来源",
  "Members": "来源",
  "All members": "全部来源",
  "The team activity board lists what changed since your last visit.": "个人动态列出你上次查看之后的变化。",
  [NO_ACTIVITY]: "没有新动态。",
  // The record service's settings.
  "Identity": "通用",
  [LANGUAGE]: "Orbit 插件的界面语言。不翻译笔记内容。",
  "Member folders": "任务文件夹",
  "Member root": "任务文件夹的位置",
  [MEMBER_ROOT]: "Orbit 第一次使用时在这个文件夹里创建「<名称> (@me)」，你的任务清单和个人看板放在里面。文件夹创建后可以在 Obsidian 里移动，这个设置不会移动它。默认：Orbit。",
  [EXCLUDED]: "每行一个相对于库的文件夹，不区分大小写。Orbit 不在这些文件夹及其子文件夹里读取任务。也遵守 Obsidian 的「排除文件」。",
  [SAVED]: "保存在这个插件的 data.json 里。",
  "Team default width": "默认宽度",
  [SLIDER]: "状态栏里的滑块和数值设置这台设备上笔记的宽度。每台设备各自保存宽度；点击数值回到默认宽度。",
};
const en = {
  "Outside": "Outside Obsidian",
  "Team activity": "My activity",
  "Open team activity": "Open my activity",
  "Loading team activity…": "Loading activity…",
  "Team activity is unavailable.": "Activity is unavailable.",
  "Show team activity on start": "Show my activity on start",
  [ON_START]: "After Obsidian starts, the activity view opens as a tab when the vault changed since your last visit (with the filters you chose there).",
  [OLDER]: "And older changes: only the newest {count} batches of changes were read.",
  "By member": "By source",
  "Members": "Sources",
  "All members": "All sources",
  "The team activity board lists what changed since your last visit.": "The activity view lists what changed since your last visit.",
  [NO_ACTIVITY]: "No new activity.",
  "Identity": "General",
  [LANGUAGE]: "Language of the Orbit plugins. Note content is not translated.",
  "Member folders": "Task folder",
  "Member root": "Where the task folder is created",
  [MEMBER_ROOT]: "On first use Orbit creates the folder “<name> (@me)” here and keeps your task list and personal board in it. Once the folder exists you can move it in Obsidian; this setting does not move it. Default: Orbit.",
  [EXCLUDED]: "One vault-relative folder per line, not case-sensitive. Orbit reads no tasks in these folders or below them. Obsidian's excluded files are honored too.",
  [SAVED]: "Saved in this plugin's data.json.",
  "Team default width": "Default width",
  [SLIDER]: "A slider and its value in the status bar set how wide notes are on this device. Each device keeps its own width; clicking the value goes back to the default width.",
};
module.exports = { zh, en, own };
