"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const categories = require("../categories");
const sections = require("../notify-sections");

const TAB_IDS = ["tasks", "mentions", "reviews", "decisions", "posts", "notices"];

test("Board's tabs run Tasks, Decisions and Reviews, then Mentions, Discussions and the message board, and keep the tab identifiers that devices store", () => {
  assert.deepEqual(categories.BOARD_TABS.map(([id]) => id), ["tasks", "decisions", "reviews", "mentions", "posts", "notices"]);
  assert.deepEqual([...categories.BOARD_TABS.map(([id]) => id)].sort(), [...TAB_IDS].sort());
  assert.deepEqual(categories.BOARD_TABS.map(([, label]) => label), ["Tasks", "Decisions", "Reviews", "Mentions & requests", "Discussions", "Message board"]);
  assert.deepEqual(categories.CATEGORIES.map(entry => entry.group), ["work", "work", "work", "conversation", "conversation", "conversation"]);
  assert.deepEqual(categories.groupStarts("tab"), ["mentions"], "a quiet break separates the work tabs from the conversation tabs");
});

test("Notify's sections follow the shared order for every kind Board also shows, and keep their own sections in place", () => {
  const shared = list => list.filter(id => categories.categoryOfSection(id));
  const order = categories.CATEGORIES.map(entry => entry.section);
  assert.deepEqual([...shared(sections.TODO_SECTIONS), ...shared(sections.ACTIVITY_SECTIONS)], order);
  assert.deepEqual([...sections.TODO_SECTIONS], ["tasks", "decisions", "reviews", "system"]);
  assert.deepEqual([...sections.ACTIVITY_SECTIONS], ["mentions", "discussions", "progress", "edits", "notices"]);
  assert.deepEqual(categories.inCategoryOrder(["notices", "progress", "mentions", "edits", "discussions"]), ["mentions", "progress", "discussions", "edits", "notices"]);
  assert.deepEqual(categories.inCategoryOrder(["notices", "tasks", "posts"], "tab"), ["tasks", "posts", "notices"]);
  assert.throws(() => categories.inCategoryOrder(["tasks"], "label"), TypeError);
});

test("Notify's section labels, tones and Board panels are the shared categories', so a change is made once", () => {
  for (const entry of categories.CATEGORIES) {
    const info = sections.SECTION_INFO[entry.section];
    assert.ok(info, entry.section);
    assert.deepEqual([info.label, info.tone, info.board], [entry.label, entry.tone, entry.tab], entry.section);
    assert.equal(sections.BOARD_PANELS[entry.tab], entry.section);
    assert.equal(categories.categoryOfTab(entry.tab), entry);
    assert.equal(categories.categoryOf(entry.id), entry);
  }
  assert.equal(categories.categoryOfTab("system"), null);
  assert.equal(categories.categoryOfSection("progress"), null);
  assert.ok(Object.isFrozen(categories.CATEGORIES) && categories.CATEGORIES.every(Object.isFrozen) && Object.isFrozen(categories.BOARD_TABS));
});
