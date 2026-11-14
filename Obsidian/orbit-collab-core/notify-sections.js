"use strict";
// The sections of Orbit Notify's two tabs (Orbit Collab 0.0.6). To-do holds the work that waits for the member over
// days: tasks, decisions and reviews, plus sync conflicts and suite updates. Activity holds short-lived news: mentions,
// comments, edits, and updates such as an assignment, a finished task, a decision result or an agent notice. Mentions
// are news, not work: they never appear in To-do, and they are archived, not converted, there (Board's Mentions tab
// converts a mention into a task or links it to an existing one). Every row belongs to exactly one section.
const TODO_SECTIONS = Object.freeze(["tasks", "decisions", "reviews", "system"]);
const ACTIVITY_SECTIONS = Object.freeze(["mentions", "comments", "edits", "updates"]);
// Reminder categories (Identity's reminder inbox and Notify's own) by To-do section.
const TODO_CATEGORIES = Object.freeze({
  tasks: ["assignment", "deadline"],
  decisions: ["vote", "draft", "expired", "decision-tie", "decision-unanswered", "decision-edited", "decision-close"],
  reviews: ["page-review", "page-rereview", "page-revise", "document-review"],
  system: ["sync-conflict", "release-update"],
});
// Reminder categories that are mentions: they leave To-do and show in Activity's Mentions section.
const MENTION_CATEGORIES = Object.freeze(["mention-candidate", "decision-request-candidate", "comment-mention"]);
// Reminder categories that are news, not work: nothing the reader does completes them, so they show in Activity's
// Updates section while they apply (Orbit Collab 0.1.0). `decision-ended` tells every eligible member and the owner that a
// vote ran out at its deadline; the tie-breaker's `decision-tie` and `decision-unanswered` stay to-dos.
const NEWS_CATEGORIES = Object.freeze(["decision-ended"]);
// Activity reasons that are mentions, whatever the row's kind: a mention in a comment is a comment row of the Git feed,
// and it belongs to Mentions, not Comments.
const MENTION_REASONS = Object.freeze(["mention", "mention-all", "decision-request", "comment-mention", "comment-mention-all"]);
// Activity row kinds (notifications.js ROW_KINDS) by Activity section. `task` rows announce a finished task.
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
// The To-do section of a reminder row, or "" for a row that is not a to-do (a mention or news).
// Rows without a category fall back by kind (an older Identity's comment mentions carried only a sender and a comment).
function todoSection(row) {
  const cat = row?.category;
  if (MENTION_CATEGORY_SET.has(cat) || NEWS_CATEGORY_SET.has(cat) || (cat === undefined && row?.sender && row?.commentId)) return "";
  return TODO_BY_CATEGORY.get(cat) || KIND_FALLBACK[row?.kind] || "tasks";
}
// The Activity section of an activity row, or of a mention reminder shown in Activity.
function activitySection(row) {
  const cat = row?.category;
  if (MENTION_CATEGORY_SET.has(cat) || MENTION_REASON_SET.has(row?.reason)) return "mentions";
  if (NEWS_CATEGORY_SET.has(cat)) return "updates";
  return ACTIVITY_BY_KIND.get(row?.kind) || "updates";
}

module.exports = { TODO_SECTIONS, ACTIVITY_SECTIONS, TODO_CATEGORIES, MENTION_CATEGORIES, NEWS_CATEGORIES, MENTION_REASONS, ACTIVITY_KINDS, todoSection, activitySection };
