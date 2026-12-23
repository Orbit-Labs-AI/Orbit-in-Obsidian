"use strict";

const { MarkdownView, editorInfoField, editorLivePreviewField } = require("obsidian");
const { language, t } = require("../orbit-core/runtime/i18n");
const { frontmatterEnd, textFrontmatterEnd } = require("../orbit-core/markdown/frontmatter");
const { isFenceClose, parseFenceOpen } = require("../orbit-core/markdown/fences");
const { composingKey } = require("../orbit-core/ui/composition");
const { fillIcon } = require("../orbit-core/ui/ui-kit");
const { documentAuthors, documentOwner } = require("../orbit-core/collab/document-metadata");
const { readDocument } = require("../orbit-core/collab/document-store");
const { mentionSpans } = require("../orbit-core/collab/markdown");
const people = require("../orbit-core/collab/people");
const { canEdit } = require("../orbit-core/collab/permissions");
const props = require("../orbit-core/collab/properties");
const { reviewersOf } = require("../orbit-core/collab/review-state");

const FOCUS_RETURN_MS = 3000;
const LITERAL_NODE = /code|fence|frontmatter|yaml|comment|link|url|math|html/i, RANGE_MAX_EXTEND = 65536;

const has = (fm, k) => Object.prototype.hasOwnProperty.call(fm, k);
const broadcastRevision = () => `all:${language()}`;
const peopleChange = (shown, chosen) => ({ add: chosen.filter(l => !shown.includes(l)), remove: shown.filter(l => !chosen.includes(l)) });
const controlButton = c => c.querySelector(":scope > button.orbit-person") || c.querySelector("button.orbit-person") || c.querySelector("button");
function removePeopleControls(root) {
  root?.querySelectorAll?.(".orbit-author-control").forEach(el => el.remove());
  root?.querySelectorAll?.(".orbit-property-person").forEach(el => el.classList.remove("orbit-property-person"));
}
function focusControl(c) {
  const b = controlButton(c);
  if (!b) return false;
  b.focus({ preventScroll: true });
  return b.ownerDocument.activeElement === b;
}
function ensureKitStyles(target, layer) {
  const rt = require("../orbit-core/ui/kit-styles-runtime");
  if (!rt.KIT_LAYER_SOURCES.people.length) rt.registerKitLayer("people", [() => require("../orbit-core/styles/collab-people.css")]);
  return rt.ensureKitStyles(target, layer);
}

const memberSpans = (text, members) => {
  const known = new Set(members.map(m => m.id));
  return mentionSpans(text, members).filter(s => (s.all ? known.size > 0 : known.has(s.login)));
};
const isEmbedded = v => {
  const facet = require("../orbit-core/ui/live-editor").getLiveEditorFacet();
  if (facet && typeof v?.state?.facet === "function") try { if (v.state.facet(facet)) return true; } catch {}
  return Boolean(v?.dom?.closest?.(".orbit-live-editor"));
};
const mergeRanges = ranges => {
  if (ranges.length <= 1) return ranges;
  const s = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to);
  const out = [{ from: s[0].from, to: s[0].to }];
  for (let i = 1; i < s.length; i++) {
    const prev = out.at(-1);
    if (s[i].from <= prev.to) prev.to = Math.max(prev.to, s[i].to);
    else out.push({ from: s[i].from, to: s[i].to });
  }
  return out;
};
const scanFences = (lines, st = { fence: null, fenceFrom: 0, inMath: false, mathFrom: 0, inComment: false, commentFrom: 0 }) => {
  for (const item of lines) {
    const text = typeof item === "string" ? item : item.text, from = typeof item === "string" ? 0 : item.from;
    if (st.fence) { if (isFenceClose(text, st.fence)) st.fence = null; continue; }
    if (st.inMath) { if (/^\s*\$\$\s*$/.test(text)) st.inMath = false; continue; }
    if (st.inComment) { if (text.includes("-->")) st.inComment = false; continue; }
    const opened = parseFenceOpen(text);
    if (opened) { st.fence = opened; st.fenceFrom = from; continue; }
    if (/^ {0,3}\$\$/.test(text)) { if (!/^\s*\$\$.+\$\$\s*$/.test(text)) { st.inMath = true; st.mathFrom = from; } continue; }
    if (/^\s*<!--/.test(text) && !text.includes("-->")) { st.inComment = true; st.commentFrom = from; }
  }
  return st;
};
const openStart = s => (s.fence ? s.fenceFrom : s.inMath ? s.mathFrom : s.inComment ? s.commentFrom : -1);
const expandRanges = (doc, visible, tree) => {
  const docLen = Number(doc?.length) || 0;
  if (!docLen || !Array.isArray(visible) || !visible.length) return [];
  if (typeof doc.sliceString !== "function" || typeof doc.lineAt !== "function") return [{ from: 0, to: docLen }];
  const out = [];
  for (const vis of visible) {
    let from = Math.max(0, Math.min(docLen, vis.from)), to = Math.max(from, Math.min(docLen, vis.to));
    try { from = doc.lineAt(from).from; to = doc.lineAt(to).to; } catch {}
    if (typeof tree?.resolveInner === "function") {
      for (const pos of [from, to]) for (const bias of [1, -1]) {
        for (let n = tree.resolveInner(pos, bias); n; n = n.parent) if (LITERAL_NODE.test(n.name)) {
          if (n.from < from && from - n.from <= RANGE_MAX_EXTEND) from = n.from;
          if (n.to > to && n.to - to <= RANGE_MAX_EXTEND) to = n.to;
        }
      }
    }
    if (typeof doc.line === "function") {
      try {
        const sl = doc.lineAt(from).number, el = doc.lineAt(to).number, maxL = typeof doc.lines === "number" ? doc.lines : el;
        if (sl > 1) {
          const back = Math.max(1, sl - 100), pre = [];
          for (let ln = back; ln < sl; ln++) pre.push(doc.line(ln));
          const at = openStart(scanFences(pre));
          if (at >= 0) from = Math.min(from, at);
          if (back === 1 && pre.length && pre[0].text.trim() === "---" && !pre.slice(1).some(l => /^(?:---|\.\.\.)\s*$/.test(l.text))) from = 0;
        }
        const cs = scanFences(doc.sliceString(from, to).split(/\r?\n/));
        if (openStart(cs) >= 0) {
          for (let ln = el + 1, budget = 0; ln <= maxL && budget < RANGE_MAX_EXTEND; ln++) {
            const line = doc.line(ln);
            budget += line.length + 1;
            to = line.to;
            scanFences([line], cs);
            if (openStart(cs) < 0) break;
          }
        }
      } catch {}
    }
    out.push({ from, to });
  }
  return mergeRanges(out);
};
const covers = (sc, vis) => Array.isArray(sc) && sc.length > 0 && Array.isArray(vis) && vis.every(r => sc.some(s => s.from <= r.from && r.to <= s.to));
const scanVisible = (doc, ranges, members) => {
  if (!ranges.length) return [];
  if (typeof doc.sliceString !== "function") return memberSpans(doc.toString(), members);
  const spans = [], seen = new Set();
  for (const r of ranges) for (const sp of memberSpans(doc.sliceString(r.from, r.to), members)) {
    const from = r.from + sp.from, to = r.from + sp.to, key = `${from}:${to}:${sp.all ? "*" : sp.login}`;
    if (!seen.has(key)) { seen.add(key); spans.push({ ...sp, from, to }); }
  }
  return spans.sort((a, b) => a.from - b.from || a.to - b.to);
};

function liveMentions(drawing) {
  const { Decoration, WidgetType } = require("@codemirror/view"), { RangeSet, StateEffect } = require("@codemirror/state"), { syntaxTree } = require("@codemirror/language");
  const { personColor, personTitle } = people;
  const refresh = StateEffect.define(), rescan = StateEffect.define();
  const makePill = (view, cls, text, label, onClick, extra) => {
    ensureKitStyles(view.dom, "people");
    const n = view.dom.ownerDocument.createElement("span");
    n.className = cls;
    n.textContent = text;
    n.setAttribute("role", "button");
    n.setAttribute("aria-label", label);
    extra?.(n);
    n.addEventListener("mousedown", e => e.preventDefault());
    n.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); onClick(); });
    return n;
  };
  const Pill = typeof WidgetType === "function" ? class extends WidgetType {
    constructor(login, label, hue) { super(); Object.assign(this, { login, label, hue }); }
    eq(o) { return o.login === this.login && o.label === this.label && o.hue === this.hue; }
    toDOM(v) {
      return makePill(v, "orbit-mention-live orbit-mention-pill", `@${this.label || this.login}`, personTitle(this.login, this.label), () => drawing.openMember(this.login), n => {
        n.style.setProperty("--orbit-person-hue", String(this.hue));
        n.dataset.orbitLogin = this.login;
      });
    }
  } : null;
  const AllPill = Pill && class extends WidgetType {
    constructor(label) { super(); this.label = label; }
    eq(o) { return o.label === this.label; }
    toDOM(v) {
      return makePill(v, "orbit-mention-live orbit-mention-pill orbit-mention-all", this.label, t("Mention of all members"), () => drawing.openBroadcast(), n => { n.dataset.orbitAll = "true"; });
    }
  };
  const build = (view, cache, { rescanSpans = false } = {}) => {
    const p = view.state.field(editorInfoField, false)?.file?.path;
    if (drawing.disposed() || isEmbedded(view) || !p || !drawing.allowed(p) || view.state.doc.length > 1048576) return Decoration.none;
    const live = Boolean(view.state.field(editorLivePreviewField, false)), members = drawing.members();
    const tree = syntaxTree(view.state), visible = view.visibleRanges || [];
    if (rescanSpans || !cache.spans || !covers(cache.scannedRanges, visible)) {
      cache.scannedRanges = expandRanges(view.state.doc, visible, tree);
      cache.spans = scanVisible(view.state.doc, cache.scannedRanges, members);
    }
    const marks = [], sel = view.state.selection?.ranges || [];
    for (const sp of cache.spans) {
      if (!visible.some(r => sp.from >= r.from && sp.to <= r.to)) continue;
      let lit = false;
      for (let n = tree.resolveInner(sp.from, 1); n; n = n.parent) if (LITERAL_NODE.test(n.name)) { lit = true; break; }
      if (lit) continue;
      const editing = sel.some(r => r.from <= sp.to && r.to >= sp.from);
      if (sp.all) {
        const deco = live && AllPill && !editing
          ? Decoration.replace({ widget: new AllPill(t("@All")) })
          : Decoration.mark({ class: "orbit-mention-live orbit-mention-all", attributes: { title: t("Mention of all members"), "data-orbit-all": "true" } });
        marks.push(deco.range(sp.from, sp.to));
      } else {
        const label = members.find(m => m.id === sp.login)?.label, hue = personColor(sp.login, members);
        const deco = live && Pill && !editing
          ? Decoration.replace({ widget: new Pill(sp.login, label, hue) })
          : Decoration.mark({ class: "orbit-mention-live", attributes: { title: personTitle(sp.login, label), style: `--orbit-person-hue:${hue}`, "data-orbit-login": sp.login } });
        marks.push(deco.range(sp.from, sp.to));
      }
    }
    return Decoration.set(marks, true);
  };
  class LiveMentions {
    constructor(view) {
      Object.assign(this, { view, rescanTimer: null, destroyed: false, embedded: isEmbedded(view) });
      if (this.embedded) { this.decorations = Decoration.none; return; }
      ensureKitStyles(view.dom, "people");
      drawing.mentionViews.add(view);
      this.decorations = build(view, this, { rescanSpans: true });
    }
    scheduleRescan(view) {
      clearTimeout(this.rescanTimer);
      this.rescanTimer = setTimeout(() => {
        this.rescanTimer = null;
        if (this.destroyed || drawing.disposed() || isEmbedded(view)) return;
        const scanned = {}, decorations = build(view, scanned, { rescanSpans: true });
        const adopt = () => { this.decorations = decorations; this.spans = scanned.spans; this.scannedRanges = scanned.scannedRanges; };
        if (typeof RangeSet?.eq === "function" && this.decorations && RangeSet.eq([this.decorations], [decorations])) { adopt(); return; }
        if (typeof view.dispatch === "function") {
          this.rescanned = { doc: view.state.doc, adopt };
          try { view.dispatch({ effects: rescan.of(true) }); return; } catch { this.rescanned = null; }
        }
        adopt();
      }, 40);
      this.rescanTimer?.unref?.();
    }
    update(update) {
      this.view = update.view || this.view;
      if (this.embedded || isEmbedded(this.view)) {
        if (!this.embedded) { this.embedded = true; clearTimeout(this.rescanTimer); this.rescanTimer = null; drawing.mentionViews.delete(this.view); }
        this.decorations = Decoration.none;
        return;
      }
      const scanned = this.rescanned;
      this.rescanned = null;
      const txs = Array.isArray(update.transactions) ? update.transactions : [];
      const refreshed = txs.some(tx => tx.effects?.some(e => e.is(refresh)));
      const rescanned = txs.some(tx => tx.effects?.some(e => e.is(rescan)));
      const live = update.state.field(editorLivePreviewField, false);
      if (update.docChanged && !refreshed && !rescanned) {
        if (typeof this.decorations?.map === "function") this.decorations = this.decorations.map(update.changes);
        if (typeof update.changes?.mapPos === "function") {
          if (Array.isArray(this.spans)) {
            this.spans = this.spans.map(s => ({ ...s, from: update.changes.mapPos(s.from, 1), to: update.changes.mapPos(s.to, -1) })).filter(s => s.from < s.to);
          }
          if (Array.isArray(this.scannedRanges)) {
            this.scannedRanges = mergeRanges(this.scannedRanges.map(r => ({ from: update.changes.mapPos(r.from, -1), to: update.changes.mapPos(r.to, 1) })).filter(r => r.from < r.to));
          }
        }
        this.scheduleRescan(this.view);
        return;
      }
      if (refreshed || rescanned) { clearTimeout(this.rescanTimer); this.rescanTimer = null; this.spans = this.scannedRanges = null; }
      if (rescanned && !refreshed && scanned?.doc === update.state.doc && !update.viewportChanged && !update.selectionSet) { scanned.adopt(); return; }
      if (refreshed || rescanned || update.viewportChanged || (live && update.selectionSet) || update.startState?.field(editorLivePreviewField, false) !== live) {
        this.decorations = build(this.view, this, { rescanSpans: refreshed || rescanned });
      }
    }
    destroy() { this.destroyed = true; clearTimeout(this.rescanTimer); this.rescanTimer = null; drawing.mentionViews.delete(this.view); }
    follow(e) {
      const n = e.target?.closest?.(".orbit-mention-live[data-orbit-login], .orbit-mention-live[data-orbit-all]");
      if (!n || !(e.metaKey || e.ctrlKey)) return false;
      e.preventDefault();
      if (n.dataset.orbitAll) drawing.openBroadcast(); else drawing.openMember(n.dataset.orbitLogin);
      return true;
    }
  }
  return { LiveMentions, refresh };
}

class PeopleDrawing {
  constructor({ app, pagePeople, actor, members, isAdmin, access, excludedFolders, validatePath, allowed, openMember, notifyError, disposed }) {
    Object.assign(this, {
      app, pagePeople, actor, members, isAdmin, access, excludedFolders, validatePath, allowed, openMember, notifyError, disposed,
      live: null, mentionViews: new Set(), drawnFor: "", observer: null, observed: new WeakSet(), observedViews: new WeakMap(), keyContainers: new Map(), focusReturn: null,
    });
  }
  mentionsIn(view) {
    this.live ??= liveMentions(this);
    return new this.live.LiveMentions(view);
  }
  refreshMentions() {
    const rev = JSON.stringify([this.members().map(m => [m.id, m.label, m.aliases]), this.excludedFolders(), this.disposed(), language()]);
    if (rev === this.drawnFor) return;
    this.drawnFor = rev;
    for (const v of this.mentionViews) v.dispatch({ effects: this.live.refresh.of(null) });
  }
  observe(target) {
    if (this.observed.has(target)) return;
    this.observer ??= new MutationObserver(recs => this.redraw(recs));
    this.observed.add(target);
    this.observer.observe(target, { childList: true, subtree: true });
  }
  redraw(recs) {
    const views = new Set();
    for (const r of recs) {
      const hit = [...r.addedNodes].some(n => n.nodeType === 1 && !n.closest?.(".orbit-author-control, .orbit-person, .orbit-mention-live") && !n.classList?.contains("orbit-author-control"));
      if (!hit) continue;
      const v = this.observedViews.get(r.target.closest?.(".metadata-container, .view-header-title-container") || r.target);
      if (v) views.add(v);
    }
    for (const v of views) if (this.drawView(v, true)) this.decorateView(v);
  }
  decorate(scope) {
    this.refreshMentions();
    for (const l of this.app.workspace.getLeavesOfType("markdown")) {
      if ((!scope || scope.has(l.view?.file?.path)) && this.drawView(l.view, true)) this.decorateView(l.view);
    }
  }
  shownFrontmatter(view) {
    const doc = view.editor?.cm?.state?.doc;
    let text = null;
    if (doc && typeof doc.sliceString === "function") { const e = frontmatterEnd(doc); text = e ? doc.sliceString(0, e) : ""; }
    else if (typeof view.getViewData === "function") { const d = view.getViewData(); if (typeof d === "string") { const e = textFrontmatterEnd(d); text = e ? d.slice(0, e) : ""; } }
    if (typeof text === "string") { const r = props.parse(text); if (!r.refused) return r.frontmatter; }
    return this.app.metadataCache.getFileCache(view.file)?.frontmatter || {};
  }
  decorateView(view) { this.drawView(view, false); }
  drawView(view, dry) {
    if (this.disposed() || !view) return false;
    const root = view.containerEl;
    if (!(view instanceof MarkdownView) || !view.file || !this.allowed(view.file.path)) {
      if (dry) return Boolean(root?.querySelector?.(".orbit-author-control, .orbit-property-person"));
      removePeopleControls(root);
      return false;
    }
    const p = view.file.path, fm = this.shownFrontmatter(view), authors = documentAuthors(fm), members = this.members(), actor = this.actor();
    const doc = readDocument(this.app, p, fm), av = this.access()?.can?.("edit", p, { actor, doc });
    const editable = !(av && !av.ok && (av.enforced || ["loading", "protected", "unknown"].includes(av.reason))) && canEdit(doc, actor);
    const failed = e => this.notifyError(e);
    const fields = this.personFields(p, fm, { actor, editable, authors, members, root });
    const rev = JSON.stringify([p, fields.map(f => [f.key, f.values, f.editable]), language(), members.map(m => m.id)]);
    const container = view.metadataEditor?.containerEl || root.querySelector(".metadata-container"), header = root.querySelector(".view-header-title-container");
    if (dry && container && !this.keyContainers.has(container)) return true;
    if (!dry) this.watchKeys(container);
    for (const target of [container, header]) {
      if (!target) continue;
      if (dry) { if (this.observedViews.get(target) !== view || !this.observed.has(target)) return true; continue; }
      this.observedViews.set(target, view);
      this.observe(target);
    }
    for (const w of root.querySelectorAll(".orbit-mention[data-orbit-login]")) {
      if (!dry) this.renderMention(w, w.dataset.orbitLogin);
      else if (w.dataset.revision !== this.mentionRevision(w.dataset.orbitLogin)) return true;
    }
    for (const w of root.querySelectorAll(".orbit-mention[data-orbit-all]")) {
      if (!dry) this.renderBroadcast(w);
      else if (w.dataset.revision !== broadcastRevision()) return true;
    }
    const placed = fields.flatMap(f => [...root.querySelectorAll(f.rows)].map(row => ({ row, field: f })));
    for (const row of root.querySelectorAll(".orbit-property-person")) {
      if (placed.some(i => i.row === row)) continue;
      if (dry) return true;
      row.classList.remove("orbit-property-person");
      row.querySelectorAll(".orbit-author-control").forEach(el => el.remove());
    }
    let found = false;
    const active = root.ownerDocument.activeElement;
    for (const { row, field } of placed) {
      const value = row.querySelector(".metadata-property-value");
      if (!value) continue;
      if (field.key === "Author") found = true;
      let ctrl = value.querySelector(":scope > .orbit-author-control");
      const focused = Boolean(active && value.contains(active) && !ctrl?.contains(active));
      if (dry) {
        if (focused || !ctrl || ctrl.dataset.member !== rev || !row.classList.contains("orbit-property-person") || ctrl.getAttribute("role") !== "group" || ctrl.getAttribute("aria-label") !== field.key) return true;
        continue;
      }
      const inside = Boolean(active && ctrl?.contains(active));
      if (!row.classList.contains("orbit-property-person")) row.classList.add("orbit-property-person");
      if (!ctrl) { ctrl = value.ownerDocument.createElement("span"); ctrl.className = "orbit-author-control"; value.appendChild(ctrl); }
      if (ctrl.getAttribute("role") !== "group") ctrl.setAttribute("role", "group");
      if (ctrl.getAttribute("aria-label") !== field.key) ctrl.setAttribute("aria-label", field.key);
      if (ctrl.dataset.member !== rev) { ctrl.replaceChildren(); ctrl.dataset.member = rev; this.renderPeople(ctrl, field, members, failed); if (inside) focusControl(ctrl); }
      if (focused) focusControl(ctrl);
    }
    if (dry) { if (this.applyFocusReturn(root, true)) return true; } else this.applyFocusReturn(root);
    if (!header) return false;
    let badge = header.querySelector(":scope > .orbit-author-control");
    if (dry) return !badge || badge.hidden !== found || badge.dataset.member !== rev;
    if (!badge) { badge = header.ownerDocument.createElement("span"); badge.className = "orbit-author-control"; header.appendChild(badge); }
    if (badge.hidden !== found) badge.hidden = found;
    if (badge.dataset.member !== rev) { badge.replaceChildren(); badge.dataset.member = rev; this.renderPeople(badge, fields[0], members, failed); }
    return true;
  }
  watchKeys(container) {
    if (!container) return;
    for (const [el, h] of this.keyContainers) if (!el.isConnected) { el.removeEventListener("keydown", h, true); this.keyContainers.delete(el); }
    if (this.keyContainers.has(container)) return;
    const handler = e => {
      if (composingKey(e) || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const tgt = e.target, row = tgt?.closest?.(".metadata-property.orbit-property-person");
      const ctrl = row?.querySelector(".metadata-property-value > .orbit-author-control");
      if (!ctrl) return;
      const done = () => { e.preventDefault(); e.stopPropagation(); };
      if (tgt.classList?.contains("metadata-property-key-input")) { if ((e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) && focusControl(ctrl)) done(); return; }
      const btns = [...ctrl.querySelectorAll("button")].filter(b => !b.disabled && b.getClientRects().length > 0);
      if (tgt === row) {
        if (e.key === "Tab" && !e.shiftKey && btns.length) { btns[0].focus({ preventScroll: true }); done(); }
        else if ((e.key === "Enter" || e.key === " ") && focusControl(ctrl)) done();
        return;
      }
      if (!ctrl.contains(tgt)) return;
      const at = btns.indexOf(tgt);
      if (e.key === "Escape") { row.focus({ preventScroll: true }); done(); }
      else if (e.key === "Tab") {
        const next = btns[at + (e.shiftKey ? -1 : 1)];
        if (next) { next.focus({ preventScroll: true }); done(); }
        else if (e.shiftKey) { row.focus({ preventScroll: true }); done(); }
      } else if ((e.key === "Enter" || e.key === " ") && at >= 0) { done(); tgt.click(); }
    };
    container.addEventListener("keydown", handler, true);
    this.keyContainers.set(container, handler);
  }
  returnFocusTo(root, rows) { this.focusReturn = { root, rows, until: Date.now() + FOCUS_RETURN_MS }; this.applyFocusReturn(root); }
  applyFocusReturn(root, dry = false) {
    const w = this.focusReturn;
    if (!w || w.root !== root) return false;
    const doc = root.ownerDocument, active = doc.activeElement;
    if (Date.now() > w.until || (active && active !== doc.body && !active.closest?.(".modal-container, .orbit-author-control"))) { if (!dry) this.focusReturn = null; return false; }
    if (active && active !== doc.body) return false;
    const ctrl = root.querySelector(w.rows.split(", ").map(r => `${r} .orbit-author-control`).join(", "));
    if (!ctrl || !controlButton(ctrl)) return false;
    if (!dry && focusControl(ctrl)) this.focusReturn = null;
    return true;
  }
  personFields(p, fm, { actor, editable, authors, members, root = null }) {
    const owner = documentOwner(fm), admin = this.isAdmin(actor);
    const ownerEditable = editable !== false && Boolean(actor) && (admin || owner === actor || (!owner && authors.includes(actor)));
    const reviewers = reviewersOf(fm), label = l => (l === props.AGENT_ID ? t("Agent") : members.find(m => m.id === l)?.label);
    const row = k => `.metadata-property[data-property-key="${k}" i]`;
    const rows = {
      Author: row(has(fm, "Author") ? "Author" : "orbit_author"),
      Reviewer: row(has(fm, "Reviewer") || !has(fm, "orbit_reviewers") ? "Reviewer" : "orbit_reviewers"),
      Owner: row(has(fm, "Owner") || !has(fm, "orbit_owner") ? "Owner" : "orbit_owner"),
    };
    const mk = (key, values, ed, multi, choose, remove, emptyLabel, none, removeLabel = "") => ({
      key, rows: rows[key], values, label, editable: ed, multi,
      choose: () => choose({ onClosed: () => { if (root) this.returnFocusTo(root, rows[key]); } }),
      remove, keep: () => { if (root) this.returnFocusTo(root, rows[key]); }, emptyLabel, none, removeLabel,
    });
    return [
      mk(
        "Author", authors, editable, true,
        b => people.pickMembers(this.app, authors, s => this.pagePeople.setAuthors(p, peopleChange(authors, s)), { extra: [{ id: props.AGENT_ID, label: t("Agent") }], ...b }),
        l => this.pagePeople.setAuthors(p, { remove: [l] }),
        t("Choose document authors"), t("No document authors"), "Remove {name} from the document authors",
      ),
      mk(
        "Reviewer", reviewers, editable, true,
        b => people.pickMembers(this.app, reviewers, s => this.pagePeople.setReviewers(p, peopleChange(reviewers, s)), b),
        l => this.pagePeople.setReviewers(p, { remove: [l] }),
        t("Choose reviewers"), t("No reviewers"), "Remove {name} from the reviewers",
      ),
      mk(
        "Owner", owner ? [owner] : [], ownerEditable, false,
        b => people.pickMember(this.app, l => this.pagePeople.setOwner(p, l), false, b),
        null, t("Choose the owner"), t("No owner"),
      ),
    ];
  }
  renderPeople(parent, field, members, failed) {
    const doc = parent.ownerDocument, { renderPerson } = people;
    for (const login of field.values) {
      const chip = doc.createElement("span");
      chip.className = "orbit-author-chip";
      parent.appendChild(chip);
      const person = renderPerson(chip, login, { label: field.label(login), members, onClick: field.editable ? () => field.choose() : undefined });
      if (field.editable) person.setAttribute("aria-haspopup", "dialog");
      if (!field.editable || !field.remove) continue;
      chip.classList.add("is-removable");
      const rm = doc.createElement("button");
      rm.type = "button";
      rm.className = "orbit-author-remove";
      fillIcon(rm, "x");
      rm.setAttribute("aria-label", t(field.removeLabel, { name: field.label(login) || login }));
      rm.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); field.keep?.(); void field.remove(login).catch(failed); });
      chip.appendChild(rm);
    }
    if (field.editable) renderPerson(parent, "", { onClick: field.choose, emptyLabel: field.emptyLabel });
    else if (!field.values.length) parent.appendChild(doc.createTextNode(field.none));
  }
  mentionRevision(login, members = this.members()) {
    return `${login}:${members.find(m => m.id === login)?.label || ""}:${language()}:${members.map(m => m.id).join(",")}`;
  }
  renderMention(wrap, login) {
    const members = this.members(), rev = this.mentionRevision(login, members);
    if (wrap.dataset.revision === rev) return;
    wrap.replaceChildren();
    wrap.dataset.revision = rev;
    wrap.dataset.orbitLogin = login;
    people.renderPerson(wrap, login, { label: members.find(m => m.id === login)?.label, mention: true, members, onClick: () => this.openMember(login) });
  }
  renderBroadcast(wrap) {
    ensureKitStyles(wrap, "people");
    const rev = broadcastRevision();
    if (wrap.dataset.revision === rev) return;
    wrap.replaceChildren();
    wrap.dataset.revision = rev;
    wrap.dataset.orbitAll = "true";
    const n = wrap.ownerDocument.createElement("button");
    n.type = "button";
    n.className = "orbit-person orbit-person-mention orbit-mention-all";
    n.textContent = t("@All");
    n.title = t("Mention of all members");
    n.setAttribute("aria-label", n.title);
    n.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); this.openBroadcast(); });
    wrap.appendChild(n);
  }
  openBroadcast() { const a = this.actor(); if (a) this.openMember(a, "mentions"); }
  pillPath(p) { if (!p) return true; try { this.validatePath(p); return true; } catch { return false; } }
  renderMentions(root, ctx) {
    if (this.disposed() || !this.pillPath(ctx.sourcePath)) return;
    const doc = root.ownerDocument, walker = doc.createTreeWalker(root, 4), nodes = [];
    const skip = "a, pre, code, button, textarea, script, style, .math, mjx-container, .frontmatter, .orbit-person, .orbit-mention";
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest(skip)) nodes.push(n);
    const members = this.members();
    for (const n of nodes) {
      const spans = memberSpans(n.textContent, members);
      if (!spans.length) continue;
      const frag = doc.createDocumentFragment();
      let off = 0;
      for (const sp of spans) {
        frag.appendChild(doc.createTextNode(n.textContent.slice(off, sp.from)));
        const w = doc.createElement("span");
        w.className = "orbit-mention";
        if (sp.all) this.renderBroadcast(w); else this.renderMention(w, sp.login);
        frag.appendChild(w);
        off = sp.to;
      }
      frag.appendChild(doc.createTextNode(n.textContent.slice(off)));
      n.replaceWith(frag);
    }
  }
  mdLeaves() { return this.app.workspace.getLeavesOfType?.("markdown") || []; }
  dispose() {
    this.observer?.disconnect();
    this.refreshMentions();
    this.mentionViews.clear();
    for (const [el, h] of this.keyContainers) el.removeEventListener("keydown", h, true);
    this.keyContainers.clear();
    this.focusReturn = null;
    for (const { view } of this.mdLeaves()) removePeopleControls(view?.containerEl);
  }
}

module.exports = { PeopleDrawing };
