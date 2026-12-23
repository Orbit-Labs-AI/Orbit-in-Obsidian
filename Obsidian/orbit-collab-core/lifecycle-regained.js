"use strict";

const { live } = require("./lifecycle-records");
const { nfc, parentOf, isAt, keyOf, shapeOf } = require("./lifecycle-steps");
const { evaluate, pointersOf } = require("./reference-providers");

function archivedBy(operation, { states, revived, pending }) {
  const undone = revived.get(operation.id), restores = [...(pending.get(operation.id)?.values() || [])];
  const isOpen = key => !undone?.has(key) && !restores.some(({ keys }) => keys.has(key));
  return operation.items.filter(item => item.choice === "archive" && (item.done || operation.state !== "partial") && states.get(keyOf(item))?.state === "archived" && isOpen(keyOf(item)));
}

function withPageAgain(operation, items, graph, isBack) {
  const nodes = new Map(items.map(keyOf).filter(key => graph.nodes.has(key)).map(key => [key, { ...graph.nodes.get(key), state: "active" }]));
  const { entries } = shapeOf(operation), pages = new Set([...nodes.values()].flatMap(pointersOf)), pathOf = key => graph.docs.get(key).path;
  const back = new Set([...pages].filter(key => !entries.has(nfc(pathOf(key))) && isBack(pathOf(key))));
  if (!back.size) return null;
  const docs = new Map([...graph.docs].map(([key, doc]) => [key, pages.has(key) ? { ...doc, state: back.has(key) ? "live" : "missing" } : doc]));
  const { live: active } = evaluate({ ...graph, docs, nodes }), theirs = items.filter(item => ["document", "downstream"].includes(active.get(keyOf(item))));
  return theirs.length ? { documents: [...back].map(key => ({ path: pathOf(key), to: "", documentId: "" })), items: theirs } : null;
}

function regained(operations, facts, graphOf, isBack) {
  const inForce = operations.filter(operation => operation.action !== "restore" && live(operation) && !facts.reverted.has(operation.id));
  const taken = inForce.map(operation => [operation, archivedBy(operation, facts)]).filter(([, items]) => items.length);
  if (!taken.length) return new Map();
  const graph = graphOf(new Set(taken.flatMap(([, items]) => items.map(keyOf))));
  return new Map(taken.map(([operation, items]) => [operation.id, withPageAgain(operation, items, graph, isBack)]).filter(([, part]) => part));
}

const placeIn = ({ path, to }) => nfc(to || path);

function isGivenBack(path, returns, placesSince) {
  const page = nfc(path), isThere = ({ at }) => placesSince(path, { since: Date.parse(at), here: true }).some(place => nfc(place) === page);
  const listsPages = (restore, folder) => restore.documents.some(document => placeIn(document) !== folder && isAt(placeIn(document), folder));
  for (let place = page; place; place = parentOf(place)) {
    if (returns.get(place)?.some(restore => (place === page || !listsPages(restore, place)) && isThere(restore))) return true;
  }
  return false;
}

module.exports = { regained, isGivenBack };
