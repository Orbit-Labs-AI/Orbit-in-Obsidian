"use strict";
const { normalized, commonPrefix, commonSuffix } = require("../collab/comment-anchor");
const { stackedRanges, documentAnchors, threadOwners, underlineStyle, documentOf } = require("./comment-ranges");
const { personColor } = require("../collab/person-style");
const { getLiveEditorFacet } = require("../ui/live-editor");
const { editorRail, pickThread } = require("./margin");
const { hiddenIn } = require("./edition");

function isLiveEditorView(view) {
  try {
    const facet = getLiveEditorFacet();
    if (facet && typeof view?.state?.facet === "function" && view.state.facet(facet)) return true;
  } catch {}
  return Boolean(view?.dom?.closest?.(".orbit-live-editor"));
}
const SLACK = 64, GROWTH = 400, CONTEXT = 16, MIN_CONTEXT = 4, MIN_QUOTE_WEIGHT = 8;
function weightedLength(text) {
  let score = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code >= 0x2E80 && code <= 0x9FFF) || (code >= 0xF900 && code <= 0xFAFF)) score += 3;
    else if (code >= 0x3000) score += 2.5;
    else score += 1;
  }
  return score;
}
function keptBefore(expected, actual) { const kept = commonSuffix(expected, actual); return kept ? weightedLength(expected.slice(expected.length - kept)) : 0; }
function keptAfter(expected, actual) { const kept = commonPrefix(expected, actual); return kept ? weightedLength(expected.slice(0, kept)) : 0; }
function cutContext(before, from, to) {
  if (!before) return {};
  const quote = before.sliceString(from, to);
  if (!quote) return {};
  const cutPrefix = before.sliceString(Math.max(0, from - CONTEXT), from);
  const cutSuffix = before.sliceString(to, Math.min(before.length, to + CONTEXT));
  return { quote, ...(cutPrefix ? { cutPrefix } : {}), ...(cutSuffix ? { cutSuffix } : {}) };
}
const USER_EVENTS = ["input", "delete", "undo", "redo", "move", "paste", "drop"];
const localEdit = transactions => (transactions || []).some(tr => typeof tr.isUserEvent === "function" && USER_EVENTS.some(event => tr.isUserEvent(event)));
function findMovedHit(all, exclude, moving, range, after) {
  const weighted = weightedLength(moving);
  if (weighted < MIN_QUOTE_WEIGHT && !range.cutPrefix && !range.cutSuffix) {
    for (const change of all) {
      if (change === exclude || change.toB <= change.fromB) continue;
      const text = after.sliceString(change.fromB, change.toB);
      if (text === moving) return { from: change.fromB, to: change.toB };
    }
    return null;
  }
  const hasContext = Boolean(range.cutPrefix || range.cutSuffix);
  const hits = [];
  for (const change of all) {
    if (change === exclude || change.toB <= change.fromB) continue;
    const text = after.sliceString(change.fromB, change.toB);
    for (let at = text.indexOf(moving); at !== -1 && hits.length < 50; at = text.indexOf(moving, at + 1)) {
      const abs = change.fromB + at;
      let score = 0;
      if (range.cutPrefix) score += keptBefore(range.cutPrefix, after.sliceString(Math.max(0, abs - CONTEXT), abs));
      if (range.cutSuffix) score += keptAfter(range.cutSuffix, after.sliceString(abs + moving.length, Math.min(after.length, abs + moving.length + CONTEXT)));
      hits.push({ from: abs, to: abs + moving.length, score, exactPaste: text === moving });
    }
  }
  if (!hits.length) return null;
  if (hits.length === 1 && (weighted >= MIN_QUOTE_WEIGHT || hits[0].score >= MIN_CONTEXT || hits[0].exactPaste)) return hits[0];
  if (hasContext) {
    hits.sort((a, b) => b.score - a.score);
    if (hits[0].score >= MIN_CONTEXT && (hits.length === 1 || hits[0].score > hits[1].score)) return hits[0];
  }
  return null;
}
function mapRange(range, changes, before = null, after = null, local = true) {
  const point = range.from === range.to, all = [];
  let whole = null, atEnd = true;
  changes.iterChanges((fromA, toA, fromB, toB) => {
    const change = { fromA, toA, fromB, toB };
    all.push(change);
    if (!whole && (point ? fromA <= range.from && range.from <= toA : fromA <= range.from && toA >= range.to && toA > fromA)) whole = change;
    if (toA !== range.to || fromA < range.from) atEnd = false;
  });
  const mapped = local;
  if (whole) {
    const length = range.to - range.from, inserted = whole.toB - whole.fromB;
    const insertedText = after && inserted ? after.sliceString(whole.fromB, whole.toB) : "";
    const rawSlice = !point && before ? before.sliceString(range.from, range.to) : "";
    const moving = point ? range.quote || "" : weightedLength(rawSlice) >= MIN_QUOTE_WEIGHT ? rawSlice : "";
    if (moving && after && !(insertedText && !point && insertedText.includes(moving))) {
      const candidates = [whole, ...all.filter(item => item !== whole)];
      for (const change of candidates) {
        const text = change.toB > change.fromB ? (change === whole ? insertedText : after.sliceString(change.fromB, change.toB)) : "";
        const at = text.indexOf(moving);
        if (at !== -1 && text.indexOf(moving, at + 1) === -1) return { from: change.fromB + at, to: change.fromB + at + moving.length, mapped, grow: false };
      }
      if (range.cutPrefix || range.cutSuffix) {
        const hit = findMovedHit(candidates, null, moving, range, after);
        if (hit) return { from: hit.from, to: hit.to, mapped, grow: false };
      }
    }
    if (whole.toA - whole.fromA <= length + SLACK && inserted <= 4 * length + GROWTH) {
      const ctx = !inserted ? (point && range.quote ? { quote: range.quote, ...(range.cutPrefix ? { cutPrefix: range.cutPrefix } : {}), ...(range.cutSuffix ? { cutSuffix: range.cutSuffix } : {}) } : cutContext(before, range.from, range.to)) : {};
      return { from: whole.fromB, to: whole.toB, mapped, grow: inserted > 0 && local, ...ctx };
    }
    const quote = length && before && after ? before.sliceString(range.from, range.to) : "";
    if (quote && insertedText) {
      const oldBefore = before.sliceString(Math.max(0, range.from - CONTEXT), range.from), oldAfter = before.sliceString(range.to, Math.min(before.length, range.to + CONTEXT));
      const expected = range.from - whole.fromA, hits = [];
      for (let at = insertedText.indexOf(quote); at !== -1 && hits.length < 50; at = insertedText.indexOf(quote, at + 1)) {
        const absolute = whole.fromB + at;
        const kept = keptBefore(oldBefore, after.sliceString(Math.max(0, absolute - CONTEXT), absolute)) + keptAfter(oldAfter, after.sliceString(absolute + quote.length, Math.min(after.length, absolute + quote.length + CONTEXT)));
        if (kept >= MIN_CONTEXT) hits.push(at);
      }
      if (hits.length) {
        const at = hits.reduce((best, hit) => Math.abs(hit - expected) < Math.abs(best - expected) ? hit : best);
        return { from: whole.fromB + at, to: whole.fromB + at + quote.length, mapped: false, grow: false };
      }
    }
    const size = after ? after.length : Infinity;
    const cutExtra = !inserted && local ? cutContext(before, range.from, range.to) : {};
    return { from: Math.min(range.from, size), to: Math.min(range.to, size), mapped: false, loose: true, ...cutExtra };
  }
  if (local && (point || range.loose) && range.quote && after) {
    const pasted = findMovedHit(all, null, range.quote, range, after);
    if (pasted) return { from: pasted.from, to: pasted.to, mapped: true, grow: false };
  }
  const grow = Boolean(range.grow) && atEnd, from = changes.mapPos(range.from, 1), to = changes.mapPos(range.to, grow ? 1 : -1);
  const keepCut = range.quote && (Math.max(from, to) === from || range.loose) ? { quote: range.quote, ...(range.cutPrefix ? { cutPrefix: range.cutPrefix } : {}), ...(range.cutSuffix ? { cutSuffix: range.cutSuffix } : {}) } : {};
  return { from, to: Math.max(from, to), mapped: mapped && !range.loose, grow, loose: Boolean(range.loose), ...keepCut };
}
function decorationsFollow(previous, next, changes) {
  if (!previous || !next || previous.size !== next.size || typeof changes?.iterChanges !== "function" || typeof changes.mapPos !== "function") return false;
  const edited = [];
  changes.iterChanges((fromA, toA) => { edited.push(fromA, toA); });
  const touched = pos => { for (let index = 0; index < edited.length; index += 2) if (edited[index] <= pos && edited[index + 1] >= pos) return true; return false; };
  for (const [id, before] of previous) {
    const after = next.get(id);
    if (!after || before.loose || after.loose) return false;
    if (touched(before.from) || (before.to !== before.from && touched(before.to))) return false;
    if (after.from !== changes.mapPos(before.from, 1) || after.to !== changes.mapPos(before.to, -1)) return false;
  }
  return true;
}
function linesMoved(startDoc, doc, pairs) {
  if (typeof startDoc?.lineAt !== "function" || typeof doc?.lineAt !== "function") return true;
  for (const [before, after] of pairs) {
    if (!Number.isInteger(before) || !Number.isInteger(after)) continue;
    if (before > startDoc.length || after > doc.length || startDoc.lineAt(before).number !== doc.lineAt(after).number) return true;
  }
  return false;
}
function createCommentsExtension(plugin) {
  const { ViewPlugin, Decoration, WidgetType } = require("@codemirror/view");
  const { StateEffect } = require("@codemirror/state");
  class PointMarker extends (typeof WidgetType === "function" ? WidgetType : class {}) {
    constructor(topicId, owners, state) { super(); this.topicId = topicId; this.owners = owners; this.state = state; }
    eq(other) { return other.topicId === this.topicId && other.state === this.state && other.owners.join(" ") === this.owners.join(" "); }
    toDOM(view) {
      const el = view.dom.ownerDocument.createElement("span");
      el.className = `orbit-comment-point${this.state}`; el.dataset.orbitTopics = this.topicId; el.setAttribute("aria-hidden", "true");
      el.title = this.owners.map(owner => `@${owner}`).join(", ");
      el.style.setProperty("--orbit-person-hue", String(personColor(this.owners[0] || "")));
      return el;
    }
    ignoreEvent() { return false; }
  }
  const refresh = StateEffect.define(), hover = StateEffect.define(), flash = StateEffect.define();
  const instances = new Set();
  plugin.refreshCommentEditors = paths => {
    for (const instance of instances) {
      if (isLiveEditorView(instance.view) || (paths && instance.ctx && !paths.has(instance.ctx.path))) continue;
      instance.send(refresh.of(null));
    }
  };
  plugin.flashCommentEditors = topicId => { for (const instance of instances) instance.flash(topicId); };
  plugin.forgetCommentRange = topicId => { for (const instance of instances) if (instance.anchors.delete(topicId)) instance.send(refresh.of(null)); };
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view; this.alive = true; this.decorations = Decoration.none;
      this.embedded = isLiveEditorView(view);
      this.anchors = new Map(); this.owners = new Map(); this.hovered = ""; this.draftPos = null; this.rail = null; this.railSource = null;
      this.pendingSelectionKey = ""; this.lastSelectionKey = "";
      if (this.embedded) return;
      instances.add(this);
      this.refresh();
    }
    send(effect) { try { this.view.dispatch({ effects: effect }); } catch {} }
    context() {
      if (isLiveEditorView(this.view)) return null;
      const source = plugin.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).find(source => source.contentEl?.contains(this.view.dom));
      const path = source?.file?.path, api = plugin.provider();
      if (source && this.ctx?.source === source && this.ctx.file === source.file && this.unhealthy(api)) return this.ctx;
      if (!source || !source.file || typeof path !== "string" || !path.endsWith(".md") || hiddenIn(path, plugin.adapter || undefined)) return null;
      const main = source.editor?.cm ? source.editor.cm === this.view : !this.view.dom.closest?.(".markdown-embed, .hover-popover, .canvas-node");
      return { source, path, api, file: source.file, main, commentable: Boolean(documentOf(api?.comments, path)) };
    }
    unhealthy(api) { return Boolean(api?.comments) && typeof api.comments.healthy === "function" && !api.comments.healthy(); }
    current() {
      const context = this.ctx;
      if (context && (context.source.file !== context.file || context.file?.path !== context.path)) this.ctx = this.context();
      return this.ctx;
    }
    validated(context) {
      const snapshot = context && plugin.sourceSnapshots.get(context.path), doc = this.view.state.doc;
      if (!snapshot || snapshot.file !== context.file) return null;
      if (this.proof?.doc === doc && this.proof.snapshot === snapshot && this.proof.text === snapshot.text) return this.proof.result;
      let result = null;
      if (!Number.isInteger(doc.length) || doc.length === snapshot.text.length || doc.length === snapshot.text.length + 1) {
        const text = doc.toString();
        result = snapshot.text === normalized(text) ? { snapshot, shift: text.startsWith("\uFEFF") ? 1 : 0 } : null;
      }
      this.proof = { doc, snapshot, text: snapshot.text, result };
      return result;
    }
    prove(context, { snapshot, shift }) {
      const next = new Map(), owners = new Map(), comments = context.api.comments;
      for (const anchor of documentAnchors(context.api, context.path, snapshot.hash)) {
        const id = anchor.topicId, held = this.anchors.get(id);
        owners.set(id, anchor.owners);
        const service = anchor.status === "attached" ? { from: anchor.from + shift, to: anchor.to + shift, ...(anchor.structure ? { structure: true } : {}) } : null;
        const moved = held && held.from === held.to && service && service.to > service.from;
        const keep = held?.mapped && !held.loose && !moved && held.from >= shift && !anchor.resolved && (typeof comments.canHint !== "function" || comments.canHint(id));
        if (anchor.status === "attached" && anchor.exact) next.set(id, service);
        else if (keep) {
          next.set(id, held);
          if (anchor.status !== "pending") comments.noteMapped?.(id, { path: context.path, documentHash: snapshot.hash, from: held.from - shift, to: held.to - shift });
        } else if (service) next.set(id, service);
        else if (anchor.status === "pending" && held) next.set(id, held);
      }
      this.anchors = next; this.owners = owners;
    }
    reown(api) {
      if (!this.anchors.size) return;
      const threads = threadOwners(api);
      for (const id of [...this.anchors.keys()]) if (!threads.has(id)) this.anchors.delete(id);
      this.owners = new Map([...this.anchors.keys()].map(id => [id, threads.get(id).owners]));
    }
    map(changes, before, after, local) {
      let prev = null;
      if (this.anchors.size) {
        prev = this.anchors;
        const next = new Map();
        for (const [id, range] of this.anchors) next.set(id, mapRange(range, changes, before, after, local));
        this.anchors = next;
      }
      if (this.draftPos !== null) this.draftPos = changes.mapPos(this.draftPos, 1);
      return prev;
    }
    refresh() {
      if (this.embedded) return;
      const context = this.ctx = this.context();
      if (!context?.commentable) { this.anchors = new Map(); this.owners = new Map(); }
      else if (this.unhealthy(context.api)) {}
      else {
        const valid = this.validated(context);
        if (valid) this.prove(context, valid); else this.reown(context.api);
      }
      this.syncRail(context); this.decorate(); this.selection(true);
    }
    edited(changes, prevAnchors) {
      const before = this.ctx, context = this.current();
      if (context !== before) { this.refresh(); return; }
      if (prevAnchors) {
        if (typeof this.decorations?.map === "function" && (!this.anchors.size || (!this.flashed && decorationsFollow(prevAnchors, this.anchors, changes)))) {
          this.decorations = this.anchors.size ? this.decorations.map(changes) : Decoration.none;
        } else this.decorate();
      }
      this.selection(true);
    }
    railMoved(update, prevAnchors, draftBefore) {
      if (!update.docChanged && (update.geometryChanged || update.heightChanged)) return true;
      if (!this.rail.followsText || !update.docChanged) return false;
      if (update.heightChanged) return true;
      const pairs = [[draftBefore, this.draftPos]];
      for (const [id, before] of prevAnchors || []) pairs.push([before.from, this.anchors.get(id)?.from]);
      return linesMoved(update.startState?.doc, update.state?.doc, pairs);
    }
    decorate() {
      const doc = this.view.state.doc, length = Number.isInteger(doc.length) ? doc.length : doc.toString().length, ranges = [];
      for (const [topicId, range] of this.anchors) if (!range.structure) for (const owner of this.owners.get(topicId) || []) ranges.push({ id: `${topicId}:${owner}`, topicId, owner, from: range.from, to: range.to });
      const boxes = [];
      for (const [topicId, range] of this.anchors) {
        const owners = this.owners.get(topicId) || [];
        if (!range.structure || range.to <= range.from || range.to > length || !owners.length) continue;
        const state = `${this.hovered === topicId ? " is-hovered" : ""}${this.flashed === topicId ? " is-flash" : ""}`, first = doc.lineAt(range.from).number, last = doc.lineAt(Math.max(range.from, range.to - 1)).number;
        for (let number = first; number <= last; number++) {
          boxes.push(Decoration.line({ class: `orbit-comment-structure-line${number === first ? " is-first" : ""}${number === last ? " is-last" : ""}${state}`,
            attributes: { style: `--orbit-person-hue:${personColor(owners[0])}`, "data-orbit-topics": topicId, title: owners.map(owner => `@${owner}`).join(", ") } }).range(doc.line(number).from));
        }
      }
      const points = [];
      for (const [topicId, range] of this.anchors) {
        const owners = this.owners.get(topicId) || [];
        if (range.from !== range.to || range.loose || !owners.length || range.from > length) continue;
        const state = `${this.hovered === topicId ? " is-hovered" : ""}${this.flashed === topicId ? " is-flash" : ""}`;
        points.push(Decoration.widget({ widget: new PointMarker(topicId, owners, state), side: 1 }).range(range.from));
      }
      const marks = stackedRanges(ranges, length).map(segment => {
        const topics = [...new Set(segment.marks.map(mark => mark.topicId))];
        const state = `${this.hovered && topics.includes(this.hovered) ? " is-hovered" : ""}${this.flashed && topics.includes(this.flashed) ? " is-flash" : ""}`;
        return Decoration.mark({ class: `orbit-comment-underline${state}`,
          attributes: { style: underlineStyle(segment.marks), title: segment.marks.map(mark => `@${mark.owner}`).join(", "), "data-orbit-topics": topics.join(" ") } }).range(segment.from, segment.to);
      });
      const flashed = this.flashed && !(this.owners.get(this.flashed) || []).length && this.anchors.get(this.flashed);
      if (flashed && flashed.to > flashed.from && flashed.to <= length) marks.push(Decoration.mark({ class: "orbit-comment-underline is-flash", attributes: { "data-orbit-topics": this.flashed } }).range(flashed.from, flashed.to));
      this.decorations = Decoration.set([...marks, ...points, ...boxes], true);
    }
    flash(topicId) {
      const range = this.anchors.get(topicId);
      if (!range || !this.alive) return;
      clearTimeout(this.flashTimer);
      const effects = [flash.of(topicId)];
      try { const { EditorView } = require("@codemirror/view"); if (typeof EditorView?.scrollIntoView === "function") effects.push(EditorView.scrollIntoView(range.from, { y: "center" })); }
      catch {}
      try { this.view.dispatch({ effects }); } catch { return; }
      this.flashTimer = setTimeout(() => this.send(flash.of("")), 1700);
    }
    syncRail(context) {
      const wanted = Boolean(context?.main && this.view.scrollDOM && plugin.active !== false && plugin.settings?.margin !== false);
      if (this.rail && (!wanted || this.railSource !== context.source)) { this.hovered = ""; this.rail.destroy(); this.rail = null; this.railSource = null; }
      if (!wanted) return;
      if (!this.rail) { this.rail = editorRail(plugin, this); this.railSource = context.source; }
      this.rail.requestSync();
    }
    provisional(id, anchor) {
      if (anchor?.kind !== "range" || !this.alive) return;
      const shift = this.view.state.doc.sliceString(0, 1) === "\uFEFF" ? 1 : 0, from = Number.isInteger(this.draftPos) ? this.draftPos : anchor.from + shift;
      const moved = Number.isInteger(this.draftPos) && this.draftPos !== anchor.from + shift;
      this.anchors.set(id, { from, to: Math.min(from + anchor.to - anchor.from, this.view.state.doc.length), mapped: moved });
      this.send(refresh.of(null));
    }
    hover(id) { if (this.hovered !== id) this.send(hover.of(id)); }
    threadsAt(from, to) {
      const found = [];
      for (const [id, range] of this.anchors) {
        if (!(this.owners.get(id) || []).length) continue;
        if (from === to ? range.from <= from && from <= range.to : range.from < to && from < range.to) found.push({ id, from: range.from, to: range.to, created: this.rail?.cards.get(id)?.created });
      }
      return found;
    }
    trackCursor() {
      if (!this.rail?.foldable && !this.rail?.handedOff) return;
      const { from, to } = this.view.state.selection.main;
      this.rail.cursorAt(pickThread(this.threadsAt(from, to)));
    }
    selection(force = false) {
      if (this.embedded) return;
      const context = this.current(), selection = this.view.state.selection;
      const toolbar = plugin.toolbar(this.view.dom.ownerDocument);
      if (!context?.commentable || selection.ranges.length !== 1 || selection.main.empty || (!this.view.hasFocus && this.view.dom.ownerDocument.activeElement !== toolbar.control)) {
        this.pendingSelectionKey = ""; this.lastSelectionKey = ""; this.selectionToken = {}; toolbar.hide(this); return;
      }
      const { from, to } = selection.main, doc = this.view.state.doc;
      const file = context.source.file, path = context.path;
      const key = `${path}|${from}|${to}|${this.view.hasFocus ? 1 : 0}`;
      const alreadyShown = this.lastSelectionKey === key && toolbar.snapshot?.source === this && !toolbar.control.hidden;
      if (!force && this.lastDoc === doc && (this.pendingSelectionKey === key || alreadyShown)) return;
      this.pendingSelectionKey = key; this.lastDoc = doc;
      const token = this.selectionToken = {};
      const shift = (typeof doc.sliceString === "function" ? doc.sliceString(0, 1) : doc.toString().slice(0, 1)) === "\uFEFF" ? 1 : 0;
      if (from < shift) { this.pendingSelectionKey = ""; this.lastSelectionKey = ""; toolbar.hide(this); return; }
      let measuredRect = null, publishingMeasure = false;
      const anchor = () => {
        if (!this.alive || context.source.file !== file || file.path !== path || this.view.state.doc !== doc) return null;
        if (publishingMeasure) return measuredRect;
        const start = this.view.coordsAtPos(from), end = this.view.coordsAtPos(to);
        return start && end ? { left: Math.min(start.left, end.left), right: Math.max(start.right, end.right, start.left + 1), top: start.top, bottom: end.bottom } : null;
      };
      anchor.ownerDocument = this.view.dom.ownerDocument;
      this.view.requestMeasure({ key: this, read: anchor, write: rect => {
        if (this.pendingSelectionKey === key) this.pendingSelectionKey = "";
        if (!this.alive || this.selectionToken !== token) return;
        if (!rect) { this.lastSelectionKey = ""; toolbar.hide(this); return; }
        this.lastSelectionKey = key;
        measuredRect = rect; publishingMeasure = true;
        try { toolbar.show({ source: this, path, anchor, activate: () => plugin.run(() => plugin.captureOffsets(context.source, doc.toString(), from - shift, to - shift, anchor, { file, path })) }); }
        finally { publishingMeasure = false; }
      } });
    }
    update(update) {
      if (this.embedded) return;
      plugin.structureMode?.editorUpdate?.(this.view, update);
      let refreshed = false, hovered = false;
      for (const tr of update.transactions) for (const effect of tr.effects) {
        if (effect.is(refresh)) refreshed = true;
        else if (effect.is(hover) && this.hovered !== effect.value) { this.hovered = effect.value; hovered = true; }
        else if (effect.is(flash) && this.flashed !== effect.value) { this.flashed = effect.value; hovered = true; }
      }
      const draftBefore = this.draftPos;
      const prevAnchors = update.docChanged ? this.map(update.changes, update.startState?.doc, update.state?.doc, localEdit(update.transactions)) : null;
      if (refreshed) this.refresh();
      else if (update.docChanged) this.edited(update.changes, prevAnchors);
      else {
        if (hovered) this.decorate();
        if (update.selectionSet || update.focusChanged || update.geometryChanged || update.viewportChanged) {
          this.selection(Boolean(update.geometryChanged || update.viewportChanged));
        }
      }
      if (!refreshed && this.rail && this.railMoved(update, prevAnchors, draftBefore)) this.rail.place();
      if (refreshed || update.selectionSet || update.docChanged) this.trackCursor();
    }
    destroy() { this.alive = false; this.hovered = ""; clearTimeout(this.flashTimer); instances.delete(this); this.rail?.destroy(); this.rail = null; if (!this.embedded) plugin.toolbars.get(this.view.dom.ownerDocument)?.hide(this); }
  }, { decorations: value => value.decorations, eventHandlers: {
    pointerup() { if (!this.embedded) this.selection(); }, mouseup() { if (!this.embedded) this.selection(); },
    mouseover(event) {
      if (this.embedded) return false;
      const mark = event.target.closest?.(".orbit-comment-underline, .orbit-comment-point, .orbit-comment-structure-line");
      this.rail?.highlight(mark?.getAttribute("data-orbit-topics")?.split(" ").filter(Boolean) || []);
      return false;
    },
    mouseleave() { if (!this.embedded) this.rail?.highlight([]); return false; },
    click(event) {
      if (this.embedded) return false;
      const mark = event.target.closest?.(".orbit-comment-underline, .orbit-comment-point, .orbit-comment-structure-line");
      if (!this.view.state.selection.main.empty) return false;
      if (!mark) { this.rail?.textClick(); return false; }
      const topics = mark.getAttribute("data-orbit-topics")?.split(" ").filter(Boolean) || [];
      const topicId = this.rail?.foldable ? pickThread(topics.map(id => ({ id, ...this.anchors.get(id), created: this.rail.cards.get(id)?.created }))) || topics[0] : topics[0];
      if (topicId && !this.rail?.activate(topicId)) void plugin.run(() => plugin.showThread(topicId, { anchor: mark }));
      return false;
    },
  } });
}
module.exports = { createCommentsExtension, mapRange, decorationsFollow, linesMoved };
