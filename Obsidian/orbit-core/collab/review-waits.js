"use strict";

function waitsFor(info, actor, requester = "") {
  if (!info || !actor) return false;
  if (info.state === "pending" || info.state === "revised") return info.reviewers.includes(actor);
  return info.state === "changes-requested" && (info.authors.includes(actor) || (!info.authors.length && requester === actor));
}

module.exports = { waitsFor };
