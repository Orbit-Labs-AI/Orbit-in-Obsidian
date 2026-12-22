"use strict";

const SPECS = {
  "identity.get": "",
  "reminders.list": "accept",
  "reminders.ack": "id",
  "reminders.open": "id",
  "review.list": "",
  "review.timeline": "path",
  "review.revised": "path",
  "review.request": "path",
  "journal.receipts": "",
  "journal.restore": "receipt",
  "journal.capacity": "",
  "journal.held": "",
  "journal.cold": "keys kind path review hidden",
  "journal.thaw": "keys kind path review hidden",
  "journal.compact": "",
  "team.get": "",
  "team.set": "tieBreaker decisionFormat force",
  "store.status": "",
  "store.catalog": "",
  "store.migrate": "force",
  "diagnostics.recent": "limit level plugin event since",
  "diagnostics.stats": "",
  "diagnostics.flush": "",
  "workspace.query": "member status kind text includeArchived",
  "workspace.scan": "",
  "workspace.canvas": "ids title",
  "document.create": "path content authorship",
  "document.update": "path patch expectedHash policyRevision",
  "document.author": "path member",
  "document.authors": "path add remove set",
  "document.owner": "path to",
  "document.reviewers": "path set",
  "document.normalize": "path final",
  "document.normalizeAll": "dryRun final folder limit",
  "document.archive": "paths choices to dryRun agent",
  "document.delete": "paths choices dryRun agent",
  "document.restore": "path operationId accept dryRun",
  "maintenance.status": "",
  "maintenance.clean": "dryRun shared",
  "access.get": "",
  "access.check": "action path actor to",
  "access.set": "path rule",
  "access.remove": "path",
  "board.layout.get": "",
  "board.layout.set": "nodes",
  "history.query": "id limit",
  "history.compact": "dryRun",
  "task.create": "values",
  "task.update": "id patch expectedHeads",
  "task.toggle": "id expectedHeads done",
  "task.accept": "id values",
  "task.link": "id taskId expectedHeads",
  "task.unlink": "id taskId expectedHeads",
  "lifecycle.impact": "action paths choices",
  "lifecycle.scan": "",
  "lifecycle.collect": "dryRun",
  "lifecycle.retry": "operationId",
  "lifecycle.settle": "choices dryRun agent",
  "lifecycle.health": "refresh",
  "lifecycle.log": "since limit device",
};

const OPERATION_FIELDS = Object.freeze(
  Object.fromEntries(Object.entries(SPECS).map(([op, list]) => [op, Object.freeze(list ? list.split(" ") : [])])),
);

function unknownFields(operation, request) {
  const fields = Object.hasOwn(OPERATION_FIELDS, operation) ? OPERATION_FIELDS[operation] : null;
  if (!fields || !request || typeof request !== "object") return [];
  return Object.keys(request).filter(key => key !== "operation" && !fields.includes(key));
}

module.exports = { OPERATION_FIELDS, unknownFields };
