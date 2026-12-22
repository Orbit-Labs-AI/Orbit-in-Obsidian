"use strict";

const { meet, plain, inStyle, showing, panesOf, stateOf, takenIn } = require("../../orbit-core/storage/open-editor");
const { joinNote } = require("./note-merge");
const { showText, isComposing } = require("./pane-text");

const GUARDED = ["loadFileInternal", "writeData", "setData"], NO_STYLE = { bom: false, crlf: false };
const typed = view => plain(view.getViewData()) !== plain(view.lastSavedData);
const same = (a, b) => plain(a) === plain(b);

class OpenNotes {
  constructor(plugin) {
    Object.assign(this, {
      plugin, embeds: new Set(), guarded: new Map(), styles: new WeakMap(), stuck: new Set(), disputes: new Map(),
      leaving: new Map(), left: new Map(), gone: [],
    });
  }
  get app() { return this.plugin.app; }
  open() { return [...new Set(this.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).filter(view => showing(view, view?.file)))]; }
  composing() { return [...new Set(this.open().filter(isComposing).map(view => view.file.path))]; }
  paths() { return [...new Set(this.open().map(view => view.file.path))]; }

  guard(View) {
    this.wrap(View?.prototype, GUARDED);
    const { vault, workspace, embedRegistry } = this.app, creators = embedRegistry?.embedByExtension, native = creators?.md, notes = this;
    const create = function (...args) { const embed = native.apply(this, args); notes.welcome(embed); return embed; };
    if (typeof native === "function") creators.md = create;
    for (const leaf of workspace?.getLeavesOfType?.("canvas") || []) for (const node of leaf.view?.canvas?.nodes?.values?.() || []) this.welcome(node.child);
    for (const view of workspace?.getLeavesOfType ? this.open() : []) this.takeStock(view);
    const watch = vault?.on?.("delete", file => this.noteDeletion(file));
    return () => {
      if (creators?.md === create) creators.md = native;
      for (const restore of this.guarded.values()) restore();
      this.guarded.clear();
      if (watch) vault.offref(watch);
    };
  }

  wrap(proto, names) {
    if (!proto || this.guarded.has(proto)) return;
    const missing = names.filter(name => typeof proto[name] !== "function");
    if (missing.length) {
      if (typeof proto.save === "function") this.plugin.log?.warn?.("sync.note-guard-missing", { methods: missing });
      return;
    }
    const notes = this, back = names.map(name => {
      const own = Object.hasOwn(proto, name), native = proto[name];
      const guarded = function (...args) { return notes.plugin.active ? notes[name](this, native, args) : native.apply(this, args); };
      proto[name] = guarded;
      return () => { if (proto[name] === guarded) { if (own) proto[name] = native; else delete proto[name]; } };
    });
    this.guarded.set(proto, () => back.forEach(restore => restore()));
  }

  welcome(embed) {
    if (typeof embed?.writeData !== "function") return;
    this.wrap(Object.getPrototypeOf(embed), ["writeData"]);
    this.embeds.add(embed);
    embed.register?.(() => this.embeds.delete(embed));
  }

  takeStock(view) {
    if (view.dirty || view.saving || !typed(view)) return;
    const author = panesOf(this.app, view.file).find(other => other !== view && other.dirty && same(other.getViewData(), view.getViewData()));
    view.lastSavedData = author ? author.lastSavedData : view.getViewData();
  }

  writeData(view, native, [file, text, before]) {
    view.lastSavedData = before;
    if (showing(view, file)) view.dirty = true;
    const modify = async () => {
      try {
        const met = await this.meet(file, { view, left: () => [{ base: before, text }] });
        if (typeof view.getViewData !== "function") this.refresh(view, file, text, met);
      } catch (error) { view.dirty = true; throw error; }
    };
    const vault = Object.create(this.app.vault, { modify: { value: modify } });
    return native.call(Object.create(view, { app: { value: Object.create(this.app, { vault: { value: vault } }) } }), file, text, before);
  }

  refresh(card, file, saved, { answer, text }) {
    card.lastSavedData = saved;
    if (answer === "clean" && text !== undefined && !same(text, saved)) card.onFileChanged?.(file, text, this.app.metadataCache?.getFileCache?.(file));
  }

  async loadFileInternal(view, native, [file, clear]) {
    if (!clear) { if (view.file === file && !this.stuck.has(file)) await this.meet(file).catch(() => {}); return; }
    view.lastSavedData = null;
    await native.call(view, file, clear);
    if (panesOf(this.app, file).some(pane => pane !== view)) await this.meet(file).catch(() => {});
  }

  setData(view, native, [text, clear]) {
    if (clear || !showing(view, view.file)) return native.call(view, text, clear);
    const source = [...panesOf(this.app, view.file), ...this.embeds].find(other => other !== view && other.file === view.file && same(other.data, text));
    if (!source || isComposing(view)) return undefined;
    const sent = view.data, mine = view.getViewData(), own = !same(mine, sent) && !same(mine, text);
    if (!showText(view, own ? joinNote(view.file.path, plain(sent), plain(mine), plain(text)).text : plain(text))) return undefined;
    view.lastSavedData = source.lastSavedData;
    if (own) view.data = text;
    return undefined;
  }

  async meet(file, { view = null, left } = {}) {
    for (;;) {
      const path = file.path, open = this.disputes.get(file) || { kept: new Map(), keeping: new Map() };
      this.disputes.set(file, open);
      try {
        const met = await meet(this.app, file, {
          view, left, show: showText, join: (...texts) => joinNote(path, ...texts), kept: open.kept, keep: disputes => this.keep(path, disputes, open),
        });
        if (met.answer === "moved") continue;
        this.stuck.delete(file);
        this.styles.set(file, met.style);
        await this.close(file, path, new Set(met.disputes.keys()));
        return met;
      } catch (error) {
        if (error?.code === "ENOENT") { if (file.path !== path) continue; return this.rescue(file, { view, left }); }
        if (error?.cut) this.stuck.add(file);
        throw error;
      }
    }
  }

  async keep(path, disputes, { kept, keeping }) {
    const fresh = disputes.filter(([key]) => !keeping.has(key)), work = this.record(path, fresh.map(([, dispute]) => dispute)).then(ids => fresh.forEach(([key], i) => kept.set(key, ids[i])));
    for (const [key] of fresh) keeping.set(key, work);
    try { await Promise.all(disputes.map(([key]) => keeping.get(key))); } finally { for (const [key] of fresh) keeping.delete(key); }
  }

  async record(path, disputes) {
    if (this.plugin.engine) return this.plugin.engine.heldConflicts.open(path, disputes);
    for (const other of new Set(disputes.map(dispute => dispute.other))) await this.app.fileManager?.storeTextFileBackup?.(path, other);
    return disputes.map(() => "");
  }

  async close(file, path, keys) {
    const ids = [...(this.disputes.get(file)?.kept || [])].filter(([, id]) => id);
    this.disputes.delete(file);
    if (!ids.length) return;
    try { await this.plugin.engine?.heldConflicts.close(path, ids.map(([, id]) => id), new Set(ids.filter(([key]) => keys.has(key)).map(([, id]) => id))); }
    catch (error) { this.plugin.log?.warn?.("sync.dispute-open", { path, error: String(error?.name || "Error") }); }
  }

  async meetAll() {
    const saved = [], failed = [], files = new Set(this.open().map(view => view.file));
    for (const file of files) {
      try { if ((await this.meet(file)).answer !== "clean") saved.push(file.path); } catch { failed.push(file.path); }
    }
    for (const [file, { kept, keeping }] of [...this.disputes]) if (!files.has(file) && !keeping.size) await this.close(file, file.path, this.stuck.has(file) ? new Set(kept.keys()) : new Set());
    return { saved, failed };
  }

  expect(moves) {
    this.leaving.clear(); this.left.clear(); this.gone = [];
    for (const view of this.open()) if (moves.has(view.file.path)) this.leaving.set(view.file, moves.get(view.file.path));
  }

  noteDeletion(file) {
    if (!this.leaving.has(file)) return;
    const view = this.open().find(pane => pane.file === file && typed(pane));
    if (view) this.left.set(file, stateOf(view));
  }

  async settle() {
    for (const file of [...this.leaving.keys()]) {
      const state = this.left.get(file);
      try { await this.meet(file, { left: () => (state ? [state] : []) }); } catch { this.gone.push({ path: file.path, failed: true }); }
    }
    const { gone } = this;
    this.leaving.clear(); this.left.clear(); this.gone = [];
    return gone;
  }

  async rescue(file, { view = null, left = () => [] }) {
    const panes = [...new Set([view, ...panesOf(this.app, file)])].filter(pane => showing(pane, file)), to = this.leaving.get(file);
    const states = () => [...panes.filter(pane => showing(pane, file)).map(stateOf), ...(showing(view, file) ? [] : left())].filter(state => !same(state.base, state.text));
    if (!states().length || (file.deleted && to === undefined)) return { answer: "clean" };
    const target = to ? await this.fileAt(to) : null;
    if (!target) return this.bringBack(file, states()[0], { view, left });
    const { path } = file;
    let texts = [];
    do {
      await this.meet(target, { left: () => { texts = panes.map(pane => plain(pane.getViewData())); return states(); } });
      panes.forEach((pane, i) => { if (showing(pane, file)) takenIn(pane, texts[i]); });
    } while (panes.some(pane => showing(pane, file) && typed(pane)));
    this.left.delete(file);
    this.gone.push({ path, to });
    for (const { leaf } of panes) this.follow(leaf, file, target);
    return { answer: "saved" };
  }

  follow(leaf, file, target) {
    void Promise.resolve().then(() => (leaf?.view?.file === file ? leaf.openFile(target, { active: false }) : null)).catch(error => this.plugin.log?.warn?.("sync.tab-left-behind", { path: target.path, error: String(error?.name || "Error") }));
  }

  async fileAt(path) {
    const { vault } = this.app, find = () => { const found = vault.getAbstractFileByPath(path); return found && !found.children ? found : null; };
    if (!find()) await vault.adapter.queue?.(() => vault.adapter.reconcileInternalFile?.(path));
    return find();
  }

  async bringBack(file, { text }, how) {
    const { vault } = this.app, { path } = file, folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    if (folder) await vault.adapter.mkdir(folder);
    await vault.create(path, inStyle(plain(text), this.styles.get(file) || NO_STYLE));
    if (this.leaving.has(file)) this.gone.push({ path });
    await this.meet(file, how);
    this.left.delete(file);
    return { answer: "saved" };
  }
}

module.exports = { OpenNotes };
