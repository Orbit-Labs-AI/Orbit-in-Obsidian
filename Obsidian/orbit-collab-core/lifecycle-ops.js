"use strict";

const { validLogin } = require("../orbit-core/runtime/login");
const { isUuid } = require("../orbit-core/runtime/ids");

const SCHEMA = 1;
const ACTIONS = Object.freeze(["archive", "delete", "restore"]);
const STATES = Object.freeze(["planned", "applied", "partial", "rolled-back"]);
const ITEM_CHOICES = Object.freeze(["keep", "archive", "delete", "left", "restore"]);
const STEPS = Object.freeze(["fact", "flag", "field", "purge", "promote", "none"]);
const ATTACHMENT_CHOICES = Object.freeze(["keep", "archive", "delete"]);
const KEYS = Object.freeze(["schema", "id", "action", "actor", "device", "at", "state", "documents", "items", "attachments", "supersedes", "restores", "errors"]);
const UNDO_TAKEOVER_MS = 86400000;
const MAX_BYTES = 4194304, MAX_DOCUMENTS = 5000, MAX_ITEMS = 20000, MAX_ATTACHMENTS = 5000, MAX_LINKS = 1000, MAX_ERRORS = 200;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const KIND = /^[a-z][a-z-]{0,31}$/;
const DEVICE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const CONTROL = /[\x00-\x1f\x7f]/;
const CONTROL_RUNS = /[\x00-\x1f\x7f]+/g;

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const pathText = value => typeof value === "string" && value.length > 0 && value.length <= 1024 && !CONTROL.test(value) && !value.startsWith("/") && !value.split("/").includes("..");
const shortText = (value, max) => typeof value === "string" && value.length <= max && !CONTROL.test(value);
const itemKey = item => item.kind + ":" + item.id;
const nfc = path => String(path).normalize("NFC");

function fail(reason) { throw new Error(reason); }

function exactKeys(value, keys, what) {
  if (!plain(value) || Object.keys(value).sort().join(",") !== [...keys].sort().join(",")) fail("unexpected keys in " + what);
}

function validDocument(doc) {
  exactKeys(doc, ["path", "to", "documentId"], "a document");
  if (!pathText(doc.path)) fail("invalid document path");
  if (doc.to !== "" && !pathText(doc.to)) fail("invalid document target");
  if (doc.documentId !== "" && !isUuid(doc.documentId)) fail("invalid document ID");
}

function validItem(item) {
  exactKeys(item, ["kind", "id", "choice", "step", "done", "ref"], "an item");
  if (!KIND.test(item.kind)) fail("invalid item kind");
  if (!shortText(item.id, 400) || !item.id) fail("invalid item ID");
  if (!ITEM_CHOICES.includes(item.choice)) fail("invalid item choice");
  if (!STEPS.includes(item.step)) fail("invalid item step");
  if (typeof item.done !== "boolean") fail("invalid item state");
  if (!shortText(item.ref, 400)) fail("invalid item reference");
}

function validAttachment(entry) {
  exactKeys(entry, ["path", "to", "choice", "done"], "an attachment");
  if (!pathText(entry.path)) fail("invalid attachment path");
  if (entry.to !== "" && !pathText(entry.to)) fail("invalid attachment target");
  if (!ATTACHMENT_CHOICES.includes(entry.choice)) fail("invalid attachment choice");
  if (typeof entry.done !== "boolean") fail("invalid attachment state");
}

function validError(entry) {
  exactKeys(entry, ["target", "error"], "an error");
  if (!shortText(entry.target, 1100) || !shortText(entry.error, 300)) fail("invalid error entry");
}

function validAgent(agent) {
  exactKeys(agent, ["harness", "model"], "an agent");
  for (const key of ["harness", "model"]) {
    const value = agent[key];
    if (typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > 40 || CONTROL.test(value) || value.includes("@")) fail("invalid agent " + key);
  }
}

function validOperation(value, name = "") {
  exactKeys(value, Object.hasOwn(value || {}, "agent") ? [...KEYS, "agent"] : KEYS, "an operation");
  if (Object.hasOwn(value, "agent")) validAgent(value.agent);
  if (value.schema !== SCHEMA) fail("unknown schema");
  if (!isUuid(value.id)) fail("invalid ID");
  if (name && name !== value.id + ".json") fail("file name does not match the ID");
  if (!ACTIONS.includes(value.action)) fail("unknown action");
  if (!validLogin(value.actor)) fail("invalid actor");
  if (typeof value.device !== "string" || value.device.length > 64 || !DEVICE.test(value.device)) fail("invalid device");
  if (typeof value.at !== "string" || !ISO.test(value.at) || !Number.isFinite(Date.parse(value.at))) fail("invalid time");
  if (!STATES.includes(value.state)) fail("unknown state");
  const list = (key, max) => { if (!Array.isArray(value[key]) || value[key].length > max) fail("invalid " + key); return value[key]; };
  const documents = list("documents", MAX_DOCUMENTS);
  if (!documents.length) fail("an operation names at least one document");
  documents.forEach(validDocument);
  list("items", MAX_ITEMS).forEach(validItem);
  list("attachments", MAX_ATTACHMENTS).forEach(validAttachment);
  for (const key of ["supersedes", "restores"]) if (list(key, MAX_LINKS).some(id => !isUuid(id) || id === value.id)) fail("invalid " + key);
  if (value.action === "restore" ? !value.restores.length : value.restores.length) fail("only a restore names the operations it restores");
  list("errors", MAX_ERRORS).forEach(validError);
  return value;
}

function operationText(op) {
  const keys = Object.hasOwn(op, "agent") ? [...KEYS, "agent"] : KEYS;
  return JSON.stringify(Object.fromEntries(keys.map(key => [key, op[key]])), null, 2) + "\n";
}

function parseOperation(text, name = "") {
  if (typeof text !== "string" || text.length > MAX_BYTES) fail("too large");
  return validOperation(JSON.parse(text), name);
}

function createOperation({ id, action, actor, device, at, documents = [], items = [], attachments = [], supersedes = [], restores = [], agent = null }) {
  const op = {
    schema: SCHEMA, id, action, actor, device, at, state: "planned",
    documents: documents.map(doc => ({ path: doc.path, to: doc.to || "", documentId: doc.documentId || "" })),
    items: items.map(item => ({ kind: item.kind, id: item.id, choice: item.choice, step: item.step || "none", done: item.done === true, ref: item.ref || "" })),
    attachments: attachments.map(entry => ({ path: entry.path, to: entry.to || "", choice: entry.choice, done: entry.done === true })),
    supersedes: [...new Set(supersedes)], restores: [...new Set(restores)], errors: [],
  };
  if (agent) op.agent = { harness: agent.harness, model: agent.model };
  return validOperation(op);
}

function withState(op, state, errors = op.errors) {
  const clean = errors.slice(0, MAX_ERRORS).map(entry => ({ target: String(entry.target).slice(0, 1100), error: String(entry.error).replace(CONTROL_RUNS, " ").slice(0, 300) }));
  return validOperation({ ...op, state, errors: clean });
}

function inForce(op, device) {
  if (op.state === "applied" || op.state === "partial") return true;
  return op.state === "planned" && op.device === device;
}

function newer(a, b) {
  return a.at > b.at || (a.at === b.at && a.id > b.id);
}

function resolveFacts(ops, { docLive = () => false, docBack = null, device = "" } = {}) {
  const valid = (Array.isArray(ops) ? ops : []).filter(op => op && inForce(op, device));
  const isBack = typeof docBack === "function" ? docBack : doc => docLive(doc.path);
  const recorded = new Map(), revived = new Map();
  for (const op of valid) if (op.action === "restore") for (const id of op.restores) {
    const docs = recorded.get(id) || new Set();
    for (const doc of op.documents) docs.add(nfc(doc.path));
    recorded.set(id, docs);
    const items = revived.get(id) || new Set();
    for (const item of op.items) items.add(itemKey(item));
    revived.set(id, items);
  }
  const reverted = new Set(), returned = new Map();
  for (const op of valid) {
    if (op.action === "restore") continue;
    const docs = recorded.get(op.id) || new Set();
    const home = op.documents.filter(doc => docs.has(nfc(doc.path)) || isBack(doc, op));
    if (home.length === op.documents.length) reverted.add(op.id);
    else if (home.length) returned.set(op.id, Object.freeze(home.map(doc => doc.path)));
  }
  const byItem = new Map();
  for (const op of valid) {
    if (op.action === "restore" || reverted.has(op.id)) continue;
    const back = revived.get(op.id);
    for (const item of op.items) {
      if (item.choice === "left" || item.choice === "restore" || back?.has(itemKey(item))) continue;
      const key = itemKey(item), list = byItem.get(key);
      if (list) list.push({ op, item }); else byItem.set(key, [{ op, item }]);
    }
  }
  const kept = new Set(), archived = new Set(), states = new Map();
  for (const [key, entries] of byItem) {
    const ids = new Set(entries.map(entry => entry.op.id)), superseded = new Set();
    for (const { op } of entries) for (const id of op.supersedes) if (ids.has(id) && id !== op.id) superseded.add(id);
    const heads = entries.filter(entry => !superseded.has(entry.op.id));
    const keeping = heads.filter(entry => entry.item.choice === "keep");
    const going = heads.filter(entry => entry.item.choice === "archive" || entry.item.choice === "delete");
    const deciding = keeping.length ? keeping : going;
    if (!deciding.length) continue;
    const newest = deciding.reduce((a, b) => (newer(a.op, b.op) ? a : b));
    const state = keeping.length ? "kept" : going.some(entry => entry.item.choice === "delete") ? "deleted" : "archived";
    if (state === "kept") kept.add(key);
    else if (going.some(entry => entry.item.step === "fact")) archived.add(key);
    states.set(key, Object.freeze({ state, ops: Object.freeze(deciding.map(entry => entry.op.id).sort()), at: newest.op.at, actor: newest.op.actor, concurrent: heads.length > 1 }));
  }
  const tombstones = new Map();
  for (const op of valid) {
    if (op.action === "restore" || reverted.has(op.id)) continue;
    for (const doc of op.documents) {
      if (docLive(doc.path) || recorded.get(op.id)?.has(nfc(doc.path))) continue;
      const key = nfc(doc.path), previous = tombstones.get(key);
      if (previous && !newer(op, { at: previous.at, id: previous.op })) continue;
      tombstones.set(key, Object.freeze({ action: op.action, op: op.id, at: op.at, actor: op.actor, to: doc.to }));
    }
  }
  return { kept, archived, states, tombstones, reverted, returned, recorded, revived };
}

function undoDue(op, { actor = "", admin = false, now = Date.now(), firstSeen = 0, takeoverMs = UNDO_TAKEOVER_MS } = {}) {
  if (!op || op.action === "restore") return { due: false, firstSeen };
  if (op.actor === actor) return { due: true, firstSeen };
  if (!admin) return { due: false, firstSeen };
  const seen = Number.isFinite(firstSeen) && firstSeen > 0 ? firstSeen : now;
  return { due: now - seen >= takeoverMs, firstSeen: seen };
}

function pendingOn(ops, device) {
  return (Array.isArray(ops) ? ops : []).filter(op => op && op.state === "planned" && op.device === device);
}

module.exports = {
  SCHEMA, ACTIONS, STATES, ITEM_CHOICES, STEPS, ATTACHMENT_CHOICES, KEYS, MAX_BYTES,
  validOperation, operationText, parseOperation, createOperation, withState, resolveFacts, pendingOn, itemKey, undoDue, UNDO_TAKEOVER_MS,
};
