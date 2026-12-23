"use strict";

const { registerCapabilities } = require("../../orbit-core/runtime/capabilities");
const { isCanvas, plainIn } = require("../../orbit-core/storage/note-text");
const { meet, inFile, inStyle, showing, openPanes, panesOf, takenIn } = require("../../orbit-core/storage/open-editor");
const { isComposing } = require("../../orbit-core/storage/pane-text");
const { PaneTalk, isCard, isUnsaved, textOf } = require("./pane-talk");

const joinTyping = (...args) => require("./note-merge").joinTyping(...args);
const pathKey = path => require("./git").pathKey(path);
const NO_STYLE = { bom: false, crlf: false }, OTHER_STYLE = { bom: true, crlf: false };
const PANE_METHODS = [["loadFileInternal", "writeData", "setData"], ["onInternalDataChange", "onDelete", "save"]];
const isTyped = ({ base, text }) => base !== text;
const quietly = work => work.then(() => {}, () => {});

function greet(creators, kind, welcome) {
  const native = creators?.[kind];
  if (typeof native !== "function") return () => {};
  const create = creators[kind] = function (...args) { const made = native.apply(this, args); welcome(made); return made; };
  return () => { if (creators[kind] === create) creators[kind] = native; };
}

class OpenNotes {
  constructor(plugin) {
    Object.assign(this, {
      plugin, talk: new PaneTalk(), embeds: new Set(), saving: new Set(), unsaved: new Set(), opening: new Map(), guarded: new Map(), styles: new WeakMap(),
      turns: new Map(), onRecord: new Map(), writing: new Set(), stuck: new Map(), leaving: new Map(), left: new Map(), following: new Map(), gone: [],
    });
  }
  get app() { return this.plugin.app; }
  open() { return openPanes(this.app); }
  cardsOf(file) { return [...this.embeds].filter(card => card.file === file && typeof card.lastSavedData === "string"); }
  hearing(file) { return [...new Set([...panesOf(this.app, file), ...this.cardsOf(file)])]; }
  closing(file) { const hearing = this.hearing(file); return [...new Set([...this.saving, ...this.unsaved])].filter(view => view.file === file && typeof view.lastSavedData === "string" && !hearing.includes(view)); }
  cannotHear(file) { return [...this.cardsOf(file).filter(card => card.subpath), ...this.closing(file)]; }
  othersOf(view) { return [...this.hearing(view.file), ...this.closing(view.file)].filter(other => other !== view); }
  statesOf(file) {
    if (isCanvas(file.path)) panesOf(this.app, file).forEach(require("./canvas-view").takeInWriting);
    const left = this.left.get(file) || [], live = [...this.hearing(file), ...this.closing(file)].map(view => this.talk.stateOf(view));
    return [...live, ...left.filter(({ view }) => !live.some(state => state.view === view))];
  }
  composing() { return [...new Set(this.open().filter(isComposing).map(view => view.file.path))]; }
  files() { return new Set([...[...this.open(), ...this.saving, ...this.unsaved, ...this.embeds].map(view => view.file), ...this.opening.values()].filter(Boolean)); }
  paths() { return [...new Set([...this.files()].map(file => file.path))]; }
  isHalfWritten(path) { return [...this.writing, ...this.stuck.keys()].some(file => file.path === path); }
  isGone(file) { return file.deleted && !this.leaving.has(file); }

  guard(View) {
    const { vault, workspace, embedRegistry, viewRegistry } = this.app, guardPane = view => this.wrap(Object.getPrototypeOf(view), ...PANE_METHODS);
    const canvases = () => (workspace?.getLeavesOfType?.("canvas") || []).map(leaf => leaf.view).filter(Boolean), guardCanvases = () => canvases().forEach(guardPane);
    this.wrap(View?.prototype, ...PANE_METHODS);
    const back = [greet(embedRegistry?.embedByExtension, "md", embed => this.welcome(embed)), greet(viewRegistry?.viewByType, "canvas", guardPane)];
    for (const view of canvases()) for (const node of view.canvas?.nodes?.values?.() || []) this.welcome(node.child);
    guardCanvases();
    for (const view of this.open()) this.takeStock(view);
    const watch = vault?.on?.("delete", file => this.noteDeletion(file)), look = workspace?.on?.("layout-change", guardCanvases), release = registerCapabilities(this.app, {
      providerId: "orbit-sync",
      capabilities: {
        openNotes: {
          save: file => (this.statesOf(file).length || this.stuck.has(file) ? this.meet(file) : Promise.resolve({ answer: "clean" })),
          rewrite: (file, edit) => this.rewrite(file, edit),
        },
      },
    });
    return () => {
      release();
      for (const restore of [...back, ...this.guarded.values()]) restore();
      this.guarded.clear();
      if (watch) vault.offref(watch);
      if (look) workspace.offref(look);
    };
  }

  wrap(proto, needed, extra = []) {
    if (!proto || this.guarded.has(proto)) return;
    const missing = needed.filter(name => typeof proto[name] !== "function");
    if (missing.length) {
      if (typeof proto.save === "function") this.plugin.log?.warn?.("sync.note-guard-missing", { methods: missing });
      return;
    }
    const notes = this, back = [...needed, ...extra.filter(name => typeof proto[name] === "function")].map(name => {
      const own = Object.hasOwn(proto, name), native = proto[name];
      const guarded = function (...args) { return notes.plugin.active ? notes[name](this, native, args) : native.apply(this, args); };
      proto[name] = guarded;
      return () => { if (proto[name] === guarded) { if (own) proto[name] = native; else delete proto[name]; } };
    });
    this.guarded.set(proto, () => back.forEach(restore => restore()));
  }

  welcome(embed) {
    if (typeof embed?.writeData !== "function") return;
    this.wrap(Object.getPrototypeOf(embed), ["writeData"], ["save", "loadContents", "onFileChanged"]);
    this.embeds.add(embed);
    embed.register?.(() => this.embeds.delete(embed));
  }

  takeStock(view) {
    const { talk } = this, at = talk.stateOf(view);
    if (view.dirty || view.saving || isCanvas(view.file.path) || !isTyped(at)) return;
    const author = panesOf(this.app, view.file).find(other => other !== view && other.dirty && textOf(other) === at.text);
    view.lastSavedData = author ? author.lastSavedData : view.getViewData();
  }

  save(view, native, args) {
    if (isCard(view)) return this.talk.speak(view, this.cannotHear(view.file), () => native.apply(view, args));
    const { file } = view, fileMayDiffer = () => this.isHalfWritten(file.path) || this.othersOf(view).some(isUnsaved);
    if (file && view.lastSavedData === view.getViewData() && fileMayDiffer()) this.talk.savedAs(view, inStyle(view.lastSavedData, OTHER_STYLE));
    return native.apply(view, args);
  }

  loadContents(card, native, args) {
    const [text, ...rest] = args, load = next => { native.call(card, next, ...rest); return true; };
    if (this.talk.speaker) { this.talk.hear(card, text, load); return; }
    load(text);
    card.data = text;
    this.talk.opened(card, this.othersOf(card));
  }

  onFileChanged(card, native, args) { return isUnsaved(card) || this.isHalfWritten(args[0]?.path) ? undefined : native.apply(card, args); }

  onInternalDataChange(view, native) {
    if (!showing(view, view.file)) return undefined;
    view.data = this.talk.knownOf(view).told;
    return this.talk.speak(view, this.cannotHear(view.file), () => native.call(view));
  }

  setData(view, native, [text, clear]) {
    if (!clear && showing(view, view.file)) { this.talk.hear(view, text); return; }
    try { native.call(view, text, clear); } catch (error) { view.lastSavedData = null; throw error; }
    if (!showing(view, view.file)) return;
    if (isCanvas(view.file.path)) view.lastSavedData = view.getViewData();
    this.talk.opened(view, this.othersOf(view));
  }

  writeData(view, native, [file, text, before]) {
    view.lastSavedData = before;
    if (showing(view, file)) view.dirty = true;
    this.saving.add(view);
    const modify = async () => {
      try { do await this.meet(file); while (!this.isGone(file) && view.leaf?.working && showing(view, file) && isUnsaved(view)); }
      catch (error) { view.dirty = true; this.unsaved.add(view); this.plugin.engine?.markDirty?.(); throw error; }
      finally { this.saving.delete(view); }
    };
    const vault = Object.create(this.app.vault, { modify: { value: modify } });
    return native.call(Object.create(view, { app: { value: Object.create(this.app, { vault: { value: vault } }) } }), file, text, before);
  }

  async loadFileInternal(view, native, [file, clear]) {
    if (!clear) { if (view.file === file && !this.stuck.has(file)) await quietly(this.meet(file)); return; }
    if (this.following.get(view) === file && showing(view, file)) {
      view.loadFrontmatter?.(view.getViewData());
      await quietly(this.meet(file));
      return;
    }
    view.lastSavedData = null;
    this.opening.set(view, file);
    try {
      if (this.stuck.has(file)) await quietly(this.meet(file));
      await native.call(view, file, clear);
    } finally { this.opening.delete(view); }
    if (showing(view, file) && this.othersOf(view).length) await quietly(this.meet(file));
  }

  inTurn(file, work) {
    const turn = (this.turns.get(file) || Promise.resolve()).then(work), over = quietly(turn).then(() => { if (this.turns.get(file) === over) this.turns.delete(file); });
    this.turns.set(file, over);
    return turn;
  }

  meet(file, guests) { return this.inTurn(file, () => this.meetNow(file, guests)); }
  rewrite(file, edit) { return this.inTurn(file, () => this.meetNow(file, undefined, edit)); }

  async meetNow(file, guests = () => [], edit = null) {
    const onRecord = this.onRecord.get(file) || new Map(), meeting = {};
    this.onRecord.set(file, onRecord);
    for (;;) {
      const { path } = file;
      let states = [], others = [], disputes = new Map();
      try {
        const met = await meet(this.app, file, {
          join: (raw, panes, unfinished) => {
            states = this.statesOf(file).map(state => ({ ...state, shown: panes.includes(state.view) }));
            others = guests();
            const isHeld = unfinished === undefined || [...(this.stuck.get(file) || [])].some(view => [...others, ...this.statesOf(view.file), ...[...this.left.values()].flat()].some(state => state.view === view));
            const out = joinTyping(path, isHeld ? raw : unfinished, states, others);
            disputes = out.disputes;
            const open = [...disputes].filter(([key]) => !onRecord.has(key));
            if (open.length) return { open };
            const joined = inFile(path, raw, out.text), whole = edit ? edit(joined, raw) : joined;
            for (const state of states) this.talk.counted(state, meeting);
            if (whole !== raw) this.writing.add(file);
            return { text: plainIn(path, whole), whole, kept: out.text };
          },
          show: (pane, text, base) => this.talk.show(pane, text, base, meeting),
          keep: open => this.keep(path, open, onRecord),
        });
        if (met.answer === "moved") continue;
        this.stuck.delete(file);
        this.styles.set(file, met.style);
        this.writing.delete(file);
        for (const state of states) this.filed(file, state, met.text, meeting);
        await this.close(file, onRecord, disputes);
        if (await this.hasNewName(file)) await this.rescue(file);
        return met;
      } catch (error) {
        if (error?.code === "ENOENT") {
          if (file.path !== path) continue;
          this.stuck.delete(file);
          return this.rescue(file);
        }
        if (error?.cut) {
          this.stuck.set(file, new Set([...states, ...others].map(({ view }) => view)));
          for (const key of disputes.keys()) onRecord.get(key).decided = true;
          states.forEach(state => this.talk.failed(state, meeting));
        }
        throw error;
      } finally { this.writing.delete(file); }
    }
  }

  filed(file, state, text, meeting) {
    const { view } = state;
    if (view.file !== file) return;
    if (isCard(view)) view.lastSavedData = state.text; else if (!state.shown) takenIn(view, state.text);
    this.talk.filed(state, meeting);
    if (!isCard(view) || textOf(view) !== state.text) return;
    view.dirty = false;
    if (view.subpath || !this.embeds.has(view)) return;
    if (state.text !== text) view.onFileChanged?.(file, text, this.app.metadataCache?.getFileCache?.(file));
    this.talk.level(view, meeting);
  }

  async keep(path, disputes, onRecord) {
    const ids = await this.record(path, disputes.map(([, dispute]) => dispute));
    disputes.forEach(([key], i) => onRecord.set(key, { id: ids[i], decided: false }));
  }

  async record(path, disputes) {
    const { engine } = this.plugin;
    if (engine && await engine.locate().then(() => true, () => false)) return engine.heldConflicts.open(path, disputes);
    for (const other of new Set(disputes.map(dispute => dispute.other))) await this.app.fileManager?.storeTextFileBackup?.(path, other);
    this.plugin.tellKept?.(path);
    return disputes.map(() => "");
  }

  async close(file, onRecord, disputes) {
    this.onRecord.delete(file);
    const known = [...onRecord].filter(([, { id }]) => id), lasting = known.filter(([key, { decided }]) => decided || disputes.has(key));
    if (!known.length) return;
    try { await this.plugin.engine?.heldConflicts.close(known.map(([, { id }]) => id), new Set(lasting.map(([, { id }]) => id))); }
    catch (error) { void this.plugin.logPages?.({ level: "warn", event: "sync.dispute-open", paths: [file.path], data: { error: String(error?.name || "Error") } }); }
  }

  async dropDisputes(file) { if (this.onRecord.has(file) && !this.files().has(file)) await this.close(file, this.onRecord.get(file), new Map()); }

  async meetAll() {
    const saved = [], failed = [], files = new Set([...[...this.open(), ...this.unsaved].map(view => view.file), ...this.stuck.keys()].filter(Boolean));
    for (const file of files) {
      try {
        if ((await this.meet(file)).answer !== "clean") saved.push(file.path);
        for (const view of this.unsaved) if (!view.file || view.file === file) this.unsaved.delete(view);
      } catch { failed.push(file.path); }
    }
    for (const file of [...this.onRecord.keys()].filter(known => !files.has(known))) await this.inTurn(file, () => this.dropDisputes(file));
    return { saved, failed };
  }

  expect(moves) {
    const open = this.files();
    for (const [file, states] of this.left) if (!states.some(isTyped)) this.left.delete(file);
    for (const file of this.leaving.keys()) if (!open.has(file) && !this.left.has(file)) this.leaving.delete(file);
    for (const file of open) if (moves.has(file.path)) this.leaving.set(file, moves.get(file.path));
  }

  noteDeletion(file) {
    if (!this.leaving.has(file) || this.left.has(file)) return;
    const typed = this.statesOf(file).filter(isTyped);
    if (!typed.length) return;
    this.left.set(file, typed);
    void this.meet(file).catch(() => {
      for (const { text } of this.left.get(file) || []) void this.app.fileManager?.storeTextFileBackup?.(file.path, text);
      this.plugin.engine?.markDirty?.();
    });
  }

  async settle() {
    for (const [file, to] of [...this.leaving]) {
      try {
        if ((await this.meet(file)).text === undefined || (to && pathKey(to) === pathKey(file.path))) continue;
        for (const known of [this.leaving, this.left]) known.delete(file);
      } catch { this.gone.push({ path: file.path, failed: true }); }
    }
    return this.gone.splice(0);
  }

  async onDelete(view, native, [file]) {
    if (view.file === file && this.leaving.get(file)) { try { await this.meet(file); } catch { return; } }
    if (view.file !== file || (this.following.get(view) || file) === file) await native.call(view, file);
  }

  async hasNewName(file) {
    const to = this.leaving.get(file);
    return Boolean(to) && (file.deleted || pathKey(to) === pathKey(file.path)) && Boolean(await this.fileAt(to));
  }

  async rescue(file) {
    const to = this.leaving.get(file), states = () => this.statesOf(file), target = to ? await this.fileAt(to) : null;
    if (!target) return states().some(isTyped) && !this.isGone(file) ? this.bringBack(file) : { answer: "clean" };
    const isMoved = states().some(isTyped);
    for (let used = []; states().some(isTyped); used = []) {
      await this.meet(target, () => (used = states()));
      if (!used.length) return this.bringBack(file);
      used.forEach(state => this.released(file, state));
    }
    if (isMoved) this.gone.push({ path: file.path, to });
    for (const view of panesOf(this.app, file)) {
      view.data = view.getViewData();
      void this.follow(view, file, target);
    }
    return { answer: isMoved ? "saved" : "clean" };
  }

  released(file, { view, text }) {
    if (isCard(view)) view.lastSavedData = text;
    else if (showing(view, file)) { takenIn(view, text); view.data = text; }
    if (view.file === file) this.talk.settle(view, text);
    for (const state of this.left.get(file) || []) if (state.view === view) Object.assign(state, { text, base: text, told: text, heard: text, from: [] });
  }

  async follow(view, file, target) {
    if (this.following.has(view)) return;
    this.following.set(view, target);
    try {
      await null;
      while (!this.isGone(file) && showing(view, file) && (view.saving || isUnsaved(view))) await (view.saving ? quietly(view.savePromise) : this.meet(file));
      if (showing(view, file)) await view.leaf.openFile(target, { active: false });
    } catch (error) { void this.plugin.logPages?.({ level: "warn", event: "sync.tab-left-behind", paths: [target.path], data: { error: String(error?.name || "Error") } }); }
    finally { this.following.delete(view); }
  }

  async fileAt(path) {
    const { vault } = this.app, find = () => { const found = vault.getAbstractFileByPath(path); return found && !found.children ? found : null; };
    if (!find()) await vault.adapter.queue?.(() => vault.adapter.reconcileInternalFile?.(path));
    return find();
  }

  async bringBack(file) {
    const { vault } = this.app, { path } = file, folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    if (folder) await vault.adapter.mkdir(folder);
    const states = this.statesOf(file), typed = states.find(isTyped);
    if (!typed) return { answer: "clean" };
    await vault.create(path, inStyle(joinTyping(path, typed.base, states).text, this.styles.get(file) || NO_STYLE));
    for (const state of states) this.released(file, state);
    if (this.leaving.has(file)) this.gone.push({ path, deleted: this.leaving.get(file) !== null });
    this.leaving.delete(file);
    await this.meetNow(file);
    return { answer: "saved" };
  }
}

module.exports = { OpenNotes };
