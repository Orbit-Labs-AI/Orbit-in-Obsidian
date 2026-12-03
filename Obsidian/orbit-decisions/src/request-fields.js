"use strict";

const field = list => Object.freeze(["operation", ...list]);

const DECISIONS_REQUEST_FIELDS = Object.freeze({
  "decision.query": field(["status", "owner", "text", "eligible", "linked", "includeOlder", "results", "limit"]),
  "decision.get": field(["id"]),
  "decision.create": field(["values", "start", "insert", "mention"]),
  "decision.propose": field(["values"]),
  "decision.edit": field(["id", "expectedHeads", "patch"]),
  "decision.link": field(["id", "expectedHeads", "add", "remove"]),
  "decision.end": field(["id", "expectedHeads", "choice"]),
  "decision.tiebreak": field(["id", "choice"]),
  "decision.open": field(["id", "expectedHeads", "closesAt"]),
  "decision.conclude": field(["id", "expectedHeads", "outcome", "rationale"]),
  "decision.apply": field(["id", "expectedHeads", "expectedTaskHeads", "confirmed", "patch"]),
  "decision.delete": field(["id", "expectedHeads"]),
});

module.exports = { DECISIONS_REQUEST_FIELDS };
