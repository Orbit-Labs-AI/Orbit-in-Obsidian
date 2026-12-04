"use strict";

const { hiddenIn, edition } = require("./edition");

const anchorMod = () => require("../collab/comment-anchor");
const rangesMod = () => require("./comment-ranges");
const marginMod = () => require("./margin");
const personColor = owner => require("../collab/person-style").personColor(owner);
const safe = (fn, fb = null) => { try { return fn(); } catch { return fb; } };

const CONTEXT = 16, MIN_CONTEXT = 4, MIN_QUOTE_WEIGHT = 8;
const USER_EVENTS = ["input", "delete", "undo", "redo", "move", "paste", "drop"];
const MARK_SEL = ".orbit-comment-underline, .orbit-comment-point, .orbit-comment-structure-line";

const isLiveEditorView = view => safe(() => { const f = require("../ui/live-editor").getLiveEditorFacet(); return Boolean(f && typeof view?.state?.facet === "function" && view.state.facet(f)); }, false)
  || Boolean(view?.dom?.closest?.(".orbit-live-editor"));
const keptBefore = (exp, act) => { const a = anchorMod(), k = a.commonSuffix(exp, act); return k ? a.weightedLength(exp.slice(exp.length - k)) : 0; };
const keptAfter = (exp, act) => { const a = anchorMod(), k = a.commonPrefix(exp, act); return k ? a.weightedLength(exp.slice(0, k)) : 0; };
const ownerTitle = owners => { const team = !edition() || edition()?.edition === "team"; return owners.filter(Boolean).map(o => (team ? `@${o}` : o)).join(", "); };
const cutContext = (before, from, to) => {
  const quote = before?.sliceString(from, to);
  if (!quote) return {};
  const cutPrefix = before.sliceString(Math.max(0, from - CONTEXT), from), cutSuffix = before.sliceString(to, Math.min(before.length, to + CONTEXT));
  return { quote, ...(cutPrefix ? { cutPrefix } : {}), ...(cutSuffix ? { cutSuffix } : {}) };
};
const localEdit = trs => (trs || []).some(tr => typeof tr.isUserEvent === "function" && USER_EVENTS.some(ev => tr.isUserEvent(ev)));

function findMovedHit(all, exclude, moving, range, after) {
  const weighted = anchorMod().weightedLength(moving);
  if (weighted < MIN_QUOTE_WEIGHT && !range.cutPrefix && !range.cutSuffix) {
    for (const c of all) if (c !== exclude && c.toB > c.fromB && after.sliceString(c.fromB, c.toB) === moving) return { from: c.fromB, to: c.toB };
    return null;
  }
  const hasCtx = Boolean(range.cutPrefix || range.cutSuffix), hits = [];
  for (const c of all) {
    if (c === exclude || c.toB <= c.fromB) continue;
    const text = after.sliceString(c.fromB, c.toB);
    for (let at = text.indexOf(moving); at !== -1 && hits.length < 50; at = text.indexOf(moving, at + 1)) {
      const abs = c.fromB + at;
      let score = 0;
      if (range.cutPrefix) score += keptBefore(range.cutPrefix, after.sliceString(Math.max(0, abs - CONTEXT), abs));
      if (range.cutSuffix) score += keptAfter(range.cutSuffix, after.sliceString(abs + moving.length, Math.min(after.length, abs + moving.length + CONTEXT)));
      hits.push({ from: abs, to: abs + moving.length, score, exactPaste: text === moving });
    }
  }
  if (!hits.length) return null;
  if (hits.length === 1 && (weighted >= MIN_QUOTE_WEIGHT || hits[0].score >= MIN_CONTEXT || hits[0].exactPaste)) return hits[0];
  if (hasCtx) {
    hits.sort((a, b) => b.score - a.score);
    if (hits[0].score >= MIN_CONTEXT && (hits.length === 1 || hits[0].score > hits[1].score)) return hits[0];
  }
  return null;
}

function mapRange(range, changes, before = null, after = null, local = true) {
  const point = range.from === range.to, all = [];
  let whole = null, atEnd = true;
  changes.iterChanges((fromA, toA, fromB, toB) => {
    const c = { fromA, toA, fromB, toB };
    all.push(c);
    if (!whole && (point ? fromA <= range.from && range.from <= toA : fromA <= range.from && toA >= range.to && toA > fromA)) whole = c;
    if (toA !== range.to || fromA < range.from) atEnd = false;
  });
  const keepProps = r => ({ quote: r.quote, ...(r.cutPrefix ? { cutPrefix: r.cutPrefix } : {}), ...(r.cutSuffix ? { cutSuffix: r.cutSuffix } : {}) });
  if (whole) {
    const len = range.to - range.from, ins = whole.toB - whole.fromB, insText = after && ins ? after.sliceString(whole.fromB, whole.toB) : "";
    const rawSlice = !point && before ? before.sliceString(range.from, range.to) : "";
    const moving = point ? range.quote || "" : anchorMod().weightedLength(rawSlice) >= MIN_QUOTE_WEIGHT ? rawSlice : "";
    if (moving && after && !(insText && !point && insText.includes(moving))) {
      const cands = [whole, ...all.filter(x => x !== whole)];
      for (const c of cands) {
        const text = c.toB > c.fromB ? (c === whole ? insText : after.sliceString(c.fromB, c.toB)) : "", at = text.indexOf(moving);
        if (at !== -1 && text.indexOf(moving, at + 1) === -1) return { from: c.fromB + at, to: c.fromB + at + moving.length, mapped: local, grow: false };
      }
      if (range.cutPrefix || range.cutSuffix) { const h = findMovedHit(cands, null, moving, range, after); if (h) return { from: h.from, to: h.to, mapped: local, grow: false }; }
    }
    if (whole.toA - whole.fromA <= len + 64 && ins <= 4 * len + 400) {
      const ctx = !ins ? (point && range.quote ? keepProps(range) : cutContext(before, range.from, range.to)) : {};
      return { from: whole.fromB, to: whole.toB, mapped: local, grow: ins > 0 && local, ...ctx };
    }
    const quote = len && before && after ? before.sliceString(range.from, range.to) : "";
    if (quote && insText) {
      const ob = before.sliceString(Math.max(0, range.from - CONTEXT), range.from), oa = before.sliceString(range.to, Math.min(before.length, range.to + CONTEXT));
      const exp = range.from - whole.fromA, hits = [];
      for (let at = insText.indexOf(quote); at !== -1 && hits.length < 50; at = insText.indexOf(quote, at + 1)) {
        const abs = whole.fromB + at;
        if (keptBefore(ob, after.sliceString(Math.max(0, abs - CONTEXT), abs)) + keptAfter(oa, after.sliceString(abs + quote.length, Math.min(after.length, abs + quote.length + CONTEXT))) >= MIN_CONTEXT) hits.push(at);
      }
      if (hits.length) {
        const at = hits.reduce((b, h) => (Math.abs(h - exp) < Math.abs(b - exp) ? h : b));
        return { from: whole.fromB + at, to: whole.fromB + at + quote.length, mapped: false, grow: false };
      }
    }
    const size = after ? after.length : Infinity;
    return { from: Math.min(range.from, size), to: Math.min(range.to, size), mapped: false, loose: true, ...(!ins && local ? cutContext(before, range.from, range.to) : {}) };
  }
  if (local && (point || range.loose) && range.quote && after) {
    const pasted = findMovedHit(all, null, range.quote, range, after);
    if (pasted) return { from: pasted.from, to: pasted.to, mapped: true, grow: false };
  }
  const grow = Boolean(range.grow) && atEnd, from = changes.mapPos(range.from, 1), to = changes.mapPos(range.to, grow ? 1 : -1);
  return { from, to: Math.max(from, to), mapped: local && !range.loose, grow, loose: Boolean(range.loose), ...(range.quote && (Math.max(from, to) === from || range.loose) ? keepProps(range) : {}) };
}

function decorationsFollow(prev, next, changes) {
  if (!prev || !next || prev.size !== next.size || typeof changes?.iterChanges !== "function" || typeof changes.mapPos !== "function") return false;
  const edited = [];
  changes.iterChanges((a, b) => edited.push(a, b));
  const touched = pos => { for (let i = 0; i < edited.length; i += 2) if (edited[i] <= pos && edited[i + 1] >= pos) return true; return false; };
  for (const [id, b] of prev) {
    const a = next.get(id);
    if (!a || b.loose || a.loose || touched(b.from) || (b.to !== b.from && touched(b.to))) return false;
    if (a.from !== changes.mapPos(b.from, 1) || a.to !== changes.mapPos(b.to, -1)) return false;
  }
  return true;
}

function linesMoved(startDoc, doc, pairs) {
  if (typeof startDoc?.lineAt !== "function" || typeof doc?.lineAt !== "function") return true;
  for (const [b, a] of pairs) {
    if (Number.isInteger(b) && Number.isInteger(a) && (b > startDoc.length || a > doc.length || startDoc.lineAt(b).number !== doc.lineAt(a).number)) return true;
  }
  return false;
}

function createCommentsExtension(plugin) {
  const { ViewPlugin, Decoration, WidgetType } = require("@codemirror/view"), { StateEffect } = require("@codemirror/state");
  class PointMarker extends (typeof WidgetType === "function" ? WidgetType : class {}) {
    constructor(topicId, owners, state) { super(); Object.assign(this, { topicId, owners, state }); }
    eq(o) { return o.topicId === this.topicId && o.state === this.state && o.owners.join(" ") === this.owners.join(" "); }
    toDOM(view) {
      const el = view.dom.ownerDocument.createElement("span"), ttl = ownerTitle(this.owners);
      el.className = `orbit-comment-point${this.state}`;
      el.dataset.orbitTopics = this.topicId;
      el.setAttribute("aria-hidden", "true");
      if (ttl) el.title = ttl;
      el.style.setProperty("--orbit-person-hue", String(personColor(this.owners[0] || "")));
      return el;
    }
    ignoreEvent() { return false; }
  }
  const refresh = StateEffect.define(), hover = StateEffect.define(), flash = StateEffect.define(), instances = new Set();
  plugin.refreshCommentEditors = paths => { for (const inst of instances) if (!isLiveEditorView(inst.view) && (!paths || !inst.ctx || paths.has(inst.ctx.path))) inst.send(refresh.of(null)); };
  plugin.flashCommentEditors = id => { for (const inst of instances) inst.flash(id); };
  plugin.forgetCommentRange = id => { for (const inst of instances) if (inst.anchors.delete(id)) inst.send(refresh.of(null)); };

  return ViewPlugin.fromClass(class {
    constructor(view) {
      Object.assign(this, {
        view, alive: true, decorations: Decoration.none, embedded: isLiveEditorView(view),
        anchors: new Map(), owners: new Map(), hovered: "", draftPos: null, rail: null, railSource: null,
        pendingSelectionKey: "", lastSelectionKey: "",
      });
      if (!this.embedded) { instances.add(this); this.refresh(); }
    }
    send(eff) { safe(() => this.view.dispatch({ effects: eff })); }
    unhealthy(api) { return Boolean(api?.comments && typeof api.comments.healthy === "function" && !api.comments.healthy()); }
    context() {
      if (isLiveEditorView(this.view)) return null;
      const source = plugin.app.workspace.getLeavesOfType("markdown").map(l => l.view).find(s => s.contentEl?.contains(this.view.dom));
      const path = source?.file?.path, api = plugin.provider();
      if (source && this.ctx?.source === source && this.ctx.file === source.file && this.unhealthy(api)) return this.ctx;
      if (!source?.file || typeof path !== "string" || !path.endsWith(".md") || hiddenIn(path, plugin.adapter || undefined)) return null;
      const main = source.editor?.cm ? source.editor.cm === this.view : !this.view.dom.closest?.(".markdown-embed, .hover-popover, .canvas-node");
      return { source, path, api, file: source.file, main, commentable: Boolean(rangesMod().documentOf(api?.comments, path)) };
    }
    current() { const c = this.ctx; if (c && (c.source.file !== c.file || c.file?.path !== c.path)) this.ctx = this.context(); return this.ctx; }
    validated(ctx) {
      const snap = ctx && plugin.sourceSnapshots.get(ctx.path), doc = this.view.state.doc;
      if (!snap || snap.file !== ctx.file) return null;
      if (this.proof?.doc === doc && this.proof.snapshot === snap && this.proof.text === snap.text) return this.proof.result;
      let result = null;
      if (!Number.isInteger(doc.length) || doc.length === snap.text.length || doc.length === snap.text.length + 1) {
        const text = doc.toString();
        result = snap.text === anchorMod().normalized(text) ? { snapshot: snap, shift: text.startsWith("\uFEFF") ? 1 : 0 } : null;
      }
      this.proof = { doc, snapshot: snap, text: snap.text, result };
      return result;
    }
    prove(ctx, { snapshot, shift }) {
      const next = new Map(), owners = new Map(), comments = ctx.api.comments;
      for (const a of rangesMod().documentAnchors(ctx.api, ctx.path, snapshot.hash)) {
        const id = a.topicId, held = this.anchors.get(id);
        owners.set(id, a.owners);
        const svc = a.status === "attached" ? { from: a.from + shift, to: a.to + shift, ...(a.structure ? { structure: true } : {}) } : null;
        const moved = held && held.from === held.to && svc && svc.to > svc.from;
        const keep = held?.mapped && !held.loose && !moved && held.from >= shift && !a.resolved && (typeof comments.canHint !== "function" || comments.canHint(id));
        if (a.status === "attached" && a.exact) next.set(id, svc);
        else if (keep) {
          next.set(id, held);
          if (a.status !== "pending") comments.noteMapped?.(id, { path: ctx.path, documentHash: snapshot.hash, from: held.from - shift, to: held.to - shift });
        } else if (svc) next.set(id, svc);
        else if (a.status === "pending" && held) next.set(id, held);
      }
      this.anchors = next;
      this.owners = owners;
    }
    reown(api) {
      if (!this.anchors.size) return;
      const th = rangesMod().threadOwners(api);
      for (const id of [...this.anchors.keys()]) if (!th.has(id)) this.anchors.delete(id);
      this.owners = new Map([...this.anchors.keys()].map(id => [id, th.get(id).owners]));
    }
    map(changes, before, after, local) {
      let prev = null;
      if (this.anchors.size) {
        prev = this.anchors;
        this.anchors = new Map([...this.anchors].map(([id, r]) => [id, mapRange(r, changes, before, after, local)]));
      }
      if (this.draftPos !== null) this.draftPos = changes.mapPos(this.draftPos, 1);
      return prev;
    }
    refresh() {
      if (this.embedded) return;
      const ctx = this.ctx = this.context();
      if (!ctx?.commentable) { this.anchors = new Map(); this.owners = new Map(); }
      else if (!this.unhealthy(ctx.api)) { const v = this.validated(ctx); if (v) this.prove(ctx, v); else this.reown(ctx.api); }
      this.syncRail(ctx);
      this.decorate();
      this.selection(true);
    }
    edited(changes, prev) {
      const before = this.ctx;
      if (this.current() !== before) { this.refresh(); return; }
      if (prev) {
        if (typeof this.decorations?.map === "function" && (!this.anchors.size || (!this.flashed && decorationsFollow(prev, this.anchors, changes)))) {
          this.decorations = this.anchors.size ? this.decorations.map(changes) : Decoration.none;
        } else this.decorate();
      }
      this.selection(true);
    }
    railMoved(up, prev, draftBefore) {
      if (!up.docChanged && (up.geometryChanged || up.heightChanged)) return true;
      if (!this.rail.followsText || !up.docChanged) return false;
      if (up.heightChanged) return true;
      const pairs = [[draftBefore, this.draftPos], ...[...(prev || [])].map(([id, b]) => [b.from, this.anchors.get(id)?.from])];
      return linesMoved(up.startState?.doc, up.state?.doc, pairs);
    }
    decorate() {
      const doc = this.view.state.doc, len = Number.isInteger(doc.length) ? doc.length : doc.toString().length;
      const ranges = [], boxes = [], points = [];
      for (const [id, r] of this.anchors) {
        const owners = this.owners.get(id) || [];
        if (!owners.length) continue;
        const st = `${this.hovered === id ? " is-hovered" : ""}${this.flashed === id ? " is-flash" : ""}`;
        if (r.structure) {
          if (r.to <= r.from || r.to > len) continue;
          const first = doc.lineAt(r.from).number, last = doc.lineAt(Math.max(r.from, r.to - 1)).number, ttl = ownerTitle(owners);
          for (let n = first; n <= last; n++) {
            boxes.push(Decoration.line({
              class: `orbit-comment-structure-line${n === first ? " is-first" : ""}${n === last ? " is-last" : ""}${st}`,
              attributes: { style: `--orbit-person-hue:${personColor(owners[0])}`, "data-orbit-topics": id, ...(ttl ? { title: ttl } : {}) },
            }).range(doc.line(n).from));
          }
        } else if (r.from === r.to) {
          if (!r.loose && r.from <= len) points.push(Decoration.widget({ widget: new PointMarker(id, owners, st), side: 1 }).range(r.from));
        } else for (const owner of owners) ranges.push({ id: `${id}:${owner}`, topicId: id, owner, from: r.from, to: r.to });
      }
      const { stackedRanges, underlineStyle } = rangesMod();
      const marks = stackedRanges(ranges, len).map(seg => {
        const topics = [...new Set(seg.marks.map(m => m.topicId))], ttl = ownerTitle(seg.marks.map(m => m.owner));
        const st = `${this.hovered && topics.includes(this.hovered) ? " is-hovered" : ""}${this.flashed && topics.includes(this.flashed) ? " is-flash" : ""}`;
        return Decoration.mark({
          class: `orbit-comment-underline${st}`,
          attributes: { style: underlineStyle(seg.marks), ...(ttl ? { title: ttl } : {}), "data-orbit-topics": topics.join(" ") },
        }).range(seg.from, seg.to);
      });
      const fl = this.flashed && !(this.owners.get(this.flashed) || []).length && this.anchors.get(this.flashed);
      if (fl && fl.to > fl.from && fl.to <= len) marks.push(Decoration.mark({ class: "orbit-comment-underline is-flash", attributes: { "data-orbit-topics": this.flashed } }).range(fl.from, fl.to));
      this.decorations = Decoration.set([...marks, ...points, ...boxes], true);
    }
    flash(id) {
      const r = this.anchors.get(id);
      if (!r || !this.alive) return;
      clearTimeout(this.flashTimer);
      const effs = [flash.of(id)];
      safe(() => { const { EditorView } = require("@codemirror/view"); if (typeof EditorView?.scrollIntoView === "function") effs.push(EditorView.scrollIntoView(r.from, { y: "center" })); });
      try { this.view.dispatch({ effects: effs }); } catch { return; }
      this.flashTimer = setTimeout(() => this.send(flash.of("")), 1700);
    }
    syncRail(ctx) {
      const wanted = Boolean(ctx?.main && this.view.scrollDOM && plugin.active !== false && plugin.settings?.margin !== false);
      if (this.rail && (!wanted || this.railSource !== ctx.source)) { this.hovered = ""; this.rail.destroy(); this.rail = this.railSource = null; }
      if (!wanted) return;
      if (!this.rail) { this.rail = marginMod().editorRail(plugin, this); this.railSource = ctx.source; }
      this.rail.requestSync();
    }
    provisional(id, a) {
      if (a?.kind !== "range" || !this.alive) return;
      const shift = this.view.state.doc.sliceString(0, 1) === "\uFEFF" ? 1 : 0, from = Number.isInteger(this.draftPos) ? this.draftPos : a.from + shift;
      this.anchors.set(id, { from, to: Math.min(from + a.to - a.from, this.view.state.doc.length), mapped: Number.isInteger(this.draftPos) && this.draftPos !== a.from + shift });
      this.send(refresh.of(null));
    }
    hover(id) { if (this.hovered !== id) this.send(hover.of(id)); }
    threadsAt(from, to) {
      const out = [];
      for (const [id, r] of this.anchors) {
        if ((this.owners.get(id) || []).length && (from === to ? r.from <= from && from <= r.to : r.from < to && from < r.to)) {
          out.push({ id, from: r.from, to: r.to, created: this.rail?.cards.get(id)?.created });
        }
      }
      return out;
    }
    trackCursor() { if (this.rail?.foldable || this.rail?.handedOff) { const { from, to } = this.view.state.selection.main; this.rail.cursorAt(marginMod().pickThread(this.threadsAt(from, to))); } }
    selection(force = false) {
      if (this.embedded) return;
      const ctx = this.current(), sel = this.view.state.selection, tb = plugin.toolbar(this.view.dom.ownerDocument);
      if (!ctx?.commentable || sel.ranges.length !== 1 || sel.main.empty || (!this.view.hasFocus && this.view.dom.ownerDocument.activeElement !== tb.control)) {
        this.pendingSelectionKey = this.lastSelectionKey = "";
        this.selectionToken = {};
        tb.hide(this);
        return;
      }
      const { from, to } = sel.main, doc = this.view.state.doc, file = ctx.source.file, path = ctx.path;
      const key = `${path}|${from}|${to}|${this.view.hasFocus ? 1 : 0}`;
      if (!force && this.lastDoc === doc && (this.pendingSelectionKey === key || (this.lastSelectionKey === key && tb.snapshot?.source === this && !tb.control.hidden))) return;
      this.pendingSelectionKey = key;
      this.lastDoc = doc;
      const token = this.selectionToken = {}, shift = (typeof doc.sliceString === "function" ? doc.sliceString(0, 1) : doc.toString().slice(0, 1)) === "\uFEFF" ? 1 : 0;
      if (from < shift) { this.pendingSelectionKey = this.lastSelectionKey = ""; tb.hide(this); return; }
      let measured = null, publishing = false;
      const anchor = Object.assign(() => {
        if (!this.alive || ctx.source.file !== file || file.path !== path || this.view.state.doc !== doc) return null;
        if (publishing) return measured;
        const s = this.view.coordsAtPos(from), e = this.view.coordsAtPos(to);
        return s && e ? { left: Math.min(s.left, e.left), right: Math.max(s.right, e.right, s.left + 1), top: s.top, bottom: e.bottom } : null;
      }, { ownerDocument: this.view.dom.ownerDocument });
      this.view.requestMeasure({
        key: this, read: anchor,
        write: rect => {
          if (this.pendingSelectionKey === key) this.pendingSelectionKey = "";
          if (!this.alive || this.selectionToken !== token) return;
          if (!rect) { this.lastSelectionKey = ""; tb.hide(this); return; }
          this.lastSelectionKey = key;
          measured = rect;
          publishing = true;
          try { tb.show({ source: this, path, anchor, activate: () => plugin.run(() => plugin.captureOffsets(ctx.source, doc.toString(), from - shift, to - shift, anchor, { file, path })) }); }
          finally { publishing = false; }
        },
      });
    }
    update(up) {
      if (this.embedded) return;
      plugin.structureMode?.editorUpdate?.(this.view, up);
      let ref = false, hov = false;
      for (const tr of up.transactions) for (const eff of tr.effects) {
        if (eff.is(refresh)) ref = true;
        else if (eff.is(hover) && this.hovered !== eff.value) { this.hovered = eff.value; hov = true; }
        else if (eff.is(flash) && this.flashed !== eff.value) { this.flashed = eff.value; hov = true; }
      }
      const draftBefore = this.draftPos, prev = up.docChanged ? this.map(up.changes, up.startState?.doc, up.state?.doc, localEdit(up.transactions)) : null;
      if (ref) this.refresh();
      else if (up.docChanged) this.edited(up.changes, prev);
      else {
        if (hov) this.decorate();
        if (up.selectionSet || up.focusChanged || up.geometryChanged || up.viewportChanged) this.selection(Boolean(up.geometryChanged || up.viewportChanged));
      }
      if (!ref && this.rail && this.railMoved(up, prev, draftBefore)) this.rail.place();
      if (ref || up.selectionSet || up.docChanged) this.trackCursor();
    }
    destroy() {
      this.alive = false;
      this.hovered = "";
      clearTimeout(this.flashTimer);
      instances.delete(this);
      this.rail?.destroy();
      this.rail = null;
      if (!this.embedded) plugin.toolbars.get(this.view.dom.ownerDocument)?.hide(this);
    }
  }, {
    decorations: v => v.decorations,
    eventHandlers: {
      pointerup() { if (!this.embedded) this.selection(); },
      mouseup() { if (!this.embedded) this.selection(); },
      mouseover(e) {
        if (this.embedded) return false;
        const m = e.target.closest?.(MARK_SEL);
        this.rail?.highlight(m?.getAttribute("data-orbit-topics")?.split(" ").filter(Boolean) || []);
        return false;
      },
      mouseleave() { if (!this.embedded) this.rail?.highlight([]); return false; },
      click(e) {
        if (this.embedded || !this.view.state.selection.main.empty) return false;
        const m = e.target.closest?.(MARK_SEL);
        if (!m) { this.rail?.textClick(); return false; }
        const topics = m.getAttribute("data-orbit-topics")?.split(" ").filter(Boolean) || [];
        const id = this.rail?.foldable
          ? marginMod().pickThread(topics.map(t => ({ id: t, ...this.anchors.get(t), created: this.rail.cards.get(t)?.created }))) || topics[0]
          : topics[0];
        if (id && !this.rail?.activate(id)) void plugin.run(() => plugin.showThread(id, { anchor: m }));
        return false;
      },
    },
  });
}

module.exports = { createCommentsExtension, mapRange, decorationsFollow, linesMoved };
