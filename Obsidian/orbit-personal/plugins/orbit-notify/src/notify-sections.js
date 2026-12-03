"use strict";
const TABS = Object.freeze({
  todo: Object.freeze({ sections: Object.freeze(["tasks", "reviews"]), last: "archived" }),
  notices: Object.freeze({ sections: Object.freeze(["unread"]), last: "read" }),
  comments: Object.freeze({ sections: Object.freeze(["unread"]), last: "read" }),
});

function todoSection(row) { return row?.kind === "page" || row?.category === "page-review" ? "reviews" : "tasks"; }
function noticeSection(notice) { return notice?.read === true ? "read" : "unread"; }
function commentSection(row) { return row?.read === true ? "read" : "unread"; }

module.exports = { TABS, todoSection, noticeSection, commentSection };
