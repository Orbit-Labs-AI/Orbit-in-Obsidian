"use strict";
// The sections of Orbit Notify's panel. To-do holds what waits for the person: tasks of the task list that are due within
// three days or overdue, and pages that wait for review (the record service's reminders.js). Notices holds what agents sent with
// notify.review, unread first. Every row belongs to exactly one section; the last section of each tab (Archived, Read)
// is folded until the person opens it.
const TABS = Object.freeze({
  todo: Object.freeze({ sections: Object.freeze(["tasks", "reviews"]), last: "archived" }),
  notices: Object.freeze({ sections: Object.freeze(["unread"]), last: "read" }),
});

// The To-do section of a reminder row: a page under review, else a task.
function todoSection(row) { return row?.kind === "page" || row?.category === "page-review" ? "reviews" : "tasks"; }
// The Notices section of a notice with its read mark.
function noticeSection(notice) { return notice?.read === true ? "read" : "unread"; }

module.exports = { TABS, todoSection, noticeSection };
