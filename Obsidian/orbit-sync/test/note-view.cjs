"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { mergeFile } = require("../src/merge");

const INTERNAL_CHANGE_MS = 10;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const frontEnd = text => /^---\n[\s\S]*?\n---(?=\n|$)/.exec(text)?.[0].length ?? -1;
const frontOf = text => text.replace(/\r\n/g, "\n").slice(0, Math.max(0, frontEnd(text.replace(/\r\n/g, "\n"))));
const ordered = changes => [].concat(changes || []).map(c => ({ from: c.from, to: c.to ?? c.from, insert: c.insert ?? "" })).sort((a, b) => a.from - b.from);
const applied = (text, changes) => changes.reduceRight((out, c) => out.slice(0, c.from) + c.insert + out.slice(c.to), text);

function mapped(position, changes) {
  let shift = 0;
  for (const c of changes) {
    if (c.to < position || (c.to === position && c.from < position)) shift += c.insert.length - (c.to - c.from);
    else if (c.from < position) return c.from + shift;
  }
  return position + shift;
}

function droppedByProperties(text, cursor, changes) {
  const end = frontEnd(text);
  if (end < 0 || mapped(cursor, changes) > end) return false;
  return changes.some(c => (c.from >= 3 && c.to < end - 1) || (!c.insert && c.to <= end + 1));
}

function renumbered(text) {
  let last = null;
  return text.split("\n").map(line => {
    const item = /^(\d+)(\. .*)$/.exec(line);
    last = item ? (last === null ? Number(item[1]) : last + 1) : null;
    return item ? `${last}${item[2]}` : line;
  }).join("\n");
}

function difference(a, b) {
  let from = 0, end = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from++;
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { from, to: a.length - end, insert: b.slice(from, b.length - end) };
}

class NoteView {
  constructor(host, mode = "source") {
    Object.assign(this, {
      host, mode, file: null, data: null, lastSavedData: null, dirty: false, savePromise: null, containerEl: { isConnected: true },
      source: "", preview: "", properties: "", cursor: 0, undoSteps: [], refuses: false, timer: null,
    });
    const view = this;
    this.editor = {
      getValue: () => view.source,
      cm: { composing: false, Transaction: { addToHistory: { of: value => ({ addToHistory: value }) } }, dispatch: spec => view.dispatch(spec) },
    };
  }
  get saving() { return this.savePromise !== null; }
  getMode() { return this.mode; }
  getViewData() { return this.mode === "source" ? this.source : this.preview; }
  dispatch(spec) {
    if (this.refuses) throw new RangeError("an editor extension failed");
    const changes = ordered(spec.changes), reload = spec.userEvent === "set", filtered = spec.filter !== false && !reload, before = this.source;
    if (filtered && !this.editor.cm.composing && droppedByProperties(before, this.cursor, changes)) return;
    const next = filtered ? renumbered(applied(before, changes)) : applied(before, changes);
    if (next === before) return;
    this.cursor = mapped(this.cursor, changes);
    this.source = next;
    if (!(spec.annotations || []).some(a => a.addToHistory === false)) this.undoSteps.push(before);
    if (reload) return;
    this.requestSave();
    this.timer ||= setTimeout(() => { this.timer = null; this.onInternalDataChange(); }, INTERNAL_CHANGE_MS);
  }
  type(text) { this.dispatch({ changes: { from: this.source.length, insert: text }, userEvent: "input.type" }); }
  onInternalDataChange() {
    const now = this.getViewData();
    if (this.data === now) return;
    this.data = now;
    this.properties = frontOf(now);
    for (const view of this.host.views) if (view.file === this.file) view.setData(now, false);
  }
  setViewData(text, clear) {
    const plain = text.replace(/\r\n/g, "\n");
    if (clear) Object.assign(this, { source: plain, preview: text, undoSteps: [], cursor: frontEnd(plain) + 1 });
    else if (this.mode === "preview") this.preview = text;
    else if (this.source !== plain) this.dispatch({ changes: difference(this.source, plain), userEvent: "set" });
    this.properties = frontOf(text);
  }
  setData(text, clear) {
    if (this.data === text && !clear) return;
    this.data = text;
    this.setViewData(text, clear);
  }
  async setMode(mode) {
    if (mode === this.mode) return;
    if (this.mode === "source") await this.save();
    this.mode = mode;
    if (this.data !== null) this.setViewData(this.data, false);
  }
  saveFrontmatter(text) { this.setViewData(text, false); this.onInternalDataChange(); return this.save(); }
  requestSave() { this.dirty = true; }
  autosave() { return this.dirty ? this.save() : Promise.resolve(); }
  quit() { return this.dirty || this.saving || this.data !== this.lastSavedData ? this.save() : Promise.resolve(); }
  async save(clear = false) {
    this.dirty = false;
    while (this.savePromise) await this.savePromise.catch(() => {});
    const now = this.getViewData(), before = this.lastSavedData;
    if (!this.file || before === now || before === null) return;
    Object.assign(this, { data: now, lastSavedData: now });
    this.savePromise = this.host.modify(this.file, now).catch(error => { this.lastSavedData = before; throw error; });
    try { await this.savePromise; } finally { this.savePromise = null; }
    if (clear) Object.assign(this, { data: null, lastSavedData: null, source: "", preview: "" });
  }
  async open(file) {
    if (this.file) await this.save(true);
    this.file = file;
    await this.loadFileInternal(file, true);
  }
  onModify(file) { return this.saving || file !== this.file ? null : this.loadFileInternal(file, false); }
  async loadFileInternal(file, clear) {
    let text = await this.host.read(file);
    const before = this.lastSavedData;
    this.lastSavedData = text;
    if (!clear && before) {
      if (before === text) return;
      const shown = this.getViewData();
      if (this.dirty && shown === text) return;
      if (this.dirty && shown !== before) text = mergeFile({ path: file.path, base: Buffer.from(before), ours: Buffer.from(shown), theirs: Buffer.from(text) }).content.toString("utf8");
    }
    this.setData(text, clear);
  }
}

class NoteHost {
  constructor(root) {
    Object.assign(this, { root, views: [], handlers: new Set(), files: new Map(), seen: new Map(), queue: Promise.resolve() });
    const raw = p => fs.promises.readFile(path.join(root, ...p.split("/")), "utf8");
    this.vault = {
      adapter: { read: raw, write: (p, text) => fs.promises.writeFile(path.join(root, ...p.split("/")), text) },
      on: (name, run) => { const ref = { name, run }; this.handlers.add(ref); return ref; }, offref: ref => this.handlers.delete(ref),
      getAbstractFileByPath: p => (fs.existsSync(path.join(root, ...p.split("/"))) ? this.file(p) : null), modify: (file, text) => this.modify(file, text),
    };
  }
  file(p) { if (!this.files.has(p)) this.files.set(p, { path: p, extension: "md" }); return this.files.get(p); }
  async read(file) { await this.queue; return (await this.vault.adapter.read(file.path)).replace(/^\uFEFF/, ""); }
  async modify(file, text) { await this.vault.adapter.write(file.path, text); this.seen.set(file.path, text); await this.emit(file); }
  emit(file) {
    const loads = this.views.map(view => view.onModify(file));
    for (const { name, run } of [...this.handlers]) if (name === "modify") run(file);
    return Promise.all(loads);
  }
  async noticed() {
    for (const file of new Set(this.views.map(view => view.file).filter(Boolean))) {
      const text = await this.vault.adapter.read(file.path).catch(() => null);
      if (text === null || this.seen.get(file.path) === text) continue;
      this.seen.set(file.path, text);
      await this.emit(file);
    }
  }
  async show(p, mode) {
    const view = new NoteView(this, mode);
    this.views.push(view);
    this.seen.set(p, await this.vault.adapter.read(p));
    await view.open(this.file(p));
    return view;
  }
  plugin(SyncPlugin) {
    return Object.assign(Object.create(SyncPlugin.prototype), {
      app: { vault: this.vault, workspace: { activeLeaf: null, iterateAllLeaves() {} } },
      markdownViews: () => this.views.filter(view => view.file && view.containerEl.isConnected),
    });
  }
}

module.exports = { NoteHost, NoteView, INTERNAL_CHANGE_MS, wait };
