"use strict";

// Reviews and reminders: the Board's Reviews tab, the review state chips and steps (trajectory.js), the review service
// (review.js) and the reminder list (reminders.js).
module.exports = {
  // Tab, groups and sorting
  "Reviews": "审阅",
  "Search reviews…": "搜索审阅…",
  "Latest change": "最近变化",
  "Open reviews": "打开审阅",
  // States (chips and groups) and steps (buttons). A step names what the person does; the state names where the page is.
  "Pending review": "待审阅",
  "Changes requested": "需修改",
  "Revised, waiting for review": "已修改待审",
  "Revised": "已修改",
  "Approved": "已批准",
  "Approve": "批准",
  "Request changes": "需修改",
  "Reopen review": "重新审阅",
  "Round {n}": "第 {n} 轮",
  "Now {state}.": "已改为“{state}”。",
  "Enable Orbit Personal first.": "请先启用 Orbit Personal。",
  // Rows
  "Reviewers": "审阅人",
  "Page review": "审阅",
  "Review trajectory": "审阅轨迹",
  "Open document": "打开文档",
  "Open review decision": "打开审阅决策",
  "{count} approved earlier are not shown.": "另有 {count} 篇更早批准的页面未显示。",
  "No pages are waiting for review. Agent pages that name reviewers in orbit_reviewers appear here.": "没有待审阅的页面。在属性 orbit_reviewers 中写明审阅人的 Agent 页面会显示在这里。",
  "No reviews match these filters.": "没有匹配的审阅。可选择“全部”或清空搜索。",
  "Related document “{from}” moved to “{to}”": "关联文档「{from}」已移动到「{to}」",
  // Why a step is not taken
  "Only pages with requested changes can be marked as revised.": "只有“需修改”的页面才能标记为已修改。",
  "Only approved pages can be reopened for review.": "只有已批准的页面才能重新审阅。",
  "Reopen the review before changing an approved page.": "已批准的页面要先重新审阅，才能改变状态。",
  "Only the page's reviewers can approve, request changes or reopen it.": "只有页面的审阅人可以批准、要求修改或重新审阅。",
  "You cannot edit this page.": "你不能编辑这个页面。",
  "This page is not available for review.": "这个页面不在审阅范围内。",
  "This page is not under review.": "这个页面不在审阅中。",
  "This review changed. Review the page again before choosing.": "审阅状态刚刚变化。请重新查看页面后再选择。",
  "This review step is not available now.": "现在不能执行这个审阅步骤。",
  // Reminders
  "Page waits for review": "页面待审阅",
  "Revised page waits for review": "页面已修改，待审阅",
  "Your reminders. Acknowledging one archives it on all your devices after they sync.": "你的提醒。标为已读后，你的所有设备同步后都会归档它。",
  "Resolve the problems shown in Orbit's status before reading reminders.": "请先处理 Orbit 状态中显示的问题，再查看提醒。",
  "Orbit could not read the earlier reminder receipts in {path}; the file is kept as it is.": "Orbit 无法读取 {path} 中旧的提醒已读记录；该文件保持原样。",
  "Orbit cannot open this reminder.": "Orbit 无法打开这条提醒。",
};
