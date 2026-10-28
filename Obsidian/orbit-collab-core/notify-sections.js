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
  decisions: ["vote", "draft", "expired", "decision-tie", "decision-unanswered", "decision-edited", "decision-ended"],
  reviews: ["page-review", "page-rereview", "page-revise", "document-review"],
  system: ["sync-conflict", "release-update"],
});
// Reminder categories that are mentions: they leave To-do and show in Activity's Mentions section.
const MENTION_CATEGORIES = Object.freeze(["mention-candidate", "decision-request-candidate", "comment-mention"]);
// Activity row kinds (notifications.js ROW_KINDS) by Activity section. `task` rows announce a finished task.
const ACTIVITY_KINDS = Object.freeze({
  mentions: ["mention"],
  comments: ["comment"],
  edits: ["edit", "summary"],
  updates: ["assignment", "task", "decision", "agent", "release", "notice"],
});
const find = (table, value) => Object.keys(table).find(section => table[section].includes(value)) || "";
// The To-do section of a reminder row, or "" for a row that is not a to-do (a mention).
function todoSection(row) { return MENTION_CATEGORIES.includes(row?.category) ? "" : find(TODO_CATEGORIES, row?.category) || "tasks"; }
// The Activity section of an activity row, or of a mention reminder shown in Activity.
function activitySection(row) {
  if (MENTION_CATEGORIES.includes(row?.category)) return "mentions";
  return find(ACTIVITY_KINDS, row?.kind) || "updates";
}

module.exports = { TODO_SECTIONS, ACTIVITY_SECTIONS, TODO_CATEGORIES, MENTION_CATEGORIES, ACTIVITY_KINDS, todoSection, activitySection };
