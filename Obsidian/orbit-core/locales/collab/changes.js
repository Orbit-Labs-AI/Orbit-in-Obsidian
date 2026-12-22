"use strict";

module.exports = Object.assign({}, require("../shared/comments-ui"), require("../shared/notify"), {
  "{name} completed your task {item}": "{name} 完成了你的任务{item}",
  "{name} completed your task": "{name} 完成了你的任务",
  "Show changes by other members": "查看其他成员的修改",
  "Show changes by other members (new changes)": "查看其他成员的修改（有新修改）",
  "Nothing changed since you last looked.": "自上次查看以来没有新的改动。",
  "Nothing changed in the last 7 days.": "最近 7 天没有改动。",
  "No changes by the chosen members here.": "所选成员在这里没有改动。",
  "Edit history covers the latest {count} commits. Older changes may be missing.": "修改记录只读取最近 {count} 次提交，更早的改动可能未显示。",
  "Open the thread": "打开讨论",
});
