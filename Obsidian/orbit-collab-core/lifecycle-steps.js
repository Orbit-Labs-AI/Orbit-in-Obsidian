"use strict";

const { createHash } = require("node:crypto");
const { isLater, withState } = require("./lifecycle-records");

const FILE = "file", BELONGS = "belongs", REF_CHARS = 400;
const MAX_DOCUMENTS = 5000, MAX_ITEMS = 20000, ROOM_CHARS = 3e6, ROW_CHARS = 280, ENTRY_CHARS = 130;
const PLANNED = Object.freeze(["words", "bytes", "stamp", "id", "doc", "holds"]), RECEIVED = Object.freeze(["words", "id", "doc", "holds"]);
const ROW = Object.freeze({ choice: "left", step: "none" }), NOT_TAKEN = Object.freeze({ ...ROW, done: true, ref: "" });
const WRITES = Object.freeze(["flag", "field", "purge"]);

const hashOf = data => createHash("sha256").update(data).digest("hex").slice(0, 32);
const BLANK = hashOf("");
const nfc = path => path.normalize("NFC");
const parentOf = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const isAt = (path, place) => path === place || path.startsWith(place + "/");
const keyOf = ({ kind, id }) => kind + ":" + id;
const attachmentKey = number => "attachment:" + number;
const isRow = ({ kind }) => kind === FILE || kind === BELONGS;
const isPage = path => /\.(?:md|canvas)$/i.test(path);

const refOf = (evidence, fields) => fields.filter(name => evidence[name]).map(name => name + "=" + evidence[name]).join(" ");
const fieldsIn = ref => Object.fromEntries(ref.split(" ").filter(Boolean).map(part => { const cut = part.indexOf("="); return [part.slice(0, cut), part.slice(cut + 1)]; }));

const fileRow = (path, evidence, fields, done = false) => ({ ...ROW, kind: FILE, id: path, done, ref: refOf(evidence, fields) });
const receiptRow = (path, evidence) => fileRow(path, evidence, RECEIVED, true);
const plannedRow = (path, evidence) => fileRow(path, evidence, PLANNED);

function belongingRows(belongs) {
  return [...belongs].flatMap(([id, numbers]) => {
    const refs = [];
    for (const number of numbers) {
      const longer = refs.length ? refs.at(-1) + "," + number : "";
      if (longer && longer.length <= REF_CHARS) refs[refs.length - 1] = longer; else refs.push(String(number));
    }
    return refs.map(ref => ({ ...ROW, kind: BELONGS, id, done: true, ref }));
  });
}

function planOf({ roots, attachments = [], items = [], belongs = new Map(), docOf = () => "", newId }) {
  const entryOf = (path, to, { id }) => ({ path, to, documentId: id || newId() }), withDoc = (path, evidence) => ({ ...evidence, doc: docOf(path) });
  const documents = roots.map(({ path, to, evidence }) => entryOf(path, to, evidence));
  const rows = roots.map(({ path, evidence, isGone = false }) => fileRow(path, withDoc(path, evidence), isGone ? RECEIVED : PLANNED, isGone));
  const places = new Map(roots.map(({ path }, number) => [nfc(path), number]));
  let chars = ROOM_CHARS, rest = MAX_ITEMS - rows.length - 2 * (items.length + attachments.length);
  for (const [number, { path, to, evidence }] of roots.entries()) {
    const found = evidence.holds ? [...evidence.files] : [], pages = found.filter(([at]) => isPage(at));
    const size = found.reduce((sum, [at]) => sum + at.length + ROW_CHARS, 0) + pages.reduce((sum, [at]) => sum + 2 * at.length + to.length + ENTRY_CHARS, 0);
    const fits = documents.length + pages.length <= MAX_DOCUMENTS && found.length <= rest && size <= chars;
    for (const [at, file] of fits ? found : []) rows.push(fileRow(at, withDoc(at, file), RECEIVED));
    for (const [at, file] of pages) {
      places.set(at, fits ? documents.length : number);
      if (fits) documents.push(entryOf(at, to && to + at.slice(nfc(path).length), file));
    }
    if (fits) { chars -= size; rest -= found.length; }
  }
  rows.push(...attachments.filter(({ choice }) => choice !== "keep").map(({ path, evidence }) => fileRow(path, evidence, PLANNED)));
  const numbersOf = paths => new Set(paths.map(path => places.get(nfc(path))).filter(number => number !== undefined)), all = documents.map((_, number) => number);
  const related = documents.length > 1 ? [...belongs].map(([key, paths]) => { const numbers = numbersOf(paths); return [key, numbers.size ? numbers : all]; }) : [];
  return {
    documents, items: [...items, ...belongingRows(related), ...rows],
    attachments: attachments.map(({ path, to, choice }) => ({ path, to: choice === "archive" ? to : "", choice, done: choice === "keep" })),
  };
}

const shapes = new WeakMap();
function shapeOf(operation) {
  if (shapes.has(operation)) return shapes.get(operation);
  const entries = new Map(operation.documents.map(entry => [nfc(entry.path), entry])), rows = new Map(), numbers = new Map(), below = new Map(), roots = [];
  const rootOf = path => { let top = ""; for (let at = nfc(path); at; at = parentOf(at)) if (entries.has(at)) top = at; return top; };
  const listed = (map, key, values) => { const list = map.get(key); if (list) list.push(...values); else map.set(key, [...values]); };
  for (const item of operation.items || []) {
    if (item.kind === FILE) rows.set(nfc(item.id), item);
    if (item.kind === BELONGS) listed(numbers, item.id, item.ref.split(",").map(Number));
  }
  for (const [path, entry] of entries) { const root = rootOf(path); if (root === path) roots.push(entry); else listed(below, root, [entry]); }
  const shape = { entries, rows, numbers, below, roots, rootOf };
  shapes.set(operation, shape);
  return shape;
}

function evidenceFor(operation, path) {
  const { rows, entries } = shapeOf(operation);
  return rows.size ? fieldsIn(rows.get(nfc(path))?.ref || "") : { id: entries.get(nfc(path))?.documentId || "" };
}

function isTaken(operation, path) {
  const { rows, rootOf } = shapeOf(operation), root = rootOf(path);
  if (rows.size) return rows.get(root)?.done === true;
  return operation.state !== "partial" || !operation.errors.some(({ target }) => nfc(target) === root);
}

function pagesOf(operation, key) {
  if (operation.documents.length === 1) return [...operation.documents];
  const numbers = shapeOf(operation).numbers.get(key);
  return numbers ? numbers.map(number => operation.documents[number]).filter(Boolean) : null;
}

const isPlanned = ({ to }, was, now) => Boolean(now) && (to ? Boolean(was.words) && was.words === now.words : Boolean(was.bytes) && was.bytes === now.bytes);
const isSame = (was, now) => Boolean(now) && (was.id || now.id ? was.id === now.id : Boolean(was.words) && was.words === now.words);

function sameDocument(was, now) {
  if (was.id && now.id) return was.id === now.id;
  if (was.doc && now.doc) return was.doc.split("+").some(doc => now.doc.split("+").includes(doc));
  return null;
}

function holds(operation, path, isBack) {
  const { entries } = shapeOf(operation), place = nfc(path), isAway = at => isTaken(operation, at) && !isBack(at);
  let at = place;
  while (at && !entries.has(at)) at = parentOf(at);
  return at ? isAway(at) : [...entries.keys()].some(inside => isAt(inside, place) && isAway(inside));
}

function changedFiles(operation, path, now) {
  const place = nfc(path), { rows } = shapeOf(operation), files = now?.files || new Map(), known = [...rows].filter(([at]) => at !== place && isAt(at, place));
  const names = known.filter(([at, row]) => files.get(at)?.words !== fieldsIn(row.ref).words).map(([at]) => at);
  if (known.length) names.push(...[...files.keys()].filter(at => !rows.has(at)));
  return names.length ? names : [path];
}

function received(operation, path, went, to = "") {
  const place = nfc(path), moved = entry => (to && isAt(nfc(entry.path), place) ? { ...entry, to: to + nfc(entry.path).slice(place.length) } : entry);
  return {
    ...operation,
    documents: operation.documents.map(moved),
    items: operation.items.map(item => {
      if (item.kind !== FILE || !isAt(nfc(item.id), place)) return item;
      return { ...item, done: true, ref: refOf({ ...fieldsIn(item.ref), ...(nfc(item.id) === place ? { words: went.words } : {}) }, RECEIVED) };
    }),
    attachments: operation.attachments.map(entry => (nfc(entry.path) === place ? { ...moved(entry), done: true } : entry)),
  };
}

function dropped(operation, path) {
  const place = nfc(path), { numbers } = shapeOf(operation), gone = new Set(operation.documents.flatMap((entry, number) => (isAt(nfc(entry.path), place) ? [number] : [])));
  if (gone.size && gone.size === operation.documents.length) return withState(operation, "rolled-back");
  const next = new Map(operation.documents.map((_, number) => number).filter(number => !gone.has(number)).map((number, at) => [number, at]));
  const stays = key => gone.size > 0 && (numbers.get(key) || [...gone]).some(number => gone.has(number));
  const isKept = (entry, number) => !entry.done && (nfc(entry.path) === place || stays(attachmentKey(number)));
  const kept = new Set(operation.attachments.filter(isKept).map(entry => nfc(entry.path)));
  return {
    ...operation,
    documents: operation.documents.filter((_, number) => !gone.has(number)),
    items: operation.items.flatMap(item => {
      if (item.kind === FILE) return isAt(nfc(item.id), place) || kept.has(nfc(item.id)) ? [] : [item];
      if (item.kind === BELONGS) return stays(item.id) ? [] : [{ ...item, ref: item.ref.split(",").map(number => next.get(Number(number))).join() }];
      return [!item.done && stays(keyOf(item)) ? { ...item, ...NOT_TAKEN } : item];
    }),
    attachments: operation.attachments.map((entry, number) => (isKept(entry, number) ? { ...entry, to: "", choice: "keep", done: true } : entry)),
  };
}

const withItems = (operation, patches) => ({ ...operation, items: operation.items.map(item => ({ ...item, ...patches.get(keyOf(item)) })) });
const withItem = (operation, item, patch) => withItems(operation, new Map([[keyOf(item), patch]]));
const outcome = ref => (ref === null ? NOT_TAKEN : { done: true, ref });

function restated(operation, root, now) {
  const was = evidenceFor(operation, root), row = shapeOf(operation).rows.get(root);
  return row && now?.words === was.words ? withItem(operation, row, { ref: refOf({ ...was, bytes: now.bytes, stamp: now.stamp }, PLANNED) }) : operation;
}

function openSteps(operation) {
  const { rows, roots } = shapeOf(operation), isOpen = ({ path }) => rows.get(nfc(path))?.done === false;
  return [...roots, ...operation.attachments.filter(entry => !entry.done)].filter(isOpen).map(({ path, to }) => ({ path, to }));
}

const isGone = ({ path, to }, was, here, host) => !here && !to && Boolean(was.words) && !host.isElsewhere(path);

async function byFacts(operation, host) {
  const problems = [], wait = new Set();
  let current = operation;
  for (const step of openSteps(operation)) {
    const was = evidenceFor(operation, step.path), look = path => host.look(path).catch(error => ({ error }));
    const moved = step.to ? await look(step.to) : null;
    if (moved && was.words && moved.words === was.words) { current = received(current, step.path, moved); continue; }
    const here = await look(step.path), isHere = isPlanned(step, was, here);
    if (isHere && here.stamp === was.stamp) continue;
    wait.add(nfc(step.path));
    problems.push({ target: step.path, reason: isHere ? "touched" : "unknown" });
  }
  return { operation: current, problems, wait };
}

async function byPerson(operation, host) {
  const problems = [];
  let current = operation;
  for (const step of openSteps(operation)) {
    const was = evidenceFor(operation, step.path), moved = step.to ? await host.look(step.to) : null;
    if (moved && was.words && moved.words === was.words) { current = received(current, step.path, moved); continue; }
    const here = await host.look(step.path);
    if (isPlanned(step, was, here)) continue;
    if (isGone(step, was, here, host)) { current = received(current, step.path, was); continue; }
    problems.push({ target: step.path, reason: here ? "changed" : "gone", files: changedFiles(current, step.path, here) });
    current = dropped(current, step.path);
    if (current.state === "rolled-back") break;
  }
  return { operation: current, problems, wait: new Set() };
}

async function byRetry(operation, host) {
  const start = await byFacts(operation, host), wait = new Set(start.wait), problems = [];
  let current = start.operation;
  for (const problem of start.problems) {
    const step = openSteps(current).find(({ path }) => path === problem.target), was = evidenceFor(current, step.path);
    const here = await host.look(step.path).catch(error => ({ error }));
    if (!isGone(step, was, here, host)) { problems.push(problem); continue; }
    current = received(current, step.path, was);
    wait.delete(nfc(step.path));
  }
  return { operation: current, problems, wait };
}

async function carryOut(start, host) {
  const problems = [...start.problems], wait = new Set(start.wait);
  let operation = start.operation;
  const save = async next => {
    operation = next;
    try { await host.save(operation); } catch (error) { throw Object.assign(error, { isHalt: true }); }
  };
  const failed = (target, error) => { if (error.isHalt) throw error; problems.push({ target, error }); };
  const isReady = key => pagesOf(operation, key)?.every(({ path }) => isTaken(operation, path)) === true;
  const take = async ({ path, to }) => {
    const was = evidenceFor(operation, path);
    try {
      const place = to && await host.freePlace(to), { went, now } = await host.take({ path, to: place }, found => isPlanned({ to }, was, found));
      if (went) { await save(received(operation, path, went, place)); return; }
      problems.push({ target: path, reason: "changed", files: changedFiles(operation, path, now) });
    } catch (error) {
      failed(path, error);
      if (!error.leaves) { wait.add(nfc(path)); return; }
    }
    await save(dropped(operation, path));
  };

  for (const item of operation.items) {
    if (item.step !== "promote" || item.done) continue;
    const root = shapeOf(operation).rootOf(pagesOf(operation, keyOf(item))?.[0]?.path || "");
    if (!root || wait.has(root) || isTaken(operation, root)) continue;
    try {
      const written = withItem(operation, item, outcome(await host.write(operation, item)));
      await save(restated(written, root, await host.look(root)));
    } catch (error) { failed(keyOf(item), error); wait.add(root); }
  }
  for (const { path, to } of shapeOf(operation).roots) {
    if (isTaken(operation, path) || wait.has(nfc(path))) continue;
    await take({ path, to });
    if (operation.state === "rolled-back") return { operation, problems };
  }
  if (operation.action === "delete") {
    const removed = operation.documents.filter(({ path }) => isTaken(operation, path)).map(({ path }) => ({ path, doc: evidenceFor(operation, path).doc })).filter(({ doc }) => doc);
    if (removed.length) await host.forget(operation, removed);
  }
  const due = operation.items.filter(item => !item.done && !isRow(item) && isReady(keyOf(item))), facts = new Map(), writes = [];
  for (const item of due) {
    const isOurs = item.choice === "keep" || await host.isLost(operation, item);
    if (isOurs && WRITES.includes(item.step)) writes.push(item); else facts.set(keyOf(item), outcome(isOurs ? item.ref : null));
  }
  operation = withItems(operation, facts);
  for (const item of writes) {
    try { await save(withItem(operation, item, outcome(await host.write(operation, item)))); }
    catch (error) {
      failed(keyOf(item), error);
      if (error.leaves) await save(withItem(operation, item, NOT_TAKEN));
    }
  }
  for (const [number, { path, to, done }] of operation.attachments.entries()) {
    if (done || wait.has(nfc(path)) || !isReady(attachmentKey(number))) continue;
    if (await host.isFree(operation, path)) await take({ path, to }); else await save(dropped(operation, path));
  }
  return { operation, problems };
}

function closed(operation, errors) {
  if (operation.state === "rolled-back") return withState(operation, "rolled-back", errors);
  const isOpen = operation.items.some(item => !item.done) || operation.attachments.some(entry => !entry.done);
  return withState(operation, isOpen ? "partial" : "applied", errors);
}

function abandoned(operation, errors) {
  const { rows, roots } = shapeOf(operation), isBegun = operation.state === "partial" || (rows.size > 0 && roots.some(({ path }) => isTaken(operation, path)));
  return withState(operation, isBegun ? "partial" : "rolled-back", errors);
}

async function perform(start, host) {
  const { operation, problems } = start.operation.state === "rolled-back" ? start : await carryOut(start, host);
  const end = closed(operation, problems.map(problem => ({ target: problem.target, error: host.explain(problem) })));
  await host.finish(end);
  await host.save(end);
  return { operation: end, problems };
}

const begin = operation => ({ operation, problems: [], wait: new Set() });

function rivalOf(operation, entry, now, { claims, restores, sourceOf }) {
  const was = evidenceFor(operation, entry.path), knew = (one, other) => one.supersedes.includes(other.id), tookAnother = op => knew(op, operation) || knew(operation, op);
  const others = claims.filter(({ op, entry: theirs }) => op.id !== operation.id && (nfc(theirs.path) !== nfc(entry.path) || tookAnother(op)));
  if (others.some(({ isBack }) => isBack)) return "given";
  const isRival = ({ op, entry: { path } }) => isSame(evidenceFor(op, path), now) && sameDocument(was, evidenceFor(op, path)) !== true;
  if (others.some(isRival)) return isSame(was, now) ? "several" : "given";
  const isStanding = restore => isLater(restore, operation) && !claims.some(({ op }) => op.id !== operation.id && isLater(op, restore));
  const isReturnFrom = (restore, source) => source && tookAnother(source) && restore.documents.some(({ path }) => shapeOf(source).entries.has(nfc(path)));
  return restores.some(restore => isStanding(restore) && restore.restores.some(id => isReturnFrom(restore, sourceOf(id)))) ? "given" : "";
}

async function whereIs(operation, entry, host) {
  const was = evidenceFor(operation, entry.path), copy = entry.to ? await host.copyOf(entry) : "", place = () => copy || host.placeOf(entry, operation);
  let path, now;
  do { path = place(); now = await host.look(path); } while (!now?.words && place() !== path);
  if (!now?.words) now = null;
  const isKnown = isSame(was, now), isProof = Boolean(copy) || (Boolean(was.id || was.words !== BLANK) && !host.isOther(path, was));
  const rival = now && !copy && !(was.id && isKnown) ? host.rivalOf(operation, entry, path, now) : "";
  const isItsPlace = Boolean(entry.to) || nfc(path) === nfc(entry.path) || host.isReturned(entry, operation);
  return { entry, path, was, now, rival, isKnown, isArchived: Boolean(copy), isBack: !copy && Boolean(now) && (isKnown || isItsPlace), isSure: isKnown && isProof && !rival };
}

function returning(operation, documents) {
  const back = new Set(documents.map(({ path }) => nfc(path))), belongs = key => pagesOf(operation, key)?.some(({ path }) => back.has(nfc(path)));
  return {
    items: operation.items.filter(item => !isRow(item) && belongs(keyOf(item))),
    attachments: operation.attachments.filter((_, number) => belongs(attachmentKey(number))),
  };
}

module.exports = {
  BLANK, hashOf, nfc, parentOf, isAt, isRow, isPage, keyOf, attachmentKey, planOf, receiptRow, plannedRow, shapeOf, evidenceFor, isTaken, isSame, sameDocument, holds, begin, byFacts, byPerson, byRetry, perform, abandoned, rivalOf, whereIs, returning,
};
