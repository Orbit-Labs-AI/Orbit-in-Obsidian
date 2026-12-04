"use strict";

const TABS = Object.freeze({
  todo: Object.freeze({ sections: Object.freeze(["tasks", "reviews", "choices", "provided"]), last: "archived" }),
  notices: Object.freeze({ sections: Object.freeze(["unread"]), last: "read" }),
  comments: Object.freeze({ sections: Object.freeze(["unread"]), last: "read" }),
});

function todoSection(row) {
  if (row?.kind === "provided") return "provided";
  if (row?.kind === "choice" || row?.category === "choice-revisit") return "choices";
  return row?.kind === "page" || row?.category === "page-review" ? "reviews" : "tasks";
}
const noticeSection = n => (n?.read === true ? "read" : "unread");
const commentSection = r => (r?.read === true ? "read" : "unread");

module.exports = { TABS, todoSection, noticeSection, commentSection };
