"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { mergeFile } = require("../src/merge");
const { describeApp, describeHost, describeView, printsAs } = require("../../orbit-testkit/print.mjs");

const INTERNAL_CHANGE_MS = 10, PARSE_MS = 5;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const over = promise => new Promise(resolve => { Promise.resolve(promise).then(resolve, resolve); });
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
      host, app: host.app, mode, file: null, data: null, lastSavedData: null, dirty: false, savePromise: null, containerEl: { isConnected: true },
      source: "", preview: "", properties: "", cursor: 0, undoSteps: [], refuses: false, timer: null,
    });
    const view = this;
    this.leaf = {
      view, working: false,
      async work(change) { if (this.working) return; this.working = true; try { await change(); } finally { this.working = false; } },
      openFile(file) { return this.work(() => view.open(file)); },
      toggleMode() { return this.work(() => view.setMode(view.mode === "source" ? "preview" : "source")); },
    };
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
    this.timer ||= (this.host.clock || globalThis).setTimeout(() => { this.timer = null; this.onInternalDataChange(); }, INTERNAL_CHANGE_MS);
  }
  type(text, at = this.source.length) { this.dispatch({ changes: { from: at, insert: text }, userEvent: "input.type" }); }
  typeOn(text) { const at = this.cursor; this.type(text, at); this.cursor = at + text.length; }
  loadFrontmatter(text) { this.properties = frontOf(text); }
  onInternalDataChange() {
    const now = this.getViewData();
    if (this.data === now) return;
    this.data = now;
    this.host.preview(this.file, now);
    this.properties = frontOf(now);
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
    const { file } = this;
    if (!file || file.deleted) return;
    const now = this.getViewData(), before = this.lastSavedData;
    if (before === now || before === null) return;
    Object.assign(this, { data: now, lastSavedData: now });
    this.savePromise = this.writeData(file, now, before);
    try { await this.savePromise; } finally { this.savePromise = null; }
    if (clear) Object.assign(this, { data: null, lastSavedData: null, source: "", preview: "" });
  }
  async writeData(file, text, before) {
    const { vault } = this.app;
    try { await over(vault.adapter.promise); await vault.modify(file, text); }
    catch (error) { this.lastSavedData = before; this.app.fileManager?.storeTextFileBackup(file.path, text); throw error; }
  }
  async open(file) {
    if (file === this.file) return;
    if (this.file) { this.properties = ""; await this.save(true); }
    this.file = file;
    this.unread = false;
    if (file) await this.loadFileInternal(file, true).catch(() => { this.file = null; this.unread = true; });
  }
  onModify(file) { return this.saving || file !== this.file ? null : this.loadFileInternal(file, false); }
  async onDelete(file) { if (file === this.file) await this.open(null); }
  async loadFileInternal(file, clear) {
    let text = await this.app.vault.read(file);
    const before = this.lastSavedData;
    this.lastSavedData = text;
    if (!clear && before) {
      if (before === text) return;
      const shown = this.getViewData();
      if (this.dirty && shown === text) return;
      if (this.dirty && shown !== before) text = this.host.fuzzyMerge(before, shown, text);
    }
    this.setData(text, clear);
  }
}

function partOf(text, subpath) {
  if (!subpath) return { before: "", text, after: "" };
  const from = text.indexOf("\n", text.indexOf(`# ${subpath.slice(1)}\n`)) + 1, next = text.indexOf("\n# ", from), to = next < 0 ? text.length : next + 1;
  return { before: text.slice(0, from), text: text.slice(from, to), after: text.slice(to) };
}

class NoteCard {
  constructor(host, file, subpath = "") {
    Object.assign(this, { host, app: host.app, file, subpath, before: "", text: "", after: "", data: "", lastSavedData: null, dirty: false, due: false, savePromise: null, ends: [] });
  }
  register(end) { this.ends.push(end); }
  close() { for (const end of this.ends) end(); this.host.cards.splice(this.host.cards.indexOf(this), 1); }
  async loadFile() { this.data = await this.app.vault.read(this.file); this.loadFileInternal(this.data); }
  loadFileInternal(text) {
    const before = this.lastSavedData;
    this.lastSavedData = text;
    if (before && (before === text || (this.dirty && this.data === text))) return;
    this.loadContents(before && this.dirty && this.data !== before ? this.host.fuzzyMerge(before, this.data, text) : text);
  }
  loadContents(text) { Object.assign(this, partOf(text, this.subpath)); }
  onPreview(file, text) { if (file === this.file && !this.subpath && text !== this.data) this.loadContents(text); }
  onFileChanged(file, text) { if (file === this.file && text !== this.data && !this.dirty) this.loadFileInternal(text); }
  type(more) { void this.save(this.text + more); }
  async save(text = this.text, now = false) {
    Object.assign(this, { text, data: this.before + text + this.after, dirty: !now, due: !now });
    this.host.preview(this.file, this.data);
    if (!now) return;
    while (this.savePromise) await this.savePromise.catch(() => {});
    const before = this.lastSavedData;
    if (before === this.data || before === null) return;
    this.lastSavedData = this.data;
    this.savePromise = this.writeData(this.file, this.data, before);
    try { await this.savePromise; } finally { this.savePromise = null; }
  }
  async writeData(file, text, before) {
    const { vault } = this.app;
    try { await over(vault.adapter.promise); await vault.modify(file, text); }
    catch (error) { this.lastSavedData = before; this.app.fileManager?.storeTextFileBackup(file.path, text); throw error; }
  }
}

class NoteHost {
  constructor(root) {
    const host = this, at = p => path.join(root, ...p.split("/")), disk = p => fs.promises.readFile(at(p), "utf8");
    Object.assign(this, { root, disk, views: [], cards: [], handlers: new Set(), files: new Map(), seen: new Map(), loads: new Set(), View: class extends NoteView {}, Card: class extends NoteCard {} });
    const written = (p, text) => fs.promises.writeFile(at(p), text).finally(() => this.reconcile(p));
    const adapter = {
      promise: Promise.resolve(),
      queue(work) { adapter.promise = adapter.promise.then(work, work); adapter.promise.catch(() => {}); return adapter.promise; },
      read: p => adapter.queue(() => disk(p)),
      write: (p, text) => adapter.queue(() => written(p, text)),
      mkdir: p => adapter.queue(() => fs.promises.mkdir(at(p), { recursive: true })),
    };
    this.vault = {
      adapter,
      on: (name, run) => { const ref = { name, run }; this.handlers.add(ref); return ref; }, offref: ref => this.handlers.delete(ref),
      getAbstractFileByPath: p => (fs.existsSync(at(p)) ? this.file(p) : null),
      read: async file => (await adapter.read(file.path)).replace(/^\uFEFF/, ""),
      modify: (file, text) => this.modify(file, text),
      process: ({ path: p }, change) => adapter.queue(async () => { const before = await disk(p), after = change(before); if (after !== before) await written(p, after); return after; }),
      create: async (p, text) => { if (fs.existsSync(at(p))) throw new Error("File already exists."); await adapter.write(p, text); return this.file(p); },
    };
    this.app = printsAs({
      vault: this.vault, embedRegistry: { embedByExtension: { md: (context, file, subpath) => new host.Card(host, file, subpath) } },
      workspace: { activeLeaf: null, getLeavesOfType: () => host.views.map(view => view.leaf), iterateAllLeaves: visit => { for (const view of host.views) visit(view.leaf); } },
    }, describeApp);
  }
  file(p) { if (!this.files.has(p)) this.files.set(p, { path: p, extension: "md", deleted: false }); return this.files.get(p); }
  read(file) { return this.vault.read(file); }
  async modify(file, text) { await this.vault.adapter.write(file.path, text); await this.loaded(); }
  fuzzyMerge(base, ours, theirs) { return mergeFile({ path: "note.md", base: Buffer.from(base), ours: Buffer.from(ours), theirs: Buffer.from(theirs) }).content.toString("utf8"); }
  trigger(name, file) { for (const handler of [...this.handlers]) if (handler.name === name) handler.run(file); }
  loading(work) { if (!work) return; const load = Promise.resolve(work).catch(() => {}).finally(() => this.loads.delete(load)); this.loads.add(load); }
  async loaded() { while (this.loads.size) await Promise.all([...this.loads]); }
  preview(file, text) {
    for (const view of this.views) if (view.file === file) view.setData(text, false);
    for (const card of this.cards) card.onPreview(file, text);
  }
  emit(file, text) {
    for (const view of [...this.views]) this.loading(view.onModify(file));
    this.trigger("modify", file);
    if (this.cards.length) this.loading(wait(PARSE_MS).then(() => this.disk(file.path)).then(now => { for (const card of this.cards) card.onFileChanged(file, now); }));
  }
  async reconcile(p) {
    const text = await this.disk(p).catch(() => null), file = this.file(p);
    if (text === null || this.seen.get(p) === text) return;
    this.seen.set(p, text);
    this.emit(file, text);
  }
  async noticed() {
    const known = new Set([...this.seen.keys(), ...this.views.map(view => view.file?.path).filter(Boolean)]);
    for (const p of known) await this.vault.adapter.queue(() => this.reconcile(p));
    await this.loaded();
  }
  async noticedRemoval(p) {
    const file = this.file(p);
    Object.assign(file, { deleted: true });
    this.files.delete(p); this.seen.delete(p);
    for (const view of [...this.views]) this.loading(view.onDelete(file));
    this.trigger("delete", file);
    await this.loaded();
  }
  rename(from, to) {
    return this.vault.adapter.queue(async () => {
      const file = this.file(from), at = p => path.join(this.root, ...p.split("/"));
      await fs.promises.rename(at(from), at(to));
      this.files.delete(from); this.files.set(to, file); this.seen.set(to, this.seen.get(from)); this.seen.delete(from);
      file.path = to;
      this.trigger("rename", file);
    });
  }
  hold() { let release; void this.vault.adapter.queue(() => new Promise(resolve => { release = resolve; })); return async () => { await wait(0); release(); }; }
  async card(p, subpath = "") {
    const card = this.app.embedRegistry.embedByExtension.md({}, this.file(p), subpath);
    this.cards.push(card);
    this.seen.set(p, await this.disk(p).catch(() => ""));
    await card.loadFile();
    return card;
  }
  async show(p, mode) {
    const view = new this.View(this, mode);
    this.views.push(view);
    this.seen.set(p, await this.disk(p).catch(() => ""));
    await view.open(this.file(p));
    return view;
  }
  plugin(SyncPlugin) {
    const plugin = Object.assign(Object.create(SyncPlugin.prototype), {
      app: this.app, active: true, markdownViews: () => this.views.filter(view => view.file && view.containerEl.isConnected),
    });
    this.release = plugin.guardNotes?.(this.View);
    return plugin;
  }
}

printsAs(NoteView, describeView);
printsAs(NoteHost, describeHost);

printsAs(NoteCard, card => `card of ${card.file?.path}`);

module.exports = { NoteHost, NoteView, NoteCard, INTERNAL_CHANGE_MS, wait };
