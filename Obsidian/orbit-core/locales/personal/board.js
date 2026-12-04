"use strict";

module.exports = Object.assign({}, require("../shared/board"), {
  "Inline tasks follow their source order.": "笔记中的复选框按原文中的顺序排列，不能调整顺序。",
  "Only formal tasks can be related.": "只有任务才能建立关系。",
  "Moved to {name}": "移到了“{name}”",
  "Board tabs": "看板标签页",
  "Checkboxes of notes": "笔记中的复选框",
  "Waiting for review": "待我审阅",
  "No tasks yet. Choose New task to add one.": "还没有任务。选择“新建任务”即可添加。",
  "No tasks match these filters. Clear the search or the filters.": "没有匹配的任务。可清空搜索或筛选。",
  "A checkbox of a note keeps its Markdown: its title and completion change here; open its note for the rest.": "笔记中的复选框保留原文 Markdown：这里可修改标题和完成状态，其余内容请在笔记中修改。",
  "Checkboxes of notes cannot hold related tasks.": "笔记中的复选框不能记录关联任务。",
  "This checkbox takes its parent from its indentation in its note. Indent it there.": "这个复选框的父任务由它在笔记中的缩进决定。请在笔记中调整缩进。",
  "The task is missing. Refresh the board and try again.": "找不到这项任务。请刷新看板后重试。",
  "The task changed columns. Reordering will not change its status.": "任务已变更分组。排序不会改变它的状态。",
  "Orbit reads the checkboxes of the notes in these folders. Your task list is always read; the {folder} folder, hidden folders and Obsidian's excluded files are always skipped.":
    "Orbit 读取这些文件夹中笔记里的复选框。你的任务列表始终会读取；{folder} 文件夹、隐藏文件夹和 Obsidian 的排除文件始终跳过。",
  "Choose the Tasks tab to export to Canvas.": "请在“任务”标签页中导出白板。",
  "The board could not be drawn. Refresh it and review the diagnostics.": "看板无法显示。请刷新看板并查看诊断。",
  "Orbit in Obsidian Personal could not read your tasks. Refresh the board and try again.": "Orbit in Obsidian 个人效率版无法读取你的任务。请刷新看板后重试。",
  "Orbit in Obsidian Personal reloaded during this action. Try again.": "操作期间 Orbit in Obsidian 个人效率版重新加载了，请重试。",
  "No pages wait for your review. Choose All to see the others.": "没有等你审阅的页面。选择“全部”可查看其他页面。",
  "No pages are under review. A page waits for your review when its properties hold status: review.": "没有审阅中的页面。页面属性含有 status: review 时，会在这里等你审阅。",
  "Removed the task": "移除了任务",
  "Unarchived": "已取消归档",
});
