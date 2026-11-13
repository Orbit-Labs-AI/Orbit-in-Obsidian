"use strict";
// Wording for keys whose call sites still spell older words. i18n.js asks this catalog first, so a key here wins over
// every other catalog: `zh` holds the Chinese text of a key, `en` the English text shown instead of the key itself.
// A key moves to an ordinary catalog once its call site spells the text that is shown.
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
  [NO_ACTIVITY]: "没有新动态。",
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
  [NO_ACTIVITY]: "No new activity.",
};
module.exports = { zh, en };
