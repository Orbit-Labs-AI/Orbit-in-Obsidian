"use strict";

const { createHash } = require("node:crypto");
const { validLogin } = require("../runtime/login");

const KIND = "doc-meta", DAY = 864e5;
const POLICY_FIELDS = Object.freeze(["permission", "editors"]);
const SHARED_FIELDS = Object.freeze(["priority", "assignees", "decisionId", "documentId"]);
const FIELDS = Object.freeze([...POLICY_FIELDS, ...SHARED_FIELDS]);
const STRICTNESS = Object.freeze({ team: 0, participants: 1, owner: 2 });
const OPS = new Set(["update", "move", "delete", "restore", "owner"]);
const WRITER = /(?:^|\/)([^/]+?)--[^/]+\.jsonl$/;
const LOCAL = "";

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const keyOf = path => path.normalize("NFC");
const digest = text => createHash("sha256").update(text).digest("hex");
const loginOf = value => (typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : "");
const loginsOf = value => [...new Set((Array.isArray(value) ? value : []).map(loginOf).filter(validLogin))];

function documentIdFor(path, generation = 0) {
  const h = digest(`orbit-document\0${generation}\0${keyOf(path)}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function parseLines(text) {
  const source = String(text ?? "").replace(/^\uFEFF/, ""), open = source !== "" && !source.endsWith("\n");
  const lines = [], rows = source.split(/\r?\n/);
  let damaged = 0;
  rows.forEach((row, index) => {
    if (!row.trim()) return;
    let value = null;
    try { value = JSON.parse(row); } catch {}
    if (plain(value)) lines.push(value);
    else if (!(open && index === rows.length - 1)) damaged++;
  });
  return { lines, damaged, open };
}

function fieldValue(field, value) {
  if (field === "editors" || field === "assignees") return Array.isArray(value) ? Object.freeze(loginsOf(value)) : undefined;
  return typeof value === "string" ? value : undefined;
}

function entryOf(line, writer, fallbackId) {
  const time = Date.parse(line.at), op = OPS.has(line.op) ? line.op : "update";
  if (typeof line.path !== "string" || !line.path || !Number.isFinite(time)) return null;
  const patch = {};
  for (const field of FIELDS) {
    const value = plain(line.patch) && own(line.patch, field) ? fieldValue(field, line.patch[field]) : undefined;
    if (value !== undefined) patch[field] = value;
  }
  return {
    op, patch, path: line.path, actor: writer, time, seq: Number(line.seq) || 0,
    id: typeof line.eventId === "string" && line.eventId ? line.eventId : fallbackId,
    doc: typeof line.doc === "string" ? line.doc : "", after: typeof line.after === "string" ? line.after : "",
    from: loginOf(line.from), to: loginOf(line.to),
  };
}

function orderedByCause(entries) {
  const known = new Map(entries.map(entry => [entry.id, entry])), times = new Map();
  for (const entry of entries) {
    const chain = [], met = new Set();
    let link = entry;
    while (link && !times.has(link) && !met.has(link)) { met.add(link); chain.push(link); link = known.get(link.after); }
    let floor = link && times.has(link) ? times.get(link) : -Infinity;
    for (const next of chain.reverse()) { floor = Math.max(next.time, floor + 1); times.set(next, floor); }
  }
  return entries.map(entry => ({ ...entry, time: times.get(entry) }))
    .sort((a, b) => a.time - b.time || a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function fold(entries) {
  const docs = new Map(), holders = new Map();
  const place = (doc, path) => {
    if (holders.get(keyOf(doc.path)) === doc) holders.delete(keyOf(doc.path));
    doc.path = path;
    doc.paths.add(keyOf(path));
    if (!doc.removed) holders.set(keyOf(path), doc);
  };
  const docFor = entry => {
    const held = entry.doc ? docs.get(entry.doc) : holders.get(keyOf(entry.path));
    if (held) return held;
    let id = entry.doc;
    for (let generation = 0; !id; generation++) { const next = documentIdFor(entry.path, generation); if (!docs.has(next)) id = next; }
    const doc = { id, path: entry.path, paths: new Set([keyOf(entry.path)]), raw: {}, changes: [], handOvers: [], removed: 0, time: 0, last: "", count: 0 };
    docs.set(id, doc);
    holders.set(keyOf(entry.path), doc);
    return doc;
  };
  for (const entry of orderedByCause(entries)) {
    const doc = docFor(entry);
    Object.assign(doc, { time: entry.time, last: entry.id, count: doc.count + 1 });
    if (entry.op === "move") { place(doc, entry.path); continue; }
    if (entry.op === "owner") { doc.handOvers.push(entry); continue; }
    if (entry.op === "delete") {
      doc.removed = entry.time;
      if (holders.get(keyOf(doc.path)) === doc) holders.delete(keyOf(doc.path));
      continue;
    }
    if (entry.op === "restore") { doc.removed = 0; place(doc, entry.path); continue; }
    if (!doc.paths.has(keyOf(entry.path))) place(doc, entry.path);
    for (const [field, value] of Object.entries(entry.patch)) {
      doc.raw[field] = value;
      doc.changes.push({ field, value, actor: entry.actor, time: entry.time });
    }
  }
  return docs;
}

const setsPolicy = change => POLICY_FIELDS.includes(change.field);
const participantsOf = answer => [...answer.editors, ...answer.assignees];
const mayEdit = (answer, login) => answer.permission === "team" || (answer.permission === "participants" && participantsOf(answer).includes(login));

function replay(docs, page, trusted) {
  const answer = { ...page };
  for (const doc of docs) {
    for (const change of doc.changes) {
      if (setsPolicy(change) || change.field === "assignees") {
        if (!trusted(doc, change) && (setsPolicy(change) || !mayEdit(answer, change.actor))) continue;
      }
      answer[change.field] = change.value || (change.field === "decisionId" ? "" : page[change.field]);
    }
  }
  return answer;
}

function opensNoFurther(answer, limit) {
  const strictness = ({ permission }) => STRICTNESS[permission] ?? STRICTNESS.owner;
  if (strictness(answer) !== strictness(limit)) return strictness(answer) > strictness(limit);
  return answer.permission !== "participants" || participantsOf(answer).every(login => participantsOf(limit).includes(login));
}

function formerOwners(doc, owner, isAdmin) {
  const until = new Map(owner ? [[owner, Infinity]] : []);
  for (const hand of [...doc.handOvers].reverse()) {
    if (!hand.from || !((until.get(hand.to) ?? -1) >= hand.time) || (hand.actor !== hand.from && !isAdmin(hand.actor))) continue;
    until.set(hand.from, Math.max(until.get(hand.from) ?? 0, hand.time));
  }
  return until;
}

function createDocumentRecords({ exists = () => true, resolveMove = () => null } = {}) {
  const files = new Map();
  let docs = null, pages = null;
  const changed = () => { docs = pages = null; };
  const folded = () => (docs ||= fold([...files.values()].flatMap(file => file.entries)));

  function placed() {
    if (pages) return pages;
    pages = new Map();
    const present = [...folded().values()].filter(doc => !doc.removed), taken = new Set(present.map(doc => keyOf(doc.path)));
    const placeOf = doc => {
      if (exists(doc.path)) return doc.path;
      return resolveMove(doc.path) || [...doc.paths].reverse().find(path => !taken.has(path) && exists(path)) || doc.path;
    };
    for (const doc of present) {
      const path = placeOf(doc);
      const held = pages.get(keyOf(path));
      if (held) held.docs.push(doc); else pages.set(keyOf(path), { path, docs: [doc] });
    }
    for (const page of pages.values()) if (page.docs.length > 1) page.docs.sort((a, b) => a.time - b.time);
    return pages;
  }
  const docsAt = path => (typeof path === "string" ? placed().get(keyOf(path))?.docs || [] : []);
  const holder = path => docsAt(path).at(-1) || null;
  const recordedAt = path => [...folded().values()].filter(doc => !doc.removed && keyOf(doc.path) === keyOf(path)).sort((a, b) => a.time - b.time).at(-1) || null;
  const removedAt = path => [...folded().values()].filter(doc => doc.removed && doc.paths.has(keyOf(path))).sort((a, b) => b.removed - a.removed)[0] || null;

  function setLines(file, lines, extra = {}) {
    const writer = file === LOCAL ? null : WRITER.exec(file)?.[1] || "";
    const entries = [], tasks = [];
    let foreign = 0, unusable = 0;
    lines.forEach((line, index) => {
      if (line.kind !== KIND) { tasks.push(line); return; }
      if (writer !== null && line.actor !== writer) { foreign++; return; }
      const entry = entryOf(line, line.actor, `${file}#${index}`);
      if (entry) entries.push(entry); else unusable++;
    });
    files.set(file, { entries, tasks, lines });
    changed();
    return { damaged: (extra.damaged || 0) + unusable, foreign, open: Boolean(extra.open) };
  }

  function read(path, page = {}, isAdmin = () => false) {
    const facts = typeof page === "string" ? { owner: page } : page || {}, found = docsAt(path), owner = facts.owner || "";
    const start = {
      permission: facts.permission || "team", editors: Object.freeze(loginsOf(facts.editors)), priority: facts.priority || "none",
      assignees: Object.freeze(loginsOf(facts.assignees)), decisionId: facts.decisionId || "", documentId: facts.documentId || "",
    };
    const inCharge = (doc, change) => change.actor === owner || isAdmin(change.actor);
    let result = replay(found, start, inCharge);
    if (found.some(doc => doc.handOvers.length)) {
      const terms = new Map(found.map(doc => [doc, formerOwners(doc, owner, isAdmin)]));
      const kept = replay(found, start, (doc, change) => inCharge(doc, change) || (terms.get(doc).get(change.actor) ?? -1) >= change.time);
      if (opensNoFurther(kept, result)) result = kept;
    }
    return { ...result, revision: found.length ? digest(JSON.stringify([found.map(doc => doc.id), result])).slice(0, 16) : "" };
  }

  function recordFor(op, path, { from = "", doc = "" }) {
    const known = doc ? folded().get(doc) || null : op === "restore" ? removedAt(from || path) : op === "move" ? recordedAt(from) || holder(from) : holder(path);
    if (!known || Boolean(known.removed) !== (op === "restore") || (op === "move" && keyOf(known.path) === keyOf(path))) return null;
    return known;
  }
  function lineFor(op, path, details = {}, { actor = "", device = "", eventId, seq = 0, now = Date.now() } = {}) {
    const { patch = {}, from = "", to = "", after = null } = details, doc = recordFor(op, path, details);
    if (!doc && op !== "update") return null;
    let id = doc?.id || "";
    for (let generation = 0; !id; generation++) { const next = documentIdFor(path, generation); if (!folded().has(next)) id = next; }
    const floor = doc && doc.time + 1 > now && doc.time <= now + DAY ? doc.time + 1 : now;
    const carried = op === "move" || op === "restore" ? { ...doc.raw } : patch;
    return {
      schema: 1, eventId, kind: KIND, op, doc: id, path, at: new Date(floor).toISOString(), seq, actor, device,
      ...(doc?.last || after ? { after: after || doc.last } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), patch: carried,
    };
  }

  function picture() {
    const seen = new Map();
    for (const { path, docs: held } of placed().values()) seen.set(path, held.map(doc => `${doc.id}:${doc.count}:${doc.last}`).join());
    return seen;
  }

  return {
    setText(file, text) { const { lines, ...extra } = parseLines(text); return setLines(file, lines, extra); },
    setLocal(lines) { if (lines.length || files.has(LOCAL)) setLines(LOCAL, lines); },
    addLine(file, line) { setLines(file, [...(files.get(file)?.lines || []), line]); },
    drop(file) { if (files.delete(file)) changed(); },
    replace() { pages = null; },
    knows: path => { for (const doc of folded().values()) if (doc.paths.has(keyOf(path))) return true; return false; },
    restricts: path => docsAt(path).some(doc => doc.changes.some(setsPolicy)),
    policyWriters: () => [...new Set([...folded().values()].flatMap(doc => doc.changes.filter(setsPolicy).map(change => change.actor)))].sort(),
    removed: path => { const doc = removedAt(path); return doc ? { documentId: doc.raw.documentId || "", at: new Date(doc.removed).toISOString() } : null; },
    taskLines: () => [...files.values()].flatMap(file => file.tasks),
    read, lineFor, picture,
  };
}

function foldDocuments(files, { isAdmin = () => false, resolveMove, exists } = {}) {
  const records = createDocumentRecords({ ...(resolveMove ? { resolveMove } : {}), ...(exists ? { exists } : {}) });
  let damaged = 0;
  for (const [file, text] of files instanceof Map ? files : Object.entries(files || {})) damaged += records.setText(file, text).damaged;
  return { damaged, read: (path, page) => records.read(path, page, isAdmin) };
}

module.exports = { KIND, FIELDS, POLICY_FIELDS, documentIdFor, createDocumentRecords, foldDocuments };
