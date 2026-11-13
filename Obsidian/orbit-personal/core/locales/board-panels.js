"use strict";

// Board header, Mentions and Decisions panels. English templates are stable keys; user-authored Markdown is not translated.
module.exports = {
  "Dismiss": "关闭提示",
  "Related to me": "与我相关",
  "This board link names an unknown list.": "此看板链接指定了不存在的列表。",
  "Section": "章节",
  "List": "列表",
  "Paragraph": "段落",
  "Quote": "引用",
  "Document": "文档",
  "Untitled document": "未命名文档",
  "Open the created task": "打开已创建的任务",
  "No mentions match these filters. Choose All or clear the search.": "没有匹配的提及。可选择“全部”或清空搜索。",
  "Contains {count} tasks": "含 {count} 个任务",
  "Show this document's tasks": "查看此文档中的任务",
  "Show full document": "展开全文",
  // Decisions tab: archived group and archiving
  "Archived · {count}": "已归档 · {count}",
  "{name} archived {time}": "{name} · {time}",
  "Update Orbit Identity to archive decisions.": "请更新 Orbit Identity 后再归档决策。",
  "Archived. Find it under Archived at the end of Closed.": "已归档。可在“已结束”列底部的“已归档”中找到。",
  "Unarchived. The decision is back in its lane.": "已取消归档，决策已回到原来的列。",
  // Settled (packed) history: "Show older" rows at the end of Decisions' Closed lane and of Posts, and linked decisions
  "Show {count} older decisions": "显示更早的 {count} 项决策",
  "Show older decisions": "显示更早的决策",
  "Show {count} older discussions": "显示更早的 {count} 条讨论",
  "Show older discussions": "显示更早的讨论",
  "Loading…": "正在加载…",
  "Older items loaded. None match the current filters.": "已加载更早的内容，但都不符合当前筛选条件。",
  "Could not load this decision": "无法加载这项决策",
  // Every decision linked to a task (task details and the card menu; decision format 2 links)
  "Linked decisions": "关联决策",
  "Decision: {title}": "决策：{title}",
  // Mentions sort (stored key `activity`): the newest mention notification first.
  "Latest mention": "最新提及",
  // Admin controls on others' items.
  "Resolve this thread as an admin.": "以管理员身份解决这条讨论。",
  "Reopen this thread as an admin.": "以管理员身份重新打开这条讨论。",
  // Deleted pages (0.1.0): a decision archived because its page was deleted.
  "Document deleted": "文档已删除",
  "{name} deleted its page {time}": "{name} {time}删除了它的页面",
  "Its page was deleted {time}": "它的页面已于{time}删除",
  // Precise "Related to me" and lists drawn in pages (0.1.0-dev.5).
  "Include @all": "含 @all",
  "All I am involved in": "我参与的全部",
  "Show {count} more": "再显示 {count} 条",
  "These notes cannot be read and are skipped until they are fixed: {names}": "以下笔记无法读取，修复前暂不计入：{names}",
  "Saves the current filters, grouping and sort for the whole team; @me means each reader.": "为全队保存当前的筛选、分组和排序；@me 指每位查看者自己。",
};
