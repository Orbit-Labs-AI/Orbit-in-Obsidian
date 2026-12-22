"use strict";

const { createOperation, withState } = require("./lifecycle-records");
const { nfc, plannedRow, evidenceFor } = require("./lifecycle-steps");

const MAX_DOCUMENTS = 5000, MAX_ROW_PATH = 400;

function plannedReturn({ id, at, actor, device, source }, rows) {
  const named = rows.slice(0, MAX_DOCUMENTS);
  return createOperation({
    id, action: "restore", actor, device, at, restores: [source],
    documents: named.map(({ entry, goal }) => ({ path: entry.path, to: goal === entry.path ? "" : goal, documentId: entry.documentId || "" })),
    items: named.filter(({ entry }) => entry.path.length <= MAX_ROW_PATH).map(({ entry, now }) => plannedRow(entry.path, now)),
  });
}

const isStillConfirmed = (planned, { entry, now, from }) => { const was = evidenceFor(planned, entry.path), field = from ? "bytes" : "words"; return Boolean(was[field]) && was[field] === now?.[field]; };
const isMovedBack = (planned, { path }, now) => isStillConfirmed(planned, { entry: { path }, now });

const withoutEffect = planned => withState(planned, "rolled-back");

function leftForOthers(planned, { documents, items, attachments }, error) {
  if (!documents.length) return withoutEffect(planned);
  const open = [...items, ...attachments].map(row => ({ ...row, done: false })), back = new Set(documents.map(({ path }) => nfc(path)));
  const { id, actor, device, at, restores } = planned;
  const record = createOperation({
    id, action: "restore", actor, device, at, restores, documents: planned.documents.filter(({ path }) => back.has(nfc(path))),
    items: open.filter(row => row.kind).map(row => ({ ...row, choice: "restore" })), attachments: open.filter(row => !row.kind),
  });
  return withState(record, open.length ? "partial" : "applied", open.length ? [{ target: documents[0].path, error }] : []);
}

module.exports = { plannedReturn, isStillConfirmed, isMovedBack, withoutEffect, leftForOthers };
