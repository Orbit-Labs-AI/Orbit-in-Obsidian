"use strict";

// Vocabulary that several Orbit plugins share: record kinds, statuses, priorities, fields, permissions and common
// actions. Every key lives in exactly one catalog, so no plugin's wording silently overrides another's.
module.exports = {
  // Board lists and record kinds
  "Tasks": "任务", "Mentions & requests": "提及", "Decisions": "决策", "Posts": "讨论", "Mentions": "提及",
  "Task": "任务", "Mention": "提及", "Request": "请求", "Discussion": "讨论", "Comments": "评论", "Activity": "动态",
  // Task statuses (also the status headings of member task documents)
  "Backlog": "待规划", "Todo": "待处理", "To do": "待处理", "In progress": "进行中", "In review": "待验收", "Done": "已完成", "Canceled": "已取消",
  "backlog": "待规划", "todo": "待处理", "in-progress": "进行中", "in-review": "待验收", "done": "已完成", "canceled": "已取消",
  "In Progress": "进行中", "In Review": "待验收",
  // Decision statuses and voting. Decisions read 草稿 / 投票中 / 已结束, never 进行中.
  "Draft": "草稿", "Voting": "投票中", "Closed": "已结束", "draft": "草稿", "open": "投票中", "closed": "已结束",
  "New decision": "新建决策", "Open decision": "打开决策", "Voting mode": "投票方式", "Single choice": "单选", "Multiple choices": "多选",
  "Quorum": "最低投票人数", "No deadline": "无截止时间", "Other": "其他", "Unavailable option": "未知选项",
  // Priorities
  "None": "无", "Low": "低", "Medium": "中", "High": "高", "Urgent": "紧急",
  "none": "无", "low": "低", "medium": "中", "high": "高", "urgent": "紧急",
  // Fields, people and permissions. The owner (所有者) is who created the record or owns the document.
  "Priority": "优先级", "Status": "状态", "Title": "标题", "Description": "说明", "Assigned to": "负责人", "Due date": "截止日期",
  "Owner": "所有者", "Editors": "编辑者", "Linked task": "关联任务", "Reference": "引用",
  "Permissions": "编辑权限", "Team": "团队可编辑", "Participants": "仅参与者", "Owner only": "仅所有者",
  "Choose member": "选择成员", "Find a member…": "查找成员…", "Choose members": "选择成员", "Unassigned": "未分配",
  // States and placeholders
  "Archived": "已归档", "Conflict": "冲突", "Unknown": "未知", "Untitled task": "未命名任务", "Yes": "是", "No": "否", "[deleted]": "[已删除]",
  "Tasks and todos": "任务与待办",
  // Actions
  "Save": "保存", "Cancel": "取消", "Close": "关闭", "Refresh": "刷新", "Delete": "删除", "Edit": "编辑", "Reply": "回复", "Comment": "评论",
  "Post comment": "发表评论", "Apply": "应用", "Advanced": "更多选项", "All": "全部", "My tasks": "我的任务", "Filters": "筛选", "New task": "新建任务",
  "Open details": "打开详情", "Open source": "打开原文", "Open linked task": "打开关联任务", "Show more": "展开", "Show less": "收起", "Copied": "已复制",
  "Click again to delete": "再次点击确认删除", "{count} comments": "{count} 条评论",
  // Field pickers (pickers.js): searchable lists, chips, labels, projects, recurrence and date-time fields
  "Choose": "选择", "Search…": "搜索…", "Showing {count} of {total}. Type to narrow the list.": "显示 {total} 项中的 {count} 项，输入文字可缩小范围。",
  "Nothing matches “{query}”.": "没有与“{query}”匹配的内容。", "Nothing to choose yet.": "暂时没有可选内容。", "Untitled decision": "未命名决策",
  "Choose tasks": "选择任务", "Choose a task": "选择任务", "Find a task…": "查找任务…", "No other tasks yet.": "还没有其他任务。",
  "Choose a decision": "选择决策", "Find a decision…": "查找决策…", "No decisions yet.": "还没有决策。",
  "Link documents": "关联文档", "Link": "关联", "No notes to link.": "没有可关联的笔记。", "Create “{name}”": "新建“{name}”", "New “{name}”": "新建“{name}”",
  "Does not repeat": "不重复", "Every day": "每天", "Every weekday": "每个工作日", "Every week": "每周", "Every two weeks": "每两周", "Every month": "每月",
  "Every {count} days": "每 {count} 天", "Every {count} weeks": "每 {count} 周", "Every {count} months": "每 {count} 个月", "Custom interval…": "自定义间隔…",
  "{count} chosen": "已选 {count} 项", "Interval": "间隔", "Unit": "单位", "days": "天", "weeks": "周", "months": "个月", "Time": "时间",
  // Messages
  "Enter a title.": "请输入标题。",
  "You do not have permission to edit this item.": "你没有此条目的编辑权限。",
  "Only the owner can change permissions.": "只有所有者可以修改权限。",
  "Enable Orbit Board to open this task.": "请启用 Orbit Board 以打开这项任务。",
  "Enable Orbit Decisions to open this decision.": "请启用 Orbit Decisions 以打开这项决策。",
  "This item changed during your action. Review it before deleting.": "操作期间该内容已有改动。请先查看最新内容再删除。"
};
