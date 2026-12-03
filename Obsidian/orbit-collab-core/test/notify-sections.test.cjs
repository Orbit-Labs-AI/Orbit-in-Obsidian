"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const sections = require("../notify-sections");
const REMINDER_CATEGORIES = Object.freeze(["assignment", "mention-candidate", "decision-request-candidate", "deadline", "document-review", "vote", "draft", "expired",
  "comment-mention", "page-review", "page-rereview", "page-revise", "decision-tie", "decision-unanswered", "decision-edited", "decision-ended", "sync-conflict",
  "release-update", "decision-close", "review-request"]);

test("every reminder category belongs to exactly one section, and mentions and news never belong to To-do", () => {
  const todo = Object.values(sections.TODO_CATEGORIES).flat();
  assert.equal(new Set(todo).size, todo.length);
  for (const category of [...sections.MENTION_CATEGORIES, ...sections.NEWS_CATEGORIES]) {
    assert.equal(todo.includes(category), false, category);
    assert.equal(sections.todoSection({ category }), "", category);
  }
  for (const category of REMINDER_CATEGORIES) {
    const inTodo = todo.includes(category), elsewhere = sections.MENTION_CATEGORIES.includes(category) || sections.NEWS_CATEGORIES.includes(category);
    assert.equal(inTodo !== elsewhere, true, category);
  }
  assert.deepEqual(Object.keys(sections.TODO_CATEGORIES), [...sections.TODO_SECTIONS]);
  assert.deepEqual(Object.keys(sections.ACTIVITY_KINDS), [...sections.ACTIVITY_SECTIONS]);
});

test("a pull request that asks the member for a review, provided by Orbit Projects, is a to-do under Reviews", () => {
  assert.equal(sections.todoSection({ kind: "provided", category: "review-request" }), "reviews");
  assert.equal(sections.todoSection({ kind: "provided", category: "something-new" }), "tasks");
});

test("rows without a known category fall back by kind, and a comment mention of an older Identity is news, never a to-do", () => {
  assert.equal(sections.todoSection({ kind: "decision" }), "decisions");
  assert.equal(sections.todoSection({ kind: "page" }), "reviews");
  assert.equal(sections.todoSection({ kind: "task" }), "tasks");
  assert.equal(sections.todoSection({ kind: "task", sender: "bob", commentId: "c1" }), "");
  assert.equal(sections.activitySection({ kind: "task", sender: "bob", commentId: "c1" }), "discussions");
  assert.equal(sections.activitySection({ category: "decision-ended" }), "progress");
  assert.equal(sections.activitySection({ kind: "unknown" }), "progress");
});

test("each Activity section shows one kind of object, the same one Board's matching panel lists", () => {
  assert.equal(sections.activitySection({ kind: "mention", reason: "mention" }), "mentions");
  assert.equal(sections.activitySection({ kind: "mention", reason: "mention-all" }), "mentions");
  assert.equal(sections.activitySection({ kind: "mention", reason: "decision-request" }), "mentions");
  assert.equal(sections.activitySection({ category: "mention-candidate" }), "mentions");
  assert.equal(sections.activitySection({ category: "decision-request-candidate" }), "mentions");
  assert.equal(sections.activitySection({ kind: "comment", reason: "comment-mention" }), "discussions");
  assert.equal(sections.activitySection({ kind: "comment", reason: "comment-mention-all" }), "discussions");
  assert.equal(sections.activitySection({ kind: "comment", reason: "replied-to-you" }), "discussions");
  assert.equal(sections.activitySection({ category: "comment-mention" }), "discussions");
  for (const kind of ["assignment", "task", "decision"]) assert.equal(sections.activitySection({ kind }), "progress", kind);
  for (const kind of ["edit", "summary"]) assert.equal(sections.activitySection({ kind }), "edits", kind);
  for (const kind of ["message", "agent", "release", "notice"]) assert.equal(sections.activitySection({ kind }), "notices", kind);
  assert.deepEqual({ ...sections.BOARD_PANELS }, { tasks: "tasks", decisions: "decisions", reviews: "reviews", mentions: "mentions", posts: "discussions", notices: "notices" });
  for (const id of [...sections.TODO_SECTIONS, ...sections.ACTIVITY_SECTIONS]) assert.ok(sections.SECTION_INFO[id]?.label && sections.SECTION_INFO[id].describe, id);
});

test("a document review is a task to-do, as Board lists the document task under Tasks", () => {
  assert.equal(sections.todoSection({ kind: "task", category: "document-review" }), "tasks");
});

test("the panes renamed in 0.1.0 keep the folds and heights this device saved under their earlier names", () => {
  assert.equal(sections.legacyPaneOf("discussions"), "comments");
  assert.equal(sections.legacyPaneOf("progress"), "updates");
  assert.equal(sections.legacyPaneOf("notices"), "");
});
