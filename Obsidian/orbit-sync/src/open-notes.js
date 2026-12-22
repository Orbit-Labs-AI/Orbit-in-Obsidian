"use strict";

const { plain, likeFile, agree } = require("../../orbit-core/storage/open-editor");
const { mergeNote, holdsChange, lacksChange } = require("./note-merge");

const MAX_SAVES = 20, CARRY_TRIES = 3;
const composing = view => { try { return view?.editor?.cm?.composing === true; } catch { return false; } };
const sourceMode = view => typeof view.getMode !== "function" || view.getMode() === "source";
const shownIn = view => (sourceMode(view) && typeof view.editor?.getValue === "function" ? view.editor.getValue() : view.getViewData());
const savedIn = view => (typeof view.lastSavedData === "string" ? view.lastSavedData : null);
const typedIn = view => savedIn(view) !== null && plain(view.getViewData()) !== plain(view.lastSavedData);

function smallestChange(a, b) {
  let s = 0, ea = a.length, eb = b.length;
  const max = Math.min(ea, eb), hi = c => c >= 0xd800 && c <= 0xdbff, lo = c => c >= 0xdc00 && c <= 0xdfff;
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  while (ea > s && eb > s && a.charCodeAt(ea - 1) === b.charCodeAt(eb - 1)) { ea--; eb--; }
  if (s > 0 && hi(a.charCodeAt(s - 1)) && (lo(a.charCodeAt(s)) || lo(b.charCodeAt(s)))) s--;
  if (ea < a.length && lo(a.charCodeAt(ea)) && ((ea > s && hi(a.charCodeAt(ea - 1))) || eb === s || hi(b.charCodeAt(eb - 1)))) { ea++; eb++; }
  return { from: s, to: ea, insert: b.slice(s, eb) };
}

function minimalChanges(a, b) {
  if (a === b) return [];
  const { diffKeys } = require("../../orbit-collab-core/diff");
  const al = a.match(/[^\n]*\n|[^\n]+/g) || [], bl = b.match(/[^\n]*\n|[^\n]+/g) || [], starts = new Array(al.length + 1);
  starts[0] = 0;
  for (let i = 0; i < al.length; i++) starts[i + 1] = starts[i] + al[i].length;
  const changes = diffKeys(al, bl).map(h => {
    const f = starts[h.a0], sm = smallestChange(a.slice(f, starts[h.a1]), bl.slice(h.b0, h.b1).join(""));
    return { from: f + sm.from, to: f + sm.to, insert: sm.insert };
  });
  return changes.length ? changes : [smallestChange(a, b)];
}

function hostTransaction(cm) {
  if (cm?.Transaction) return cm.Transaction;
  try { const tr = cm?.state?.update?.({}); if (tr?.constructor?.addToHistory?.of) return tr.constructor; } catch {}
  try { return require("@codemirror/state").Transaction || null; } catch { return null; }
}

function changeEditor(view, text, userEvent) {
  const editor = view.editor, cm = editor?.cm, current = editor.getValue();
  if (current === text) return;
  const changes = minimalChanges(current, text);
  if (typeof cm?.dispatch !== "function") {
    for (const c of changes.reverse()) editor.replaceRange(c.insert, editor.offsetToPos(c.from), editor.offsetToPos(c.to));
    return;
  }
  const Tr = hostTransaction(cm);
  cm.dispatch({
    changes: changes.length === 1 ? changes[0] : changes, filter: false, userEvent,
    ...(Tr?.addToHistory?.of ? { annotations: [Tr.addToHistory.of(false)] } : {}),
  });
}

function join(path, base, ours, theirs) {
  const whole = { kind: "text", line: 0, from: 0, to: ours.length, quote: "", prefix: "", suffix: "", base, ours, theirs };
  return mergeNote(path, base, ours, theirs) || { text: ours, conflicts: [whole] };
}

function showText(view, text, reload) {
  const taken = () => plain(shownIn(view)) === plain(text);
  if (sourceMode(view)) {
    try { changeEditor(view, plain(text), reload ? "set" : "orbit-sync.merge"); } catch {}
    if (taken() && !reload) return true;
  }
  view.data = text;
  try { view.setViewData(text, false); } catch {}
  if (taken()) return true;
  view.data = view.getViewData();
  return false;
}

function shareTyping(panes, saving = null) {
  for (const view of panes) if (view !== saving && view.data !== view.getViewData()) view.onInternalDataChange?.();
  if (saving) { saving.data = null; saving.onInternalDataChange?.(); }
}

function showInPanes([front, ...others], raw, known) {
  const text = plain(raw), show = (view, reload) => plain(shownIn(view)) === text || showText(view, sourceMode(view) ? text : raw.replace(/^\uFEFF/, ""), reload);
  if (!show(front, known)) return [];
  const level = [front, ...others.filter(view => show(view, true))];
  front.onInternalDataChange?.();
  return level;
}

async function writeThrough(app, view, { text, from = null, disk = null, panes = [view] }) {
  const { file } = view;
  let answer = "changed", back = null;
  try {
    await app.vault.process(file, raw => {
      if (view.file !== file || panes.some(composing) || (disk !== null && plain(raw) !== disk)) return raw;
      shareTyping(panes);
      if (from !== null && panes.some(pane => plain(pane.getViewData()) !== from)) return raw;
      const known = plain(raw) === text, next = known ? raw : likeFile(text, raw), level = showInPanes([view, ...panes.filter(pane => pane !== view)], next, known);
      if (!level.length) return raw;
      back = () => { for (const pane of level) Object.assign(agree(pane, raw), { dirty: true }); };
      for (const pane of level) agree(pane, next);
      answer = true;
      return next;
    });
  } catch (error) {
    back?.();
    throw error;
  }
  return answer;
}

class OpenNotes {
  constructor(plugin) { Object.assign(this, { plugin, session: null, behind: new WeakSet() }); }
  get app() { return this.plugin.app; }

  async loadFileInternal(view, native, [file, clear]) {
    if (!clear && view.file === file && view.dirty && typedIn(view)) return view.save().catch(() => {});
    if (clear) for (const pane of this.panesOn(file)) if (pane !== view && pane.dirty) await pane.save().catch(() => {});
    return native.call(view, file, clear);
  }

  writeData(view, native, [file, text, before]) {
    Object.assign(view, { lastSavedData: before, dirty: true });
    shareTyping(this.panesOn(file), view);
    const vault = Object.create(this.app.vault, { modify: { value: () => this.meet(view, file, text, before) } });
    return native.call(Object.create(view, { app: { value: Object.create(this.app, { vault: { value: vault } }) } }), file, text, before);
  }

  panesOn(file) { return this.plugin.markdownViews().filter(view => view.file === file && savedIn(view) !== null); }

  baseOf(view, disk) {
    const text = plain(view.getViewData());
    let saved = plain(view.lastSavedData);
    for (const pane of this.panesOn(view.file)) {
      const base = plain(pane.lastSavedData);
      if (base !== saved && plain(pane.getViewData()) === text && lacksChange(text, base, saved)) saved = base;
    }
    const start = this.session?.startOf(view) ?? saved;
    return start === saved || saved === disk || holdsChange(view.file.path, disk, start, saved) ? saved : start;
  }

  async meet(view, file = view.file, text = view.getViewData(), before = view.lastSavedData) {
    let back = null, met = null;
    try {
      await this.app.vault.process(file, raw => {
        const here = view.file === file, disk = plain(raw), panes = here ? this.panesOn(file) : [];
        shareTyping(panes);
        const mine = plain(here ? view.getViewData() : text), saved = here ? this.baseOf(view, disk) : plain(before), moved = saved !== disk && mine !== disk;
        const out = moved ? join(file.path, saved, mine, disk) : { text: mine, conflicts: [] }, next = out.text === disk ? raw : likeFile(out.text, raw);
        if (moved && next !== raw) met = { conflicts: out.conflicts, other: disk };
        if (!here) return next;
        const same = [view, ...panes.filter(pane => pane !== view && !composing(pane) && plain(pane.getViewData()) === mine)];
        const level = out.text === mine ? same : composing(view) ? [] : showInPanes(same, next, false), kept = view.lastSavedData;
        if (level.length) {
          back = () => { for (const pane of level) Object.assign(agree(pane, raw), { dirty: pane === view }); };
          for (const pane of level) agree(pane, next);
          if (saved !== disk) for (const pane of level) this.session?.took(pane);
          this.behind.delete(view);
        } else {
          back = () => Object.assign(agree(view, kept), { dirty: true });
          agree(view, view.getViewData());
          this.behind.add(view);
        }
        return next;
      });
    } catch (error) {
      if (error?.code === "ENOENT") return this.fileGone(view, file, text);
      back?.();
      throw error;
    }
    if (met) this.met(file.path, met);
  }

  async fileGone(view, file, text) {
    const here = view.file === file, mine = here ? view.getViewData() : text;
    if (file.deleted || this.session?.keep(file.path, mine)) return;
    await this.app.vault.modify(file, mine);
    if (here && view.getViewData() === mine) agree(view, mine);
  }

  met(path, { conflicts, other }) {
    const { engine } = this.plugin;
    if (engine) void engine.noteEditorMerge?.(path, conflicts, other)?.catch(() => {});
    else if (conflicts.length) void this.app.fileManager?.storeTextFileBackup?.(path, other);
  }

  async saveAll() {
    this.session?.close();
    for (const view of this.plugin.markdownViews()) {
      if (savedIn(view) === null || !(view.dirty || view.saving || this.behind.has(view))) continue;
      if (view.saving) await Promise.resolve(view.savePromise).catch(() => {});
      try { await this.meet(view); } catch {}
    }
  }

  async open(list) {
    this.session?.close();
    if (!this.plugin.markdownViews().length) return null;
    const changing = new Set(await list()), open = new Map(), state = new Map(), saves = new Map(), wrapped = [];
    for (const view of this.plugin.markdownViews()) {
      const p = view.file.path;
      if (savedIn(view) === null || !changing.has(p)) continue;
      open.set(p, [...(open.get(p) || []), view]);
      state.set(view, { file: view.file, base: view.lastSavedData, seen: view.lastSavedData, at: 0 });
      saves.set(p, []);
    }
    if (!open.size) return null;
    let closed = false;
    const bound = view => view.file === state.get(view).file, live = view => bound(view) && Boolean(view.editor) && view.containerEl?.isConnected;
    const panesOf = p => {
      const panes = (open.get(p) || []).filter(live), front = this.app.workspace?.activeLeaf?.view;
      return panes.includes(front) ? [front, ...panes.filter(view => view !== front)] : panes;
    };
    for (const [view, e] of state) {
      const orig = view.setViewData;
      if (typeof orig !== "function") continue;
      const own = Object.hasOwn(view, "setViewData"), wrapper = function (...args) {
        const saved = savedIn(view);
        if (closed || !bound(view) || saved === null || saved === e.seen || plain(saved) === plain(shownIn(view))) return orig.apply(this, args);
        const known = { base: e.base, seen: e.seen, at: e.at };
        Object.assign(e, { base: saved, seen: saved, at: saves.get(e.file.path)?.length || 0 });
        if (args[1] === true || !sourceMode(view) || !view.editor?.cm) return orig.apply(this, args);
        if (showText(view, args[0], true)) return;
        Object.assign(e, known);
        view.lastSavedData = e.seen;
      };
      try { view.setViewData = wrapper; wrapped.push({ view, own, orig, wrapper }); } catch {}
    }
    const noteSave = file => {
      const texts = saves.get(file?.path);
      for (const view of texts ? open.get(file.path) : []) {
        const e = state.get(view), saved = savedIn(view);
        if (!bound(view) || saved === null || saved === e.seen) continue;
        e.seen = saved;
        if (texts.at(-1) !== saved && texts.length < MAX_SAVES) texts.push(saved);
      }
    };
    const noteDeletion = file => {
      if (file?.deleted) for (const view of open.get(file.path) || []) if (bound(view) && typedIn(view)) saves.get(file.path).push(view.getViewData());
    };
    const { vault } = this.app, refs = [vault.on("modify", noteSave), vault.on("delete", noteDeletion)];
    const session = {
      paths: [...open.keys()],
      startOf: view => (!closed && state.has(view) && bound(view) ? plain(state.get(view).base) : null),
      took: view => { const e = state.get(view); if (e && bound(view)) Object.assign(e, { base: view.lastSavedData, seen: view.lastSavedData }); },
      keep: (p, text) => !closed && Boolean(saves.get(p)?.push(text)),
      composing: () => [...open].filter(([, views]) => views.some(view => live(view) && composing(view))).map(([p]) => p),
      read: async (p, disk = null) => {
        const [view] = panesOf(p), texts = saves.get(p) || [];
        if (!view) return { text: null, seen: [...texts] };
        const e = state.get(view), saved = savedIn(view), text = view.getViewData();
        if (saved !== null && saved !== e.seen && !texts.includes(saved)) return { text, seen: [...texts], base: saved };
        return { text, seen: texts.slice(0, e.at), base: disk === null ? e.base : this.baseOf(view, disk) };
      },
      write: async (p, text, from = null, disk = null) => {
        const [front] = panesOf(p);
        if (front) return writeThrough(this.app, front, { text, from, disk, panes: this.panesOn(front.file) });
        const file = vault.getAbstractFileByPath(p);
        if (!file || file.children) return false;
        let answer = true;
        await vault.process(file, raw => {
          answer = disk === null || plain(raw) === disk ? true : "changed";
          return answer === true ? likeFile(text, raw) : raw;
        });
        return answer;
      },
      redirect: async (fromPath, toPath, text, from = null) => {
        const target = vault.getAbstractFileByPath(toPath);
        if (!target || target.children) return false;
        let moved = false;
        for (const view of open.get(fromPath) || []) {
          let leaf = null;
          try { this.app.workspace.iterateAllLeaves(i => { if (i?.view === view) leaf = i; }); } catch {}
          if (!live(view) || typeof leaf?.openFile !== "function" || !await this.carry(view, target, from ?? plain(view.getViewData()))) continue;
          await leaf.openFile(target, { active: false });
          moved = leaf.view?.file === target || moved;
        }
        return moved;
      },
      close: () => {
        if (closed) return;
        closed = true;
        if (this.session === session) this.session = null;
        for (const ref of refs) vault.offref(ref);
        for (const { view, own, orig, wrapper } of wrapped) {
          if (view.setViewData !== wrapper) continue;
          if (own) view.setViewData = orig; else delete view.setViewData;
        }
      },
    };
    return (this.session = session);
  }

  async carry(view, target, carried) {
    const { file } = view;
    for (let i = 0; i < CARRY_TRIES && view.file === file; i++) {
      const typed = plain(view.getViewData());
      if (typed === carried) { agree(view, view.getViewData()); return true; }
      await this.app.vault.process(target, raw => likeFile(join(target.path, carried, typed, plain(raw)).text, raw));
      carried = typed;
    }
    return false;
  }
}

module.exports = { OpenNotes, writeThrough };
