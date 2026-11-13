"use strict";

// Orbit Collab 0.0.6: document changes, the changes button, the diff view and edit highlights. 0.1.0-dev.6: the changes
// view in a tab (the history rail, the member filter, the range and display switches).
module.exports = {
  // Notify: a task you created was completed (Activity, kind task).
  "{name} completed your task {item}": "{name} 完成了你的任务{item}",
  "{name} completed your task": "{name} 完成了你的任务",
  // Comments: the changes button beside the comment chip and in the open rail's header.
  "Show changes by other members": "查看其他成员的修改",
  "Show changes by other members (new changes)": "查看其他成员的修改（有新修改）",
  // The changes view: title, toolbar and history rail.
  "Changes to {name}": "「{name}」的改动",
  "Changes": "改动",
  "Loading changes…": "正在读取改动…",
  "Git could not read this note's history.": "Git 无法读取这篇笔记的历史。",
  "Changes need a desktop vault that is a Git repository.": "查看修改需要桌面端的库，且库是一个 Git 仓库。",
  "This change is unavailable.": "这次修改已无法读取。",
  "This note is over 1 MiB, so its changes are not shown.": "这篇笔记超过 1 MiB，不显示修改。",
  "Enable Orbit Identity to see the changes of a note.": "请先启用 Orbit Identity，再查看笔记的改动。",
  "Range": "范围",
  "Since last look": "自上次查看",
  "Last 7 days": "7 天",
  "Content": "内容",
  "Body text": "正文",
  "With properties": "含属性",
  "Diff layout": "对比方式",
  "Unified": "单栏",
  "Side by side": "并排",
  "Highlight in the note": "在笔记中高亮",
  "Only changes by {name}": "只看 {name} 的改动",
  "History of changes": "改动记录",
  "Since you last looked": "自上次查看以来",
  "Changes since you last looked": "自上次查看以来的改动",
  "{count} changes": "{count} 次修改",
  "Show {count} older changes": "再显示 {count} 次更早的改动",
  "No changes to this note yet.": "这篇笔记还没有改动记录。",
  "Nothing changed since you last looked.": "自上次查看以来没有新的改动。",
  "Nothing changed in the last 7 days.": "最近 7 天没有改动。",
  "Show all changes": "查看全部改动",
  // What a change did, on the second line of its node.
  "Created the note": "创建了这篇笔记",
  "Added: {text}": "添加「{text}」",
  "Changed to: {text}": "改为「{text}」",
  "Removed: {text}": "删除「{text}」",
  "Changed properties: {keys}": "修改属性：{keys}",
  "Renamed to: {name}": "重命名为「{name}」",
  "No difference": "没有差异",
  // The diff.
  "{count} unchanged lines": "{count} 行未改动",
  "{count} unchanged lines. Show {more} more.": "{count} 行未改动，点击再显示 {more} 行。",
  "No difference: the text is as it was before this change.": "没有差异：内容已与修改前相同。",
  "Only properties changed; the text is the same.": "只改了属性，正文没有改动。",
  "No changes by the chosen members here.": "所选成员在这里没有改动。",
  "Nothing to highlight: these changes are no longer in the note, or only properties changed.": "没有可高亮的段落：这些改动已不在笔记中，或只改了属性。",
};
