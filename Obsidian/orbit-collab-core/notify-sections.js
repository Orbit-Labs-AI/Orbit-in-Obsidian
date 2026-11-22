"use strict";
const TODO_SECTIONS = Object.freeze(["tasks", "decisions", "reviews", "system"]);
const ACTIVITY_SECTIONS = Object.freeze(["mentions", "comments", "edits", "updates"]);
const TODO_CATEGORIES = Object.freeze({
  tasks: ["assignment", "deadline"],
  decisions: ["vote", "draft", "expired", "decision-tie", "decision-unanswered", "decision-edited", "decision-close"],
  reviews: ["page-review", "page-rereview", "page-revise", "document-review", "review-request"],
  system: ["sync-conflict", "release-update"],
});
const MENTION_CATEGORIES = Object.freeze(["mention-candidate", "decision-request-candidate", "comment-mention"]);
const NEWS_CATEGORIES = Object.freeze(["decision-ended"]);
const MENTION_REASONS = Object.freeze(["mention", "mention-all", "decision-request", "comment-mention", "comment-mention-all"]);
const ACTIVITY_KINDS = Object.freeze({
  mentions: ["mention"],
  comments: ["comment"],
  edits: ["edit", "summary"],
  updates: ["assignment", "task", "decision", "agent", "release", "notice"],
});
const invert = table => {
  const map = new Map();
  for (const [section, list] of Object.entries(table)) for (const item of list) map.set(item, section);
  return map;
};
const TODO_BY_CATEGORY = invert(TODO_CATEGORIES);
const ACTIVITY_BY_KIND = invert(ACTIVITY_KINDS);
const MENTION_CATEGORY_SET = new Set(MENTION_CATEGORIES);
const NEWS_CATEGORY_SET = new Set(NEWS_CATEGORIES);
const MENTION_REASON_SET = new Set(MENTION_REASONS);
const KIND_FALLBACK = Object.freeze({ decision: "decisions", page: "reviews", sync: "system", release: "system" });
function todoSection(row) {
  const cat = row?.category;
  if (MENTION_CATEGORY_SET.has(cat) || NEWS_CATEGORY_SET.has(cat) || (cat === undefined && row?.sender && row?.commentId)) return "";
  return TODO_BY_CATEGORY.get(cat) || KIND_FALLBACK[row?.kind] || "tasks";
}
function activitySection(row) {
  const cat = row?.category;
  if (MENTION_CATEGORY_SET.has(cat) || MENTION_REASON_SET.has(row?.reason)) return "mentions";
  if (NEWS_CATEGORY_SET.has(cat)) return "updates";
  return ACTIVITY_BY_KIND.get(row?.kind) || "updates";
}

module.exports = { TODO_SECTIONS, ACTIVITY_SECTIONS, TODO_CATEGORIES, MENTION_CATEGORIES, NEWS_CATEGORIES, MENTION_REASONS, ACTIVITY_KINDS, todoSection, activitySection };
