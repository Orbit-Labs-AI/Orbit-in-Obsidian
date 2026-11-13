"use strict";

// Board and Identity dialogs (task details and editor, saved views, watched folders, linked decision, member and
// document dialogs) and the Decisions lane strings that the Board shares with Orbit Decisions.
module.exports = {
  // Separator between field names in one line ("状态、优先级").
  ", ": "、",

  // Task details
  "Properties": "属性",
  "History": "历史记录",
  "{count} conflicts": "{count} 处冲突",
  "Add a description": "添加说明",
  "No subtasks yet.": "还没有子任务。",
  "Change priority": "更改优先级",
  "Change due date": "更改截止日期",
  "The task changed since it was displayed. Review it and try again.": "任务在打开后有了变化，请查看最新内容后重试。",
  "Clipboard access is unavailable.": "无法访问剪贴板。",
  "No recorded activity yet.": "还没有活动记录。",
  "Changed {fields}": "修改了{fields}",
  "Created the task": "创建了任务",
  "Accepted it as a task": "转为了任务",
  "Updated the task": "更新了任务",
  "Changed completion": "更改了完成状态",
  "Edited the source text": "修改了原文",
  "The source document changed": "原文有变化",
  "Applied a decision outcome": "应用了决策结果",
  "Pinned the source block": "固定了原文段落",
  // History rows of observed changes, worded passively: {fields} joins field names with "、", {name} in "Source moved
  // to" is the note, and in the eye icon's label the member whose device recorded the change.
  "{fields} changed": "{fields}有变化",
  "The source text changed": "原文文字有变化",
  "First recorded": "首次记录",
  "Appeared in the source": "出现在原文中",
  "Removed from the source": "已从原文中移除",
  "Source moved to {name}": "原文移到了“{name}”",
  "Recorded by {name}'s device; who made the change is unknown": "由 {name} 的设备记录，改动者未知",

  // Date picker (orbit-collab-core/date-picker.js), shared by Board and Notify. "Today" and "Yesterday" live in notify.js.
  "Choose a date": "选择日期",
  "Type a date": "输入日期",
  "Type a date: 10-28, tomorrow, next Monday": "输入日期：10-28、明天、下周一",
  "Quick choices": "快捷选择",
  "Tomorrow": "明天",
  "This Friday": "本周五",
  "Next Friday": "下周五",
  "Next Monday": "下周一",
  "In one week": "一周后",
  "In two weeks": "两周后",
  "Clear": "清除",
  "Previous month": "上个月",
  "Next month": "下个月",
  "Press Enter to set": "按 Enter 确认",
  "Unrecognized date": "无法识别该日期",
  "Choose a date between 2000 and 2100": "请选择 2000 至 2100 年之间的日期",

  // Task editor
  "Subtask of {title}": "父任务：{title}",
  "Task title": "任务标题",
  "Add a description… Markdown and LaTeX are supported.": "添加说明…（支持 Markdown 和 LaTeX）",
  "More fields": "更多字段",
  "Create task": "创建任务",

  // Saved view and scan scope
  "Saves the current filters, grouping and sort for the whole team. Include archived stays on this device; @me means each reader.": "为全队保存当前的筛选、分组和排序。“包含已归档”只在本机生效；@me 指每位查看者自己。",
  "For example: Open tasks this week": "例如：本周未完成的任务",
  "You can't update this view, so a copy will be saved.": "你不能更新这个视图，将另存为副本。",
  "Scan scope": "扫描范围",
  "The Board and notifications read only these folders. {path} is always included; hidden, private and archive folders are always skipped.": "看板和通知只读取这些文件夹。{path} 始终包含；隐藏、私有和归档文件夹始终跳过。",
  "One folder per line, for example Projects/Launch": "每行一个文件夹，例如 Projects/Launch",
  "One vault-relative folder per line; no wildcards. Leave empty to scan the whole vault.": "每行一个文件夹（相对于仓库根目录），不支持通配符。留空表示扫描整个仓库。",
  "Whole vault. Or one folder per line, for example Projects/Launch": "整个仓库。也可以每行填一个文件夹，例如 Projects/Launch",
  "Subfolders to skip inside the included folders.": "在包含的文件夹中要跳过的子文件夹。",
  "Save and scan": "保存并扫描",

  // Decisions tab and linked decision; the Decisions plugin shows the same strings. Decisions are never 进行中.
  "Active decisions": "未结束的决策",
  "No active decisions. Type /decision in a note to start one.": "没有未结束的决策。在笔记中输入 /决策 即可发起。",
  "No closed decisions yet.": "还没有已结束的决策。",
  "No decisions match the current filters.": "没有符合当前筛选的决策。",
  "Ended {date}": "{date} 已截止",
  "Closes {date}": "{date} 截止",
  "{count}/{total} voted": "{count}/{total} 人已投票",
  "Outcome: {label}": "结果：{label}",
  "Details": "详情",
  "Context": "背景",

  // Orbit Projects: an issue's or a pull request's state, in GitHub's Chinese words. The shared "Open" (打开, a verb) and
  // "Closed" (已结束, a vote) do not fit, so these context keys exist; in English the view shows the plain word.
  "GitHub state: Open": "未关闭",
  "GitHub state: Closed": "已关闭",
};
