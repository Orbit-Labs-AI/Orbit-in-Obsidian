"use strict";

const f = (...list) => Object.freeze(["operation", ...list]);

const DECISIONS_REQUEST_FIELDS = Object.freeze({
  "decision.query": f("status", "owner", "text", "eligible", "linked", "includeOlder", "results", "limit"),
  "decision.get": f("id"),
  "decision.create": f("values", "start", "insert", "mention"),
  "decision.propose": f("values"),
  "decision.edit": f("id", "expectedHeads", "patch"),
  "decision.link": f("id", "expectedHeads", "add", "remove"),
  "decision.end": f("id", "expectedHeads", "choice"),
  "decision.tiebreak": f("id", "choice"),
  "decision.open": f("id", "expectedHeads", "closesAt"),
  "decision.conclude": f("id", "expectedHeads", "outcome", "rationale"),
  "decision.apply": f("id", "expectedHeads", "expectedTaskHeads", "confirmed", "patch"),
  "decision.delete": f("id", "expectedHeads"),
});

module.exports = { DECISIONS_REQUEST_FIELDS };
