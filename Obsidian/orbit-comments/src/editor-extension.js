"use strict";
const { normalized } = require("../../orbit-collab-core/comment-anchor");
const { stackedRanges, documentAnchors, threadOwners, underlineStyle } = require("../../orbit-collab-core/comment-ranges");
const { personColor } = require("../../orbit-collab-core/person-style");
const { editorRail, pickThread } = require("./margin");
// A replacement this much larger than the range, or inserting this much more, is a rewrite of the surrounding text (a
// reload, a large paste): the range only follows it loosely until the service finds the passage again.
const SLACK = 64, GROWTH = 400, CONTEXT = 16, MIN_CONTEXT = 4;
// Transactions that are the member's own typing in this editor (not a reload from disk or another plugin's edit).
const USER_EVENTS = ["input", "delete", "undo", "redo", "move", "paste", "drop"];
const localEdit = transactions => (transactions || []).some(tr => typeof tr.isUserEvent === "function" && USER_EVENTS.some(event => tr.isUserEvent(event)));
function commonSuffix(a, b) { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; }
function commonPrefix(a, b) { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; }
// Follows one display range through a CodeMirror change set (R4). Typing inside extends it and typing at its edges
// does not, except right after the range took inserted text (`grow`): then typing on at its end extends it, so a
// retyped passage stays underlined. A change that replaces the whole range gives the range the inserted text; deleting
// it leaves a point that remembers the deleted text, and inserting that text again (undo) restores exactly that range.
// `mapped` marks a range this editor followed through the member's own edits (`local`); only such a range is ever kept
// over the service's result and written as a hint. A reload from disk never counts as followed.
function mapRange(range, changes, before = null, after = null, local = true) {
  const point = range.from === range.to;
  let whole = null, atEnd = true;
  changes.iterChanges((fromA, toA, fromB, toB) => {
    if (!whole && (point ? fromA <= range.from && range.from <= toA : fromA <= range.from && toA >= range.to && toA > fromA)) whole = { fromA, toA, fromB, toB };
    if (toA !== range.to || fromA < range.from) atEnd = false;
  });
  const mapped = Boolean(range.mapped) || local;
  if (whole) {
    const length = range.to - range.from, inserted = whole.toB - whole.fromB;
    const insertedText = after && inserted ? after.sliceString(whole.fromB, whole.toB) : "";
    // The deleted passage comes back (undo, or the same paragraph pasted again): exactly its text, not the whole insert.
    if (point && range.quote && insertedText) {
      const at = insertedText.indexOf(range.quote);
      if (at !== -1) return { from: whole.fromB + at, to: whole.fromB + at + range.quote.length, mapped, grow: false };
    }
    if (whole.toA - whole.fromA <= length + SLACK && inserted <= 4 * length + GROWTH) {
      const quote = !inserted ? (point ? range.quote || "" : before ? before.sliceString(range.from, range.to) : "") : undefined;
      return { from: whole.fromB, to: whole.toB, mapped, grow: inserted > 0 && local, ...(quote ? { quote } : {}) };
    }
    // A file reloaded from disk (a Git pull) arrives as one large replacement: find the old passage in the inserted
    // text where it kept some of its surroundings, so the underline stays put while the service checks it. Otherwise
    // keep the last good range on screen until the service answers. Neither counts as followed.
    const quote = length && before && after ? before.sliceString(range.from, range.to) : "";
    if (quote && insertedText) {
      const oldBefore = before.sliceString(Math.max(0, range.from - CONTEXT), range.from), oldAfter = before.sliceString(range.to, Math.min(before.length, range.to + CONTEXT));
      const expected = range.from - whole.fromA, hits = [];
      for (let at = insertedText.indexOf(quote); at !== -1 && hits.length < 50; at = insertedText.indexOf(quote, at + 1)) {
        const absolute = whole.fromB + at;
        const kept = commonSuffix(oldBefore, after.sliceString(Math.max(0, absolute - CONTEXT), absolute)) + commonPrefix(oldAfter, after.sliceString(absolute + quote.length, Math.min(after.length, absolute + quote.length + CONTEXT)));
        if (kept >= MIN_CONTEXT) hits.push(at);
      }
      if (hits.length) {
        const at = hits.reduce((best, hit) => Math.abs(hit - expected) < Math.abs(best - expected) ? hit : best);
        return { from: whole.fromB + at, to: whole.fromB + at + quote.length, mapped: false, grow: false };
      }
    }
    const size = after ? after.length : Infinity;
    return { from: Math.min(range.from, size), to: Math.min(range.to, size), mapped: false, loose: true };
  }
  const grow = Boolean(range.grow) && atEnd, from = changes.mapPos(range.from, 1), to = changes.mapPos(range.to, grow ? 1 : -1);
  return { from, to: Math.max(from, to), mapped: mapped && !range.loose, grow, loose: Boolean(range.loose), ...(range.quote && Math.max(from, to) === from ? { quote: range.quote } : {}) };
}
// Host externals: never bundle a second CodeMirror instance into Obsidian.
function createCommentsExtension(plugin) {
  const { ViewPlugin, Decoration, WidgetType } = require("@codemirror/view");
  const { StateEffect } = require("@codemirror/state");
  // The place of a deleted passage: a small marker in each author's color; its note says the text was deleted.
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
  plugin.refreshCommentEditors = () => { for (const instance of instances) instance.send(refresh.of(null)); };
  // "Show in the document": center the thread's passage and flash it once in every editor that shows it.
  plugin.flashCommentEditors = topicId => { for (const instance of instances) instance.flash(topicId); };
  // A thread's range was changed by hand: every editor drops the range it followed for it and shows the service's.
  plugin.forgetCommentRange = topicId => { for (const instance of instances) if (instance.anchors.delete(topicId)) instance.send(refresh.of(null)); };
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view; this.alive = true; instances.add(this); this.decorations = Decoration.none;
      // Display anchors per thread: offsets proven against a validated snapshot, then mapped through edits so
      // underlines and notes move with the text. A mapped range (`mapped`) outranks a service result that is not exact
      // and is reported as a position hint once the text is saved. Capture and comment writes never use them.
      this.anchors = new Map(); this.owners = new Map(); this.hovered = ""; this.draftPos = null; this.rail = null; this.railSource = null;
      this.refresh();
    }
    send(effect) { try { this.view.dispatch({ effects: effect }); } catch { /* Mid-update or destroyed editor. */ } }
    context() {
      // Embedded composers (live editors inside discussions) are never the note's source editor.
      if (this.view.dom.closest?.(".orbit-live-editor")) return null;
      const source = plugin.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).find(source => source.contentEl?.contains(this.view.dom));
      const path = source?.file?.path, api = plugin.provider();
      if (!source || !api?.comments.documents().some(doc => doc.path === path)) return null;
      // Only a leaf's own editor gets a margin: not embeds, hover popovers or Canvas nodes.
      const main = source.editor?.cm ? source.editor.cm === this.view : !this.view.dom.closest?.(".markdown-embed, .hover-popover, .canvas-node");
      return { source, path, api, file: source.file, main };
    }
    // The cached context holds while the leaf keeps its file; keystrokes never rescan the document list.
    current() {
      const context = this.ctx;
      if (context && (context.source.file !== context.file || context.file?.path !== context.path)) this.ctx = this.context();
      return this.ctx;
    }
    // The editor text equals the saved snapshot: offsets are proven. Null while text is unsaved.
    validated(context) {
      const snapshot = context && plugin.sourceSnapshots.get(context.path), doc = this.view.state.doc;
      if (!snapshot || snapshot.file !== context.file) return null;
      // Compare lengths first (a BOM adds one), so a keystroke does not compare whole notes.
      if (Number.isInteger(doc.length) && doc.length !== snapshot.text.length && doc.length !== snapshot.text.length + 1) return null;
      const text = doc.toString();
      return snapshot.text === normalized(text) ? { snapshot, shift: text.startsWith("\uFEFF") ? 1 : 0 } : null;
    }
    // The editor text equals the saved file. An exact service result wins. Otherwise a range this editor followed
    // through the member's own edits stays (and becomes a shared hint, so Reading view, other members and reloads
    // agree) when the member may record it; without one, a passage the service found again by content is shown. While
    // the service rechecks, the last range stays. A resolved thread never writes hints.
    prove(context, { snapshot, shift }) {
      const next = new Map(), owners = new Map(), comments = context.api.comments;
      for (const anchor of documentAnchors(context.api, context.path, snapshot.hash)) {
        const id = anchor.topicId, held = this.anchors.get(id);
        owners.set(id, anchor.owners);
        const service = anchor.status === "attached" ? { from: anchor.from + shift, to: anchor.to + shift } : null;
        const keep = held?.mapped && !held.loose && held.from >= shift && !anchor.resolved && (typeof comments.canHint !== "function" || comments.canHint(id));
        if (anchor.status === "attached" && anchor.exact) next.set(id, service);
        else if (keep) {
          next.set(id, held);
          // The service skips the write when its own bases already find this place.
          if (anchor.status !== "pending") comments.noteMapped?.(id, { path: context.path, documentHash: snapshot.hash, from: held.from - shift, to: held.to - shift });
        } else if (service) next.set(id, service);
        else if (anchor.status === "pending" && held) next.set(id, held);
      }
      this.anchors = next; this.owners = owners;
    }
    // Unsaved text: keep the mapped ranges, drop vanished threads and follow author or resolve changes.
    reown(api) {
      if (!this.anchors.size) return;
      const threads = threadOwners(api);
      for (const id of [...this.anchors.keys()]) if (!threads.has(id)) this.anchors.delete(id);
      this.owners = new Map([...this.anchors.keys()].map(id => [id, threads.get(id).owners]));
    }
    // Never drops a thread: a collapsed range stays as a point.
    map(changes, before, after, local) {
      if (this.anchors.size) {
        const next = new Map();
        for (const [id, range] of this.anchors) next.set(id, mapRange(range, changes, before, after, local));
        this.anchors = next;
      }
      if (this.draftPos !== null) this.draftPos = changes.mapPos(this.draftPos, 1);
    }
    refresh() {
      const context = this.ctx = this.context();
      if (!context) { this.anchors = new Map(); this.owners = new Map(); }
      else {
        const valid = this.validated(context);
        if (valid) this.prove(context, valid); else this.reown(context.api);
      }
      this.syncRail(context); this.decorate(); this.selection();
    }
    // A keystroke: anchors were mapped already; recompute only when the text matches the saved snapshot again.
    edited() {
      const before = this.ctx, context = this.current();
      if (context !== before) { this.refresh(); return; }
      const valid = this.validated(context);
      if (valid) this.prove(context, valid);
      this.decorate(); this.selection();
    }
    decorate() {
      const doc = this.view.state.doc, length = Number.isInteger(doc.length) ? doc.length : doc.toString().length, ranges = [];
      for (const [topicId, range] of this.anchors) for (const owner of this.owners.get(topicId) || []) ranges.push({ id: `${topicId}:${owner}`, topicId, owner, from: range.from, to: range.to });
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
      // A resolved thread has no underline; its passage still flashes when shown from the comments page.
      const flashed = this.flashed && !(this.owners.get(this.flashed) || []).length && this.anchors.get(this.flashed);
      if (flashed && flashed.to > flashed.from && flashed.to <= length) marks.push(Decoration.mark({ class: "orbit-comment-underline is-flash", attributes: { "data-orbit-topics": this.flashed } }).range(flashed.from, flashed.to));
      this.decorations = Decoration.set([...marks, ...points], true);
    }
    flash(topicId) {
      const range = this.anchors.get(topicId);
      if (!range || !this.alive) return;
      clearTimeout(this.flashTimer);
      const effects = [flash.of(topicId)];
      try { const { EditorView } = require("@codemirror/view"); if (typeof EditorView?.scrollIntoView === "function") effects.push(EditorView.scrollIntoView(range.from, { y: "center" })); }
      catch { /* Scrolling stays with the opened line. */ }
      try { this.view.dispatch({ effects }); } catch { return; }
      this.flashTimer = setTimeout(() => this.send(flash.of("")), 1700);
    }
    syncRail(context) {
      const wanted = Boolean(context?.main && this.view.scrollDOM && plugin.active !== false && plugin.settings?.margin !== false);
      // Clear hover state here: the rail's own reset must never dispatch into an editor mid-update.
      if (this.rail && (!wanted || this.railSource !== context.source)) { this.hovered = ""; this.rail.destroy(); this.rail = null; this.railSource = null; }
      if (!wanted) return;
      if (!this.rail) { this.rail = editorRail(plugin, this); this.railSource = context.source; }
      this.rail.requestSync();
    }
    // A thread posted from a draft note shows at the draft's (mapped) place until the service proves it.
    provisional(id, anchor) {
      if (anchor?.kind !== "range" || !this.alive) return;
      const shift = this.view.state.doc.sliceString(0, 1) === "\uFEFF" ? 1 : 0, from = Number.isInteger(this.draftPos) ? this.draftPos : anchor.from + shift;
      // Mapped only when edits moved the draft since capture; otherwise the service proves it exactly.
      const moved = Number.isInteger(this.draftPos) && this.draftPos !== anchor.from + shift;
      this.anchors.set(id, { from, to: Math.min(from + anchor.to - anchor.from, this.view.state.doc.length), mapped: moved });
      this.send(refresh.of(null));
    }
    hover(id) { if (this.hovered !== id) this.send(hover.of(id)); }
    // Underlined threads at the cursor (ends included) or meeting the selection; a folding margin opens the one
    // pickThread chooses. Resolved threads have no underline and never count.
    threadsAt(from, to) {
      const found = [];
      for (const [id, range] of this.anchors) {
        if (!(this.owners.get(id) || []).length) continue;
        if (from === to ? range.from <= from && from <= range.to : range.from < to && from < range.to) found.push({ id, from: range.from, to: range.to, created: this.rail?.cards.get(id)?.created });
      }
      return found;
    }
    trackCursor() {
      if (!this.rail?.foldable) return;
      const { from, to } = this.view.state.selection.main;
      this.rail.cursorAt(pickThread(this.threadsAt(from, to)));
    }
    selection() {
      const token = this.selectionToken = {}, context = this.current(), selection = this.view.state.selection;
      const toolbar = plugin.toolbar(this.view.dom.ownerDocument);
      if (!context || selection.ranges.length !== 1 || selection.main.empty || (!this.view.hasFocus && this.view.dom.ownerDocument.activeElement !== toolbar.control)) { toolbar.hide(this); return; }
      const { from, to } = selection.main, raw = this.view.state.doc.toString();
      const file = context.source.file, path = context.path;
      // CM positions are LF-normalized; stripping a leading BOM shifts offsets.
      const shift = raw.startsWith("\uFEFF") ? 1 : 0;
      if (from < shift) { toolbar.hide(this); return; }
      let measuredRect = null, publishingMeasure = false;
      const anchor = () => {
        if (!this.alive || context.source.file !== file || file.path !== path || this.view.state.doc.toString() !== raw) return null;
        // CM forbids coordsAtPos during requestMeasure's write phase. Reuse the
        // read-phase geometry while publishing; later scroll placement can read.
        if (publishingMeasure) return measuredRect;
        const start = this.view.coordsAtPos(from), end = this.view.coordsAtPos(to);
        return start && end ? { left: Math.min(start.left, end.left), right: Math.max(start.right, end.right, start.left + 1), top: start.top, bottom: end.bottom } : null;
      };
      anchor.ownerDocument = this.view.dom.ownerDocument;
      this.view.requestMeasure({ key: this, read: anchor, write: rect => {
        if (!this.alive || this.selectionToken !== token) return;
        if (!rect) { toolbar.hide(this); return; }
        measuredRect = rect; publishingMeasure = true;
        try { toolbar.show({ source: this, path, anchor, activate: () => { void plugin.run(() => plugin.captureOffsets(context.source, raw, from - shift, to - shift, anchor, { file, path })); } }); }
        finally { publishingMeasure = false; }
      } });
    }
    update(update) {
      let refreshed = false, hovered = false;
      for (const tr of update.transactions) for (const effect of tr.effects) {
        if (effect.is(refresh)) refreshed = true;
        else if (effect.is(hover) && this.hovered !== effect.value) { this.hovered = effect.value; hovered = true; }
        else if (effect.is(flash) && this.flashed !== effect.value) { this.flashed = effect.value; hovered = true; }
      }
      if (update.docChanged) this.map(update.changes, update.startState?.doc, update.state?.doc, localEdit(update.transactions));
      if (refreshed) this.refresh();
      else if (update.docChanged) this.edited();
      else {
        if (hovered) this.decorate();
        if (update.selectionSet || update.focusChanged || update.geometryChanged || update.viewportChanged) this.selection();
      }
      // Notes follow document, geometry and viewport changes; plain scrolling moves them with the text.
      if (!refreshed && (update.docChanged || update.geometryChanged || update.viewportChanged || update.heightChanged)) this.rail?.place();
      // The cursor entering, leaving or switching underlined text; typing inside one range keeps the same thread.
      if (refreshed || update.selectionSet || update.docChanged) this.trackCursor();
    }
    destroy() { this.alive = false; this.hovered = ""; clearTimeout(this.flashTimer); instances.delete(this); this.rail?.destroy(); this.rail = null; plugin.toolbars.get(this.view.dom.ownerDocument)?.hide(this); }
  }, { decorations: value => value.decorations, eventHandlers: {
    pointerup() { this.selection(); }, mouseup() { this.selection(); }, keyup() { this.selection(); },
    mouseover(event) {
      const mark = event.target.closest?.(".orbit-comment-underline, .orbit-comment-point");
      this.rail?.highlight(mark?.getAttribute("data-orbit-topics")?.split(" ").filter(Boolean) || []);
      return false;
    },
    mouseleave() { this.rail?.highlight([]); return false; },
    click(event) {
      const mark = event.target.closest?.(".orbit-comment-underline, .orbit-comment-point");
      if (!this.view.state.selection.main.empty) return false;
      // A plain click in the text outside any underline folds a folding margin that is not in use.
      if (!mark) { this.rail?.textClick(); return false; }
      const topics = mark.getAttribute("data-orbit-topics")?.split(" ").filter(Boolean) || [];
      // Overlapping threads: a folding margin takes the innermost, then the earliest (as the cursor does).
      const topicId = this.rail?.foldable ? pickThread(topics.map(id => ({ id, ...this.anchors.get(id), created: this.rail.cards.get(id)?.created }))) || topics[0] : topics[0];
      // A visible margin expands the note in place; otherwise the thread opens in a popover beside the passage. The
      // caret stays in the note.
      if (topicId && !this.rail?.activate(topicId)) void plugin.run(() => plugin.showThread(topicId, { anchor: mark }));
      return false;
    },
  } });
}
module.exports = { createCommentsExtension, mapRange, localEdit };
