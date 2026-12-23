"use strict";

const { createHash } = require("node:crypto");
const { isUuid, newId } = require("../runtime/ids");
const { validLogin } = require("../runtime/login");
const { NOBODY, PASTS_MAX, pastsOf } = require("./document-owners");
const { PERMISSIONS, PRIORITIES } = require("./permissions");

const KIND = "doc-meta", DAY = 864e5, LIST_MAX = 100, LOCAL = "";
const POLICY_FIELDS = Object.freeze(["permission", "editors"]), ASSIGNED_FIELDS = Object.freeze(["assignees", "waiting"]), LOGIN_FIELDS = Object.freeze(["editors", ...ASSIGNED_FIELDS]);
const OPS = new Set(["update", "move", "delete", "restore", "owner"]);
const WRITER = /(?:^|\/)([^/]+?)--[^/]+\.jsonl$/, GONE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})?$/;
const STRICTNESS = Object.freeze({ team: 0, participants: 1, owner: 2 });

const loginList = value => Array.isArray(value) && value.length <= LIST_MAX && value.every(validLogin) && new Set(value).size === value.length;
const reference = value => value === "" || isUuid(value);
const FIELD_CHECKS = Object.freeze({
  permission: value => PERMISSIONS.includes(value), editors: loginList, priority: value => PRIORITIES.includes(value),
  assignees: loginList, waiting: loginList, decisionId: reference, documentId: reference,
});

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const keyOf = path => path.normalize("NFC");
const digest = text => createHash("sha256").update(text).digest("hex");
const loginOf = value => (typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : "");
const loginsOf = value => [...new Set((Array.isArray(value) ? value : []).map(loginOf).filter(validLogin))];
const writerOf = file => WRITER.exec(file)?.[1] || "";
const latest = docs => docs.reduce((last, doc) => (!last || doc.time >= last.time ? doc : last), null);
const NO_MOVES = Object.freeze({ trail: path => [path], leftFrom: () => null, livesOn: () => false });
const aheadIn = value => (plain(value) && [value.head, value.to, value.by].every(part => typeof part === "string") ? { head: value.head, to: value.to, by: value.by } : null);
const signOf = line => digest(JSON.stringify(line)).slice(0, 32), signsIn = text => parseLines(text).lines.filter(line => line.kind === KIND).map(signOf);
const put = (map, key, value) => { const held = map.get(key); if (held) held.push(value); else map.set(key, [value]); };

function documentIdFor(path, generation = 0) {
  const h = digest(`orbit-document\0${generation}\0${keyOf(path)}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function parseLines(text) {
  const source = String(text ?? "").replace(/^\uFEFF/, "");
  const lines = [];
  let damaged = 0;
  for (const row of source.split(/\r?\n/)) {
    if (!row.trim()) continue;
    let value = null;
    try { value = JSON.parse(row); } catch {}
    if (plain(value)) lines.push(value); else damaged++;
  }
  return { lines, damaged };
}

function fieldValue(field, value) {
  if (LOGIN_FIELDS.includes(field)) return Array.isArray(value) ? Object.freeze(loginsOf(value)) : undefined;
  if (FIELD_CHECKS[field](value)) return value;
  return field === "permission" && typeof value === "string" && value ? "owner" : undefined;
}

function entryOf(line, fallbackId) {
  const time = Date.parse(line.at), op = OPS.has(line.op) ? line.op : "update";
  if (typeof line.path !== "string" || !line.path || !Number.isFinite(time)) return null;
  const patch = {};
  for (const field of Object.keys(FIELD_CHECKS)) {
    const value = plain(line.patch) && own(line.patch, field) ? fieldValue(field, line.patch[field]) : undefined;
    if (value !== undefined) patch[field] = value;
  }
  return {
    op, patch, path: line.path, actor: line.actor, time, seq: Number(line.seq) || 0, order: 0, sign: signOf(line),
    id: typeof line.eventId === "string" && line.eventId ? line.eventId : fallbackId,
    doc: typeof line.doc === "string" ? line.doc : "", after: typeof line.after === "string" ? line.after : "",
    from: loginOf(line.from), to: loginOf(line.to), left: op === "move" && typeof line.from === "string" ? keyOf(line.from) : "",
    gone: typeof line.gone === "string" && GONE.test(line.gone) ? line.gone : null, ahead: aheadIn(line.ahead),
  };
}

function orderedByCause(entries) {
  const signed = new Map(entries.map(entry => [entry.sign, entry])), times = new Map();
  for (const entry of entries) {
    entry.answers = signed.get(entry.after) || null;
    const chain = [];
    let link = entry;
    while (link && !times.has(link)) { chain.push(link); link = signed.get(link.after); }
    let floor = link ? times.get(link) : -Infinity;
    for (const next of chain.reverse()) { floor = Math.max(next.time, floor + 1); times.set(next, floor); }
  }
  const ordered = entries.map(entry => ({ ...entry, time: times.get(entry) }))
    .sort((a, b) => a.time - b.time || a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : a.sign < b.sign ? -1 : 1));
  ordered.forEach((entry, order) => { entry.order = order; });
  return ordered;
}

const setsPolicy = line => POLICY_FIELDS.some(field => own(line.patch, field)), setsWhole = line => line.op === "update" && POLICY_FIELDS.every(field => own(line.patch, field));
const saw = (line, earlier) => { for (let link = line.answers; link; link = link.answers) if (link.sign === earlier.sign) return true; return false; };

function fold(entries, livesOn) {
  const docs = new Map(), holders = new Map(), loose = new Map();
  const release = doc => { if (holders.get(keyOf(doc.path)) === doc) holders.delete(keyOf(doc.path)); };
  const place = (doc, line) => {
    release(doc);
    Object.assign(doc, { path: line.path, line, removed: 0 });
    doc.removers = [];
    doc.paths.set(keyOf(line.path), line.path);
    holders.set(keyOf(line.path), doc);
  };
  const docFor = entry => {
    const held = entry.doc ? docs.get(entry.doc) : holders.get(keyOf(entry.path));
    if (held) return held;
    let id = entry.doc;
    for (let generation = 0; !id; generation++) { const next = documentIdFor(entry.path, generation); if (!docs.has(next)) id = next; }
    const doc = { id, path: entry.path, line: entry, origin: "", paths: new Map(), lines: [], raw: {}, removed: 0, removers: [], time: 0, last: "", sign: "" };
    docs.set(id, doc);
    place(doc, entry);
    return doc;
  };
  for (const entry of orderedByCause(entries)) {
    const doc = docFor(entry);
    doc.lines.push(entry);
    if (!entry.doc) put(loose, keyOf(entry.path), entry);
    Object.assign(doc, { time: entry.time, last: entry.id, sign: entry.sign });
    if (entry.op === "delete") {
      entry.stood = { path: doc.path, line: doc.line };
      entry.livesOn = livesOn(entry);
      entry.hasMissed = entry.livesOn || (keyOf(entry.path) !== keyOf(doc.path) && !saw(entry, doc.line));
      if (entry.hasMissed) continue;
      doc.removed ||= Math.max(1, entry.time);
      doc.removers.push(entry);
      release(doc);
    } else if (entry.op === "move" || entry.op === "restore") {
      for (const line of doc.lines) if (line.op === "delete" && keyOf(line.path) === entry.left) line.hasMissed = true;
      place(doc, entry);
    } else if (entry.op === "update") {
      if (doc.removed ? setsPolicy(entry) : !doc.paths.has(keyOf(entry.path)) || keyOf(entry.path) === keyOf(doc.path) || saw(entry, doc.line)) place(doc, entry);
      Object.assign(doc.raw, entry.patch);
    }
  }
  for (const doc of docs.values()) {
    doc.origin = [...doc.paths.values()].find(path => documentIdFor(path) === doc.id) || doc.lines[0].path;
    const known = new Set(doc.lines);
    doc.near = [...doc.paths.keys()].flatMap(key => (loose.get(key) || []).filter(entry => !known.has(entry)));
  }
  return docs;
}

const participantsOf = ({ editors, assignees }) => [...editors, ...assignees];
function divided(rights, { assignees, waiting }, owner = "") {
  const given = [...new Set([...assignees, ...waiting])], named = [owner, ...participantsOf(rights)], stays = login => rights.permission === "team" || named.includes(login);
  return { ...rights, assignees: Object.freeze(given.filter(stays)), waiting: Object.freeze(given.filter(login => !stays(login))) };
}
const mayEdit = (rights, login) => rights.permission === "team" || (rights.permission === "participants" && participantsOf(rights).includes(login));

function follow(place, line, { inCharge, entitled }) {
  const key = keyOf(line.path), fresh = !place.met.has(key), rules = line.op === "update" && inCharge && setsPolicy(line);
  const stand = () => { Object.assign(place, { path: line.path, line }); place.also.delete(key); }, settle = () => { stand(); place.removed = false; };
  place.met.add(key);
  if (line.op === "delete") place.removed ||= entitled && !line.hasMissed;
  else if (line.op === "restore") { if (place.removed || entitled) settle(); }
  else if (line.op === "move") { if (entitled) { settle(); place.also.delete(line.left); } }
  else if (rules && place.removed) settle();
  else if (entitled && (key === keyOf(place.path) || (line.op === "update" && (fresh || saw(line, place.line))))) stand();
  else if (rules || (entitled && place.also.has(key))) place.also.set(key, line);
}
const isAt = (place, path) => keyOf(place.path) === keyOf(path) || place.also.has(keyOf(path));

function replay(docs, start, trusted) {
  const rights = { ...start }, places = new Map(docs.map(doc => [doc, {
    path: doc.origin, line: doc.lines.find(line => keyOf(line.path) === keyOf(doc.origin)) || doc.lines[0], also: new Map(), met: new Set([keyOf(doc.origin)]), removed: false,
  }]));
  const byLine = new Map(docs.flatMap(doc => doc.lines.map(line => [line, doc])));
  for (const doc of docs) for (const line of doc.near) if (!byLine.has(line)) byLine.set(line, null);
  const timeline = [...byLine.keys()].sort((a, b) => a.order - b.order);
  for (const line of timeline) {
    const doc = byLine.get(line) || docs.find(near => near.lines[0].order < line.order && !places.get(near).removed && isAt(places.get(near), line.path));
    if (!doc) continue;
    const inCharge = trusted(line), entitled = inCharge || mayEdit(rights, line.actor);
    follow(places.get(doc), line, { inCharge, entitled });
    if (line.op !== "update") continue;
    const here = entitled || isAt(places.get(doc), line.path);
    for (const [field, value] of Object.entries(line.patch)) {
      if (POLICY_FIELDS.includes(field) ? inCharge : ASSIGNED_FIELDS.includes(field) ? entitled : here) rights[field] = value;
    }
  }
  return { rights, places };
}

function narrower(one, other) {
  const { permission, editors, assignees } = one.rights;
  if (permission !== other.rights.permission) return STRICTNESS[permission] > STRICTNESS[other.rights.permission] ? one : other;
  if (permission === "team") return one;
  const both = logins => Object.freeze(logins.filter(login => participantsOf(other.rights).includes(login)));
  return { ...one, rights: { ...one.rights, editors: permission === "owner" ? editors : both(editors), assignees: both(assignees) } };
}
const longer = (one, other) => (other.had.size > one.had.size ? other : one);

function unclear({ found, rights }, docs, isInCharge) {
  const last = docs.flatMap(doc => doc.lines).reduce((order, line) => (line.op === "owner" ? Math.max(order, line.order) : order), -1);
  const isSettled = found.some(doc => doc.lines.some(line => line.order > last && isInCharge(line) && setsWhole(line)));
  return { found, rights: isSettled ? rights : { ...rights, permission: "owner", editors: Object.freeze([]) }, disputed: !isSettled };
}

function startOf(page) {
  return {
    permission: page.permission || "team", editors: Object.freeze(loginsOf(page.editors)), priority: page.priority || "none",
    assignees: Object.freeze(loginsOf(page.assignees)), waiting: Object.freeze([]), decisionId: page.decisionId || "", documentId: page.documentId || "",
  };
}

function createDocumentRecords({ exists = () => true, moves = NO_MOVES, isAdmin = () => false, wroteAsAdmin = ({ actor }) => isAdmin(actor) } = {}) {
  const files = new Map();
  let docs = null, deletions = [], isPlaced = false, pinned = null, ends = null, pages = null, claims = null;
  const replaced = () => { isPlaced = false; ends = pages = claims = null; }, changed = () => { docs = pinned = null; replaced(); };
  const writtenIn = ({ time, gone, ahead }) => ({ since: time, gone, ahead });
  const placesOf = ({ path, line }, slack = 0) => moves.trail(path, { ...writtenIn(line), slack });
  const endOf = place => placesOf(place)[0];
  const livesOn = ({ path, actor, stood: { path: from, line } }) => moves.livesOn(from, { ...writtenIn(line), removed: { path, by: actor } });
  function folded() {
    if (docs && !isPlaced && deletions.some(line => line.livesOn !== livesOn(line))) docs = pinned = null;
    isPlaced = true;
    if (!docs) {
      docs = fold([...files.values()].flatMap(file => file.entries), livesOn);
      deletions = [...docs.values()].flatMap(doc => doc.lines.filter(line => line.op === "delete"));
    }
    return docs;
  }
  const present = () => [...folded().values()].filter(doc => !doc.removed);

  const namedBy = line => ({ path: line.path, line });
  function standing(doc, place) {
    const end = endOf(place);
    if (exists(end)) return end;
    ends ||= present().map(other => [other, keyOf(endOf(other))]);
    const free = path => exists(path) && !ends.some(([other, key]) => other !== doc && key === keyOf(path));
    return [...placesOf(place), ...doc.lines.filter(line => line.op !== "delete").reverse().flatMap(line => placesOf(namedBy(line))), ...placesOf(place, DAY)].find(free) || end;
  }
  function placed() {
    if (pages) return pages;
    pages = new Map();
    for (const doc of present()) {
      const path = standing(doc, doc), held = pages.get(keyOf(path));
      if (held) held.docs.push(doc); else pages.set(keyOf(path), { path, docs: [doc] });
    }
    return pages;
  }
  function claiming(path) {
    if (!claims) {
      claims = new Map();
      for (const doc of folded().values()) {
        const keys = new Set(doc.paths.keys());
        for (const line of doc.lines) for (const place of [...placesOf(namedBy(line)), ...placesOf(namedBy(line), DAY)]) keys.add(keyOf(place));
        for (const key of keys) put(claims, key, doc);
      }
    }
    return (typeof path === "string" && claims.get(keyOf(path))) || [];
  }

  const spotsOf = (doc, place) => [place, ...[...place.also].map(([key, line]) => ({ path: doc.paths.get(key), line }))];
  const standsAt = path => (doc, place) => spotsOf(doc, place).some(spot => keyOf(standing(doc, spot)) === keyOf(path));
  const wentFrom = (from, to) => (_doc, place) => [from, to].some(path => keyOf(path) === keyOf(endOf(place))) && [place.path, ...placesOf(place)].some(path => keyOf(path) === keyOf(from));
  function judge(path, page, trusted, isHere) {
    const start = startOf(page), alone = new Map(claiming(path).map(doc => [doc, replay([doc], start, trusted)]));
    const found = [...alone.keys()].filter(doc => { const place = alone.get(doc).places.get(doc); return !place.removed && isHere(doc, place); });
    return { found, rights: found.length === 1 ? alone.get(found[0]).rights : replay(found, start, trusted).rights };
  }
  function answerFor(path, page, isHere = standsAt(path)) {
    const owner = loginOf(page.owner), claimed = claiming(path), isOwners = line => owner !== "" && line.actor === owner, tellers = new Map();
    const isInCharge = line => isOwners(line) || wroteAsAdmin(line) === true, mayHaveBeen = line => isOwners(line) || wroteAsAdmin(line) !== false;
    const hear = (had, trusted) => judge(path, page, line => trusted(line) || line.order <= (had.get(line.actor) ?? -1), isHere);
    for (const doc of claimed) for (const had of pastsOf(doc.lines, owner, wroteAsAdmin) || [null]) put(tellers, had, doc);
    if (tellers.has(null) || tellers.size > PASTS_MAX) return unclear(hear(NOBODY, isInCharge), claimed, isInCharge);
    const tell = trusted => [...tellers].map(([had, docs]) => ({ had, docs, ...hear(had, trusted) })).filter(({ docs, found }) => found.some(doc => docs.includes(doc)));
    const sure = tell(isInCharge), unsure = claimed.some(doc => [...doc.lines, ...doc.near].some(line => isInCharge(line) !== mayHaveBeen(line))) ? tell(mayHaveBeen) : [];
    const none = { had: NOBODY, found: [], rights: startOf(page) }, told = sure.length ? [...sure, ...unsure] : [...unsure, none], [first] = told;
    const answer = told.reduce(narrower);
    return { ...answer, rights: divided(answer.rights, told.reduce(longer).rights, owner), disputed: told.some(({ rights }) => POLICY_FIELDS.some(field => JSON.stringify(rights[field]) !== JSON.stringify(first.rights[field]))) };
  }
  function inherited(path, page) {
    const { rights, disputed } = answerFor(path, page);
    return disputed ? { permission: rights.permission, editors: rights.editors } : {};
  }
  function read(path, page = {}) {
    const { found, rights } = answerFor(path, typeof page === "string" ? { owner: page } : page || {});
    return { ...rights, revision: found.length ? digest(JSON.stringify([found.map(doc => doc.id), rights])).slice(0, 16) : "" };
  }

  function restricts(path, page = {}) {
    const docs = claiming(path), owners = new Set(["", ...docs.flatMap(doc => doc.lines.flatMap(line => (line.op === "owner" ? [line.actor, line.to] : [line.actor])))]);
    if (!docs.some(doc => doc.lines.some(setsPolicy))) return (page.permission || "team") !== "team";
    return [...owners].some(owner => read(path, { ...page, owner }).permission !== "team");
  }

  function idTaken(id, path) {
    pinned ||= [...folded().values()].reduce((found, doc) => { if (doc.raw.documentId) put(found, doc.raw.documentId, doc); return found; }, new Map());
    return (pinned.get(id) || []).some(doc => !placed().get(keyOf(path))?.docs.includes(doc));
  }
  function removedAt(path) {
    const gone = [...folded().values()].filter(doc => doc.removed && doc.paths.has(keyOf(path))), here = gone.filter(doc => keyOf(doc.path) === keyOf(path));
    return (here.length ? here : gone).sort((a, b) => b.removed - a.removed)[0] || null;
  }
  function recordsAt(path, page) {
    const rightful = page ? answerFor(path, page).found : [];
    if (rightful.length) return rightful;
    const recorded = claiming(path).filter(doc => !doc.removed && keyOf(endOf(doc)) === keyOf(path));
    return recorded.length ? recorded : placed().get(keyOf(path))?.docs || [];
  }
  function recordsMoved(from, to, page) {
    const went = wentFrom(from, to), rightful = page ? answerFor(from, page, went).found : [];
    return rightful.length ? rightful : claiming(from).filter(doc => !doc.removed && went(doc, doc));
  }
  function owesLine(doc, op, path, actor, eventId) {
    if (op === "restore") return doc.removed > 0;
    if (op === "move") return !doc.lines.some(line => line.id === eventId);
    if (op !== "delete") return true;
    if (!doc.removed) { const end = endOf(doc); return keyOf(end) === keyOf(path) || !exists(end); }
    return doc.lines.some(setsPolicy) && !doc.removers.some(line => line.actor === actor || wroteAsAdmin(line) === true);
  }
  function linesFor(op, path, { patch = {}, from = "", to = "", doc = "", page = null, seen = "" } = {}, { actor = "", device = "", eventId = "", seq = 0, now = Date.now() } = {}) {
    let records = doc ? [folded().get(doc)].filter(Boolean) : op === "restore" ? [removedAt(from || path)].filter(Boolean) : op === "move" ? recordsMoved(from, path, page) : recordsAt(path, page);
    if (op === "update") {
      records = [latest(records)];
      if (page && setsPolicy({ patch })) patch = { ...inherited(path, page), ...patch };
    } else records = records.filter(record => owesLine(record, op, path, actor, eventId));
    const left = op === "delete" ? null : moves.leftFrom(path);
    return records.map((record, index) => {
      let id = record?.id || "";
      for (let generation = left?.reused ? 1 : 0; !id; generation++) { const next = documentIdFor(path, generation); if (!folded().has(next)) id = next; }
      const at = record && record.time + 1 > now && record.time <= now + DAY ? record.time + 1 : now;
      return {
        schema: 1, eventId: index ? newId() : eventId || newId(), kind: KIND, op, doc: id, path, at: new Date(at).toISOString(), seq: seq + index, actor, device,
        ...(record ? { after: op === "delete" && record.lines.some(line => line.sign === seen) ? seen : record.sign } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(left ? { gone: left.gone, ...(left.ahead ? { ahead: left.ahead } : {}) } : {}), patch: op === "move" || op === "restore" ? { ...record.raw } : patch,
      };
    });
  }

  function setLines(file, lines, damaged = 0) {
    const writer = file === LOCAL ? null : writerOf(file);
    const entries = [], tasks = [];
    let foreign = 0, unusable = 0;
    lines.forEach((line, index) => {
      if (line.kind !== KIND) { tasks.push(line); return; }
      if (writer !== null && (!validLogin(writer) || line.actor !== writer)) { foreign++; return; }
      const entry = entryOf(line, `${file}#${index}`);
      if (entry) entries.push(entry); else unusable++;
    });
    files.set(file, { entries, tasks, lines });
    changed();
    return { damaged: damaged + unusable, foreign };
  }
  function picture() {
    const seen = new Map();
    for (const { path, docs: held } of placed().values()) seen.set(path, held.map(doc => `${doc.id}:${doc.lines.length}:${doc.last}`).join());
    return seen;
  }

  return {
    setText(file, text) { const { lines, damaged } = parseLines(text); return setLines(file, lines, damaged); },
    setLocal(lines) { if (lines.length || files.has(LOCAL)) setLines(LOCAL, lines); },
    addLines(file, lines) { setLines(file, [...(files.get(file)?.lines || []), ...lines]); },
    drop(file) { if (files.delete(file)) changed(); },
    replace: replaced,
    knows: path => claiming(path).length > 0,
    adminLines: () => digest([...folded().values()].flatMap(doc => doc.lines).map(line => (wroteAsAdmin(line) === false ? "" : `${line.sign}${wroteAsAdmin(line)}`)).join()),
    removed: path => { const doc = removedAt(path); return doc ? { documentId: doc.raw.documentId || "", at: new Date(doc.removed).toISOString() } : null; },
    recordsAt: path => (placed().get(keyOf(path))?.docs || []).map(doc => doc.id).sort(),
    taskLines: () => [...files.values()].flatMap(file => file.tasks),
    read, restricts, idTaken, linesFor, picture,
  };
}

function foldDocuments(files, host = {}) {
  const records = createDocumentRecords(host);
  let damaged = 0;
  for (const [file, text] of files instanceof Map ? files : Object.entries(files || {})) damaged += records.setText(file, text).damaged;
  return { damaged, read: records.read };
}

module.exports = { KIND, POLICY_FIELDS, FIELD_CHECKS, documentIdFor, signsIn, writerOf, createDocumentRecords, foldDocuments };
