"use strict";

const { createDocumentRecords, writerOf } = require("../../orbit-core/collab/document-records");
const { LAYOUTS, storePath, within } = require("../../orbit-core/collab/store-layout");
const { notePolicy } = require("./access-guard");

const RECORDS_MAX = 16 * 1048576;
const NO_PAGE = Object.freeze({ owner: "", permission: "team", editors: [], assignees: [] }), CLOSED = Object.freeze({ ...NO_PAGE, permission: "owner" });
const isRecordFile = path => path.endsWith(".jsonl") && LAYOUTS.some(layout => within(path, storePath(layout, "tasksDb")));

function foreignWriter(path, actor, tracked) {
  const folder = storePath(2, "tasksDb"), writer = isRecordFile(path) && within(path, folder) ? writerOf(path) : "";
  return writer !== actor && !tracked?.has(storePath(1, "tasksDb") + path.slice(folder.length)) ? writer : "";
}

class PagePolicies {
  constructor({ headBlobs, readBlobs }) {
    Object.assign(this, { headBlobs, readBlobs, tracked: new Set(), admins: [], moves: null, files: new Map() });
    this.records = createDocumentRecords({
      exists: path => this.tracked.has(path), isAdmin: login => this.admins.includes(login),
      moves: { trail: (path, seen) => this.moves?.trail?.(path, seen) || [path], leftFrom: () => null },
    });
  }
  async follow({ tracked, admins, moves }) {
    const paths = [...tracked].filter(isRecordFile), committed = paths.length ? await this.headBlobs(paths) : new Map();
    const news = [...committed].filter(([file, blob]) => this.files.get(file) !== blob), texts = news.length ? await this.readBlobs(news.map(([, blob]) => blob), { maxBytes: RECORDS_MAX }) : new Map();
    if (news.some(([, blob]) => !texts.has(blob))) throw new Error("The committed page permissions could not be read.");
    Object.assign(this, { tracked, admins, moves });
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

module.exports = { CLOSED, PagePolicies, foreignWriter };
