"use strict";

// Review workflow: the Board's Reviews tab, review cards, the trajectory view and review steps.
module.exports = {
  // Tab, lanes and sorting
  "Reviews": "审阅",
  "Search reviews…": "搜索审阅…",
  "Latest change": "最近变化",
  "Open reviews": "打开审阅",
  // States (chips and lanes) and steps (buttons). A step names what the reader does; the state names where the page is.
  "Pending review": "待审阅",
  "Changes requested": "需修改",
  "Revised": "已修改",
  "Revised · awaiting re-review": "已修改·待复审",
  "Approved": "已通过",
  "Approve": "通过",
  "Request changes": "需修改",
  "Mark revised": "已修改",
  "Reopen review": "重新审阅",
  "Round {n}": "第 {n} 轮",
  "Now {state}. The page banner is updated.": "已改为“{state}”，页面横幅已同步。",
  "Drop here: {step}": "拖到这里：{step}",
  // Cards
  "Reviewers": "审阅人",
  "Page review": "审阅",
  "Review trajectory": "审阅轨迹",
  "Open document": "打开文档",
  "Open review decision": "打开审阅决策",
  "{count} approved earlier are not shown.": "另有 {count} 篇更早通过的页面未显示。",
  // Empty lanes
  "No pages are waiting for review.": "没有待审阅的页面。",
  "No pages are waiting for review. Agent pages that name reviewers in orbit_reviewers appear here.": "没有待审阅的页面。在属性 orbit_reviewers 中写明审阅人的 Agent 页面会显示在这里。",
  "No pages need changes.": "没有需要修改的页面。",
  "No revised pages wait for re-review.": "没有待复审的页面。",
  "No pages approved in the last 30 days.": "最近 30 天没有通过审阅的页面。",
  "No reviews match these filters.": "没有匹配的审阅。可选择“全部”或清空搜索。",
  // Why a card cannot move to a lane, and review service errors
  "Only pages with requested changes can be marked as revised.": "只有“需修改”的页面才能标记为已修改。",
  "Only approved pages can be reopened for review.": "只有已通过的页面才能重新审阅。",
  "Reopen the review before changing an approved page.": "已通过的页面要先重新审阅，才能改变状态。",
  "Only the page's reviewers can approve, request changes or reopen it.": "只有页面的审阅人可以通过、要求修改或重新审阅。",
  "You cannot edit this page.": "你没有这个页面的编辑权限。",
  "This page is not available for review.": "这个页面不在审阅范围内。",
  "This page is not under review.": "这个页面不在审阅中。",
  "This review changed. Review the page again before choosing.": "审阅状态刚刚变化。请重新查看页面后再选择。",
  "This review step is not available now.": "现在不能执行这个审阅步骤。",
  "The review decision has conflicts. Resolve them in the decision first.": "审阅决策存在冲突。请先在决策中解决。",
  // Trajectory
  "Loading review history…": "正在读取审阅记录…",
  "No review history yet. Commits, votes and comments on this page appear here.": "还没有审阅记录。这个页面的提交、投票和评论会显示在这里。",
  "Commit": "提交",
  "Agent commit": "Agent 提交",
  "Status change": "状态变化",
  "Current state": "当前状态",
  "Not synced yet": "未同步",
  "Withdrew the vote": "撤回了投票",
  "Created the review decision": "创建了审阅决策",
  "Closed the review decision": "结束了审阅决策",
  "Reopened the review decision": "重新开放了审阅决策",
  "Copy the commit SHA": "复制提交哈希",
  "Open the comment": "打开评论",
  // Review decisions in Decisions and on the Board
  "Reviewed page": "审阅页面",
  "Choose Approve or Request changes; the page's review state and banner update too.": "选择“通过”或“需修改”，页面的审阅状态和横幅会同步更新。",
  "Only the page's reviewers give a verdict here.": "只有页面的审阅人可以在这里给出审阅意见。",
  "The page passed review. Reopen the review to change it.": "页面已通过审阅。如需改动，请先重新审阅。",
  "Related document “{from}” moved to “{to}”": "关联文档「{from}」已移动到「{to}」",
  "Document “{from}” moved to “{to}”": "文档「{from}」已移动到「{to}」"
};
