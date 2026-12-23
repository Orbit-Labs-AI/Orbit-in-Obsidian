"use strict";

const { createDocumentRecords, writerOf } = require("../../orbit-core/collab/document-records");
const { LAYOUTS, canonicalPath, markerPath, migratedPath, storePath, within } = require("../../orbit-core/collab/store-layout");
const { notePolicy } = require("./access-guard");

const RECORDS_MAX = 16 * 1048576;
const NO_PAGE = Object.freeze({ owner: "", permission: "team", editors: [], assignees: [] }), CLOSED = Object.freeze({ ...NO_PAGE, permission: "owner" });
const isRecordFile = path => path.endsWith(".jsonl") && LAYOUTS.some(layout => within(path, storePath(layout, "tasksDb")));

function foreignWriter(path, actor) {
  const writer = isRecordFile(path) ? writerOf(path) : "";
  return writer !== actor ? writer : "";
}

const isMarker = path => canonicalPath(path) === canonicalPath(markerPath());
const isLegacyRecord = path => isRecordFile(path) && within(path, storePath(1, "tasksDb"));

function recordsLeft(refused, stage, actionOf, { tracked, actor }) {
  const goes = new Set(stage.filter(path => actionOf(path) === "delete" && !refused.has(path)));
  return [...tracked].filter(path => isLegacyRecord(path) && foreignWriter(path, actor) && !goes.has(path));
}

function guardRecordMove(refused, stage, actionOf, { tracked, actor }) {
  const path = stage.find(isMarker);
  if (!path || actionOf(path) !== "create") return refused;
  const [left] = recordsLeft(refused, stage, actionOf, { tracked, actor });
  if (left) refused.set(path, { path, action: "create", owners: [writerOf(left)], reason: actor ? "rules" : "account" });
  return refused;
}

function activeRecords(tracked) {
  const current = [], legacy = [];
  let moved = false;
  for (const path of tracked) {
    if (isRecordFile(path)) (within(path, storePath(2, "tasksDb")) ? current : legacy).push(path);
    else if (!moved && isMarker(path)) moved = true;
  }
  return moved || !legacy.length ? current : legacy;
}

async function allowRecordMoves(refused, stage, actionOf, { tracked, actor, engine }) {
  const isMove = [...refused.keys()].some(isMarker), old = isMove ? recordsLeft(refused, stage, actionOf, { tracked, actor }) : [...refused.keys()].filter(path => isLegacyRecord(path) && refused.get(path).action === "delete");
  if (!old.length) return;
  const targets = new Map();
  for (const path of tracked) if (isRecordFile(path) && !refused.has(path)) targets.set(canonicalPath(path), path);
  for (const [path, entry] of refused) if (entry.action === "create" && isRecordFile(path)) targets.set(canonicalPath(path), path);
  const pairs = old.map(from => [from, targets.get(canonicalPath(migratedPath(from)))]).filter(([, to]) => to);
  const names = pairs.map(([, to]) => to);
  const [head, added] = await Promise.all([engine.headBlobs([...old, ...names.filter(to => tracked.has(to))]), engine.hashFiles(names.filter(to => !tracked.has(to)))]);
  if (pairs.length !== old.length || pairs.some(([from, to]) => !head.get(from) || head.get(from) !== (head.get(to) || added.get(to)))) return;
  for (const [from, to] of pairs) { refused.delete(from); refused.delete(to); }
  for (const path of refused.keys()) if (isMarker(path)) refused.delete(path);
}

async function unreadPages(moves, pages) {
  const wasNeverRead = moves.leftFrom?.(pages[0]) === null;
  if (wasNeverRead || await moves.current()) return [];
  return typeof moves.ready === "function" ? pages.filter(path => moves.ready(path) !== true) : pages;
}

class PagePolicies {
  constructor({ headBlobs, readBlobs }) {
    Object.assign(this, { headBlobs, readBlobs, tracked: new Set(), wroteAsAdmin: () => false, moves: null, files: new Map() });
    this.records = createDocumentRecords({
      exists: path => this.tracked.has(path), wroteAsAdmin: ({ actor, sign }) => this.wroteAsAdmin(actor, sign),
      moves: { trail: (path, seen) => this.moves?.trail?.(path, { ...seen, inGit: true }) || [path], leftFrom: () => null, livesOn: (path, seen) => this.moves?.livesOn?.(path, seen) === true },
    });
  }
  async follow({ tracked, wroteAsAdmin, moves, pages }) {
    const paths = activeRecords(tracked);
    if (paths.length && moves?.current) {
      let unread = pages;
      try { unread = await unreadPages(moves, pages); } catch {}
      if (unread.length) throw Object.assign(new Error("The rename index is not up to date."), { waitingForMoves: new Set(unread) });
    }
    const committed = paths.length ? await this.headBlobs(paths) : new Map();
    const news = [...committed].filter(([file, blob]) => this.files.get(file) !== blob), texts = news.length ? await this.readBlobs(news.map(([, blob]) => blob), { maxBytes: RECORDS_MAX }) : new Map();
    if (news.some(([, blob]) => !texts.has(blob))) throw new Error("The committed page permissions could not be read.");
    Object.assign(this, { tracked, wroteAsAdmin, moves });
    for (const file of [...this.files.keys()]) if (!committed.has(file)) { this.records.drop(file); this.files.delete(file); }
    for (const [file, blob] of news) { this.records.setText(file, texts.get(blob).toString("utf8")); this.files.set(file, blob); }
    this.records.replace();
  }
  of(path, text) {
    const page = notePolicy(text, NO_PAGE);
    if (!page || page.owner === null) return this.records.restricts(path, page || {}) ? CLOSED : null;
    const { permission, editors, assignees } = this.records.read(path, page);
    return { owner: page.owner, permission, editors, assignees };
  }
}

module.exports = { CLOSED, PagePolicies, allowRecordMoves, foreignWriter, guardRecordMove };
