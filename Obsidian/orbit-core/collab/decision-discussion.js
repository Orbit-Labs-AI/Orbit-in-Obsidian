"use strict";

const { ARCHIVED } = require("./core-constants");
const { decisionFrozen } = require("./notification-links");

const PAGE_DELETED = "The page with this decision was deleted. Your changes were not sent; restore the page first.";

function assertDecisionDiscussion(app, record) {
  if (!decisionFrozen(app, record)) return;
  throw Object.assign(new Error(record.archived ? ARCHIVED : PAGE_DELETED), { code: "archived" });
}

module.exports = { assertDecisionDiscussion };
